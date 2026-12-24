// Hợp đồng đợt 1 — tạo (tay / từ báo giá), phạm vi xem, ghi nhận và huỷ lần thu, sửa, huỷ hợp đồng, rào chắn ở tầng CSDL
// (đặc tả DAC-TA_HOP-DONG_2026-12-23 mục 5–8, 11). Mọi thao tác đi qua API thật; dữ liệu là dữ liệu thử (is_demo, số tiền bịa).
import type { INestApplication } from '@nestjs/common';
import type { PrismaService } from '../src/prisma/prisma.service';
import { as, makeApp, SALES, TECH, TestApp } from './helpers/test-app';
import { assertTestConnection, createTestPrisma } from './helpers/test-db';
import { ensureFixtures, Fixtures, makeCustomer, makeEmployee, makeOpportunity, uniq } from './helpers/fixtures';

const C = '/api/v1/contracts';
const Q = '/api/v1/quotes';
const O = '/api/v1/opportunities';
let prisma: PrismaService; let fx: Fixtures; let t: TestApp;
const a = (who?: string, app: INestApplication = t.app) => as(app, who);
const err = (r: { status: number; body: { error?: { code?: string } } }) => ({ s: r.status, code: r.body.error?.code });
const fields = (r: { body: { error?: { details?: unknown } } }) => ((r.body.error?.details ?? []) as { field: string }[]).map((d) => d.field).sort();
type Ref = { id: string };
type Inst = { id: string; seq: number; name: string; amountVnd: string; paidVnd: string; state: string };
type Pay = { id: string; installmentId: string; amountVnd: string; voided: boolean; voidReason: string | null };
type Detail = { id: string; contractNo: string; status: string; version: number; subtotalVnd: string; vatVnd: string; totalVnd: string; paidVnd: string; remainingVnd: string;
  owner: { id: string }; opportunity: { id: string } | null; quote: { id: string; versionNo: number | null } | null; installments: Inst[]; payments: Pay[];
  can: { update: boolean; editInstallments: boolean; manage: boolean; pay: boolean; voidPayment: boolean } };
let cA: Ref; let cB: Ref; let techD = ''; let tpl = '';
const TAG = 'HD' + uniq().replace(/[^a-z0-9]/gi, '').toUpperCase();
let n = 0;
const no = () => TAG + '-' + String(++n);
// Ngày theo giờ Việt Nam (máy chủ so "hôm nay" theo Asia/Ho_Chi_Minh).
const day = (d: number): string => new Date(Date.now() + 7 * 3600_000 + d * 86_400_000).toISOString().slice(0, 10);
const URL_OK = 'https://drive.example.com/hop-dong-da-ky';
const split = (x: string, y: string) => [{ name: 'Tạm ứng', amountVnd: x, dueDate: day(7) }, { name: 'Quyết toán', amountVnd: y, dueDate: day(30) }];
// Hợp đồng tạo tay: 1.000.000 + VAT 10 % = 1.100.000, chia 330.000 / 770.000.
const manualBody = (over: object = {}) => ({ contractNo: no(), name: 'Hợp đồng thử', signedOn: day(0), customerId: cA.id, subtotalVnd: '1000000', vatPercent: 10, installments: split('330000', '770000'), ...over });
async function manual(who = 'salesA', over: object = {}): Promise<Detail> {
  const r = await a(who).post(C, manualBody(over));
  expect(r.status).toBe(201);
  return r.body.data as Detail;
}
const get = async (who: string, id: string) => (await a(who).get(C + '/' + id)).body.data as Detail;
const pay = (who: string, d: Detail, seq: number, amountVnd: string, over: object = {}) =>
  a(who).post(C + '/' + d.id + '/payments', { installmentId: d.installments[seq - 1]!.id, paidOn: day(0), amountVnd, ...over });
