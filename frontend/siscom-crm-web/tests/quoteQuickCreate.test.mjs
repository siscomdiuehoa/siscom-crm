// Run: node --test tests/quoteQuickCreate.test.mjs   (cũng chạy trong CI qua import ở tests/quotesApiUi.test.mjs — không đổi danh sách tệp của CI)
// Báo giá — "Tạo báo giá" một bước (docs/QUOTES_DESIGN.md mục 27): chọn khách + loại + hạng mục; cơ hội được tạo ngầm (hoặc dùng cơ hội đang mở),
// rồi lập báo giá trên cơ hội đó. Phần thuần (không React): kiểm biểu mẫu, lọc cơ hội dùng được, điều phối hai lệnh gọi.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import './quoteQuickCreateUi.test.mjs'; // phần giao diện: chạy kèm trong CI
import { NEW_OPPORTUNITY, EMPTY_QUICK, validateQuick, eligibleOpportunities, runQuickCreate } from '../src/features/quotes/quoteQuickCreate.js';
import { SHEET_ROWS, isBlankLine, padLines, stripBlank, remapLineErrors, parseGrid, pasteGrid } from '../src/features/quotes/quoteSheet.js';

const META = { types: [{ id: 't-supply', label: 'Cung cấp thiết bị, vật tư', requiresProject: false }, { id: 't-build', label: 'Thi công', requiresProject: true }] };
const form = (over = {}) => ({ ...EMPTY_QUICK, customerId: 'c1', templateId: 'tpl1', itemName: '  Ống gió vải xưởng A ', target: NEW_OPPORTUNITY, typeId: 't-supply', ...over });
// Hai controller giả: ghi lại lệnh gọi, trả kết quả định sẵn.
const fakes = ({ opp = { ok: true, data: { id: 'o-new', code: 'CH-0009', title: 'Ống gió vải xưởng A' } }, quote = { ok: true, data: { id: 'q1', code: 'BG-0007' } } } = {}) => {
  const calls = [];
  return {
    calls,
    opps: { getState: () => ({ meta: { data: META } }), create: async (f) => { calls.push(['opp', f]); return opp; } },
    quotes: { create: async (oppId, f) => { calls.push(['quote', oppId, f]); return quote; } },
  };
};

describe('Tạo báo giá một bước — kiểm biểu mẫu', () => {
  it('thiếu khách, loại báo giá, hạng mục => lỗi theo trường; chưa chọn cơ hội đích => lỗi', () => {
    assert.deepEqual(validateQuick({ ...EMPTY_QUICK }, META), { customerId: 'Chọn khách hàng.', templateId: 'Chọn loại báo giá.', itemName: 'Nhập hạng mục.', target: 'Chọn cơ hội để gắn báo giá.' });
  });
  it('hạng mục quá 120 ký tự => lỗi', () => {
    assert.equal(validateQuick(form({ itemName: 'x'.repeat(121) }), META).itemName, 'Tối đa 120 ký tự.');
  });
  it('tạo cơ hội mới: bắt buộc loại cơ hội; loại có thi công bắt buộc tên dự án và phạm vi chào', () => {
    assert.deepEqual(validateQuick(form({ typeId: '' }), META), { typeId: 'Chọn loại cơ hội' });
    assert.deepEqual(Object.keys(validateQuick(form({ typeId: 't-build' }), META)).sort(), ['offerScope', 'projectName']);
    assert.deepEqual(validateQuick(form({ typeId: 't-build', projectName: 'Xưởng A', offerScope: 'Thi công ống gió' }), META), {});
  });
  it('gắn vào cơ hội có sẵn: không đòi loại cơ hội', () => {
    assert.deepEqual(validateQuick(form({ target: 'o-old', typeId: '' }), META), {});
  });
});

describe('Tạo báo giá một bước — cơ hội dùng được', () => {
  it('chỉ lấy cơ hội đang mở, xem đầy đủ và người dùng được lập báo giá trên đó', () => {
    const items = [
      { id: 'a', status: 'OPEN', access: 'FULL' }, { id: 'b', status: 'WON', access: 'FULL' }, { id: 'c', status: 'OPEN', access: 'TASK' }, { id: 'd', status: 'OPEN', access: 'FULL' },
    ];
    assert.deepEqual(eligibleOpportunities(items, (o) => o.id !== 'd').map((o) => o.id), ['a']);
    assert.deepEqual(eligibleOpportunities(null, () => true), []);
  });
});

