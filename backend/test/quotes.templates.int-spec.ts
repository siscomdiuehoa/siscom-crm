// Báo giá Q6 — ghi loại báo giá (chỉ Quản trị CRM, QB19) và mặc định cá nhân (QB15) qua API (docs/QUOTES_DESIGN.md mục 4.1, 4.3, 5.1, 7.1,
// 8 điểm 10, 11, 12; nghiệm thu C12, B10 qua API, D6 của bảng 8.1).
import type { INestApplication } from '@nestjs/common';
import type { PrismaService } from '../src/prisma/prisma.service';
import { as, makeApp, TestApp } from './helpers/test-app';
import { assertTestConnection, caught, createTestPrisma } from './helpers/test-db';
import { ensureFixtures, Fixtures, makeCustomer, makeOpportunity, uniq } from './helpers/fixtures';
import { QUOTE_COMMON_DEFAULTS as COMMON } from '../src/modules/quotes/quote-common-defaults';

const T = '/api/v1/quotes/templates';
const MY = '/api/v1/quotes/my-defaults';
const GHOST = '00000000-0000-4000-8000-000000000001';
let prisma: PrismaService; let fx: Fixtures; let t: TestApp;
const a = (who?: string, app: INestApplication = t.app) => as(app, who);
const err = (r: { status: number; body: { error?: { code?: string } } }) => ({ s: r.status, code: r.body.error?.code });
const code = () => 'zt-' + uniq().toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 20);
const COLS = [{ key: 'dk', label: 'Đường kính', unit: 'mm' }, { key: 'dai', label: 'Chiều dài', unit: 'm' }];
// Số BỊA để kiểm (mục 28) — không phải giá thật.
const PRICING = { kind: 'DUCT_AREA', diameterKey: 'dk', lengthKey: 'dai', pi: '3.14', extraLengthM: '0.5', calcUsdPerM2: '4', exchangeRate: '20000', factor: '2', costUsdPerM2: '3', bulkCostUsdPerM2: '2.5', bulkThresholdUsd: '1000' };
const body = (extra: object = {}) => ({ code: code(), name: 'Ống gió vải ' + uniq(), title: 'BẢNG BÁO GIÁ ỐNG GIÓ VẢI', intro: 'Kính gửi', defaultTerms: 'Thanh toán 50 %', defaultValidDays: 20, defaultVat: 8, vatMode: 'QUOTE', columns: COLS, ...extra });
const newOpp = async () => { const cu = await makeCustomer(prisma, fx, { ownerId: fx.empA }); return makeOpportunity(prisma, fx, { customerId: cu.id, ownerId: fx.empA }); };

beforeAll(async () => {
  const c = createTestPrisma(); prisma = c.prisma;
  await assertTestConnection(prisma, c.name);
  fx = await ensureFixtures(prisma);
  t = await makeApp(prisma, fx);
});
afterAll(async () => { await t.app.close(); await prisma.$disconnect(); });

describe('POST /quotes/templates — thêm loại báo giá [QB17, QB19]', () => {
  it('Quản trị CRM: 201, đủ trường, version 1; xuất hiện trong danh sách đang dùng; nhật ký có mã loại; no-store', async () => {
    t.audit.entries.length = 0;
    const b = body();
    const r = await a('crmAdmin').post(T, b);
    expect(r.status).toBe(201);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.body.data).toMatchObject({ code: b.code, name: b.name, title: b.title, intro: 'Kính gửi', defaultTerms: 'Thanh toán 50 %', defaultValidDays: 20, defaultVat: 8, vatMode: 'QUOTE', columns: COLS, isActive: true, version: 1 });
    expect(((await a('salesA').get(T)).body.data.items as Array<{ code: string }>).map((x) => x.code)).toContain(b.code);
    expect(t.audit.entries.map((e) => [e.action, e.entityCode])).toEqual([['quote.template.create', b.code]]);
  });
  it('quyền: Kinh doanh / Kế toán / Kỹ thuật / không quyền => 403 (C12)', async () => {
    for (const who of ['salesA', 'acctA', 'techB', 'none']) expect({ who, ...err(await a(who).post(T, body())) }).toEqual({ who, s: 403, code: 'FORBIDDEN' });
  });
  it('B10 qua API: cột sai hình dạng / mã sai mẫu / thiếu tên, tiêu đề / số ngày, VAT, cách tính sai => 400; thiếu đơn vị cột => ""', async () => {
    const eleven = Array.from({ length: 11 }, (_, i) => ({ key: 'c' + i, label: 'Cột ' + i, unit: '' }));
    const bad: Array<[string, object]> = [
      ['11 cột', { columns: eleven }], ['key trùng', { columns: [COLS[0], COLS[0]] }], ['key sai mẫu', { columns: [{ key: '1ab', label: 'X', unit: '' }] }],
      ['key hoa', { columns: [{ key: 'Ab', label: 'X', unit: '' }] }], ['nhãn rỗng', { columns: [{ key: 'ab', label: '  ', unit: '' }] }],
      ['nhãn 41', { columns: [{ key: 'ab', label: 'x'.repeat(41), unit: '' }] }], ['đơn vị 21', { columns: [{ key: 'ab', label: 'X', unit: 'x'.repeat(21) }] }],
      ['thuộc tính lạ', { columns: [{ key: 'ab', label: 'X', unit: '', formula: '=1+1' }] }], ['mã có dấu cách', { code: 'ab cd' }], ['mã chữ hoa', { code: 'ABC' }],
      ['thiếu tên', { name: '  ' }], ['thiếu tiêu đề', { title: '' }], ['ngày 0', { defaultValidDays: 0 }], ['ngày 366', { defaultValidDays: 366 }], ['VAT 5', { defaultVat: 5 }],
      ['cách tính lạ', { vatMode: 'MIXED' }], ['gửi kèm version', { version: 3 }],
    ];
    for (const [why, extra] of bad) expect({ why, s: (await a('crmAdmin').post(T, body(extra))).status }).toEqual({ why, s: 400 });
    const r = await a('crmAdmin').post(T, body({ columns: [{ key: 'ab', label: 'X' }] }));
    expect(r.status).toBe(201);
    expect(r.body.data.columns).toEqual([{ key: 'ab', label: 'X', unit: '' }]);
  });
  it('mã trùng => 409 TEMPLATE_CODE_EXISTS', async () => {
    const b = body();
    expect((await a('crmAdmin').post(T, b)).status).toBe(201);
    expect(err(await a('crmAdmin').post(T, body({ code: b.code })))).toEqual({ s: 409, code: 'TEMPLATE_CODE_EXISTS' });
  });
});