const history = (id: string) => prisma.contractChange.findMany({ where: { contractId: id }, orderBy: { changedAt: 'asc' }, select: { kind: true, summary: true } });
// Báo giá đã gửi trên một cơ hội mới của khách A: 1 × 2.000.000, VAT 10 % => 2.200.000.
async function sentQuote(): Promise<{ opp: Ref; quoteId: string }> {
  const opp = await makeOpportunity(prisma, fx, { customerId: cA.id, ownerId: fx.empA, needSummary: 'Nhu cầu thử' });
  const c = await a('salesA').post(O + '/' + opp.id + '/quotes', { templateId: tpl, itemName: 'Hạng mục ' + uniq() });
  expect(c.status).toBe(201);
  const s = await a('salesA').put(Q + '/' + c.body.data.id + '/versions/1', { version: 1, vatPercent: 10, quoteDate: day(0), validUntil: day(10), lines: [{ kind: 'ITEM', description: 'Hàng', unit: 'cái', quantity: '1', unitPriceVnd: '2000000' }] });
  expect(s.status).toBe(200);
  const sent = await a('salesA').post(Q + '/' + c.body.data.id + '/versions/1/send', { version: s.body.data.version });
  expect(sent.status).toBe(200);
  return { opp, quoteId: c.body.data.id as string };
}
const quoteBody = (quoteId: string, over: object = {}) => ({ contractNo: no(), name: 'Hợp đồng từ báo giá', signedOn: day(0), quoteId, versionNo: 1, installments: split('660000', '1540000'), ...over });

beforeAll(async () => {
  const c = createTestPrisma(); prisma = c.prisma;
  await assertTestConnection(prisma, c.name);
  fx = await ensureFixtures(prisma);
  t = await makeApp(prisma, fx);
  techD = (await makeEmployee({ fullName: 'HD Kỹ thuật ' + uniq(), departmentId: fx.d1 })).id;
  t.access.scopes.set(fx.empA, SALES); t.access.scopes.set(fx.empB, SALES); t.access.scopes.set(fx.empC, SALES); t.access.scopes.set(techD, TECH);
  cA = await makeCustomer(prisma, fx, { ownerId: fx.empA, name: 'Công ty Hợp Đồng A ' + TAG });
  cB = await makeCustomer(prisma, fx, { ownerId: fx.empB, name: 'Công ty Hợp Đồng B ' + TAG });
  tpl = (await prisma.quoteTemplate.create({ data: { code: 'hd-' + TAG.toLowerCase(), name: 'Loại HĐ ' + TAG, title: 'BÁO GIÁ' }, select: { id: true } })).id;
});
afterAll(async () => { await t.app.close(); await prisma.$disconnect(); });

describe('POST /contracts — tạo tay (không có báo giá)', () => {
  it('Kinh doanh tạo cho khách mình phụ trách: VAT tự tính, các đợt đúng thứ tự, người phụ trách = người tạo, lịch sử có dòng tạo; nhật ký không chứa số tiền', async () => {
    t.audit.entries.length = 0;
    const d = await manual();
    expect(d).toMatchObject({ status: 'ACTIVE', version: 1, subtotalVnd: '1000000', vatVnd: '100000', totalVnd: '1100000', paidVnd: '0', remainingVnd: '1100000', owner: { id: fx.empA }, opportunity: null, quote: null });
    expect(d.installments.map((i) => [i.seq, i.name, i.amountVnd, i.paidVnd])).toEqual([[1, 'Tạm ứng', '330000', '0'], [2, 'Quyết toán', '770000', '0']]);
    expect(d.can).toEqual({ update: true, editInstallments: true, manage: false, pay: true, voidPayment: false });
    expect(await history(d.id)).toEqual([{ kind: 'Tạo hợp đồng', summary: 'Tạo hợp đồng' }]);
    expect(t.audit.entries.map((e) => e.action)).toEqual(['contract.create']);
    expect(JSON.stringify(t.audit.entries)).not.toMatch(/1000000|1100000|330000|770000/);
  });
  it('tổng các đợt khác giá trị sau VAT => 400; thiếu khách / giá trị / VAT => 400 theo trường; ngày ký ở tương lai => 400', async () => {
    const bad = await a('salesA').post(C, manualBody({ installments: split('330000', '700000') }));
    expect(err(bad)).toEqual({ s: 400, code: 'VALIDATION_FAILED' });
    expect(fields(bad)).toContain('installments');
    const { customerId: _c, subtotalVnd: _s, vatPercent: _v, ...rest } = manualBody();
    const miss = await a('salesA').post(C, rest);
    expect(err(miss)).toEqual({ s: 400, code: 'VALIDATION_FAILED' });
    expect(fields(miss)).toEqual(['customerId', 'subtotalVnd', 'vatPercent']);
    const future = await a('salesA').post(C, manualBody({ signedOn: day(2) }));
    expect(fields(future)).toEqual(['signedOn']);
  });
  it('số hợp đồng trùng (không phân biệt hoa thường) => 409 CONTRACT_NO_DUPLICATE; sau khi huỷ hợp đồng cũ thì số đó dùng lại được', async () => {
    const d = await manual();
    expect(err(await a('salesA').post(C, manualBody({ contractNo: d.contractNo.toLowerCase() })))).toEqual({ s: 409, code: 'CONTRACT_NO_DUPLICATE' });
    expect((await a('crmAdmin').post(C + '/' + d.id + '/cancel', { version: d.version, reason: 'Nhập nhầm (thử)' })).status).toBe(200);
    expect((await a('salesA').post(C, manualBody({ contractNo: d.contractNo }))).status).toBe(201);
  });
  it('quyền: Kinh doanh khác không tạo được cho khách của người khác (403); Kế toán không có quyền tạo (403); không đăng nhập => 401', async () => {
    expect(err(await a('salesB').post(C, manualBody()))).toEqual({ s: 403, code: 'FORBIDDEN' });
    expect(err(await a('acctA').post(C, manualBody()))).toEqual({ s: 403, code: 'FORBIDDEN' });
    expect((await a().post(C, manualBody())).status).toBe(401);
  });
});