describe('Tạo báo giá một bước — điều phối', () => {
  it('biểu mẫu còn lỗi => không gọi máy chủ', async () => {
    const f = fakes();
    const r = await runQuickCreate(f, form({ templateId: '' }));
    assert.equal(r.ok, false); assert.equal(r.invalid, true); assert.equal(r.fieldErrors.templateId, 'Chọn loại báo giá.');
    assert.deepEqual(f.calls, []);
  });
  it('gắn vào cơ hội có sẵn => chỉ gọi lập báo giá trên cơ hội đó', async () => {
    const f = fakes();
    const r = await runQuickCreate(f, form({ target: 'o-old' }));
    assert.deepEqual(f.calls, [['quote', 'o-old', { templateId: 'tpl1', itemName: 'Ống gió vải xưởng A' }]]);
    assert.equal(r.ok, true); assert.equal(r.data.id, 'q1'); assert.equal(r.createdOpportunity, null);
  });
  it('tạo mới => tạo cơ hội (tiêu đề = hạng mục, không điền giá trị) rồi lập báo giá trên cơ hội vừa tạo', async () => {
    const f = fakes();
    const r = await runQuickCreate(f, form());
    assert.equal(f.calls.length, 2);
    assert.deepEqual(f.calls[0], ['opp', { customerId: 'c1', title: 'Ống gió vải xưởng A', typeId: 't-supply', isProjectLinked: false, projectName: '', offerScope: '', needSummary: '', expectedAmount: '', expectedCloseDate: '' }]);
    assert.deepEqual(f.calls[1], ['quote', 'o-new', { templateId: 'tpl1', itemName: 'Ống gió vải xưởng A' }]);
    assert.equal(r.ok, true); assert.equal(r.data.code, 'BG-0007'); assert.equal(r.createdOpportunity.code, 'CH-0009');
  });
  it('tạo cơ hội thất bại => không lập báo giá; lỗi "tiêu đề" hiện ở ô hạng mục', async () => {
    const f = fakes({ opp: { ok: false, error: { title: 'Không tạo được', message: 'x' }, fieldErrors: { title: 'Tiêu đề không hợp lệ', customerId: 'Khách chưa có người phụ trách' } } });
    const r = await runQuickCreate(f, form());
    assert.equal(f.calls.length, 1);
    assert.equal(r.ok, false); assert.equal(r.stage, 'opportunity'); assert.equal(r.createdOpportunity, null);
    assert.deepEqual(r.fieldErrors, { itemName: 'Tiêu đề không hợp lệ', customerId: 'Khách chưa có người phụ trách' });
  });
  it('cơ hội đã tạo nhưng lập báo giá thất bại => trả về cơ hội đã tạo để lần thử lại KHÔNG tạo cơ hội thứ hai', async () => {
    const f = fakes({ quote: { ok: false, error: { title: 'Không có quyền', message: 'Chỉ người phụ trách cơ hội được lập báo giá.' }, fieldErrors: {} } });
    const r = await runQuickCreate(f, form());
    assert.equal(r.ok, false); assert.equal(r.stage, 'quote'); assert.equal(r.createdOpportunity.id, 'o-new'); assert.equal(r.error.title, 'Không có quyền');
    // Thử lại với cơ hội đã tạo làm đích
    const g = fakes();
    await runQuickCreate(g, form({ target: r.createdOpportunity.id }));
    assert.deepEqual(g.calls.map((c) => c[0]), ['quote']);
  });
  it('bấm trùng (controller báo duplicate) => trả duplicate, không báo lỗi', async () => {
    const f = fakes({ opp: { ok: false, duplicate: true } });
    assert.deepEqual(await runQuickCreate(f, form()), { ok: false, duplicate: true });
  });
});

// ───── Trang "Tạo báo giá" (#/quotes/new): soạn ngay trên một trang, lưu một lần ─────
import { draftFromTemplate, mergeDraft, runQuickSave, mergeProgress } from '../src/features/quotes/quoteQuickCreate.js';
import { fromVersion, emptyLine } from '../src/features/quotes/quotesModel.js';