describe('PATCH /quotes/templates/:id — sửa / ngừng dùng loại báo giá', () => {
  it('sửa tiêu đề, cột, cách tính VAT: version tăng; mã không đổi được (400); version cũ => 409; không tồn tại => 404; Kinh doanh => 403', async () => {
    const c = (await a('crmAdmin').post(T, body())).body.data;
    const r = await a('crmAdmin').patch(T + '/' + c.id, { version: 1, title: 'TIÊU ĐỀ MỚI', vatMode: 'LINE', columns: [{ key: 'model', label: 'Model', unit: '' }] });
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ title: 'TIÊU ĐỀ MỚI', vatMode: 'LINE', columns: [{ key: 'model', label: 'Model', unit: '' }], version: 2, code: c.code });
    expect((await a('crmAdmin').patch(T + '/' + c.id, { version: 2, code: 'khac' })).status).toBe(400);
    expect(err(await a('crmAdmin').patch(T + '/' + c.id, { version: 1, name: 'X' }))).toEqual({ s: 409, code: 'VERSION_CONFLICT' });
    expect(err(await a('crmAdmin').patch(T + '/' + GHOST, { version: 1, name: 'X' }))).toEqual({ s: 404, code: 'QUOTE_TEMPLATE_NOT_FOUND' });
    expect(err(await a('salesA').patch(T + '/' + c.id, { version: 2, name: 'X' }))).toEqual({ s: 403, code: 'FORBIDDEN' });
  });
  it('gửi lại đúng giá trị cũ => không tăng version, không ghi nhật ký', async () => {
    const c = (await a('crmAdmin').post(T, body())).body.data;
    t.audit.entries.length = 0;
    const r = await a('crmAdmin').patch(T + '/' + c.id, { version: 1, name: c.name, columns: c.columns });
    expect(r.status).toBe(200);
    expect(r.body.data.version).toBe(1);
    expect(t.audit.entries).toEqual([]);
  });
  it('ngừng dùng: biến mất khỏi danh sách đang dùng, không lập báo giá mới được (422); bật lại được', async () => {
    const c = (await a('crmAdmin').post(T, body())).body.data;
    expect((await a('crmAdmin').patch(T + '/' + c.id, { version: 1, isActive: false })).status).toBe(200);
    expect(((await a('salesA').get(T)).body.data.items as Array<{ id: string }>).map((x) => x.id)).not.toContain(c.id);
    const o = await newOpp();
    expect(err(await a('salesA').post('/api/v1/opportunities/' + o.id + '/quotes', { templateId: c.id, itemName: 'X' }))).toEqual({ s: 422, code: 'TEMPLATE_INACTIVE' });
    expect((await a('crmAdmin').patch(T + '/' + c.id, { version: 2, isActive: true })).body.data).toMatchObject({ isActive: true, version: 3 });
  });
  it('sửa loại báo giá KHÔNG đổi báo giá đã lập (mục 4.3): bản nháp giữ tiêu đề và cột lúc tạo', async () => {
    const c = (await a('crmAdmin').post(T, body())).body.data;
    const o = await newOpp();
    const q = (await a('salesA').post('/api/v1/opportunities/' + o.id + '/quotes', { templateId: c.id, itemName: 'Giữ bản chép' })).body.data;
    expect((await a('crmAdmin').patch(T + '/' + c.id, { version: 1, title: 'ĐÃ ĐỔI', columns: [] })).status).toBe(200);
    const v = (await a('salesA').get('/api/v1/quotes/' + q.id)).body.data.versions[0];
    expect({ title: v.title, columns: v.columns }).toEqual({ title: 'BẢNG BÁO GIÁ ỐNG GIÓ VẢI', columns: COLS });
  });
  it('D6: Quản trị sửa loại báo giá đúng lúc Kinh doanh lập báo giá từ loại đó => bản chép là trọn bản cũ HOẶC trọn bản mới, không lai', async () => {
    for (let i = 0; i < 8; i++) {
      const c = (await a('crmAdmin').post(T, body())).body.data;
      const o = await newOpp();
      const newCols = [{ key: 'moi', label: 'Cột mới', unit: '' }];
      const [rq, rt] = await Promise.all([
        a('salesA').post('/api/v1/opportunities/' + o.id + '/quotes', { templateId: c.id, itemName: 'Đua ' + i }),
        a('crmAdmin').patch(T + '/' + c.id, { version: 1, title: 'TIÊU ĐỀ MỚI ' + i, columns: newCols }),
      ]);
      expect([rq.status, rt.status]).toEqual([201, 200]);
      const v = rq.body.data.versions[0];
      const norm = (title: string, cols: Array<{ key: string; label: string; unit: string }>) => JSON.stringify([title, cols.map((c) => [c.key, c.label, c.unit])]);
      expect([norm('BẢNG BÁO GIÁ ỐNG GIÓ VẢI', COLS), norm('TIÊU ĐỀ MỚI ' + i, newCols)]).toContain(norm(v.title, v.columns));
    }
  });
  it('không cho ngừng dùng loại báo giá CUỐI CÙNG đang dùng => 422 TEMPLATE_LAST_ACTIVE', async () => {
    const keep = (await a('crmAdmin').post(T, body())).body.data;
    const others = await prisma.quoteTemplate.findMany({ where: { isActive: true, id: { not: keep.id } }, select: { id: true } });
    // Tắt tạm mọi loại khác bằng SQL (dữ liệu thử), chỉ còn `keep`. Quy tắc này là toàn cục nên ca kiểm dựa vào việc bộ tích hợp chạy TUẦN TỰ
    // (npm run test:e2e:customers = jest --runInBand, như CI); chạy song song nhiều file cùng lúc có thể làm bài đọc loại báo giá thấy danh sách tạm rỗng.
    await prisma.quoteTemplate.updateMany({ where: { id: { in: others.map((x) => x.id) } }, data: { isActive: false } });
    try {
      expect(err(await a('crmAdmin').patch(T + '/' + keep.id, { version: 1, isActive: false }))).toEqual({ s: 422, code: 'TEMPLATE_LAST_ACTIVE' });
    } finally {
      await prisma.quoteTemplate.updateMany({ where: { id: { in: others.map((x) => x.id) } }, data: { isActive: true } });
    }
  });
});