describe('GET /contracts — phạm vi xem (mục 8)', () => {
  it('Kinh doanh chỉ thấy hợp đồng mình phụ trách (người khác => 404, không lộ tồn tại); Kế toán và Quản trị thấy tất cả; Kỹ thuật không có quyền', async () => {
    const mine = await manual();
    const other = (await a('salesB').post(C, manualBody({ customerId: cB.id }))).body.data as Detail;
    expect(other.owner.id).toBe(fx.empB);
    expect(err(await a('salesA').get(C + '/' + other.id))).toEqual({ s: 404, code: 'CONTRACT_NOT_FOUND' });
    expect((await a('acctA').get(C + '/' + other.id)).status).toBe(200);
    expect((await a('crmAdmin').get(C + '/' + other.id)).status).toBe(200);
    const ids = async (who: string, q = '') => ((await a(who).get(C + q)).body.data.items as { id: string }[]).map((x) => x.id);
    const byA = await ids('salesA');
    expect(byA).toContain(mine.id); expect(byA).not.toContain(other.id);
    expect(await ids('acctA', '?customerId=' + cB.id)).toEqual([other.id]);
    expect(err(await a('techB').get(C))).toEqual({ s: 403, code: 'FORBIDDEN' });
  });
});

describe('POST /contracts — tạo từ báo giá, tự chốt Thắng cơ hội (mục 5.1, 7)', () => {
  it('cơ hội còn mở: thiếu đường dẫn tệp đã ký hoặc người nhận bàn giao => 400 theo trường, KHÔNG có gì được ghi', async () => {
    const { opp, quoteId } = await sentQuote();
    const r = await a('salesA').post(C, quoteBody(quoteId));
    expect(err(r)).toEqual({ s: 400, code: 'VALIDATION_FAILED' });
    expect(fields(r)).toEqual(['handoverToId', 'signedUrl']);
    expect(await prisma.contract.count({ where: { quoteId } })).toBe(0);
    expect((await prisma.opportunity.findUniqueOrThrow({ where: { id: opp.id }, select: { status: true } })).status).toBe('OPEN');
  });
  it('đủ thông tin: hợp đồng lấy giá trị từ báo giá, báo giá thành ACCEPTED, cơ hội thành WON với chứng từ là hợp đồng; báo giá đã có hợp đồng => 409', async () => {
    const { opp, quoteId } = await sentQuote();
    const body = quoteBody(quoteId, { signedUrl: URL_OK, handoverToId: techD });
    const r = await a('salesA').post(C, body);
    expect(r.status).toBe(201);
    const d = r.body.data as Detail;
    expect(d).toMatchObject({ subtotalVnd: '2000000', vatVnd: '200000', totalVnd: '2200000', opportunity: { id: opp.id }, quote: { id: quoteId, versionNo: 1 } });
    const o = await prisma.opportunity.findUniqueOrThrow({ where: { id: opp.id }, select: { status: true, wonAmountVnd: true, wonDocType: true, wonDocNo: true, wonDocUrl: true } });
    expect({ ...o, wonAmountVnd: String(o.wonAmountVnd) }).toEqual({ status: 'WON', wonAmountVnd: '2000000', wonDocType: 'HOP_DONG', wonDocNo: body.contractNo, wonDocUrl: URL_OK });
    expect((await prisma.quoteVersion.findFirstOrThrow({ where: { quoteId, versionNo: 1 }, select: { status: true } })).status).toBe('ACCEPTED');
    expect(await history(d.id)).toEqual([{ kind: 'Tạo hợp đồng', summary: 'Tạo hợp đồng từ báo giá; chốt Thắng cơ hội' }]);
    expect(err(await a('salesA').post(C, quoteBody(quoteId)))).toEqual({ s: 409, code: 'CONTRACT_QUOTE_TAKEN' });
    expect((await a('salesA').get(C + '?opportunityId=' + opp.id)).body.data.items.map((x: { id: string }) => x.id)).toEqual([d.id]);
  });
  it('bước Thắng lỗi (người nhận bàn giao không tồn tại) => toàn bộ giao dịch huỷ: không hợp đồng, báo giá vẫn SENT, cơ hội vẫn OPEN', async () => {
    const { opp, quoteId } = await sentQuote();
    const r = await a('salesA').post(C, quoteBody(quoteId, { signedUrl: URL_OK, handoverToId: '00000000-0000-4000-8000-0000000000ff' }));
    expect(r.status).toBe(400);
    expect(await prisma.contract.count({ where: { quoteId } })).toBe(0);
    expect((await prisma.quoteVersion.findFirstOrThrow({ where: { quoteId, versionNo: 1 }, select: { status: true } })).status).toBe('SENT');
    expect((await prisma.opportunity.findUniqueOrThrow({ where: { id: opp.id }, select: { status: true } })).status).toBe('OPEN');
  });
  it('GET /contracts/prefill trả cách chia 30 % / 70 % theo giá trị sau VAT của báo giá', async () => {
    const { quoteId } = await sentQuote();
    const r = await a('salesA').get(C + '/prefill?quoteId=' + quoteId + '&versionNo=1');
    expect(r.status).toBe(200);
    expect(r.body.data.installments.map((i: { amountVnd: string }) => i.amountVnd)).toEqual(['660000', '1540000']);
  });
});