const TPLX = { id: 'tpl1', name: 'Ống gió vải', title: 'BẢNG BÁO GIÁ', intro: 'Kính gửi Quý khách', defaultTerms: 'Giá chưa gồm vận chuyển', defaultValidDays: 15, defaultVat: 8, vatMode: 'QUOTE', columns: [{ key: 'dk', label: 'Đường kính', unit: 'mm' }] };
// Bản nháp v1 máy chủ trả về sau khi tạo báo giá: đã điền sẵn khách, người báo giá, ngày, điều khoản.
const serverVersion = () => ({ versionNo: 1, status: 'DRAFT', vatMode: 'QUOTE', costVisible: true, columns: TPLX.columns, quoteDate: '2026-12-03', validUntil: '2026-12-18', projectName: null,
  client: { name: 'Chị Bình', contact: null, company: 'Công ty A', phone: '0900000001', email: null, address: 'Số 1 Đường X' }, quoter: { name: 'Nguyễn Văn Soạn', title: 'Kỹ sư bán hàng', phone: '0900000002', email: 'soan@example.test' },
  intro: 'Kính gửi Quý khách', terms: 'Giá chưa gồm vận chuyển', paymentInfo: 'STK 000111', note: null, lines: [] });
const itemLine = (over = {}) => ({ ...emptyLine('ITEM'), description: 'Ống gió D400', unit: 'm', quantity: '10', unitPriceVnd: '450000', ...over });

describe('Trang Tạo báo giá — bản nháp tại chỗ', () => {
  it('bản nháp dựng từ loại báo giá: đúng cột riêng và cách tính VAT; câu chào, điều khoản của loại hiện sẵn; người lập thấy ô giá vốn; chưa có dòng', () => {
    const v = draftFromTemplate(TPLX);
    // Trang truyền ngày hôm nay => ngày báo giá = hôm nay, hiệu lực = hôm nay + số ngày của loại (mặc định 15); không truyền => để trống như cũ.
    const d = draftFromTemplate({ ...TPLX, defaultValidDays: 15 }, '2026-12-20'); assert.deepEqual([d.quoteDate, d.validUntil, d.validDays], ['2026-12-20', '2027-01-04', 15]);
    assert.equal(draftFromTemplate({ ...TPLX, defaultValidDays: null }, '2026-12-20').validUntil, '2027-01-04', 'loại không ghi số ngày => 15');
    assert.equal(draftFromTemplate({ ...TPLX, defaultValidDays: 30 }, '2026-12-20').validUntil, '2027-01-19');
    assert.deepEqual([v.status, v.vatMode, v.costVisible, v.columns, v.intro, v.terms, v.lines], ['DRAFT', 'QUOTE', true, TPLX.columns, 'Kính gửi Quý khách', 'Giá chưa gồm vận chuyển', []]);
    const f = fromVersion(v);
    assert.deepEqual([f.clientName, f.quoterName, f.quoteDate, f.validUntil, f.vatPercent], ['', '', '', '', null]);
  });
  it('gộp: ô người dùng để trống lấy giá trị máy chủ điền sẵn; ô đã gõ, dòng hàng và VAT giữ của người dùng', () => {
    const user = { ...fromVersion(draftFromTemplate(TPLX)), clientName: 'Anh Cường', terms: 'Thanh toán 50 %', vatPercent: 8, lines: [itemLine()] };
    const m = mergeDraft(fromVersion(serverVersion()), user);
    assert.deepEqual([m.clientName, m.clientCompany, m.clientPhone, m.quoterName, m.quoteDate, m.validUntil, m.terms, m.intro, m.paymentInfo, m.vatPercent, m.lines.length, m.costVisible],
      ['Anh Cường', 'Công ty A', '0900000001', 'Nguyễn Văn Soạn', '2026-12-03', '2026-12-18', 'Thanh toán 50 %', 'Kính gửi Quý khách', 'STK 000111', 8, 1, true]);
  });
});