describe('Cấu hình tính giá của loại báo giá (mục 28) — máy chủ chỉ lưu và kiểm, không tính giá', () => {
  const fieldsOf = (r: { body: { error?: { details?: Array<{ field: string }> } } }) => (r.body.error?.details ?? []).map((d) => d.field).sort();
  it('thêm kèm pricing: 201, trả đúng 11 trường; không gửi / null => pricing null; có trong GET danh sách; nhật ký không ghi giá trị', async () => {
    t.audit.entries.length = 0;
    const b = body({ pricing: PRICING });
    const r = await a('crmAdmin').post(T, b);
    expect(r.status).toBe(201);
    expect(r.body.data.pricing).toEqual(PRICING);
    expect(Object.keys(r.body.data.pricing)).toEqual(['kind', 'diameterKey', 'lengthKey', 'pi', 'extraLengthM', 'calcUsdPerM2', 'exchangeRate', 'factor', 'costUsdPerM2', 'bulkCostUsdPerM2', 'bulkThresholdUsd']);
    const listed = ((await a('salesA').get(T)).body.data.items as Array<{ code: string; pricing: unknown }>).find((x) => x.code === b.code)!;
    expect(listed.pricing).toEqual(PRICING);
    expect(t.audit.entries.map((e) => e.action)).toEqual(['quote.template.create']);
    expect(JSON.stringify(t.audit.entries)).not.toMatch(/20000|3\.14|DUCT_AREA/);
    expect((await a('crmAdmin').post(T, body())).body.data.pricing).toBeNull();
    expect((await a('crmAdmin').post(T, body({ pricing: null }))).body.data.pricing).toBeNull();
  });
  it('hình dạng sai => 400 VALIDATION_FAILED, lỗi theo trường pricing.*, không lặp lại giá trị', async () => {
    const { factor: _f, ...noFactor } = PRICING;
    const bad: Array<[string, unknown, string[]]> = [
      ['khoá lạ', { ...PRICING, formula: '=1+1' }, ['pricing']],
      ['số sai dạng (5 chữ số thập phân)', { ...PRICING, factor: '2.00005' }, ['pricing.factor']],
      ['số JSON', { ...PRICING, exchangeRate: 20000 }, ['pricing.exchangeRate']],
      ['số âm', { ...PRICING, costUsdPerM2: '-3' }, ['pricing.costUsdPerM2']],
      ['bằng 0', { ...PRICING, calcUsdPerM2: '0' }, ['pricing.calcUsdPerM2']],
      ['khoá cột không thuộc cột', { ...PRICING, diameterKey: 'khac' }, ['pricing.diameterKey']],
      ['hai khoá cột trùng nhau', { ...PRICING, lengthKey: 'dk' }, ['pricing.lengthKey']],
      ['thiếu trường', noFactor, ['pricing.factor']],
      ['kind lạ', { ...PRICING, kind: 'FLAT' }, ['pricing.kind']],
    ];
    for (const [why, pricing, fields] of bad) {
      const r = await a('crmAdmin').post(T, body({ pricing }));
      expect({ why, ...err(r), fields: fieldsOf(r) }).toEqual({ why, s: 400, code: 'VALIDATION_FAILED', fields });
      expect(JSON.stringify(r.body)).not.toMatch(/2\.00005|formula/);
    }
    for (const pricing of [[], 'x', 5]) expect((await a('crmAdmin').post(T, body({ pricing }))).status).toBe(400);
    // loại không có cột riêng thì không có cột nào để trỏ tới
    expect(fieldsOf(await a('crmAdmin').post(T, body({ columns: [], pricing: PRICING })))).toEqual(['pricing.diameterKey', 'pricing.lengthKey']);
  });
  it('sửa: đặt pricing, đổi một số, gửi lại y hệt (không tăng version), null => bỏ; nhật ký chỉ ghi "(đã thay đổi)"; Kinh doanh => 403', async () => {
    const c = (await a('crmAdmin').post(T, body())).body.data;
    t.audit.entries.length = 0;
    const set = await a('crmAdmin').patch(T + '/' + c.id, { version: 1, pricing: PRICING });
    expect(set.status).toBe(200);
    expect(set.body.data).toMatchObject({ version: 2, pricing: PRICING });
    expect(t.audit.entries.map((e) => [e.action, e.changes])).toEqual([['quote.template.update', { pricing: '(đã thay đổi)' }]]);
    const again = await a('crmAdmin').patch(T + '/' + c.id, { version: 2, pricing: Object.fromEntries(Object.entries(PRICING).reverse()) });
    expect(again.body.data).toMatchObject({ version: 2, pricing: PRICING });
    const keep = await a('crmAdmin').patch(T + '/' + c.id, { version: 2, name: 'Tên mới ' + uniq() });
    expect(keep.body.data).toMatchObject({ version: 3, pricing: PRICING });
    const upd = await a('crmAdmin').patch(T + '/' + c.id, { version: 3, pricing: { ...PRICING, factor: '2.5' } });
    expect(upd.body.data).toMatchObject({ version: 4, pricing: { ...PRICING, factor: '2.5' } });
    expect(err(await a('salesA').patch(T + '/' + c.id, { version: 4, pricing: null }))).toEqual({ s: 403, code: 'FORBIDDEN' });
    expect(err(await a('crmAdmin').patch(T + '/' + c.id, { version: 4, pricing: { ...PRICING, pi: 'ba' } }))).toEqual({ s: 400, code: 'VALIDATION_FAILED' });
    const cleared = await a('crmAdmin').patch(T + '/' + c.id, { version: 4, pricing: null });
    expect(cleared.body.data).toMatchObject({ version: 5, pricing: null });
    expect((await prisma.quoteTemplate.findUniqueOrThrow({ where: { id: c.id }, select: { pricing: true } })).pricing).toBeNull();
    expect(JSON.stringify(t.audit.entries)).not.toMatch(/20000|3\.14|"2\.5"/);
  });
  it('đổi cột làm mất cột mà pricing đang dùng => 400, không đổi gì; đổi cột kèm bỏ pricing hoặc kèm pricing hợp cột mới thì được', async () => {
    const c = (await a('crmAdmin').post(T, body({ pricing: PRICING }))).body.data;
    const r = await a('crmAdmin').patch(T + '/' + c.id, { version: 1, columns: [COLS[0]] });
    expect({ ...err(r), fields: fieldsOf(r) }).toEqual({ s: 400, code: 'VALIDATION_FAILED', fields: ['pricing.lengthKey'] });
    expect((await prisma.quoteTemplate.findUniqueOrThrow({ where: { id: c.id }, select: { version: true } })).version).toBe(1);
    const moved = await a('crmAdmin').patch(T + '/' + c.id, { version: 1, columns: [{ key: 'd', label: 'D', unit: 'mm' }, { key: 'l', label: 'L', unit: 'm' }], pricing: { ...PRICING, diameterKey: 'd', lengthKey: 'l' } });
    expect(moved.body.data).toMatchObject({ version: 2, pricing: { diameterKey: 'd', lengthKey: 'l' } });
    const dropped = await a('crmAdmin').patch(T + '/' + c.id, { version: 2, columns: [], pricing: null });
    expect(dropped.body.data).toMatchObject({ version: 3, columns: [], pricing: null });
  });
  it('DB (CHECK ck_qt_pricing) chặn cấu hình sai ghi thẳng bằng SQL', async () => {
    const c = (await a('crmAdmin').post(T, body({ pricing: PRICING }))).body.data;
    for (const bad of [{ ...PRICING, extra: '1' }, { ...PRICING, factor: '0' }, { ...PRICING, lengthKey: 'khac' }, { ...PRICING, pi: 3.14 }, ['x']]) {
      const e = await caught(prisma.$executeRaw`UPDATE quote_template SET pricing = ${JSON.stringify(bad)}::jsonb WHERE id = ${c.id}::uuid`);
      expect(String((e as { message?: string }).message)).toMatch(/ck_qt_pricing|23514/);
    }
    expect((await a('crmAdmin').get(T + '?all=1')).body.data.items.find((x: { id: string }) => x.id === c.id).pricing).toEqual(PRICING);
  });
});

