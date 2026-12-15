// BIZ-02 — POST /quotes/quick trên PostgreSQL thật (kế hoạch bản 3, mục 3.1–3.3; nghiệm thu A1–A4, B1, B8, C1, C2, C6–C8, D1–D5).
// Một giao dịch: khách mới / người liên hệ chính / cơ hội mới / báo giá / nội dung phiên bản 1 — đủ cả hoặc không có gì.
// Các ca đồng thời bắn hai yêu cầu cùng lúc vào cùng một ứng dụng: PostgreSQL thật giữ khoá chỉ mục duy nhất, nên lần thua phải chờ lần thắng
// commit rồi mới nhận lỗi trùng => máy chủ kiểm lại clientQuoteId trong giao dịch MỚI.
import { randomUUID } from 'node:crypto';
import type { PrismaService } from '../src/prisma/prisma.service';
import { as, leaks, makeApp, TestApp, TestActorProvider } from './helpers/test-app';
import { assertTestConnection, createTestPrisma } from './helpers/test-db';
import { ensureFixtures, Fixtures, makeCustomer, makeOpportunity, uniq, uniqueTax } from './helpers/fixtures';

const URL = '/api/v1/quotes/quick';
let prisma: PrismaService; let fx: Fixtures; let t: TestApp;
type Ref = { id: string; code: string };
let cA: Ref; let cB: Ref; let oA: Ref; let oB: Ref; let tpl = '';
const TAG = 'BZ2' + uniq().replace(/[^a-z0-9]/gi, '');
type Res = { status: number; headers: Record<string, string>; body: { data?: { id: string; code: string; itemName: string }; replayed?: boolean; error?: { code?: string; details?: unknown } } };
const post = (who: string, body: object) => as(t.app, who).post(URL, body) as unknown as Promise<Res>;
const ITEM = (n: number) => ({ kind: 'ITEM', description: 'Hàng thử ' + n, unit: 'cái', quantity: '2', unitPriceVnd: '1000' });
const scopes = (who: string) => (t.actors as TestActorProvider).presets[who]!.scopes as Record<string, string | undefined>;

// Thân yêu cầu theo tổ hợp. Khách mới mang tên riêng để đếm bản ghi.
function body(o: { key?: string; customer?: object; opportunity?: object; itemName?: string; lines?: object[]; vatPercent?: number } = {}) {
  return {
    clientQuoteId: o.key ?? randomUUID(),
    customer: o.customer ?? { id: cA.id },
    opportunity: o.opportunity ?? newOpp(),
    quote: { templateId: tpl, itemName: o.itemName ?? 'Ống gió ' + uniq() },
    content: { vatPercent: o.vatPercent ?? 10, lines: o.lines ?? [ITEM(1)] },
  };
}
const newCustomer = (name: string, extra: object = {}) => ({ new: { name, contactName: 'Anh Liên Hệ', ...extra } });
const newOpp = () => ({ new: { title: 'CH nhanh ' + uniq(), typeId: fx.oppType['T_SUPPLY'] } });
async function census(customerName: string) {
  const ids = (await prisma.customer.findMany({ where: { name: customerName }, select: { id: true } })).map((c) => c.id);
  return {
    customers: ids.length,
    opportunities: await prisma.opportunity.count({ where: { customerId: { in: ids } } }),
    contacts: await prisma.contact.count({ where: { customerId: { in: ids } } }),
    quotes: await prisma.quote.count({ where: { opportunity: { customerId: { in: ids } } } }),
  };
}
const NONE = { customers: 0, opportunities: 0, contacts: 0, quotes: 0 };
const ONE = { customers: 1, opportunities: 1, contacts: 1, quotes: 1 };
const fieldOf = (r: Res) => ((r.body.error?.details as Array<{ field?: string; code?: string }> | undefined) ?? []).map((d) => d.field + ':' + (d.code ?? ''));
async function withScopes<T>(who: string, patch: Record<string, string | undefined>, fn: () => Promise<T>): Promise<T> {
  const s = scopes(who); const saved = { ...s };
  for (const [k, v] of Object.entries(patch)) { if (v === undefined) delete s[k]; else s[k] = v; }
  try { return await fn(); } finally { for (const k of Object.keys(s)) delete s[k]; Object.assign(s, saved); }
}