describe('Trang Tạo báo giá — lưu một lần', () => {
  const QUICK = () => form();
  const created = () => ({ id: 'q1', code: 'BG-0007', version: 1, opportunity: { id: 'o-new' }, versions: [serverVersion()] });
  const fakes2 = ({ quote = { ok: true, data: created() }, save = { ok: true, data: { ...created(), version: 2 } } } = {}) => {
    const f = fakes({ quote });
    f.quotes.save = async (q, no, body) => { f.calls.push(['save', q.id, no, body]); return save; };
    return f;
  };
  const draft = (over = {}) => ({ ...fromVersion(draftFromTemplate(TPLX)), vatPercent: 8, lines: [itemLine()], ...over });

  it('dòng hàng còn lỗi => báo lỗi tại ô, KHÔNG tạo cơ hội hay báo giá', async () => {
    const f = fakes2();
    const r = await runQuickSave(f, QUICK(), draft({ lines: [itemLine({ quantity: '' })] }), {});
    assert.equal(r.ok, false); assert.equal(r.invalid, true); assert.ok(r.fieldErrors['lines[0].quantity']);
    assert.deepEqual(f.calls, []);
  });
  it('lưu thành công: tạo cơ hội, tạo báo giá, rồi lưu nội dung đã gộp vào bản nháp v1', async () => {
    const f = fakes2();
    const r = await runQuickSave(f, QUICK(), draft({ clientName: 'Anh Cường' }), {});
    assert.deepEqual(f.calls.map((c) => c[0]), ['opp', 'quote', 'save']);
    const [, qid, no, body] = f.calls[2];
    assert.deepEqual([qid, no, body.clientName, body.clientCompany, body.quoterName, body.vatPercent, body.lines.length], ['q1', 1, 'Anh Cường', 'Công ty A', 'Nguyễn Văn Soạn', 8, 1]);
    assert.equal(r.ok, true); assert.equal(r.data.id, 'q1');
  });
  it('không gõ gì thêm (không dòng hàng, không sửa ô nào) => chỉ tạo, không gọi lưu', async () => {
    const f = fakes2();
    const r = await runQuickSave(f, QUICK(), fromVersion(draftFromTemplate(TPLX)), {});
    assert.deepEqual(f.calls.map((c) => c[0]), ['opp', 'quote']);
    assert.equal(r.ok, true);
  });
  it('đã tạo báo giá nhưng lưu nội dung lỗi => trả tiến độ; lần bấm sau CHỈ lưu, không tạo lại cơ hội / báo giá', async () => {
    const f = fakes2({ save: { ok: false, error: { title: 'Lỗi máy chủ', message: 'x' }, fieldErrors: {} } });
    const r = await runQuickSave(f, QUICK(), draft(), {});
    assert.equal(r.ok, false); assert.equal(r.stage, 'save'); assert.equal(r.progress.quote.id, 'q1'); assert.equal(r.progress.createdOpportunity.id, 'o-new');
    const g = fakes2();
    const r2 = await runQuickSave(g, QUICK(), draft(), r.progress);
    assert.deepEqual(g.calls.map((c) => c[0]), ['save']);
    assert.equal(r2.ok, true);
  });
  it('tạo cơ hội xong nhưng tạo báo giá lỗi => tiến độ giữ cơ hội; lần sau không tạo cơ hội thứ hai', async () => {
    const f = fakes2({ quote: { ok: false, error: { title: 'Không có quyền', message: 'x' }, fieldErrors: {} } });
    const r = await runQuickSave(f, QUICK(), draft(), {});
    assert.equal(r.stage, 'quote'); assert.equal(r.progress.createdOpportunity.id, 'o-new'); assert.equal(r.progress.quote, undefined);
    const g = fakes2();
    await runQuickSave(g, QUICK(), draft(), r.progress);
    assert.deepEqual(g.calls.map((c) => c[0]), ['quote', 'save']);
    assert.equal(g.calls[0][1], 'o-new');
  });
});

import { parseQuotesRoute } from '../src/features/quotes/quotesModel.js';
describe('Trang Tạo báo giá — địa chỉ', () => {
  it('#/quotes/new là trang tạo; các địa chỉ báo giá khác không đổi', () => {
    assert.deepEqual(parseQuotesRoute(['quotes', 'new']), { page: 'quotes', create: true });
    assert.deepEqual(parseQuotesRoute(['quotes']), { page: 'quotes' });
    assert.deepEqual(parseQuotesRoute(['quotes', 'abc']), { page: 'quotes', id: 'abc' });
    assert.deepEqual(parseQuotesRoute(['quotes', 'abc', 'print', '2']), { page: 'quotes', id: 'abc', print: '2' });
  });
});

