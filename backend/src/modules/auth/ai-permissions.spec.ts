// AI R1-2 (T15) — 6 mã quyền ai.* phải nhất quán ở Permission union / KNOWN / BIZ (DB mới) / AGENT_USE_PERMISSION (R1-5a) và trùng với
// script cấp quyền 2 người docs/AI_R1_PERMISSIONS.sql.txt (+ REMOVE) cho DB đã bootstrap. Ma trận: docs/SISCOM_AI_R1_DB_PLAN.md mục 5.1.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AI_PERMISSIONS } from '../../common/auth/actor';
import { KNOWN } from '../../common/auth/scope-merge';
import { AGENT_USE_PERMISSION } from '../ai/execution/ports';
import { BIZ, ROLE_CODE } from './bootstrap';

const MATRIX: Record<string, Record<string, string>> = {
  crm_admin: { 'ai.sales.use': 'ALL', 'ai.knowledge.use': 'ALL', 'ai.agent.manage': 'ALL', 'ai.approval.decide': 'ALL', 'ai.audit.read': 'ALL', 'ai.usage.read': 'ALL' },
  sales: { 'ai.sales.use': 'ALL', 'ai.knowledge.use': 'ALL', 'ai.approval.decide': 'OWN' },
  technician: { 'ai.knowledge.use': 'ALL' },
  accountant: { 'ai.knowledge.use': 'ALL', 'ai.usage.read': 'ALL' },
};

function bizRowsByDbRole(): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  for (const [code, m] of Object.entries(BIZ)) {
    if (!code.startsWith('ai.')) continue;
    for (const [k, scope] of Object.entries(m)) { const db = ROLE_CODE[k as keyof typeof ROLE_CODE]; (out[db] ??= {})[code] = scope as string; }
  }
  return out;
}

const docFile = (name: string) => readFileSync(join(__dirname, '..', '..', '..', 'docs', name), 'utf8');
const migration = () => readFileSync(join(__dirname, '..', '..', '..', 'prisma', 'migrations', '20261209000000_ai_foundation', 'migration.sql'), 'utf8');

function scriptRows(name: string): { rows: Record<string, Record<string, string>>; tuples: number } {
  const out: Record<string, Record<string, string>> = {};
  let tuples = 0;
  for (const m of docFile(name).matchAll(/\('(admin|crm_admin|sales|technician|accountant)',\s*'(ai\.[a-z_.]+)',\s*'(ALL|DEPARTMENT|OWN)'\)/g)) { (out[m[1]] ??= {})[m[2]] = m[3]; tuples++; }
  return { rows: out, tuples };
}
const codesOf = (name: string): string[] => {
  const m = docFile(name).match(/set_config\('r12\.codes',\s*'([^']+)'/);
  expect(m).not.toBeNull();
  return m![1].split(',');
};