describe('Hàng mặc định của loại báo giá (mục 32) — máy chủ chỉ lưu và trả lại, không dùng khi lập báo giá', () => {
  const fieldsOf = (r: { body: { error?: { details?: Array<{ field: string }> } } }) => (r.body.error?.details ?? []).map((d) => d.field).sort();
  // Chữ và số BỊA để kiểm — không phải hàng hoá hay giá thật.
  const LINE = { description: 'Phụ kiện mẫu', unit: 'bộ', unitPriceVnd: '12345', vatPercent: 8, quantityFactor: '3.5', quantity: null };
  const BLANK = { description: 'Vận chuyển mẫu', unit: 'Lô', unitPriceVnd: null, vatPercent: null, quantityFactor: null, quantity: '1' };
  const STARTER = { rows: 15, lines: [LINE, BLANK] };
  it('thêm kèm starter: 201, trả đúng { rows, lines } và 6 trường mỗi hàng (đã bỏ khoảng trắng); không gửi / null => starter null; ai đọc được loại cũng thấy; nhật ký không ghi nội dung', async () => {
    t.audit.entries.length = 0;
    const b = body({ starter: { lines: [{ ...LINE, description: '  Phụ kiện mẫu ', unit: ' bộ ' }, BLANK], rows: 15 } });
    const r = await a('crmAdmin').post(T, b);
    expect(r.status).toBe(201);
    expect(r.body.data.starter).toEqual(STARTER);
    expect(Object.keys(r.body.data.starter)).toEqual(['rows', 'lines']);
    expect(Object.keys(r.body.data.starter.lines[0])).toEqual(['description', 'unit', 'unitPriceVnd', 'vatPercent', 'quantityFactor', 'quantity']);
    const listed = ((await a('salesA').get(T)).body.data.items as Array<{ code: string; starter: unknown }>).find((x) => x.code === b.code)!;
    expect(listed.starter).toEqual(STARTER);
    expect(t.audit.entries.map((e) => [e.action, e.changes])).toEqual([['quote.template.create', { vatMode: 'QUOTE', columnCount: 2, isActive: true, hasPricing: false, hasStarter: true }]]);
    expect(JSON.stringify(t.audit.entries)).not.toMatch(/12345|Phụ kiện mẫu|3\.5/);
    const none = await a('crmAdmin').post(T, body());
    expect(none.body.data.starter).toBeNull();
    expect(((await a('salesA').get(T)).body.data.items as Array<{ id: string; starter: unknown }>).find((x) => x.id === none.body.data.id)!.starter).toBeNull();
    expect((await a('crmAdmin').post(T, body({ starter: null }))).body.data.starter).toBeNull();
  });
  it('hình dạng sai => 400 VALIDATION_FAILED, lỗi theo trường starter.*, không lặp lại giá trị', async () => {
    const { unit: _u, ...noUnit } = LINE;
    const bad: Array<[string, unknown, string[]]> = [
      ['khoá lạ', { ...STARTER, formula: '=1+1' }, ['starter']],
      ['thiếu lines', { rows: 15 }, ['starter.lines']],
      ['rows 0', { ...STARTER, rows: 0 }, ['starter.rows']],
      ['rows 51', { ...STARTER, rows: 51 }, ['starter.rows']],
      ['rows chuỗi', { ...STARTER, rows: '15' }, ['starter.rows']],
      ['rows nhỏ hơn số hàng điền sẵn', { ...STARTER, rows: 1 }, ['starter.rows']],
      ['lines rỗng', { rows: 15, lines: [] }, ['starter.lines']],
      ['11 hàng điền sẵn', { rows: 50, lines: Array.from({ length: 11 }, () => LINE) }, ['starter.lines']],
      ['hàng có khoá lạ', { rows: 15, lines: [{ ...LINE, formula: '=1+1' }] }, ['starter.lines[0]']],
      ['hàng thiếu trường', { rows: 15, lines: [LINE, noUnit] }, ['starter.lines[1].unit']],
      ['nội dung rỗng', { rows: 15, lines: [{ ...LINE, description: '   ' }] }, ['starter.lines[0].description']],
      ['nội dung 501 ký tự', { rows: 15, lines: [{ ...LINE, description: 'x'.repeat(501) }] }, ['starter.lines[0].description']],
      ['đơn vị 21 ký tự', { rows: 15, lines: [{ ...LINE, unit: 'y'.repeat(21) }] }, ['starter.lines[0].unit']],
      ['đơn giá là số JSON', { rows: 15, lines: [{ ...LINE, unitPriceVnd: 12345 }] }, ['starter.lines[0].unitPriceVnd']],
      ['đơn giá có dấu chấm', { rows: 15, lines: [{ ...LINE, unitPriceVnd: '77777.5' }] }, ['starter.lines[0].unitPriceVnd']],
      ['VAT 5', { rows: 15, lines: [{ ...LINE, vatPercent: 5 }] }, ['starter.lines[0].vatPercent']],
      ['hệ số số lượng là số JSON', { rows: 15, lines: [{ ...LINE, quantityFactor: 3.5 }] }, ['starter.lines[0].quantityFactor']],
      ['hệ số số lượng 5 chữ số thập phân', { rows: 15, lines: [{ ...LINE, quantityFactor: '7.77777' }] }, ['starter.lines[0].quantityFactor']],
      ['hệ số số lượng bằng 0', { rows: 15, lines: [{ ...LINE, quantityFactor: '0' }] }, ['starter.lines[0].quantityFactor']],
    ];
    for (const [why, starter, fields] of bad) {
      const r = await a('crmAdmin').post(T, body({ starter }));
      expect({ why, ...err(r), fields: fieldsOf(r) }).toEqual({ why, s: 400, code: 'VALIDATION_FAILED', fields });
      expect(JSON.stringify(r.body)).not.toMatch(/formula|77777/);
    }
    for (const starter of [[], 'x', 5]) expect(err(await a('crmAdmin').post(T, body({ starter })))).toEqual({ s: 400, code: 'VALIDATION_FAILED' });
  });
  it('sửa: đặt starter, gửi lại y hệt (không tăng version), không gửi => giữ, đổi, null => bỏ; nhật ký chỉ ghi "(đã thay đổi)"; không phải Quản trị => 403', async () => {
    const c = (await a('crmAdmin').post(T, body())).body.data;
    t.audit.entries.length = 0;
    const set = await a('crmAdmin').patch(T + '/' + c.id, { version: 1, starter: STARTER });
    expect(set.status).toBe(200);
    expect(set.body.data).toMatchObject({ version: 2, starter: STARTER });
    expect(t.audit.entries.map((e) => [e.action, e.changes])).toEqual([['quote.template.update', { starter: '(đã thay đổi)' }]]);
    const again = await a('crmAdmin').patch(T + '/' + c.id, { version: 2, starter: { lines: STARTER.lines.map((l) => Object.fromEntries(Object.entries(l).reverse())), rows: 15 } });
    expect(again.body.data).toMatchObject({ version: 2, starter: STARTER });
    const keep = await a('crmAdmin').patch(T + '/' + c.id, { version: 2, name: 'Tên mới ' + uniq() });
    expect(keep.body.data).toMatchObject({ version: 3, starter: STARTER });
    const next = { rows: 20, lines: [BLANK, { ...LINE, quantityFactor: '1.25' }] };
    const upd = await a('crmAdmin').patch(T + '/' + c.id, { version: 3, starter: next });
    expect(upd.body.data).toMatchObject({ version: 4, starter: next });
    for (const who of ['salesA', 'acctA', 'techB', 'none']) expect({ who, ...err(await a(who).patch(T + '/' + c.id, { version: 4, starter: null })) }).toEqual({ who, s: 403, code: 'FORBIDDEN' });
    expect(err(await a('salesA').post(T, body({ starter: STARTER })))).toEqual({ s: 403, code: 'FORBIDDEN' });
    expect(err(await a('crmAdmin').patch(T + '/' + c.id, { version: 4, starter: { ...next, rows: 1 } }))).toEqual({ s: 400, code: 'VALIDATION_FAILED' });
    expect((await a('crmAdmin').get(T + '?all=1')).body.data.items.find((x: { id: string }) => x.id === c.id)).toMatchObject({ version: 4, starter: next });
    const cleared = await a('crmAdmin').patch(T + '/' + c.id, { version: 4, starter: null });
    expect(cleared.body.data).toMatchObject({ version: 5, starter: null });
    expect((await prisma.quoteTemplate.findUniqueOrThrow({ where: { id: c.id }, select: { starter: true } })).starter).toBeNull();
    expect((await a('crmAdmin').patch(T + '/' + c.id, { version: 5, starter: null })).body.data).toMatchObject({ version: 5, starter: null });
  });
  it('starter không phụ thuộc cột riêng và pricing: đổi cột / bỏ pricing vẫn giữ nguyên starter', async () => {
    const c = (await a('crmAdmin').post(T, body({ pricing: PRICING, starter: STARTER }))).body.data;
    expect(c).toMatchObject({ pricing: PRICING, starter: STARTER });
    const r = await a('crmAdmin').patch(T + '/' + c.id, { version: 1, columns: [], pricing: null });
    expect(r.body.data).toMatchObject({ version: 2, columns: [], pricing: null, starter: STARTER });
  });
  it('DB (CHECK ck_qt_starter) chặn cấu hình sai ghi thẳng bằng SQL', async () => {
    const c = (await a('crmAdmin').post(T, body({ starter: STARTER }))).body.data;
    for (const bad of [{ ...STARTER, extra: 1 }, { ...STARTER, rows: 1 }, { rows: 15, lines: [] }, { rows: 15, lines: [{ ...LINE, unitPriceVnd: 12345 }] }, { rows: 15, lines: [{ ...LINE, quantityFactor: '0' }] }, ['x']]) {
      const e = await caught(prisma.$executeRaw`UPDATE quote_template SET starter = ${JSON.stringify(bad)}::jsonb WHERE id = ${c.id}::uuid`);
      expect(String((e as { message?: string }).message)).toMatch(/ck_qt_starter|23514/);
    }
    expect((await a('crmAdmin').get(T + '?all=1')).body.data.items.find((x: { id: string }) => x.id === c.id).starter).toEqual(STARTER);
  });
});