beforeAll(async () => {
  const c = createTestPrisma(); prisma = c.prisma;
  await assertTestConnection(prisma, c.name);
  fx = await ensureFixtures(prisma);
  t = await makeApp(prisma, fx);
  cA = await makeCustomer(prisma, fx, { ownerId: fx.empA, name: 'Công ty A ' + TAG });
  cB = await makeCustomer(prisma, fx, { ownerId: fx.empB, name: 'Công ty B ' + TAG });
  oA = await makeOpportunity(prisma, fx, { customerId: cA.id, ownerId: fx.empA });
  oB = await makeOpportunity(prisma, fx, { customerId: cB.id, ownerId: fx.empB });
  tpl = (await prisma.quoteTemplate.create({ data: { code: 'bz2-' + TAG.toLowerCase(), name: 'Báo giá nhanh ' + TAG, title: 'BẢNG BÁO GIÁ', defaultVat: 10 }, select: { id: true } })).id;
});
afterAll(async () => { await t.app.close(); await prisma.$disconnect(); });

describe('D — bốn tổ hợp khách / cơ hội (mục 3.1.1)', () => {
  it('D1 T1 (khách mới, cơ hội mới): 201; cơ hội thuộc khách vừa tạo; có người liên hệ chính; id báo giá = clientQuoteId; no-store', async () => {
    const name = 'KH mới D1 ' + TAG; const key = randomUUID();
    const r = await post('salesA', body({ key, customer: newCustomer(name) }));
    expect(r.status).toBe(201);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.body.replayed).toBe(false);
    expect(r.body.data?.id).toBe(key);
    expect(r.body.data?.code).toMatch(/^BG-\d{4,}$/);
    expect(await census(name)).toEqual(ONE);
    expect(await prisma.contact.findFirstOrThrow({ where: { customer: { name } }, select: { isPrimary: true, fullName: true } })).toEqual({ isPrimary: true, fullName: 'Anh Liên Hệ' });
    const v1 = await prisma.quoteVersion.findFirstOrThrow({ where: { quoteId: key }, select: { versionNo: true, status: true, _count: { select: { lines: true } } } });
    expect(v1).toEqual({ versionNo: 1, status: 'DRAFT', _count: { lines: 1 } });
  });
  // Owner gặp 15/12/2026 trên trang thật: Quản trị CRM (phạm vi ALL) tạo khách mới ở trang Tạo báo giá => 409 OPPORTUNITY_CUSTOMER_NO_OWNER.
  // Owner chốt: khách mới tạo từ trang Tạo báo giá mà không chọn người phụ trách => người lập báo giá là người phụ trách.
  it('D1b Quản trị CRM (phạm vi ALL), khách mới không chọn người phụ trách: 201; người lập báo giá thành người phụ trách khách và cơ hội', async () => {
    const name = 'KH mới D1b ' + TAG;
    const r = await post('crmAdmin', body({ customer: newCustomer(name) }));
    expect(r.status).toBe(201);
    expect(await census(name)).toEqual(ONE);
    const c = await prisma.customer.findFirstOrThrow({ where: { name }, select: { id: true, ownerId: true } });
    expect(c.ownerId).toBe(fx.empC);
    expect(await prisma.opportunity.findFirstOrThrow({ where: { customerId: c.id }, select: { ownerId: true } })).toEqual({ ownerId: fx.empC });
  });
  it('D1c Quản trị CRM chọn người phụ trách khác cho khách mới: giữ đúng người được chọn', async () => {
    const name = 'KH mới D1c ' + TAG;
    const r = await post('crmAdmin', body({ customer: newCustomer(name, { ownerId: fx.empA }) }));
    expect(r.status).toBe(201);
    expect((await prisma.customer.findFirstOrThrow({ where: { name }, select: { ownerId: true } })).ownerId).toBe(fx.empA);
  });
  it('D2 T2 (khách có sẵn, cơ hội mới): 201; cơ hội mới thuộc đúng khách đã chọn', async () => {
    const key = randomUUID();
    expect((await post('salesA', body({ key, customer: { id: cA.id } }))).status).toBe(201);
    expect((await prisma.quote.findUniqueOrThrow({ where: { id: key }, select: { opportunity: { select: { customerId: true } } } })).opportunity.customerId).toBe(cA.id);
  });
  it('D3 T3 (khách có sẵn, cơ hội có sẵn, khớp): 201, gắn vào đúng cơ hội', async () => {
    const key = randomUUID();
    expect((await post('salesA', body({ key, customer: { id: cA.id }, opportunity: { id: oA.id } }))).status).toBe(201);
    expect((await prisma.quote.findUniqueOrThrow({ where: { id: key }, select: { opportunityId: true } })).opportunityId).toBe(oA.id);
  });
  it('D4 T3 lệch (cơ hội của khách khác, người gọi xem được cả hai): 400 OPPORTUNITY_CUSTOMER_MISMATCH tại opportunity.id, không ghi gì', async () => {
    const key = randomUUID();
    const cA2 = await makeCustomer(prisma, fx, { ownerId: fx.empA, name: 'Công ty A2 ' + TAG });
    const r = await post('salesA', body({ key, customer: { id: cA2.id }, opportunity: { id: oA.id } }));
    expect(r.status).toBe(400);
    expect(fieldOf(r)).toEqual(['opportunity.id:OPPORTUNITY_CUSTOMER_MISMATCH']);
    expect(await prisma.quote.count({ where: { id: key } })).toBe(0);
  });
  it('D4b cơ hội người gọi không xem được: 404 OPPORTUNITY_NOT_FOUND (không lộ cơ hội thuộc khách nào)', async () => {
    const r = await post('salesA', body({ customer: { id: cA.id }, opportunity: { id: oB.id } }));
    expect(r.status).toBe(404);
    expect(r.body.error?.code).toBe('OPPORTUNITY_NOT_FOUND');
  });
  it('D5 T4 (khách mới, cơ hội có sẵn): 400 OPPORTUNITY_NEEDS_EXISTING_CUSTOMER, không tạo khách', async () => {
    const name = 'KH mới D5 ' + TAG;
    const r = await post('salesA', body({ customer: newCustomer(name), opportunity: { id: oA.id } }));
    expect(r.status).toBe(400);
    expect(fieldOf(r)).toEqual(['opportunity.id:OPPORTUNITY_NEEDS_EXISTING_CUSTOMER']);
    expect(await census(name)).toEqual(NONE);
  });
  it('chọn cả hai hoặc không chọn gì ở khách / cơ hội: 400 tại customer / opportunity', async () => {
    const r = await post('salesA', body({ customer: { id: cA.id, new: { name: 'X ' + TAG } }, opportunity: {} }));
    expect(r.status).toBe(400);
    expect(fieldOf(r)).toEqual(['customer:CUSTOMER_CHOICE', 'opportunity:OPPORTUNITY_CHOICE']);
  });
  it('thuộc tính lạ / clientQuoteId không phải UUID v4: 400', async () => {
    expect((await post('salesA', { ...body(), createdById: fx.empB })).status).toBe(400);
    expect((await post('salesA', body({ key: '11111111-1111-1111-8111-111111111111' }))).status).toBe(400);
  });
  it('rollback: lỗi ở bước báo giá (loại đã ngừng dùng) SAU khi khách / người liên hệ / cơ hội đã ghi trong giao dịch => không còn gì', async () => {
    const off = (await prisma.quoteTemplate.create({ data: { code: 'bz2-off-' + TAG.toLowerCase(), name: 'Ngừng ' + TAG, title: 'X', isActive: false }, select: { id: true } })).id;
    const name = 'KH rollback ' + TAG; const b = body({ customer: newCustomer(name) });
    const r = await post('salesA', { ...b, quote: { templateId: off, itemName: 'X' } });
    expect(r.status).toBe(422);
    expect(r.body.error?.code).toBe('TEMPLATE_INACTIVE');
    expect(await census(name)).toEqual(NONE);
    expect(await prisma.quote.count({ where: { id: b.clientQuoteId } })).toBe(0);
  });
});