import { clientPrefill } from '../src/features/quotes/quoteQuickCreate.js';
describe('Trang Tạo báo giá — chọn khách là tự điền khối khách hàng in trên báo giá', () => {
  const C = { id: 'c1', name: 'Công ty TNHH A', short: 'Cty A', phone: '028 1111', email: 'cty@example.test', address: 'Số 1 Đường X' };
  it('có người liên hệ chính: tên / điện thoại / email lấy của người liên hệ; công ty và địa chỉ lấy của khách (đúng quy tắc máy chủ, mục 4.3)', () => {
    assert.deepEqual(clientPrefill(C, { fullName: 'Chị Bình', phone: '0900000001', email: null }),
      { clientName: 'Chị Bình', clientCompany: 'Công ty TNHH A', clientPhone: '0900000001', clientEmail: 'cty@example.test', clientAddress: 'Số 1 Đường X' });
  });
  it('không có người liên hệ: tên để trống, điện thoại / email của khách', () => {
    assert.deepEqual(clientPrefill(C, null), { clientName: '', clientCompany: 'Công ty TNHH A', clientPhone: '028 1111', clientEmail: 'cty@example.test', clientAddress: 'Số 1 Đường X' });
  });
  it('chưa chọn khách => mọi ô trống (bỏ chọn khách thì xoá phần đã tự điền)', () => {
    assert.deepEqual(clientPrefill(null, null), { clientName: '', clientCompany: '', clientPhone: '', clientEmail: '', clientAddress: '' });
  });
});

describe('Trang Tạo báo giá — khách hàng mới (chưa có trong CRM)', () => {
  const NC = { name: '  Công ty TNHH Mới ', contactName: 'Anh Dũng', phone: '0911 222 333' };
  const quickNew = (over = {}) => ({ ...EMPTY_QUICK, newCustomer: NC, templateId: 'tpl1', itemName: 'Quạt hút', target: NEW_OPPORTUNITY, typeId: 't-supply', ...over });
  const createdQ = () => ({ id: 'q1', code: 'BG-0007', version: 1, opportunity: { id: 'o-new' }, versions: [] });
  const fakes3 = ({ customer = { ok: true, customer: { id: 'c-new', code: 'KH-00099', name: 'Công ty TNHH Mới' } } } = {}) => {
    const f = fakes({ quote: { ok: true, data: createdQ() } });
    f.customers = { create: async (nc) => { f.calls.push(['customer', nc]); return customer; } };
    return f;
  };
  const blank = () => fromVersion(draftFromTemplate(TPLX));

  it('kiểm biểu mẫu: khách mới phải có tên công ty (tối đa 200 ký tự); không đòi chọn khách có sẵn', () => {
    assert.deepEqual(validateQuick(quickNew(), META), {});
    assert.deepEqual(validateQuick(quickNew({ newCustomer: { name: ' ', contactName: '', phone: '' } }), META), { newCustomerName: 'Nhập tên công ty / khách hàng.' });
    assert.equal(validateQuick(quickNew({ newCustomer: { name: 'x'.repeat(201) } }), META).newCustomerName, 'Tối đa 200 ký tự.');
  });
  it('lưu: tạo khách hàng TRƯỚC, rồi cơ hội mới cho khách đó, rồi báo giá', async () => {
    const f = fakes3();
    const r = await runQuickSave(f, quickNew(), blank(), {});
    assert.deepEqual(f.calls.map((c) => c[0]), ['customer', 'opp', 'quote']);
    assert.deepEqual(f.calls[0][1], { name: 'Công ty TNHH Mới', contactName: 'Anh Dũng', phone: '0911 222 333', email: '', address: '' });
    assert.equal(f.calls[1][1].customerId, 'c-new');
    assert.equal(r.ok, true); assert.equal(r.progress.createdCustomer.code, 'KH-00099');
  });
  it('biểu mẫu còn lỗi (thiếu hạng mục) => KHÔNG tạo khách hàng', async () => {
    const f = fakes3();
    const r = await runQuickSave(f, quickNew({ itemName: '' }), blank(), {});
    assert.equal(r.invalid, true); assert.deepEqual(f.calls, []);
  });
  it('tạo khách hàng lỗi (ví dụ trùng) => dừng, không tạo cơ hội / báo giá; lỗi tên hiện ở ô tên khách mới', async () => {
    const f = fakes3({ customer: { ok: false, error: { title: 'Trùng khách hàng', message: 'x' }, fieldErrors: { name: 'Tên đã có' } } });
    const r = await runQuickSave(f, quickNew(), blank(), {});
    assert.deepEqual(f.calls.map((c) => c[0]), ['customer']);
    assert.equal(r.stage, 'customer'); assert.equal(r.error.title, 'Trùng khách hàng'); assert.equal(r.fieldErrors.newCustomerName, 'Tên đã có');
  });
  it('khách đã tạo nhưng bước sau lỗi => lần bấm lại KHÔNG tạo khách thứ hai', async () => {
    const f = fakes3(); f.opps.create = async (x) => { f.calls.push(['opp', x]); return { ok: false, error: { title: 'Lỗi máy chủ', message: 'x' }, fieldErrors: {} }; };
    const r = await runQuickSave(f, quickNew(), blank(), {});
    assert.equal(r.stage, 'opportunity'); assert.equal(r.progress.createdCustomer.id, 'c-new');
    const g = fakes3();
    const r2 = await runQuickSave(g, quickNew(), blank(), r.progress);
    assert.deepEqual(g.calls.map((c) => c[0]), ['opp', 'quote']);
    assert.equal(g.calls[0][1].customerId, 'c-new'); assert.equal(r2.ok, true);
  });
});