describe('Ghi nhận và huỷ lần thu (mục 6.4, 6.7)', () => {
  it('Kinh doanh ghi thu từng phần: đã thu / còn lại cập nhật; thu vượt giá trị hợp đồng => 400; ngày thu ở tương lai => 400; đợt của hợp đồng khác => 400', async () => {
    const d = await manual(); const other = await manual();
    const r = await pay('salesA', d, 1, '300000');
    expect(r.status).toBe(201);
    const nd = r.body.data as Detail;
    expect(nd).toMatchObject({ status: 'ACTIVE', version: 2, paidVnd: '300000', remainingVnd: '800000' });
    expect(nd.installments[0]).toMatchObject({ paidVnd: '300000' });
    expect(nd.can).toMatchObject({ editInstallments: false, pay: true });
    expect(err(await pay('salesA', nd, 2, '800001'))).toEqual({ s: 400, code: 'VALIDATION_FAILED' });
    expect(fields(await pay('salesA', nd, 1, '1000', { paidOn: day(2) }))).toEqual(['paidOn']);
    expect(fields(await a('salesA').post(C + '/' + d.id + '/payments', { installmentId: other.installments[0]!.id, paidOn: day(0), amountVnd: '1000' }))).toEqual(['installmentId']);
    expect((await get('salesA', d.id)).paidVnd).toBe('300000');
  });
  it('thu đủ => PAID; Kinh doanh KHÔNG huỷ được lần thu (403); Kế toán huỷ kèm lý do => trở lại ACTIVE, lần thu còn nguyên và được đánh dấu đã huỷ', async () => {
    const d = await manual();
    expect((await pay('salesA', d, 1, '330000')).status).toBe(201);
    const full = (await pay('acctA', d, 2, '770000')).body.data as Detail;
    expect(full).toMatchObject({ status: 'PAID', paidVnd: '1100000', remainingVnd: '0' });
    expect(full.can.pay).toBe(false);
    const p = full.payments.find((x) => x.amountVnd === '770000')!;
    expect(err(await a('salesA').post(C + '/' + d.id + '/payments/' + p.id + '/void', { reason: 'Ghi nhầm' }))).toEqual({ s: 403, code: 'FORBIDDEN' });
    expect((await a('acctA').post(C + '/' + d.id + '/payments/' + p.id + '/void', { reason: '' })).status).toBe(400);
    const v = await a('acctA').post(C + '/' + d.id + '/payments/' + p.id + '/void', { reason: 'Ghi nhầm số tiền (thử)' });
    expect(v.status).toBe(200);
    const nd = v.body.data as Detail;
    expect(nd).toMatchObject({ status: 'ACTIVE', paidVnd: '330000', remainingVnd: '770000' });
    expect(nd.payments.map((x) => [x.amountVnd, x.voided, x.voidReason]).sort()).toEqual([['330000', false, null], ['770000', true, 'Ghi nhầm số tiền (thử)']]);
    expect(err(await a('acctA').post(C + '/' + d.id + '/payments/' + p.id + '/void', { reason: 'Lần hai' }))).toEqual({ s: 409, code: 'CONTRACT_STATE' });
    expect((await history(d.id)).map((h) => h.kind)).toEqual(['Tạo hợp đồng', 'Ghi nhận thanh toán', 'Ghi nhận thanh toán', 'Huỷ lần thu']);
  });
  it('hai lần ghi thu song song không làm tổng đã thu vượt giá trị hợp đồng', async () => {
    const d = await manual();
    const rs = await Promise.all([pay('salesA', d, 1, '700000'), pay('acctA', d, 2, '700000')]);
    expect(rs.map((r) => r.status).sort()).not.toEqual([201, 201]);
    const nd = await get('acctA', d.id);
    expect(BigInt(nd.paidVnd) <= BigInt(nd.totalVnd)).toBe(true);
  });
});

