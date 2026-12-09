import { Client } from 'pg';
import { PrismaService } from '../src/prisma/prisma.service';
import { assessDbRole, fetchDbRoleFacts } from '../src/prisma/db-role-check';
import { adminTestDatabase, assertTestConnection, authTestDatabase, caught, createAdminTestPrisma, createAuthTestPrisma, createTestPrisma, testDatabase } from './helpers/test-db';

// B1.4 P3 — S1 TÁCH ROLE: siscom_migrator = chủ sở hữu (DDL, migrate), siscom_app = chỉ DML. Chạy khi TEST_MIGRATE_DATABASE_URL được đặt
// (CI sau khi áp B1.3_S1_ROLE_SPLIT + B1.3_S1_APP_GRANTS_V2). Máy Windows chưa tách role: bỏ qua có lý do (không FAIL oan), kiểm bằng
// docs/B1.3_S1_VERIFY.sql.txt khi owner tách trên DB thử. Mọi thử DDL/ghi của app nằm trong transaction và ROLLBACK; không ghi dữ liệu.
const admin = process.env.TEST_MIGRATE_DATABASE_URL ? adminTestDatabase() : null;
const d = admin?.split ? describe : describe.skip;
let prisma: PrismaService; let name = '';

d('B1.4 P3 — S1 tách role: siscom_app chỉ DML, siscom_migrator chủ sở hữu', () => {
  beforeAll(async () => { const t = createTestPrisma(); prisma = t.prisma; name = t.name; await assertTestConnection(prisma, name); });
  afterAll(async () => { await prisma?.$disconnect(); });

  // Chạy một câu lệnh bằng kết nối pg THÔ của app trong transaction rồi ROLLBACK; trả SQLSTATE nếu bị từ chối, null nếu chạy được.
  async function appTry(sql: string): Promise<string | null> {
    const c = new Client({ connectionString: testDatabase().url });
    await c.connect();
    try {
      await c.query('BEGIN');
      try { await c.query(sql); return null; } catch (e) { return (e as { code?: string }).code ?? 'unknown'; } finally { await c.query('ROLLBACK'); }
    } finally { await c.end(); }
  }

  it('chủ sở hữu database và mọi bảng/sequence/hàm trong public là siscom_migrator; siscom_app không superuser', async () => {
    const r = await prisma.$queryRaw<{ db_owner: string; tables_not_migrator: bigint; seqs_not_migrator: bigint; funcs_not_migrator: bigint; app_super: boolean }[]>`
      SELECT (SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname = current_database()) AS db_owner,
             (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind IN ('r','p') AND pg_get_userbyid(c.relowner) <> 'siscom_migrator') AS tables_not_migrator,
             (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'S' AND pg_get_userbyid(c.relowner) <> 'siscom_migrator') AS seqs_not_migrator,
             (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND pg_get_userbyid(p.proowner) <> 'siscom_migrator'
                AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')) AS funcs_not_migrator,
             (SELECT rolsuper FROM pg_roles WHERE rolname = 'siscom_app') AS app_super`;
    expect(r[0].db_owner).toBe('siscom_migrator');
    expect(Number(r[0].tables_not_migrator)).toBe(0); expect(Number(r[0].seqs_not_migrator)).toBe(0); expect(Number(r[0].funcs_not_migrator)).toBe(0);
    expect(r[0].app_super).toBe(false);
  });

  it('siscom_app bị từ chối DDL (42501): DISABLE TRIGGER, DROP TRIGGER, CREATE TABLE, ADD COLUMN, CREATE OR REPLACE hàm trigger, GRANT', async () => {
    for (const sql of [
      'ALTER TABLE public.audit_log DISABLE TRIGGER ALL',
      'ALTER TABLE public.employee_credential DISABLE TRIGGER ALL',
      'DROP TRIGGER trg_audit_append_only ON public.audit_log',
      'CREATE TABLE public.s1_probe_should_fail (id int)',
      'ALTER TABLE public.customer ADD COLUMN s1_probe int',
      "CREATE OR REPLACE FUNCTION public.fn_block_mutation() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN RETURN NULL; END $f$",
      // GRANT tự cấp KHÔNG nằm đây: PostgreSQL chỉ WARNING, không 42501 — kiểm hiệu quả ở ca "không tự nâng quyền" bên dưới (CI run 41006211486).
    ]) expect({ sql, code: await appTry(sql) }).toEqual({ sql, code: '42501' });
  });

  it('siscom_app không ghi được audit_log (UPDATE/DELETE/TRUNCATE) và _prisma_migrations; không gọi được fn_auth_bootstrap_close', async () => {
    for (const sql of [
      'UPDATE public.audit_log SET summary = summary WHERE false',
      'DELETE FROM public.audit_log WHERE false',
      'TRUNCATE public.audit_log',
      'DELETE FROM public._prisma_migrations WHERE false',
      'INSERT INTO public._prisma_migrations (id, checksum, migration_name, started_at, applied_steps_count) VALUES (gen_random_uuid()::text, \'x\', \'s1_probe\', now(), 0)',
      "SELECT public.fn_auth_bootstrap_close('s1-probe')",
    ]) expect({ sql, code: await appTry(sql) }).toEqual({ sql, code: '42501' });
  });

  it('siscom_app vẫn làm được việc nghiệp vụ: INSERT/UPDATE customer/contact/assignment, nextval mã khách, extension, SET app.*; KHÔNG còn quyền xác thực (P3c)', async () => {
    expect(await appTry('SELECT count(*) FROM public.customer')).toBeNull();
    expect(await appTry('UPDATE public.customer SET updated_at = updated_at WHERE false')).toBeNull();
    expect(await appTry('UPDATE public.contact SET is_primary = is_primary WHERE false')).toBeNull();
    expect(await appTry('UPDATE public.customer_assignment SET ended_at = ended_at WHERE false')).toBeNull();
    expect(await appTry("INSERT INTO public.audit_log (actor_type, action, entity_type, summary) SELECT 'SYSTEM', 's1', 's1', 's1' WHERE false")).toBeNull();
    expect(await appTry("SELECT nextval('public.customer_code_seq')")).toBeNull(); // trong transaction ROLLBACK: không tiêu mã thật về mặt dữ liệu ứng dụng
    expect(await appTry("SELECT f_vn_fold('Nguyễn'), similarity('a', 'b')")).toBeNull();
    expect(await appTry("SET LOCAL app.actor_employee_id = '00000000-0000-4000-8000-000000000000'")).toBeNull();
    const r = await prisma.$queryRaw<{ chpw: boolean; api_total: bigint; api_ok: bigint; close_ok: boolean; pub_api: bigint; set_app: boolean; set_mig: boolean }[]>`
      SELECT has_function_privilege('siscom_app', 'public.fn_auth_api_change_own_password(uuid, integer, text, text, jsonb)', 'EXECUTE') AS chpw,
             (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname LIKE 'fn\\_auth\\_api\\_%') AS api_total,
             (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname LIKE 'fn\\_auth\\_api\\_%' AND has_function_privilege('siscom_app', p.oid, 'EXECUTE')) AS api_ok,
             has_function_privilege('siscom_app', 'public.fn_auth_bootstrap_close(text)', 'EXECUTE') AS close_ok,
             (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname LIKE 'fn\\_auth\\_api\\_%' AND has_function_privilege('public', p.oid, 'EXECUTE')) AS pub_api,
             has_parameter_privilege('siscom_app', 'app.actor_employee_id', 'SET') AS set_app,
             has_parameter_privilege('siscom_migrator', 'app.actor_employee_id', 'SET') AS set_mig`;
    // P3c: app KHÔNG EXECUTE hàm fn_auth_api_* nào (đổi mật khẩu thuộc pool auth); các hàm còn lại chỉ người vận hành gọi qua migrator.
    expect(r[0].chpw).toBe(false); expect(Number(r[0].api_total)).toBeGreaterThanOrEqual(13); expect(Number(r[0].api_ok)).toBe(0);
    expect(r[0].close_ok).toBe(false); expect(Number(r[0].pub_api)).toBe(0); expect(r[0].set_app).toBe(true); expect(r[0].set_mig).toBe(true);
  });

  it('P3b (S2/S3): siscom_app bị từ chối 42501 khi ghi thẳng bí mật/quyền — password_hash, token_version, must_change_password, employee_role, privileged_change_request, reset token, app_meta, DELETE, setval', async () => {
    for (const sql of [
      'UPDATE public.employee_credential SET password_hash = password_hash WHERE false',
      'UPDATE public.employee_credential SET token_version = token_version WHERE false',
      'UPDATE public.employee_credential SET must_change_password = must_change_password WHERE false',
      'INSERT INTO public.employee_credential (employee_id) SELECT gen_random_uuid() WHERE false',
      'INSERT INTO public.employee_role (employee_id, role_id) SELECT gen_random_uuid(), gen_random_uuid() WHERE false',
      'DELETE FROM public.employee_role WHERE false',
      'INSERT INTO public.privileged_change_request (id) SELECT gen_random_uuid() WHERE false',
      'UPDATE public.privileged_change_request SET status = status WHERE false',
      'INSERT INTO public.password_reset_token (id) SELECT gen_random_uuid() WHERE false',
      "INSERT INTO public.app_meta (key, value) SELECT 's1', 's1' WHERE false",
      'UPDATE public.employee SET full_name = full_name WHERE false',
      "INSERT INTO public.lookup_item (type, code, label_vi) SELECT 'x', 'x', 'x' WHERE false",
      'DELETE FROM public.customer WHERE false',
      'DELETE FROM public.contact WHERE false',
      // I-3: setval KHÔNG rollback được => thử bằng giá trị hiện tại (vô hại kể cả khi được phép); thiếu UPDATE trên sequence vẫn 42501.
      'SELECT setval(\'public.customer_code_seq\', last_value, is_called) FROM public.customer_code_seq',
    ]) expect({ sql, code: await appTry(sql) }).toEqual({ sql, code: '42501' });
    // Gọi thử fn_auth_api_request_create không phân biệt được: dù có EXECUTE, hàm vẫn RAISE insufficient_privilege khi actor sai.
    // Vì vậy kiểm ACL trực tiếp cho 3 hàm nhạy cảm nhất (tạo yêu cầu đặc quyền, cấp vai trò, đặt lại mật khẩu người khác).
    const fn = await prisma.$queryRaw<{ f: string; ok: boolean }[]>`
      SELECT f, has_function_privilege('siscom_app', f, 'EXECUTE') AS ok FROM unnest(ARRAY[
        'public.fn_auth_api_request_create(uuid, public.privileged_change_type, uuid, uuid, jsonb, integer)',
        'public.fn_auth_api_role_grant(uuid, uuid)',
        'public.fn_auth_api_reset_password(uuid, text, text, text, jsonb)']) AS f`;
    expect(fn).toEqual(fn.map((x) => ({ f: x.f, ok: false })));
  });

  it('P3b M-5: câu SQL thật của fetchDbRoleFacts — kết nối app => đặc quyền tối thiểu; kết nối migrator => chủ sở hữu, sở hữu đối tượng, thành viên migrator', async () => {
    const appFacts = await fetchDbRoleFacts(prisma);
    expect(appFacts).toEqual({ user: 'siscom_app', isSuperuser: false, isDbOwner: false, canCreateInPublic: false, isMigratorMember: false,
      ownsObjectsInPublic: false, hasAdminAttributes: false, hasBroadGrants: false, isMemberOfOtherRoles: false, hasAuthGrants: false, canWriteBusiness: true,
      // P1: ba sự kiện của pool quản lý tài khoản — kết nối app KHÔNG có bộ quyền của siscom_acct và (đúng vai trò của nó) ghi được bảng.
      acctHasCore: false, acctSecdefExtra: false, canWriteAnyTable: true });
    expect(assessDbRole(appFacts, 'production').leastPrivilege).toBe(true);
    const m = createAdminTestPrisma();
    try {
      const migFacts = await fetchDbRoleFacts(m.prisma);
      expect(migFacts).toMatchObject({ user: 'siscom_migrator', isDbOwner: true, ownsObjectsInPublic: true, isMigratorMember: true, isSuperuser: false });
      const a = assessDbRole(migFacts, 'production');
      expect(a).toMatchObject({ leastPrivilege: false, enforce: true });
    } finally { await m.prisma.$disconnect(); }
  });

  it('P3b I-4: không có quyền GHI nào (kể cả theo cột) trên bảng RBAC/nền; một GRANT UPDATE (cột) bị has_table_privilege bỏ sót nhưng has_any_column_privilege bắt được (B3 A3: activity chuyển sang ca dương bên dưới)', async () => {
    const forbidden = ['employee_role', 'role_permission', 'role', 'permission', 'privileged_change_request', 'password_reset_token', 'app_meta',
      'employee', 'department', 'lookup_item', '_prisma_migrations'];
    const r = await prisma.$queryRaw<{ t: string; w: boolean }[]>`
      SELECT t, (has_any_column_privilege('siscom_app', 'public.' || t, 'INSERT') OR has_any_column_privilege('siscom_app', 'public.' || t, 'UPDATE')) AS w
      FROM unnest(${forbidden}::text[]) AS t`;
    expect(r.filter((x) => x.w).map((x) => x.t)).toEqual([]);
    // Chứng minh lý do đổi VERIFY: GRANT theo cột trong transaction của migrator rồi ROLLBACK (không để lại gì).
    const c = new Client({ connectionString: admin!.url });
    await c.connect();
    try {
      await c.query('BEGIN');
      await c.query('GRANT UPDATE (full_name) ON public.employee TO siscom_app');
      const g = (await c.query<{ tbl: boolean; anycol: boolean }>(
        "SELECT has_table_privilege('siscom_app', 'public.employee', 'UPDATE') AS tbl, has_any_column_privilege('siscom_app', 'public.employee', 'UPDATE') AS anycol")).rows[0];
      expect(g).toEqual({ tbl: false, anycol: true });
    } finally { await c.query('ROLLBACK'); await c.end(); }
  });

  it('B3 A3 (APP_GRANTS_V4): app INSERT/UPDATE được activity, activity_access, activity_transfer_request (WHERE false) nhưng DELETE bị 42501; không có quyền DELETE/TRUNCATE ở catalog', async () => {
    const tables = ['activity', 'activity_access', 'activity_transfer_request'];
    const r = await prisma.$queryRaw<{ t: string; ins: boolean; upd: boolean; del: boolean; trunc: boolean }[]>`
      SELECT t, has_table_privilege('siscom_app', 'public.' || t, 'INSERT') AS ins, has_table_privilege('siscom_app', 'public.' || t, 'UPDATE') AS upd,
             has_table_privilege('siscom_app', 'public.' || t, 'DELETE') AS del, has_table_privilege('siscom_app', 'public.' || t, 'TRUNCATE') AS trunc
      FROM unnest(${tables}::text[]) AS t`;
    expect(r).toEqual(tables.map((t) => ({ t, ins: true, upd: true, del: false, trunc: false })));
    // Câu ghi thật của backend chạy được (WHERE false => không đổi dữ liệu); DELETE bị từ chối ở tầng DB dù code có lỗi.
    await prisma.$executeRawUnsafe("UPDATE public.activity SET status = status, version = version WHERE false");
    await prisma.$executeRawUnsafe("UPDATE public.activity_access SET revoked_at = revoked_at WHERE false");
    await prisma.$executeRawUnsafe("UPDATE public.activity_transfer_request SET status = status WHERE false");
    for (const t of tables) expect({ t, code: await appTry('DELETE FROM public.' + t + ' WHERE false') }).toEqual({ t, code: '42501' });
  });

  it('Sales S3 (APP_GRANTS_V5): app INSERT/UPDATE opportunity, CHỈ INSERT opportunity_change (WHERE false); UPDATE lịch sử, DELETE cả hai bị 42501', async () => {
    const r = await prisma.$queryRaw<{ t: string; ins: boolean; upd: boolean; del: boolean; trunc: boolean }[]>`
      SELECT t, has_table_privilege('siscom_app', 'public.' || t, 'INSERT') AS ins, has_any_column_privilege('siscom_app', 'public.' || t, 'UPDATE') AS upd,
             has_table_privilege('siscom_app', 'public.' || t, 'DELETE') AS del, has_table_privilege('siscom_app', 'public.' || t, 'TRUNCATE') AS trunc
      FROM unnest(${['opportunity', 'opportunity_change']}::text[]) AS t`;
    expect(r).toEqual([
      { t: 'opportunity', ins: true, upd: true, del: false, trunc: false },
      { t: 'opportunity_change', ins: true, upd: false, del: false, trunc: false },
    ]);
    // Câu ghi thật (WHERE false => không đổi dữ liệu): sửa cơ hội, thêm lịch sử chạy được; sửa/xoá lịch sử và xoá cơ hội bị từ chối ở tầng DB.
    await prisma.$executeRawUnsafe('UPDATE public.opportunity SET status = status, stage_id = stage_id, owner_id = owner_id, version = version, closed_at = closed_at, deleted_at = deleted_at WHERE false');
    await prisma.$executeRawUnsafe("INSERT INTO public.opportunity_change (opportunity_id, field, changed_by) SELECT gen_random_uuid(), 'STAGE', gen_random_uuid() WHERE false");
    expect(await appTry('UPDATE public.opportunity_change SET reason = reason WHERE false')).toBe('42501');
    expect(await appTry('DELETE FROM public.opportunity_change WHERE false')).toBe('42501');
    expect(await appTry('DELETE FROM public.opportunity WHERE false')).toBe('42501');
  });

  it('Sales S9b (APP_GRANTS_V5 mục 2d): app INSERT + UPDATE (xoá mềm) opportunity_document; DELETE / TRUNCATE bị 42501', async () => {
    const r = await prisma.$queryRaw<{ ins: boolean; upd: boolean; del: boolean; trunc: boolean; sel: boolean }[]>`
      SELECT has_table_privilege('siscom_app', 'public.opportunity_document', 'INSERT') AS ins, has_table_privilege('siscom_app', 'public.opportunity_document', 'UPDATE') AS upd,
             has_table_privilege('siscom_app', 'public.opportunity_document', 'DELETE') AS del, has_table_privilege('siscom_app', 'public.opportunity_document', 'TRUNCATE') AS trunc,
             has_table_privilege('siscom_app', 'public.opportunity_document', 'SELECT') AS sel`;
    expect(r).toEqual([{ ins: true, upd: true, del: false, trunc: false, sel: true }]);
    await prisma.$executeRawUnsafe("INSERT INTO public.opportunity_document (opportunity_id, kind, file_name, url, created_by) SELECT gen_random_uuid(), 'TECHNICAL', 'x', 'https://x', gen_random_uuid() WHERE false");
    await prisma.$executeRawUnsafe('UPDATE public.opportunity_document SET deleted_at = deleted_at, deleted_by = deleted_by, delete_reason = delete_reason WHERE false');
    expect(await appTry('DELETE FROM public.opportunity_document WHERE false')).toBe('42501');
    expect(await appTry('TRUNCATE public.opportunity_document')).toBe('42501');
  });

  it('Báo giá Q3 (APP_GRANTS_V5 mục 2e): app INSERT + UPDATE 5 bảng báo giá; DELETE chỉ quote_version + quote_line; không TRUNCATE; siscom_auth không có quyền nào', async () => {
    const r = await prisma.$queryRaw<{ t: string; ins: boolean; upd: boolean; del: boolean; trunc: boolean; auth: boolean }[]>`
      SELECT t, has_table_privilege('siscom_app', 'public.' || t, 'INSERT') AS ins, has_table_privilege('siscom_app', 'public.' || t, 'UPDATE') AS upd,
             has_table_privilege('siscom_app', 'public.' || t, 'DELETE') AS del, has_table_privilege('siscom_app', 'public.' || t, 'TRUNCATE') AS trunc,
             has_any_column_privilege('siscom_auth', 'public.' || t, 'SELECT') AS auth
      FROM unnest(ARRAY['quote', 'quote_line', 'quote_template', 'quote_user_default', 'quote_version']) AS t ORDER BY t`;
    expect(r).toEqual(['quote', 'quote_line', 'quote_template', 'quote_user_default', 'quote_version'].map((t) => ({ t, ins: true, upd: true, del: t === 'quote_line' || t === 'quote_version', trunc: false, auth: false })));
    expect(await appTry('DELETE FROM public.quote WHERE false')).toBe('42501');
    expect(await appTry('DELETE FROM public.quote_template WHERE false')).toBe('42501');
    expect(await appTry('DELETE FROM public.quote_user_default WHERE false')).toBe('42501');
    expect(await appTry('TRUNCATE public.quote_line')).toBe('42501');
    await prisma.$executeRawUnsafe('DELETE FROM public.quote_line WHERE false');
    await prisma.$executeRawUnsafe('DELETE FROM public.quote_version WHERE false');
  });

  it('Mặc định theo loại báo giá (APP_GRANTS_V5 mục 2e, mục 29): app SELECT + INSERT + UPDATE quote_user_template_default; DELETE / TRUNCATE bị 42501; siscom_auth không có quyền nào', async () => {
    const r = await prisma.$queryRaw<{ sel: boolean; ins: boolean; upd: boolean; del: boolean; trunc: boolean; auth: boolean }[]>`
      SELECT has_table_privilege('siscom_app', 'public.quote_user_template_default', 'SELECT') AS sel, has_table_privilege('siscom_app', 'public.quote_user_template_default', 'INSERT') AS ins,
             has_table_privilege('siscom_app', 'public.quote_user_template_default', 'UPDATE') AS upd, has_table_privilege('siscom_app', 'public.quote_user_template_default', 'DELETE') AS del,
             has_table_privilege('siscom_app', 'public.quote_user_template_default', 'TRUNCATE') AS trunc, has_any_column_privilege('siscom_auth', 'public.quote_user_template_default', 'SELECT') AS auth`;
    expect(r).toEqual([{ sel: true, ins: true, upd: true, del: false, trunc: false, auth: false }]);
    await prisma.$executeRawUnsafe('INSERT INTO public.quote_user_template_default (employee_id, template_id) SELECT gen_random_uuid(), gen_random_uuid() WHERE false');
    await prisma.$executeRawUnsafe('UPDATE public.quote_user_template_default SET intro = intro, terms = terms, payment_info = payment_info, note = note, updated_at = updated_at WHERE false');
    expect(await appTry('DELETE FROM public.quote_user_template_default WHERE false')).toBe('42501');
    expect(await appTry('TRUNCATE public.quote_user_template_default')).toBe('42501');
  });

  it('AI R1-2 (APP_GRANTS_V5 mục 2f, kế hoạch mục 5.4): app SELECT + INSERT 9 bảng ai_*; UPDATE chỉ 6 bảng; 3 bảng chỉ thêm không UPDATE; không DELETE / TRUNCATE; siscom_auth không có quyền nào', async () => {
    const upd = new Set(['ai_agent', 'ai_approval', 'ai_budget', 'ai_conversation', 'ai_model', 'ai_run']);
    const tables = ['ai_agent', 'ai_agent_version', 'ai_approval', 'ai_budget', 'ai_conversation', 'ai_message', 'ai_model', 'ai_run', 'ai_tool_call'];
    const r = await prisma.$queryRaw<{ t: string; sel: boolean; ins: boolean; upd: boolean; del: boolean; trunc: boolean; auth: boolean }[]>`
      SELECT t, has_table_privilege('siscom_app', 'public.' || t, 'SELECT') AS sel, has_table_privilege('siscom_app', 'public.' || t, 'INSERT') AS ins,
             has_any_column_privilege('siscom_app', 'public.' || t, 'UPDATE') AS upd, has_table_privilege('siscom_app', 'public.' || t, 'DELETE') AS del,
             has_table_privilege('siscom_app', 'public.' || t, 'TRUNCATE') AS trunc,
             (has_any_column_privilege('siscom_auth', 'public.' || t, 'SELECT') OR has_any_column_privilege('siscom_auth', 'public.' || t, 'INSERT')) AS auth
      FROM unnest(${tables}::text[]) AS t ORDER BY t`;
    expect(r).toEqual(tables.map((t) => ({ t, sel: true, ins: true, upd: upd.has(t), del: false, trunc: false, auth: false })));
    await prisma.$executeRawUnsafe("INSERT INTO public.ai_message (conversation_id, seq, role, content) SELECT gen_random_uuid(), 1, 'USER', '{}' WHERE false");
    await prisma.$executeRawUnsafe('UPDATE public.ai_run SET heartbeat_at = heartbeat_at WHERE false');
    expect(await appTry('UPDATE public.ai_message SET seq = seq WHERE false')).toBe('42501');
    expect(await appTry('UPDATE public.ai_tool_call SET allowed = allowed WHERE false')).toBe('42501');
    expect(await appTry('DELETE FROM public.ai_run WHERE false')).toBe('42501');
    expect(await appTry('TRUNCATE public.ai_budget')).toBe('42501');
  });

  it('siscom_app không tự nâng quyền: GRANT cho chính mình (PostgreSQL chỉ WARNING, không lỗi) KHÔNG có hiệu lực; đổi chủ sở hữu/role/SET ROLE bị 42501', async () => {
    // GRANT bởi role không sở hữu và không có grant option: PostgreSQL trả "no privileges were granted" (WARNING) và thoát 0 —
    // nên kiểm HIỆU QUẢ (quyền sau đó vẫn không có), không kiểm mã lỗi. Thử ngoài transaction để chắc không có gì "dính" lại.
    const c = new Client({ connectionString: testDatabase().url });
    await c.connect();
    try {
      const before = (await c.query<{ u: boolean; d: boolean; s: boolean; f: boolean }>(
        "SELECT has_table_privilege('siscom_app','public.audit_log','UPDATE') AS u, has_table_privilege('siscom_app','public.audit_log','DELETE') AS d, has_schema_privilege('siscom_app','public','CREATE') AS s, has_function_privilege('siscom_app','public.fn_auth_bootstrap_close(text)','EXECUTE') AS f")).rows[0];
      expect(before).toEqual({ u: false, d: false, s: false, f: false });
      for (const sql of [
        'GRANT UPDATE ON public.audit_log TO siscom_app',
        'GRANT DELETE ON public.audit_log TO siscom_app WITH GRANT OPTION',
        'GRANT CREATE ON SCHEMA public TO siscom_app',
        'GRANT EXECUTE ON FUNCTION public.fn_auth_bootstrap_close(text) TO siscom_app',
      ]) { try { await c.query(sql); } catch { /* bị từ chối cũng được; điều cần kiểm là quyền sau đó */ } }
      const after = (await c.query<{ u: boolean; d: boolean; s: boolean; f: boolean }>(
        "SELECT has_table_privilege('siscom_app','public.audit_log','UPDATE') AS u, has_table_privilege('siscom_app','public.audit_log','DELETE') AS d, has_schema_privilege('siscom_app','public','CREATE') AS s, has_function_privilege('siscom_app','public.fn_auth_bootstrap_close(text)','EXECUTE') AS f")).rows[0];
      expect(after).toEqual({ u: false, d: false, s: false, f: false });
      // Và thật sự vẫn không ghi được nhật ký sau khi "GRANT" (không chỉ catalog nói vậy)
      let code: string | null = null;
      try { await c.query('UPDATE public.audit_log SET summary = summary WHERE false'); } catch (e) { code = (e as { code?: string }).code ?? 'unknown'; }
      expect(code).toBe('42501');
    } finally { await c.end(); }
    for (const sql of [
      'ALTER TABLE public.audit_log OWNER TO siscom_app',
      'GRANT siscom_migrator TO siscom_app',
      'SET ROLE siscom_migrator',
      'ALTER ROLE siscom_app SUPERUSER',
      'CREATE ROLE s1_probe_role',
      'ALTER DATABASE "' + name + '" OWNER TO siscom_app',
    ]) expect({ sql, code: await appTry(sql) }).toEqual({ sql, code: '42501' });
  });

  it('qua Prisma (pool của ứng dụng) DDL cũng bị từ chối, lỗi mang mã 42501 và không làm hỏng pool (truy vấn sau vẫn chạy)', async () => {
    const e = await caught(prisma.$executeRaw`ALTER TABLE public.audit_log DISABLE TRIGGER ALL`);
    expect(JSON.stringify(e)).toContain('42501');
    expect((await prisma.$queryRaw<{ ok: number }[]>`SELECT 1 AS ok`)[0].ok).toBe(1);
  });

  it('kết nối chủ sở hữu (TEST_MIGRATE_DATABASE_URL) là siscom_migrator, không superuser, cùng database; migrator không bypass được trigger audit_log', async () => {
    const c = new Client({ connectionString: admin!.url });
    await c.connect();
    try {
      const r = await c.query<{ u: string; db: string; su: boolean }>('SELECT current_user AS u, current_database() AS db, (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS su');
      expect(r.rows[0]).toEqual({ u: 'siscom_migrator', db: name, su: false });
      // Chủ sở hữu vẫn bị trigger B7 chặn sửa nhật ký (lớp bảo vệ còn lại trong DB); S1 chỉ bỏ khả năng "tắt trigger" khỏi ứng dụng.
      // Đếm TRƯỚC khi mở transaction: sau một lệnh bị từ chối, transaction ở trạng thái aborted (25P02) nên không truy vấn thêm được
      // (CI run 41006211486: "current transaction is aborted"). Có dòng nhật ký (bootstrap đã ghi) => UPDATE phải bị trigger chặn.
      const any = (await c.query<{ n: string }>('SELECT count(*)::text AS n FROM public.audit_log')).rows[0].n;
      expect(Number(any)).toBeGreaterThan(0);
      await c.query('BEGIN');
      let code: string | null = null;
      try { await c.query("UPDATE public.audit_log SET summary = 's1' WHERE id = (SELECT id FROM public.audit_log LIMIT 1)"); } catch (e) { code = (e as { code?: string }).code ?? 'unknown'; }
      finally { await c.query('ROLLBACK'); }
      expect(code).not.toBeNull();
      // Chủ sở hữu (migrator) vẫn tắt được trigger — vì vậy migrator chỉ dùng cho migrate/runbook, không bao giờ là DATABASE_URL của
      // backend; kiểm rằng app không phải thành viên của migrator (không thể SET ROLE sang).
      const m = await c.query<{ member: boolean }>("SELECT pg_has_role('siscom_app', 'siscom_migrator', 'MEMBER') AS member");
      expect(m.rows[0].member).toBe(false);
    } finally { await c.end(); }
  });
});