// Mục 37 (Owner 15/12/2026): tên cột cố định theo loại báo giá; phiên bản giữ bản chép lúc lập / tạo bản mới.
describe('Tên cột cố định của loại báo giá (mục 36)', () => {
  const LABELS = { tt: 'STT', description: 'Chi tiết', quantity: 'Số lượng' };
  it('thêm kèm fixedLabels: 201, trả đúng tên đã đổi (gộp khoảng trắng, bỏ ô rỗng); không gửi => {}', async () => {
    const r = await a('crmAdmin').post(T, body({ fixedLabels: { ...LABELS, description: '  Chi   tiết ', unit: '', note: null } }));
    expect(r.status).toBe(201);
    expect(r.body.data.fixedLabels).toEqual(LABELS);
    expect((await a('crmAdmin').post(T, body())).body.data.fixedLabels).toEqual({});
  });
  it('khoá lạ / không phải chữ / quá 40 ký tự / không phải đối tượng => 400, không ghi gì', async () => {
    for (const bad of [{ cost: 'x' }, { tt: 5 }, { amount: 'ư'.repeat(41) }, ['STT'], 'STT']) {
      const r = await a('crmAdmin').post(T, body({ fixedLabels: bad }));
      expect(err(r)).toEqual({ s: 400, code: 'VALIDATION_FAILED' });
    }
  });
  it('sửa: đặt tên, gửi lại y hệt (không tăng version), không gửi => giữ, null => về mặc định; nhật ký chỉ ghi "(đã thay đổi)"', async () => {
    const c = (await a('crmAdmin').post(T, body())).body.data;
    t.audit.entries.length = 0;
    const r1 = await a('crmAdmin').patch(T + '/' + c.id, { version: 1, fixedLabels: LABELS });
    expect({ v: r1.body.data.version, l: r1.body.data.fixedLabels }).toEqual({ v: 2, l: LABELS });
    expect((await a('crmAdmin').patch(T + '/' + c.id, { version: 2, fixedLabels: { quantity: 'Số lượng', tt: 'STT', description: 'Chi tiết' } })).body.data.version).toBe(2);
    expect((await a('crmAdmin').patch(T + '/' + c.id, { version: 2, title: 'ĐỔI TIÊU ĐỀ' })).body.data.fixedLabels).toEqual(LABELS);
    expect(t.audit.entries.map((e) => [e.action, e.changes])).toEqual([['quote.template.update', { fixedLabels: '(đã thay đổi)' }], ['quote.template.update', { title: '(đã thay đổi)' }]]);
    const r4 = await a('crmAdmin').patch(T + '/' + c.id, { version: 3, fixedLabels: null });
    expect({ v: r4.body.data.version, l: r4.body.data.fixedLabels }).toEqual({ v: 4, l: {} });
    expect(err(await a('salesA').patch(T + '/' + c.id, { version: 4, fixedLabels: LABELS }))).toEqual({ s: 403, code: 'FORBIDDEN' });
  });
  it('báo giá đã lập giữ tên lúc lập; phiên bản MỚI lấy tên đang dùng của loại', async () => {
    const c = (await a('crmAdmin').post(T, body({ fixedLabels: LABELS }))).body.data;
    const o = await newOpp();
    const q = (await a('salesA').post('/api/v1/opportunities/' + o.id + '/quotes', { templateId: c.id, itemName: 'Giữ tên cột' })).body.data;
    expect((await a('crmAdmin').patch(T + '/' + c.id, { version: 1, fixedLabels: { tt: 'Số TT' } })).status).toBe(200);
    expect((await a('salesA').get('/api/v1/quotes/' + q.id)).body.data.versions[0].fixedLabels).toEqual(LABELS);
    const h1 = (await a('salesA').get('/api/v1/quotes/' + q.id)).body.data;
    const saved = await a('salesA').put('/api/v1/quotes/' + q.id + '/versions/1', { version: h1.version, vatPercent: 8, lines: [{ kind: 'ITEM', description: 'Hàng thử', unit: 'cái', quantity: '1', unitPriceVnd: '1000' }] });
    expect(saved.status).toBe(200);
    const v1 = await prisma.quoteVersion.findFirstOrThrow({ where: { quoteId: q.id, versionNo: 1 }, select: { id: true, createdById: true } });
    const today = new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00.000Z');
    await prisma.quoteVersion.update({ where: { id: v1.id }, data: { status: 'SENT', quoteDate: today, validUntil: today, sentById: v1.createdById, sentAt: new Date() } });
    const head = (await a('salesA').get('/api/v1/quotes/' + q.id)).body.data;
    expect((await a('salesA').post('/api/v1/quotes/' + q.id + '/versions', { version: head.version })).status).toBe(201);
    const vs = (await a('salesA').get('/api/v1/quotes/' + q.id)).body.data.versions;
    expect(vs.map((v: { fixedLabels: unknown }) => v.fixedLabels)).toEqual([LABELS, { tt: 'Số TT' }]);
  });
  it('DB (CHECK ck_qt_fixed_labels / ck_qv_fixed_labels) chặn tên sai ghi thẳng bằng SQL', async () => {
    const c = (await a('crmAdmin').post(T, body({ fixedLabels: LABELS }))).body.data;
    const bads = [{ cost: 'x' }, { tt: '' }, { tt: ' STT' }, { tt: 'STT ' }, { tt: 'a\nb' }, { tt: 5 }, { tt: 'ư'.repeat(41) }, ['x'], 'x'];
    for (const bad of bads) {
      const e = await caught(prisma.$executeRaw`UPDATE quote_template SET fixed_labels = ${JSON.stringify(bad)}::jsonb WHERE id = ${c.id}::uuid`);
      expect(String((e as { message?: string }).message)).toMatch(/ck_qt_fixed_labels|23514/);
    }
    const o = await newOpp();
    const q = (await a('salesA').post('/api/v1/opportunities/' + o.id + '/quotes', { templateId: c.id, itemName: 'CHECK phiên bản' })).body.data;
    for (const bad of [{ cost: 'x' }, { tt: '' }, ['x']]) {
      const e = await caught(prisma.$executeRaw`UPDATE quote_version SET fixed_labels = ${JSON.stringify(bad)}::jsonb WHERE quote_id = ${q.id}::uuid`);
      expect(String((e as { message?: string }).message)).toMatch(/ck_qv_fixed_labels|23514/);
    }
    expect(await prisma.$executeRaw`UPDATE quote_template SET fixed_labels = ${JSON.stringify({ amount: 'ư'.repeat(40) })}::jsonb WHERE id = ${c.id}::uuid`).toBe(1);
    expect((await a('crmAdmin').get(T + '?all=1')).body.data.items.find((x: { id: string }) => x.id === c.id).fixedLabels).toEqual({ amount: 'ư'.repeat(40) });
  });
});