describe('PATCH /contracts/:id và POST /contracts/:id/cancel (mục 6.8, 7)', () => {
  it('người phụ trách sửa tên và các đợt khi chưa có lần thu; version cũ => 409; có lần thu rồi thì chỉ Quản trị sửa được các đợt', async () => {
    const d = await manual();
    const u = await a('salesA').patch(C + '/' + d.id, { version: 1, name: 'Tên mới', installments: split('550000', '550000') });
    expect(u.status).toBe(200);
    expect((u.body.data as Detail).installments.map((i) => i.amountVnd)).toEqual(['550000', '550000']);
    expect(err(await a('salesA').patch(C + '/' + d.id, { version: 1, name: 'Cũ' }))).toEqual({ s: 409, code: 'CONTRACT_VERSION_CONFLICT' });
    const paid = (await pay('salesA', u.body.data as Detail, 1, '100000')).body.data as Detail;
    expect(err(await a('salesA').patch(C + '/' + d.id, { version: paid.version, installments: split('500000', '600000') }))).toEqual({ s: 403, code: 'FORBIDDEN' });
    expect((await a('crmAdmin').patch(C + '/' + d.id, { version: paid.version, installments: split('500000', '600000') })).status).toBe(200);
  });
  it('giá trị hợp đồng và người phụ trách: chỉ Quản trị; Kế toán không sửa được thông tin (403); giá trị mới không được nhỏ hơn số đã thu', async () => {
    const d = await manual();
    expect(err(await a('salesA').patch(C + '/' + d.id, { version: 1, subtotalVnd: '2000000', vatVnd: '200000', installments: split('1100000', '1100000') }))).toEqual({ s: 403, code: 'FORBIDDEN' });
    expect(err(await a('salesA').patch(C + '/' + d.id, { version: 1, ownerId: fx.empB }))).toEqual({ s: 403, code: 'FORBIDDEN' });
    expect(err(await a('acctA').patch(C + '/' + d.id, { version: 1, name: 'Kế toán sửa' }))).toEqual({ s: 403, code: 'FORBIDDEN' });
    const paid = (await pay('salesA', d, 1, '330000')).body.data as Detail;
    expect(fields(await a('crmAdmin').patch(C + '/' + d.id, { version: paid.version, subtotalVnd: '200000', vatVnd: '20000', installments: split('110000', '110000') }))).toEqual(['subtotalVnd']);
    const up = await a('crmAdmin').patch(C + '/' + d.id, { version: paid.version, subtotalVnd: '2000000', vatVnd: '200000', installments: split('1100000', '1100000'), ownerId: fx.empB });
    expect(up.status).toBe(200);
    expect(up.body.data).toMatchObject({ totalVnd: '2200000', paidVnd: '330000', owner: { id: fx.empB } });
    expect(err(await a('salesA').get(C + '/' + d.id))).toEqual({ s: 404, code: 'CONTRACT_NOT_FOUND' });
  });
  it('huỷ hợp đồng: chỉ Quản trị, bắt buộc lý do; sau khi huỷ không ghi thu, không sửa; dữ liệu còn nguyên; cơ hội KHÔNG tự mở lại', async () => {
    const { opp, quoteId } = await sentQuote();
    const d = (await a('salesA').post(C, quoteBody(quoteId, { signedUrl: URL_OK, handoverToId: techD }))).body.data as Detail;
    expect(err(await a('salesA').post(C + '/' + d.id + '/cancel', { version: d.version, reason: 'Khách đổi ý' }))).toEqual({ s: 403, code: 'FORBIDDEN' });
    expect((await a('crmAdmin').post(C + '/' + d.id + '/cancel', { version: d.version, reason: ' ' })).status).toBe(400);
    const r = await a('crmAdmin').post(C + '/' + d.id + '/cancel', { version: d.version, reason: 'Khách đổi ý (thử)' });
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ status: 'CANCELLED', cancelReason: 'Khách đổi ý (thử)', can: { update: false, editInstallments: false, manage: false, pay: false, voidPayment: false } });
    expect(err(await pay('crmAdmin', r.body.data as Detail, 1, '1000'))).toEqual({ s: 409, code: 'CONTRACT_STATE' });
    expect(err(await a('crmAdmin').patch(C + '/' + d.id, { version: r.body.data.version, name: 'Sửa sau huỷ' }))).toEqual({ s: 409, code: 'CONTRACT_STATE' });
    expect(await prisma.contractInstallment.count({ where: { contractId: d.id } })).toBe(2);
    expect((await prisma.opportunity.findUniqueOrThrow({ where: { id: opp.id }, select: { status: true } })).status).toBe('WON');
    // Báo giá được lập hợp đồng mới sau khi hợp đồng cũ đã huỷ (chỉ mục duy nhất chỉ tính hợp đồng còn hiệu lực).
    expect((await a('salesA').post(C, quoteBody(quoteId))).status).toBe(201);
  });
});