// B1.4 P3c — pool xác thực siscom_auth (TEST_AUTH_DATABASE_URL, CI sau APP_GRANTS_V4 — V3 từ B3 A3). Chứng minh S3 đóng ở tầng DB:
//   pool nghiệp vụ không tự tạo phiên, không đọc hash, không gọi hàm đổi mật khẩu; pool auth làm được đúng các việc đó và không gì khác.
const authDb = process.env.TEST_AUTH_DATABASE_URL ? authTestDatabase() : null;
const dAuth = authDb?.separate && admin?.split ? describe : describe.skip;
dAuth('B1.4 P3c — pool xác thực siscom_auth tách khỏi siscom_app', () => {
  let app: PrismaService; let auth: ReturnType<typeof createAuthTestPrisma>['prisma'];
  beforeAll(async () => { app = createTestPrisma().prisma; auth = createAuthTestPrisma().prisma; await assertTestConnection(app, testDatabase().name); });
  afterAll(async () => { await app?.$disconnect(); await auth?.$disconnect(); });
  async function tryAs(url: string, sql: string): Promise<string | null> {
    const c = new Client({ connectionString: url });
    await c.connect();
    try { await c.query('BEGIN'); try { await c.query(sql); return null; } catch (e) { return (e as { code?: string }).code ?? 'unknown'; } finally { await c.query('ROLLBACK'); } }
    finally { await c.end(); }
  }
  const appTry = (sql: string) => tryAs(testDatabase().url, sql);
  const authTry = (sql: string) => tryAs(authDb!.url, sql);

  it('siscom_app (pool nghiệp vụ) bị 42501: đọc password_hash/token_version, đọc/chèn/sửa auth_session, sửa 7 cột đếm, gọi fn_auth_api_change_own_password', async () => {
    for (const sql of [
      'SELECT password_hash, token_version FROM public.employee_credential WHERE false',
      'SELECT refresh_hash FROM public.auth_session WHERE false',
      "INSERT INTO public.auth_session (employee_id, family_id, refresh_hash, csrf_hash, idle_expires_at, abs_expires_at) SELECT gen_random_uuid(), gen_random_uuid(), 'x', 'x', now(), now() WHERE false",
      'UPDATE public.auth_session SET revoked_at = revoked_at WHERE false',
      'UPDATE public.employee_credential SET failed_count = failed_count, locked_until = locked_until WHERE false',
      "SELECT public.fn_auth_api_change_own_password(gen_random_uuid(), 1, 'x', 'argon2id', '{}'::jsonb)",
      // B1.4 Remember Me: token ghi nhớ 90 ngày chỉ thuộc pool auth (V3/V4) — app không đọc/chèn/sửa/xoá.
      'SELECT token_hash FROM public.remember_device WHERE false',
      "INSERT INTO public.remember_device (employee_id, family_id, token_hash, token_version, password_auth_at, abs_expires_at) SELECT gen_random_uuid(), gen_random_uuid(), 'x', 1, now(), now() WHERE false",
      'UPDATE public.remember_device SET revoked_at = revoked_at WHERE false',
      'DELETE FROM public.remember_device WHERE false',
    ]) expect({ sql, code: await appTry(sql) }).toEqual({ sql, code: '42501' });
  });
  it('siscom_auth làm được việc xác thực: SELECT employee/credential (kể cả password_hash), INSERT/UPDATE auth_session, UPDATE 7 cột, INSERT audit_log; EXECUTE đổi mật khẩu', async () => {
    for (const sql of [
      'SELECT e.id, c.password_hash, c.token_version, c.must_change_password FROM public.employee e JOIN public.employee_credential c ON c.employee_id = e.id WHERE false',
      "INSERT INTO public.auth_session (employee_id, family_id, refresh_hash, csrf_hash, idle_expires_at, abs_expires_at) SELECT employee_id, family_id, refresh_hash, csrf_hash, idle_expires_at, abs_expires_at FROM public.auth_session WHERE false",
      'UPDATE public.auth_session SET last_used_at = last_used_at, idle_expires_at = idle_expires_at, revoked_at = revoked_at, revoke_reason = revoke_reason WHERE false',
      'UPDATE public.employee_credential SET failed_count = failed_count, window_started_at = window_started_at, locked_until = locked_until, lock_level = lock_level, last_login_at = last_login_at, password_changed_at = password_changed_at, updated_at = updated_at WHERE false',
      "INSERT INTO public.audit_log (actor_type, action, entity_type, summary) SELECT 'SYSTEM', 's1', 's1', 's1' WHERE false",
      'SELECT r.code, p.code FROM public.employee_role er JOIN public.role r ON r.id = er.role_id JOIN public.role_permission rp ON rp.role_id = r.id JOIN public.permission p ON p.id = rp.permission_id WHERE false',
      // B1.4 Remember Me: cấp / xoay vòng / thu hồi token ghi nhớ.
      'INSERT INTO public.remember_device (employee_id, family_id, token_hash, token_version, password_auth_at, abs_expires_at) SELECT employee_id, family_id, token_hash, token_version, password_auth_at, abs_expires_at FROM public.remember_device WHERE false',
      'UPDATE public.remember_device SET rotated_at = rotated_at, replaced_by = replaced_by, revoked_at = revoked_at, revoke_reason = revoke_reason, last_used_at = last_used_at WHERE false',
    ]) expect({ sql, code: await authTry(sql) }).toEqual({ sql, code: null });
    const r = await auth.$queryRaw<{ chpw: boolean }[]>`SELECT has_function_privilege(current_user, 'public.fn_auth_api_change_own_password(uuid, integer, text, text, jsonb)', 'EXECUTE') AS chpw`;
    expect(r[0].chpw).toBe(true);
  });
  it('siscom_auth bị 42501 ngoài phạm vi xác thực: SELECT/INSERT customer, INSERT employee_role, UPDATE password_hash/token_version trực tiếp, DELETE auth_session, UPDATE audit_log, DDL, fn_auth_bootstrap_close', async () => {
    for (const sql of [
      'SELECT count(*) FROM public.customer',
      "INSERT INTO public.customer (name) SELECT 'x' WHERE false",
      'INSERT INTO public.employee_role (employee_id, role_id) SELECT gen_random_uuid(), gen_random_uuid() WHERE false',
      'UPDATE public.employee_credential SET password_hash = password_hash WHERE false',
      'UPDATE public.employee_credential SET token_version = token_version WHERE false',
      'DELETE FROM public.auth_session WHERE false',
      'UPDATE public.audit_log SET summary = summary WHERE false',
      'ALTER TABLE public.auth_session DISABLE TRIGGER ALL',
      "SELECT public.fn_auth_bootstrap_close('s1-probe')",
      // B1.4 Remember Me: không sửa định danh/hạn tuyệt đối, không xoá (chỉ thu hồi bằng UPDATE).
      'UPDATE public.remember_device SET token_hash = token_hash, abs_expires_at = abs_expires_at WHERE false',
      'DELETE FROM public.remember_device WHERE false',
    ]) expect({ sql, code: await authTry(sql) }).toEqual({ sql, code: '42501' });
  });
  it('fetchDbRoleFacts thật: app => hasAuthGrants=false, canWriteBusiness=true; auth => hasAuthGrants=true, canWriteBusiness=false; assess đúng theo pool', async () => {
    const fa = await fetchDbRoleFacts(app); const fb = await fetchDbRoleFacts(auth);
    expect(fa).toMatchObject({ user: 'siscom_app', hasAuthGrants: false, canWriteBusiness: true });
    expect(fb).toMatchObject({ user: 'siscom_auth', hasAuthGrants: true, canWriteBusiness: false, isDbOwner: false, isSuperuser: false, ownsObjectsInPublic: false, isMemberOfOtherRoles: false });
    expect(assessDbRole(fa, 'production', { pool: 'app', authSeparate: true }).leastPrivilege).toBe(true);
    expect(assessDbRole(fb, 'production', { pool: 'auth', authSeparate: true }).leastPrivilege).toBe(true);
    // Cấu hình đổi chỗ hai URL: app facts đánh giá như pool auth => vi phạm; auth facts đánh giá như pool app (đã tách) => vi phạm.
    expect(assessDbRole(fa, 'production', { pool: 'auth', authSeparate: true }).leastPrivilege).toBe(false);
    expect(assessDbRole(fb, 'production', { pool: 'app', authSeparate: true }).leastPrivilege).toBe(false);
  });
});