describe('PUT /quotes/my-defaults — mặc định cá nhân [QB15] (C12)', () => {
  it('lưu của CHÍNH MÌNH (không có tham số nhân viên); đọc lại đúng; người khác không thấy; lưu lại thay toàn bộ', async () => {
    const r = await a('salesA').put(MY, { quoterTitle: 'Trưởng nhóm', quoterPhone: '0903000111', quoterEmail: 'a@vidu.vn', paymentInfo: 'TK 0001 - Ngân hàng thử' });
    expect(r.status).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.body.data).toMatchObject({ saved: true, quoterTitle: 'Trưởng nhóm', quoterPhone: '0903000111', quoterEmail: 'a@vidu.vn', paymentInfo: 'TK 0001 - Ngân hàng thử' });
    expect((await a('salesA').get(MY)).body.data).toMatchObject({ saved: true, quoterTitle: 'Trưởng nhóm' });
    expect(JSON.stringify((await a('salesB').get(MY)).body.data)).not.toMatch(/Ngân hàng thử|Trưởng nhóm/);
    const again = await a('salesA').put(MY, { paymentInfo: 'TK mới' });
    expect(again.body.data).toMatchObject({ quoterTitle: null, quoterPhone: null, quoterEmail: null, paymentInfo: 'TK mới' });
  });
  it('gửi kèm employeeId => 400; email sai => 400; quá dài => 400; Kế toán / Kỹ thuật => 403', async () => {
    expect((await a('salesA').put(MY, { employeeId: fx.empB, paymentInfo: 'x' })).status).toBe(400);
    expect((await a('salesA').put(MY, { quoterEmail: 'khong-phai-email' })).status).toBe(400);
    expect((await a('salesA').put(MY, { paymentInfo: 'x'.repeat(2001) })).status).toBe(400);
    for (const who of ['acctA', 'techB']) expect({ who, ...err(await a(who).put(MY, { paymentInfo: 'x' })) }).toEqual({ who, s: 403, code: 'FORBIDDEN' });
  });
  it('mặc định mới được dùng để điền sẵn báo giá mới (chức vụ; thông tin tài khoản thì LUÔN là mặc định chung — mục 37); báo giá đã lập không đổi', async () => {
    await a('salesA').put(MY, { quoterTitle: 'Chức vụ điền sẵn', paymentInfo: 'TK điền sẵn' });
    const tp = (await a('crmAdmin').post(T, body())).body.data;
    const o = await newOpp();
    const q = (await a('salesA').post('/api/v1/opportunities/' + o.id + '/quotes', { templateId: tp.id, itemName: 'Điền sẵn' })).body.data;
    expect(q.versions[0]).toMatchObject({ quoter: { title: 'Chức vụ điền sẵn' }, paymentInfo: COMMON.paymentInfo });
    await a('salesA').put(MY, { quoterTitle: 'Đổi sau', paymentInfo: 'TK sau' });
    expect((await a('salesA').get('/api/v1/quotes/' + q.id)).body.data.versions[0]).toMatchObject({ quoter: { title: 'Chức vụ điền sẵn' }, paymentInfo: COMMON.paymentInfo });
  });
});