describe('Bảng dòng hàng kiểu bảng tính (trang Tạo báo giá)', () => {
  const L = (o = {}) => ({ ...emptyLine(), ...o });
  it('mở sẵn 15 hàng trống; hàng trống = hàng chưa gõ gì (kể cả chỉ có khoảng trắng); dòng nhóm không bao giờ là hàng trống', () => {
    assert.equal(SHEET_ROWS, 15);
    const p = padLines([L({ description: 'A' })], SHEET_ROWS);
    assert.equal(p.length, 15); assert.equal(p[0].description, 'A'); assert.ok(p.slice(1).every(isBlankLine));
    assert.equal(padLines(p, 3).length, 15, 'đã đủ thì không thêm, không cắt');
    assert.equal(isBlankLine(L({ description: '  ', extra: { dk: ' ' } })), true);
    for (const o of [{ description: 'x' }, { quantity: '1' }, { unitPriceVnd: '5' }, { costPriceVnd: '1' }, { unit: 'm' }, { note: 'n' }, { vatPercent: 8 }, { extra: { dk: '300' } }]) assert.equal(isBlankLine(L(o)), false, JSON.stringify(o));
    assert.equal(isBlankLine(emptyLine('SECTION')), false);
  });
  it('khi lưu: bỏ hàng trống (cả hàng trống xen giữa), giữ thứ tự; lỗi của máy chủ / kiểm tại chỗ được trả về đúng hàng đang hiện', () => {
    const lines = [L(), L({ description: 'A' }), L(), L({ description: 'B' }), L()];
    const r = stripBlank(lines);
    assert.deepEqual(r.lines.map((l) => l.description), ['A', 'B']); assert.deepEqual(r.kept, [1, 3]);
    assert.deepEqual(remapLineErrors({ 'lines[0].quantity': 'q', 'lines[1].unitPriceVnd': 'p', vatPercent: 'v', lines: 'x' }, r.kept), { 'lines[1].quantity': 'q', 'lines[3].unitPriceVnd': 'p', vatPercent: 'v', lines: 'x' });
  });
  it('dán từ Excel: một ô => để trình duyệt tự dán (null); nhiều ô => lưới theo tab / xuống dòng, bỏ dòng trống cuối', () => {
    assert.equal(parseGrid('Ống gió'), null); assert.equal(parseGrid(''), null); assert.equal(parseGrid('Ống gió\r\n'), null);
    assert.deepEqual(parseGrid('A\tm\t2\r\nB\tcái\t3\r\n'), [['A', 'm', '2'], ['B', 'cái', '3']]);
    assert.deepEqual(parseGrid('A\nB'), [['A'], ['B']]);
  });
  it('dán lưới vào bảng từ ô đang đứng: điền sang phải theo thứ tự cột, xuống dưới theo hàng; cột không nhập được (Thành tiền) bị bỏ qua; thiếu hàng thì thêm; không đè kiểu dòng nhóm', () => {
    const keys = ['description', 'extra.dk', 'unit', 'quantity', 'unitPriceVnd', null, 'note'];
    const lines = [L({ description: 'cũ', note: 'giữ' }), emptyLine('SECTION'), L()];
    const out = pasteGrid(lines, 0, keys.slice(2), [['m', '2', '1.000', '2.000', 'ghi chú'], ['x', 'y'], ['cái', '3'], ['bộ', '4']]);
    assert.deepEqual([out[0].description, out[0].unit, out[0].quantity, out[0].unitPriceVnd, out[0].note], ['cũ', 'm', '2', '1.000', 'ghi chú']);
    assert.equal(out[1].kind, 'SECTION'); assert.equal(out[1].description, '', 'dán từ cột ĐVT không ghi vào dòng nhóm');
    assert.deepEqual([out[2].unit, out[2].quantity], ['cái', '3']);
    assert.equal(out.length, 4); assert.deepEqual([out[3].kind, out[3].unit, out[3].quantity], ['ITEM', 'bộ', '4']);
    const ex = pasteGrid([L()], 0, keys, [[' Ống ', '300']]);
    assert.deepEqual([ex[0].description, ex[0].extra.dk], ['Ống', '300']);
    assert.equal(lines[0].unit, '', 'không sửa mảng gốc');
  });
});