describe('A / B — gửi lại cùng khoá (mục 3.2.1, 3.2.2)', () => {
  it('A1 tạo rồi gửi lại cùng khoá: 200 replayed, cùng báo giá, số bản ghi không đổi, không thêm nhật ký', async () => {
    const name = 'KH A1 ' + TAG; const b = body({ customer: newCustomer(name) });
    const r1 = await post('salesA', b);
    expect(r1.status).toBe(201);
    const before = await census(name); const audits = t.audit.entries.length;
    const r2 = await post('salesA', b);
    expect(r2.status).toBe(200);
    expect(r2.body.replayed).toBe(true);
    expect(r2.body.data?.id).toBe(r1.body.data?.id);
    expect(r2.body.data?.code).toBe(r1.body.data?.code);
    expect(await census(name)).toEqual(before);
    expect(t.audit.entries.length).toBe(audits);
  });
  it('B1 gửi lại với hạng mục / dòng hàng / VAT / khách KHÁC: 200 replayed, báo giá giữ nguyên như lần đầu, không ghi gì', async () => {
    const name = 'KH B1 ' + TAG; const key = randomUUID();
    expect((await post('salesA', body({ key, customer: newCustomer(name), itemName: 'Hạng mục gốc', lines: [ITEM(1)] }))).status).toBe(201);
    const before = await census(name); const audits = t.audit.entries.length;
    const r2 = await post('salesA', body({ key, customer: newCustomer(name + ' khác'), itemName: 'Hạng mục KHÁC', lines: [ITEM(1), ITEM(2), ITEM(3)], vatPercent: 8 }));
    expect(r2.status).toBe(200);
    expect(r2.body.replayed).toBe(true);
    expect(r2.body.data?.itemName).toBe('Hạng mục gốc');
    expect(await prisma.quoteLine.findMany({ where: { version: { quoteId: key } }, select: { vatPercent: true } })).toEqual([{ vatPercent: 10 }]);
    expect(await census(name)).toEqual(before);
    expect((await census(name + ' khác')).customers).toBe(0);
    expect(t.audit.entries.length).toBe(audits);
  });
  it('A2 / B8 bị thu hồi quote.read rồi gửi lại: 409 QUICK_KEY_CONFLICT, không mã BG, không nội dung', async () => {
    const b = body(); const r1 = await post('salesA', b);
    expect(r1.status).toBe(201);
    const r2 = await withScopes('salesA', { 'quote.read': undefined }, () => post('salesA', b));
    expect(r2.status).toBe(409);
    expect(r2.body.error?.code).toBe('QUICK_KEY_CONFLICT');
    expect(r2.body.data).toBeUndefined();
    expect(JSON.stringify(r2.body)).not.toContain(r1.body.data!.code);
    expect(leaks(r2.body as never)).toBe(false);
  });
  it('A3 phạm vi đổi (cơ hội và khách nay giao cho người khác, A chỉ có OWN) rồi gửi lại: 409', async () => {
    const cust = await makeCustomer(prisma, fx, { ownerId: fx.empA, name: 'KH A3 ' + TAG });
    const opp = await makeOpportunity(prisma, fx, { customerId: cust.id, ownerId: fx.empA });
    const b = body({ customer: { id: cust.id }, opportunity: { id: opp.id } });
    expect((await post('salesA', b)).status).toBe(201);
    await prisma.opportunity.update({ where: { id: opp.id }, data: { ownerId: fx.empB } });
    await prisma.customer.update({ where: { id: cust.id }, data: { ownerId: fx.empB } });
    const r = await post('salesA', b);
    expect(r.status).toBe(409);
    expect(r.body.error?.code).toBe('QUICK_KEY_CONFLICT');
  });
  it('A4 / B8 thu hồi quote.create: 403; người B gửi khoá của A: 409; báo giá đã xoá: 409', async () => {
    const b = body(); expect((await post('salesA', b)).status).toBe(201);
    expect((await withScopes('salesA', { 'quote.create': undefined }, () => post('salesA', b))).status).toBe(403);
    const rb = await post('salesB', b);
    expect(rb.status).toBe(409);
    expect(rb.body.error?.code).toBe('QUICK_KEY_CONFLICT');
    const { version } = await prisma.quote.findUniqueOrThrow({ where: { id: b.clientQuoteId }, select: { version: true } });
    expect((await as(t.app, 'salesA').delete('/api/v1/quotes/' + b.clientQuoteId, { version, reason: 'Xoá thử' })).status).toBe(200);
    const rd = await post('salesA', b);
    expect(rd.status).toBe(409);
    expect(rd.body.error?.code).toBe('QUICK_KEY_CONFLICT');
  });
  // PR287-R1-BIZ-01: khoá đã có báo giá thì xét gửi lại TRƯỚC mọi kiểm nghiệp vụ của việc tạo mới.
  it('R1-BIZ-01a đã lưu (khách mới), sau đó mất customer.create và contact.create nhưng còn quote.create / quote.read: gửi lại 200 replayed, không ghi gì', async () => {
    const name = 'KH BIZ01a ' + TAG; const b = body({ customer: newCustomer(name) });
    const r1 = await post('salesA', b);
    expect(r1.status).toBe(201);
    const before = await census(name); const audits = t.audit.entries.length;
    // Đối chứng: không có khoá cũ thì thiếu customer.create bị từ chối (403) — chứng tỏ lần gửi lại dưới đây thật sự đi qua chỗ prepare sẽ chặn.
    const fresh = await withScopes('salesA', { 'customer.create': undefined, 'contact.create': undefined }, () => post('salesA', body({ customer: newCustomer(name + ' mới') })));
    expect(fresh.status).toBe(403);
    const r2 = await withScopes('salesA', { 'customer.create': undefined, 'contact.create': undefined }, () => post('salesA', b));
    expect(r2.status).toBe(200);
    expect(r2.body.replayed).toBe(true);
    expect(r2.body.data?.id).toBe(r1.body.data?.id);
    expect(r2.body.data?.code).toBe(r1.body.data?.code);
    expect(await census(name)).toEqual(before);
    expect(t.audit.entries.length).toBe(audits);
  });
  it('R1-BIZ-01b cùng khoá đã lưu, thân đúng cấu trúc nhưng sai nghiệp vụ (chọn cả hai khách, T4, cơ hội người khác): 200 replayed, không tạo, không sửa', async () => {
    const name = 'KH BIZ01b ' + TAG; const key = randomUUID();
    const r1 = await post('salesA', body({ key, customer: newCustomer(name), itemName: 'Hạng mục gốc', lines: [ITEM(1)] }));
    expect(r1.status).toBe(201);
    const snap = async () => ({
      census: await census(name),
      quote: await prisma.quote.findUniqueOrThrow({ where: { id: key }, select: { version: true, itemName: true, opportunityId: true, updatedAt: true } }),
      lines: await prisma.quoteLine.count({ where: { version: { quoteId: key } } }),
      customers: await prisma.customer.count(), opportunities: await prisma.opportunity.count(),
    });
    const before = await snap(); const audits = t.audit.entries.length;
    const variants = [
      body({ key, customer: { id: cA.id, new: { name: name + ' X' } }, opportunity: {}, itemName: 'Sai 1' }),
      body({ key, customer: newCustomer(name + ' T4'), opportunity: { id: oA.id }, itemName: 'Sai 2' }),
      body({ key, customer: { id: cA.id }, opportunity: { id: oB.id }, itemName: 'Sai 3', lines: [ITEM(1), ITEM(2)] }),
    ];
    for (const v of variants) {
      // Đối chứng: cùng thân với khoá MỚI thì bị từ chối (400 / 404).
      expect([400, 404]).toContain((await post('salesA', { ...v, clientQuoteId: randomUUID() })).status);
      const r = await post('salesA', v);
      expect(r.status).toBe(200);
      expect(r.body.replayed).toBe(true);
      expect(r.body.data?.id).toBe(key);
      expect(r.body.data?.itemName).toBe('Hạng mục gốc');
    }
    expect(await snap()).toEqual(before);
    expect(t.audit.entries.length).toBe(audits);
  });
  it('không có quote.create ngay từ đầu: 403, không ghi gì', async () => {
    const name = 'KH 403 ' + TAG;
    const r = await withScopes('salesA', { 'quote.create': undefined }, () => post('salesA', body({ customer: newCustomer(name) })));
    expect(r.status).toBe(403);
    expect(await census(name)).toEqual(NONE);
  });
});