describe('Rào chắn ở tầng CSDL (migration 20261223000000_contracts)', () => {
  const raw = (sql: string) => prisma.$executeRawUnsafe(sql);
  it('không xoá được hợp đồng, lần thu; lịch sử chỉ thêm (không sửa, không xoá); lần thu không sửa được số tiền', async () => {
    const d = await manual();
    const p = ((await pay('salesA', d, 1, '100000')).body.data as Detail).payments[0]!;
    await expect(raw(`DELETE FROM contract_payment WHERE id = '${p.id}'`)).rejects.toThrow();
    await expect(raw(`UPDATE contract_payment SET amount_vnd = 1 WHERE id = '${p.id}'`)).rejects.toThrow();
    await expect(raw(`DELETE FROM contract WHERE id = '${d.id}'`)).rejects.toThrow();
    await expect(raw(`UPDATE contract_change SET summary = 'x' WHERE contract_id = '${d.id}'`)).rejects.toThrow();
    await expect(raw(`DELETE FROM contract_change WHERE contract_id = '${d.id}'`)).rejects.toThrow();
    expect((await get('salesA', d.id)).paidVnd).toBe('100000');
  });
  it('lần thu phải trỏ tới đợt của CHÍNH hợp đồng đó; tổng tiền hợp đồng phải bằng trước VAT + VAT', async () => {
    const d = await manual(); const other = await manual();
    await expect(raw(`INSERT INTO contract_payment (contract_id, installment_id, paid_on, amount_vnd, created_by) VALUES ('${d.id}', '${other.installments[0]!.id}', CURRENT_DATE, 1000, '${fx.empA}')`)).rejects.toThrow();
    await expect(raw(`UPDATE contract SET total_vnd = total_vnd + 1 WHERE id = '${d.id}'`)).rejects.toThrow();
  });
});