// ───── PR277-R1 (ChatGPT, 07/12/2026) ─────
describe('PR277-R1 — tạo khách / cơ hội / báo giá: giữ tiến độ, không tự thử lại mù quáng, cảnh báo người liên hệ', () => {
  const NC = { name: 'Công ty TNHH Mới', contactName: 'Anh Dũng', phone: '0911 222 333' };
  const quickNew = (over = {}) => ({ ...EMPTY_QUICK, newCustomer: NC, templateId: 'tpl1', itemName: 'Quạt hút', target: NEW_OPPORTUNITY, typeId: 't-supply', ...over });
  const CUST = { ok: true, customer: { id: 'c-new', code: 'KH-00099', name: 'Công ty TNHH Mới' } };
  const blank = () => fromVersion(draftFromTemplate(TPLX));
  const fk = ({ customer = CUST, opp, quote } = {}) => {
    const f = fakes({ quote: quote || { ok: true, data: { id: 'q1', code: 'BG-0007', version: 1, opportunity: { id: 'o-new' }, versions: [] } } });
    f.customers = { create: async (nc) => { f.calls.push(['customer', nc]); return customer; } };
    if (opp) f.opps.create = async (x) => { f.calls.push(['opp', x]); return opp; };
    return f;
  };
  const NET = { ok: false, error: { kind: 'network', title: 'Lỗi kết nối', message: 'x' }, fieldErrors: {} };
  const DEFINITE = { ok: false, error: { kind: 'validation', title: 'Sai', message: 'x' }, fieldErrors: {} };

  it('BIZ-01: báo trùng (đang lưu dở) ở bước cơ hội KHÔNG làm mất khách vừa tạo — gộp tiến độ không bao giờ bỏ phần đã có', async () => {
    const f = fk({ opp: { ok: false, duplicate: true } });
    const r = await runQuickSave(f, quickNew(), blank(), {});
    assert.equal(r.duplicate, true); assert.equal(r.progress.createdCustomer.id, 'c-new', 'kết quả trùng vẫn mang khách đã tạo');
    const merged = mergeProgress({}, r.progress); assert.equal(merged.createdCustomer.id, 'c-new');
    const keep = mergeProgress({ createdCustomer: { id: 'c-new' }, createdOpportunity: { id: 'o-1' } }, { createdCustomer: { id: 'c-new' } });
    assert.equal(keep.createdOpportunity.id, 'o-1', 'lần trả về cũ hơn không xoá cơ hội đã có');
    assert.deepEqual(mergeProgress({ a: 1 }, undefined), { a: 1 });
  });

  it('BIZ-02: mất kết nối khi tạo khách => không rõ máy chủ đã lưu chưa: dừng, đánh dấu uncertain, KHÔNG tự tạo lại', async () => {
    const f = fk({ customer: NET });
    const r = await runQuickSave(f, quickNew(), blank(), {});
    assert.equal(r.stage, 'customer'); assert.equal(r.unknown, true); assert.equal(r.progress.uncertain, 'customer');
    const g = fk(); const r2 = await runQuickSave(g, quickNew(), blank(), r.progress);
    assert.deepEqual(g.calls, [], 'chưa xác nhận => không gọi máy chủ'); assert.equal(r2.uncertain, 'customer'); assert.equal(r2.ok, false);
    const h = fk(); const r3 = await runQuickSave(h, quickNew(), blank(), { ...r.progress, uncertain: null });
    assert.deepEqual(h.calls.map((c) => c[0]), ['customer', 'opp', 'quote']); assert.equal(r3.ok, true);
  });
  it('BIZ-02: mất kết nối khi tạo cơ hội / báo giá => giữ khách + cơ hội đã có, chặn thử lại tới khi người dùng xác nhận', async () => {
    const f = fk({ opp: NET });
    const r = await runQuickSave(f, quickNew(), blank(), {});
    assert.deepEqual([r.stage, r.unknown, r.progress.uncertain, r.progress.createdCustomer.id], ['opportunity', true, 'opportunity', 'c-new']);
    const g = fk({ quote: NET.ok === false ? { ...NET } : NET }); g.opps.create = async (x) => { g.calls.push(['opp', x]); return { ok: true, data: { id: 'o-9', code: 'CH-0009' } }; };
    const r2 = await runQuickSave(g, quickNew(), blank(), { createdCustomer: CUST.customer });
    assert.deepEqual([r2.stage, r2.unknown, r2.progress.uncertain, r2.progress.createdOpportunity.id], ['quote', true, 'quote', 'o-9']);
    const h = fk(); const r3 = await runQuickSave(h, quickNew(), blank(), r2.progress);
    assert.deepEqual(h.calls, [], 'cơ hội đã tạo, báo giá chưa rõ: chưa xác nhận thì không gọi');
    assert.equal(r3.uncertain, 'quote');
  });
  it('BIZ-02: lỗi RÕ RÀNG (máy chủ từ chối) không phải mất kết nối => không đánh dấu uncertain, thử lại bình thường', async () => {
    const f = fk({ customer: DEFINITE }); const r = await runQuickSave(f, quickNew(), blank(), {});
    assert.equal(r.unknown, undefined); assert.equal(r.progress.uncertain, undefined);
  });

  it('BIZ-03: người liên hệ lưu lỗi khi khách đã tạo => vẫn đi tiếp, tiến độ mang cảnh báo; không tạo lại khách', async () => {
    const f = fk({ customer: { ...CUST, contactError: { message: 'Không lưu được người liên hệ' } } });
    const r = await runQuickSave(f, quickNew(), blank(), {});
    assert.equal(r.ok, true); assert.equal(r.progress.contactWarning, 'Không lưu được người liên hệ');
    assert.equal(f.calls.filter((c) => c[0] === 'customer').length, 1);
  });
  it('BIZ-03: cảnh báo người liên hệ còn giữ khi bước sau lỗi, và lần bấm lại không tạo khách thứ hai', async () => {
    const f = fk({ customer: { ...CUST, contactError: { message: 'M' } }, opp: DEFINITE });
    const r = await runQuickSave(f, quickNew(), blank(), {});
    assert.equal(r.progress.contactWarning, 'M'); assert.equal(r.stage, 'opportunity');
    const g = fk(); const r2 = await runQuickSave(g, quickNew(), blank(), r.progress);
    assert.deepEqual(g.calls.map((c) => c[0]), ['opp', 'quote']); assert.equal(r2.progress.contactWarning, 'M');
  });

  it('FE-01: dán TSV từ Excel — ô có tab, xuống dòng, dấu ngoặc kép (Excel bọc ô trong "…" và nhân đôi dấu ")', () => {
    assert.deepEqual(parseGrid('A\t"x\ty"\t3\r\nB\t"dòng 1\ndòng 2"\t4\r\n'), [['A', 'x\ty', '3'], ['B', 'dòng 1\ndòng 2', '4']]);
    assert.deepEqual(parseGrid('"Ống ""D400"""\tm\r\n"c,d"\tcái'), [['Ống "D400"', 'm'], ['c,d', 'cái']]);
    assert.deepEqual(parseGrid('a\t\t"b"'), [['a', '', 'b']], 'ô rỗng giữa hai tab vẫn là một ô');
    assert.deepEqual(parseGrid('"một ô\nhai dòng"'), [['một ô\nhai dòng']], 'một ô bọc ngoặc kép: bỏ ngoặc, giữ xuống dòng');
    assert.equal(parseGrid('Ống gió'), null); assert.equal(parseGrid('a\r\n'), null);
    assert.deepEqual(parseGrid('abc"def\tg'), [['abc"def', 'g']], 'dấu " giữa ô không bọc => giữ nguyên');
    assert.deepEqual(parseGrid('A\tB\n\n'), [['A', 'B']], 'bỏ dòng trống cuối');
  });
});