describe('C — đồng thời và lỗi trùng trên PostgreSQL thật (mục 3.3.1)', () => {
  it('C1 hai yêu cầu cùng khoá chạy đồng thời (T1), 3 lượt: đúng 1 khách / cơ hội / người liên hệ / báo giá; một 201, một 200 replayed', async () => {
    for (let round = 0; round < 3; round++) {
      const name = 'KH C1 ' + round + ' ' + TAG; const b = body({ customer: newCustomer(name) });
      const rs = await Promise.all([post('salesA', b), post('salesA', b)]);
      expect(rs.map((r) => r.status).sort()).toEqual([200, 201]);
      expect(rs.map((r) => r.body.data?.id)).toEqual([b.clientQuoteId, b.clientQuoteId]);
      expect(await census(name)).toEqual(ONE);
    }
  });
  it('C2 như C1 nhưng T3 (cơ hội có sẵn): đúng 1 báo giá; cơ hội không bị sửa (bản nháp không đồng bộ giá trị cơ hội)', async () => {
    const opp = await makeOpportunity(prisma, fx, { customerId: cA.id, ownerId: fx.empA, amount: 123_000_000n });
    const pick = { version: true, expectedAmountVnd: true } as const;
    const before = await prisma.opportunity.findUniqueOrThrow({ where: { id: opp.id }, select: pick });
    const b = body({ customer: { id: cA.id }, opportunity: { id: opp.id } });
    const rs = await Promise.all([post('salesA', b), post('salesA', b)]);
    expect(rs.map((r) => r.status).sort()).toEqual([200, 201]);
    expect(await prisma.quote.count({ where: { opportunityId: opp.id } })).toBe(1);
    expect(await prisma.opportunity.findUniqueOrThrow({ where: { id: opp.id }, select: pick })).toEqual(before);
  });
  it('C6 mã số thuế trùng với khách có từ trước (khoá khác): 400 tại customer.new.taxId; không còn bản ghi nào của lần đó', async () => {
    const tax = uniqueTax();
    await makeCustomer(prisma, fx, { ownerId: fx.empA, taxId: tax, name: 'KH có MST ' + TAG });
    const name = 'KH C6 ' + TAG; const b = body({ customer: newCustomer(name, { taxId: tax }) });
    const r = await post('salesA', b);
    expect(r.status).toBe(400);
    expect(fieldOf(r)).toEqual(['customer.new.taxId:CUSTOMER_DUPLICATE_TAX_ID']);
    expect(await census(name)).toEqual(NONE);
    expect(await prisma.quote.count({ where: { id: b.clientQuoteId } })).toBe(0);
  });
  it('C7 hai yêu cầu đồng thời CÙNG khoá, CÙNG mã số thuế mới, 3 lượt: đúng 1 khách / cơ hội / báo giá; một 201, một 200 replayed; không có 400', async () => {
    for (let round = 0; round < 3; round++) {
      const tax = uniqueTax(); const name = 'KH C7 ' + round + ' ' + TAG;
      const b = body({ customer: newCustomer(name, { taxId: tax }) });
      const rs = await Promise.all([post('salesA', b), post('salesA', b)]);
      expect(rs.map((r) => r.status).sort()).toEqual([200, 201]);
      expect(await census(name)).toEqual(ONE);
      expect(await prisma.customer.count({ where: { taxId: tax } })).toBe(1);
    }
  });
  it('C8 hai yêu cầu đồng thời KHÁC khoá, cùng mã số thuế mới, 3 lượt: một 201, một 400 tại customer.new.taxId; lần thua không để lại gì', async () => {
    for (let round = 0; round < 3; round++) {
      const tax = uniqueTax(); const n1 = 'KH C8a ' + round + ' ' + TAG; const n2 = 'KH C8b ' + round + ' ' + TAG;
      const b1 = body({ customer: newCustomer(n1, { taxId: tax }) });
      const b2 = body({ customer: newCustomer(n2, { taxId: tax }) });
      const rs = await Promise.all([post('salesA', b1), post('salesA', b2)]);
      expect(rs.map((r) => r.status).sort()).toEqual([201, 400]);
      const lostFirst = rs[0]!.status === 400;
      expect(fieldOf(lostFirst ? rs[0]! : rs[1]!)).toEqual(['customer.new.taxId:CUSTOMER_DUPLICATE_TAX_ID']);
      expect(await prisma.customer.count({ where: { taxId: tax } })).toBe(1);
      expect(await census(lostFirst ? n1 : n2)).toEqual(NONE);
      expect(await prisma.quote.count({ where: { id: (lostFirst ? b1 : b2).clientQuoteId } })).toBe(0);
    }
  });
});

describe('Hiệu năng — báo giá 300 dòng', () => {
  it('T1 với 300 dòng hàng: 201, đủ 300 dòng; ghi lại thời gian xử lý (đo trên máy chạy kiểm)', async () => {
    const lines = Array.from({ length: 300 }, (_, i) => ITEM(i + 1));
    const t0 = process.hrtime.bigint();
    const r = await post('salesA', body({ customer: newCustomer('KH 300 ' + TAG), lines }));
    const ms = Number((process.hrtime.bigint() - t0) / 1_000_000n);
    expect(r.status).toBe(201);
    expect(await prisma.quoteLine.count({ where: { version: { quoteId: r.body.data!.id } } })).toBe(300);
    process.stdout.write('[BIZ-02] POST /quotes/quick 300 dòng: ' + ms + ' ms\n');
    expect(ms).toBeLessThan(15000);
  });
});