describe('GET | PUT /quotes/my-template-defaults/:templateId — mặc định theo loại báo giá của từng người (mục 29)', () => {
  const MT = '/api/v1/quotes/my-template-defaults/';
  const EMPTY = { saved: false, intro: '', terms: '', paymentInfo: '', note: '', updatedAt: null };
  const newTpl = async (extra: object = {}) => (await a('crmAdmin').post(T, body(extra))).body.data as { id: string; code: string };
  const quoteOf = async (who: string, templateId: string) => {
    const cu = await makeCustomer(prisma, fx, { ownerId: who === 'salesB' ? fx.empB : fx.empA });
    const o = await makeOpportunity(prisma, fx, { customerId: cu.id, ownerId: who === 'salesB' ? fx.empB : fx.empA });
    const r = await a(who).post('/api/v1/opportunities/' + o.id + '/quotes', { templateId, itemName: 'Mặc định theo loại ' + uniq() });
    expect(r.status).toBe(201);
    return { o, q: r.body.data as { id: string; versions: Array<{ intro: string; terms: string; paymentInfo: string; note: string | null }> } };
  };

  it('GET khi chưa lưu: 200, saved false, bốn chuỗi rỗng, updatedAt null; danh sách khoá cố định; no-store', async () => {
    const tp = await newTpl();
    const r = await a('salesA').get(MT + tp.id);
    expect(r.status).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.body.data).toEqual({ ...EMPTY, templateId: tp.id });
    expect(Object.keys(r.body.data).sort()).toEqual(['intro', 'note', 'paymentInfo', 'saved', 'templateId', 'terms', 'updatedAt']);
  });
  it('PUT rồi GET: lưu của CHÍNH MÌNH cho đúng loại đó, saved true; PUT lại thay toàn bộ (ô không gửi => rỗng); nhật ký không ghi nội dung', async () => {
    const tp = await newTpl();
    t.audit.entries.length = 0;
    const r = await a('salesA').put(MT + tp.id, { intro: 'Kính gửi Quý khách (thử)', terms: 'Điều khoản riêng thử', paymentInfo: 'TK loại thử 0002', note: '  Ghi chú nội bộ thử  ' });
    expect(r.status).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.body.data).toMatchObject({ saved: true, templateId: tp.id, intro: 'Kính gửi Quý khách (thử)', terms: 'Điều khoản riêng thử', paymentInfo: 'TK loại thử 0002', note: 'Ghi chú nội bộ thử' });
    expect(typeof r.body.data.updatedAt).toBe('string');
    expect(Object.keys(r.body.data).sort()).toEqual(['intro', 'note', 'paymentInfo', 'saved', 'templateId', 'terms', 'updatedAt']);
    expect((await a('salesA').get(MT + tp.id)).body.data).toEqual(r.body.data);
    expect(t.audit.entries.map((e) => [e.action, e.entityType, e.entityId])).toEqual([['quote.my_template_defaults.update', 'employee', fx.empA]]);
    expect(t.audit.entries[0]!.changes).toEqual({ templateId: tp.id, intro: '(đã ghi)', terms: '(đã ghi)', paymentInfo: '(đã ghi)', note: '(đã ghi)' });
    expect(JSON.stringify(t.audit.entries)).not.toMatch(/Quý khách|Điều khoản riêng|0002|nội bộ thử/);
    const again = await a('salesA').put(MT + tp.id, { terms: 'Chỉ còn điều khoản' });
    expect(again.body.data).toMatchObject({ saved: true, intro: '', terms: 'Chỉ còn điều khoản', paymentInfo: '', note: '' });
    expect(await prisma.quoteUserTemplateDefault.count({ where: { employeeId: fx.empA, templateId: tp.id } })).toBe(1);
    const empty = await a('salesA').put(MT + tp.id, {});
    expect(empty.body.data).toMatchObject({ saved: true, intro: '', terms: '', paymentInfo: '', note: '' });
  });
  it('người khác không thấy (kể cả cố gửi employeeId); loại báo giá khác không nhận', async () => {
    const tp = await newTpl();
    const other = await newTpl();
    expect((await a('salesA').put(MT + tp.id, { intro: 'Của A cho loại này', note: 'Bí mật của A' })).status).toBe(200);
    expect((await a('salesB').get(MT + tp.id)).body.data).toEqual({ ...EMPTY, templateId: tp.id });
    const forced = await a('salesB').get(MT + tp.id + '?employeeId=' + fx.empA);
    expect(JSON.stringify(forced.body)).not.toMatch(/Của A|Bí mật/);
    expect((await a('salesB').put(MT + tp.id, { employeeId: fx.empA, intro: 'x' })).status).toBe(400);
    expect((await a('salesA').get(MT + other.id)).body.data).toEqual({ ...EMPTY, templateId: other.id });
    // B lưu của B: dòng của A không đổi
    expect((await a('salesB').put(MT + tp.id, { intro: 'Của B' })).status).toBe(200);
    expect((await a('salesA').get(MT + tp.id)).body.data).toMatchObject({ intro: 'Của A cho loại này', note: 'Bí mật của A' });
    expect(await prisma.quoteUserTemplateDefault.count({ where: { templateId: tp.id } })).toBe(2);
  });
  it('loại không tồn tại => 404 QUOTE_TEMPLATE_NOT_FOUND (GET và PUT); id không phải uuid => 400; loại đã ngừng dùng vẫn đọc / lưu được', async () => {
    expect(err(await a('salesA').get(MT + GHOST))).toEqual({ s: 404, code: 'QUOTE_TEMPLATE_NOT_FOUND' });
    expect(err(await a('salesA').put(MT + GHOST, { intro: 'x' }))).toEqual({ s: 404, code: 'QUOTE_TEMPLATE_NOT_FOUND' });
    expect((await a('salesA').get(MT + 'khong-phai-uuid')).status).toBe(400);
    expect((await a('salesA').put(MT + 'khong-phai-uuid', {})).status).toBe(400);
    const off = await newTpl({ isActive: false });
    expect((await a('salesA').put(MT + off.id, { intro: 'Loại đã ngừng' })).status).toBe(200);
    expect((await a('salesA').get(MT + off.id)).body.data).toMatchObject({ saved: true, intro: 'Loại đã ngừng' });
  });
  it('quyền như my-defaults: Kế toán / Kỹ thuật / không quyền => 403 (GET và PUT), trước cả khi tra loại báo giá', async () => {
    const tp = await newTpl();
    for (const who of ['acctA', 'techB', 'none']) {
      expect({ who, ...err(await a(who).get(MT + tp.id)) }).toEqual({ who, s: 403, code: 'FORBIDDEN' });
      expect({ who, ...err(await a(who).put(MT + tp.id, { intro: 'x' })) }).toEqual({ who, s: 403, code: 'FORBIDDEN' });
      expect({ who, ...err(await a(who).get(MT + GHOST)) }).toEqual({ who, s: 403, code: 'FORBIDDEN' });
    }
    expect(await prisma.quoteUserTemplateDefault.count({ where: { templateId: tp.id } })).toBe(0);
    expect((await a('crmAdmin').put(MT + tp.id, { intro: 'Quản trị cũng có mặc định riêng' })).status).toBe(200);
  });
  it('quá dài / sai kiểu / thuộc tính lạ => 400, không ghi gì; đúng giới hạn => 200', async () => {
    const tp = await newTpl();
    const bad: Array<[string, object]> = [
      ['intro 301', { intro: 'x'.repeat(301) }], ['terms 4001', { terms: 'x'.repeat(4001) }], ['paymentInfo 2001', { paymentInfo: 'x'.repeat(2001) }], ['note 2001', { note: 'x'.repeat(2001) }],
      ['intro là số', { intro: 5 }], ['terms null', { terms: null }], ['thuộc tính lạ', { intro: 'x', quoterTitle: 'y' }], ['gửi kèm templateId', { templateId: tp.id }],
    ];
    for (const [why, b] of bad) expect({ why, ...err(await a('salesA').put(MT + tp.id, b)) }).toEqual({ why, s: 400, code: 'VALIDATION_FAILED' });
    expect(await prisma.quoteUserTemplateDefault.count({ where: { templateId: tp.id } })).toBe(0);
    const max = await a('salesA').put(MT + tp.id, { intro: 'x'.repeat(300), terms: 'y'.repeat(4000), paymentInfo: 'z'.repeat(2000), note: 'n'.repeat(2000) });
    expect(max.status).toBe(200);
    expect([max.body.data.intro.length, max.body.data.terms.length, max.body.data.paymentInfo.length, max.body.data.note.length]).toEqual([300, 4000, 2000, 2000]);
  });
  it('lập báo giá (mục 37): có dòng cho loại đó => phiên bản 1 lấy ĐIỀU KHOẢN + GHI CHÚ NỘI BỘ từ dòng (kể cả ô rỗng); câu chào + thông tin tài khoản luôn là mặc định chung; GET …/defaults báo trước đúng như vậy', async () => {
    await a('salesA').put(MY, { paymentInfo: 'TK mặc định cá nhân' });
    const tp = await newTpl(); // loại: intro 'Kính gửi', defaultTerms 'Thanh toán 50 %'
    await a('salesA').put(MT + tp.id, { intro: 'Câu chào đã nhớ', terms: '', paymentInfo: 'TK theo loại', note: 'Ghi chú đã nhớ' });
    const { o, q } = await quoteOf('salesA', tp.id);
    expect(q.versions[0]).toMatchObject({ intro: COMMON.intro, terms: '', paymentInfo: COMMON.paymentInfo, note: 'Ghi chú đã nhớ' });
    const d = (await a('salesA').get('/api/v1/opportunities/' + o.id + '/quotes/defaults?templateId=' + tp.id)).body.data;
    expect(d).toMatchObject({ intro: COMMON.intro, terms: '', paymentInfo: COMMON.paymentInfo, note: 'Ghi chú đã nhớ' });
    // dòng rỗng: điều khoản vẫn lấy từ dòng (không rơi về loại báo giá); ghi chú rỗng lưu NULL như bản nháp
    await a('salesA').put(MT + tp.id, {});
    const blank = await quoteOf('salesA', tp.id);
    expect(blank.q.versions[0]).toMatchObject({ intro: COMMON.intro, terms: '', paymentInfo: COMMON.paymentInfo, note: null });
    expect((await a('salesA').get('/api/v1/opportunities/' + blank.o.id + '/quotes/defaults?templateId=' + tp.id)).body.data).toMatchObject({ intro: COMMON.intro, terms: '', paymentInfo: COMMON.paymentInfo, note: null });
    // báo giá đã lập không đổi khi mặc định đổi sau đó
    await a('salesA').put(MT + tp.id, { terms: 'Đổi sau', note: 'Đổi sau' });
    expect((await a('salesA').get('/api/v1/quotes/' + q.id)).body.data.versions[0]).toMatchObject({ terms: '', note: 'Ghi chú đã nhớ' });
  });
  it('lập báo giá: không có dòng cho loại đó => điều khoản của loại, không ghi chú, câu chào + thông tin tài khoản chung; dòng của người khác / của loại khác không được dùng', async () => {
    await a('salesA').put(MY, { paymentInfo: 'TK mặc định cá nhân' });
    const tp = await newTpl();
    const other = await newTpl();
    await a('salesA').put(MT + other.id, { intro: 'Của loại khác', terms: 'Của loại khác', paymentInfo: 'Của loại khác', note: 'Của loại khác' });
    await a('salesB').put(MT + tp.id, { intro: 'Của người khác', terms: 'Của người khác', paymentInfo: 'Của người khác', note: 'Của người khác' });
    const { o, q } = await quoteOf('salesA', tp.id);
    expect(q.versions[0]).toMatchObject({ intro: COMMON.intro, terms: 'Thanh toán 50 %', paymentInfo: COMMON.paymentInfo, note: null });
    expect((await a('salesA').get('/api/v1/opportunities/' + o.id + '/quotes/defaults?templateId=' + tp.id)).body.data).toMatchObject({ intro: COMMON.intro, terms: 'Thanh toán 50 %', paymentInfo: COMMON.paymentInfo, note: null });
    // B lập báo giá cùng loại: nhận điều khoản + ghi chú của dòng B; câu chào + thông tin tài khoản vẫn là mặc định chung
    expect((await quoteOf('salesB', tp.id)).q.versions[0]).toMatchObject({ intro: COMMON.intro, terms: 'Của người khác', paymentInfo: COMMON.paymentInfo, note: 'Của người khác' });
  });
  it('DB chặn ghi thẳng: trùng (nhân viên, loại) => 23505; loại không tồn tại => 23503', async () => {
    const tp = await newTpl();
    await a('salesA').put(MT + tp.id, { intro: 'x' });
    expect(String((await caught(prisma.$executeRaw`INSERT INTO quote_user_template_default (employee_id, template_id) VALUES (${fx.empA}::uuid, ${tp.id}::uuid)`) as { message?: string }).message)).toMatch(/23505|quote_user_template_default_pkey|Unique/i);
    expect(String((await caught(prisma.$executeRaw`INSERT INTO quote_user_template_default (employee_id, template_id) VALUES (${fx.empA}::uuid, ${GHOST}::uuid)`) as { message?: string }).message)).toMatch(/23503|template_id_fkey|Foreign key/i);
  });
});