describe('AI R1-2 — mã quyền ai.* nhất quán (T15)', () => {
  it('đúng 6 mã, không trùng, dạng ai.<nhóm>.<việc>', () => {
    expect(AI_PERMISSIONS).toHaveLength(6);
    expect(new Set(AI_PERMISSIONS).size).toBe(6);
    for (const p of AI_PERMISSIONS) expect(p).toMatch(/^ai\.[a-z_]+\.[a-z_]+$/);
  });
  it('quyền dùng Agent của lõi R1-5a (AGENT_USE_PERMISSION) đều là mã đã khai báo', () => {
    for (const p of Object.values(AGENT_USE_PERMISSION)) expect(AI_PERMISSIONS as readonly string[]).toContain(p);
  });
  it('KNOWN chứa đủ 6 mã (mã lạ bị bỏ qua => fail-closed nếu thiếu)', () => {
    for (const p of AI_PERMISSIONS) expect(KNOWN.has(p)).toBe(true);
  });
  it('BIZ (bootstrap DB mới) = ma trận 5.1: 12 dòng, crm_admin 6 / sales 3 / technician 1 / accountant 2; admin (sysadmin) 0', () => {
    const rows = bizRowsByDbRole();
    expect(rows).toEqual(MATRIX);
    expect(Object.values(rows).reduce((n, m) => n + Object.keys(m).length, 0)).toBe(12);
    expect(rows['admin']).toBeUndefined();
    expect(new Set(Object.keys(BIZ).filter((c) => c.startsWith('ai.')))).toEqual(new Set(AI_PERMISSIONS));
  });
  it('quản trị Agent, xem nhật ký đầy đủ chỉ Quản trị CRM; chỉ ai.approval.decide của Kinh doanh là OWN', () => {
    const rows = bizRowsByDbRole();
    for (const c of ['ai.agent.manage', 'ai.audit.read']) for (const r of ['sales', 'technician', 'accountant']) expect(rows[r][c]).toBeUndefined();
    const own = Object.entries(rows).flatMap(([r, m]) => Object.entries(m).filter(([, s]) => s === 'OWN').map(([c]) => r + ':' + c));
    expect(own).toEqual(['sales:ai.approval.decide']);
    for (const m of Object.values(rows)) for (const s of Object.values(m)) expect(s).not.toBe('DEPARTMENT');
  });
  it('script 2 người (AI_R1_PERMISSIONS.sql.txt) có đúng 12 dòng trùng BIZ, không tuple trùng, danh sách mã = 6 mã', () => {
    const { rows, tuples } = scriptRows('AI_R1_PERMISSIONS.sql.txt');
    expect(rows).toEqual(bizRowsByDbRole());
    expect(tuples).toBe(12);
    expect(new Set(codesOf('AI_R1_PERMISSIONS.sql.txt'))).toEqual(new Set(AI_PERMISSIONS));
    expect(codesOf('AI_R1_PERMISSIONS.sql.txt')).toHaveLength(6);
  });
  it('script gỡ (…_REMOVE.sql.txt) chỉ nhắm ĐÚNG 6 mã (danh sách tường minh, không LIKE chọn/xoá) và ma trận "ngoài dự kiến" trùng BIZ', () => {
    const name = 'AI_R1_PERMISSIONS_REMOVE.sql.txt';
    expect(new Set(codesOf(name))).toEqual(new Set(AI_PERMISSIONS));
    const likeLines = docFile(name).split(/\r?\n/).filter((l) => /LIKE 'ai\.%'/.test(l) && !l.trimStart().startsWith('--'));
    expect(likeLines).toHaveLength(1);
    expect(likeLines[0]).toMatch(/<> ALL \(string_to_array\(current_setting\('r12\.codes'\)/);
    const { rows, tuples } = scriptRows(name);
    expect(rows).toEqual(bizRowsByDbRole());
    expect(tuples).toBe(12);
  });
  it('migration 20261209000000_ai_foundation xếp ai.* và knowledge.* vào BIZ (SoD) và giữ nguyên các nhóm cũ', () => {
    const sql = migration();
    const re = sql.match(/WHEN p_code ~ '\^\(([a-z|]+)\)\\\.' THEN 'BIZ'/);
    expect(re).not.toBeNull();
    expect(re![1].split('|')).toEqual(['customer', 'contact', 'activity', 'interaction', 'approval', 'opportunity', 'quote', 'ai', 'knowledge']);
    const biz = new RegExp('^(' + re![1] + ')\\.');
    for (const p of AI_PERMISSIONS) expect(biz.test(p)).toBe(true);
    expect(biz.test('aix.read')).toBe(false);
    expect(docFile('AI_R1_PERMISSIONS.sql.txt')).toMatch(/fn_auth_perm_class\('ai\.sales\.use'\) <> 'BIZ'/);
    // Rollback trả đúng regex của Báo giá Q2, từ chối khi còn dòng role_permission ai.* / knowledge.* (mục 6.1 điều kiện 2),
    // và chỉ xoá mã quyền SAU phép kiểm đó.
    const rb = docFile('AI_R1_ROLLBACK.sql.txt');
    expect(rb).toMatch(/WHEN p_code ~ '\^\(customer\|contact\|activity\|interaction\|approval\|opportunity\|quote\)\\\.' THEN 'BIZ'/);
    expect(rb).toMatch(/TU CHOI \(2\): con % dong role_permission tren ma ai\.\* \/ knowledge\.\*/);
    expect(rb.indexOf("DELETE FROM public.permission WHERE code ~ '^(ai|knowledge)\\.'")).toBeGreaterThan(rb.indexOf('TU CHOI (2)'));
  });
  it('migration KHÔNG cấp quyền (GRANT/REVOKE) và KHÔNG tạo mã quyền / dòng role_permission (việc của bootstrap hoặc script 2 người)', () => {
    const sql = migration().split(/\r?\n/).filter((l) => !l.trimStart().startsWith('--')).join('\n');
    expect(sql).not.toMatch(/\bGRANT\b|\bREVOKE\b/);
    expect(sql).not.toMatch(/INSERT INTO\s+"?(public\.)?"?(permission|role_permission)\b/i);
  });
});
