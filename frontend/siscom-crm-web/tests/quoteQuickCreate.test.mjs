// Run: node --test tests/quoteQuickCreate.test.mjs   (cũng chạy trong CI qua import ở tests/quotesApiUi.test.mjs — không đổi danh sách tệp của CI)
// Báo giá — "Tạo báo giá" một bước (docs/QUOTES_DESIGN.md mục 27): chọn khách + loại + hạng mục; cơ hội được tạo ngầm (hoặc dùng cơ hội đang mở),
// rồi lập báo giá trên cơ hội đó. Phần thuần (không React): kiểm biểu mẫu, lọc cơ hội dùng được, điều phối hai lệnh gọi.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import './quoteQuickCreateUi.test.mjs'; // phần giao diện: chạy kèm trong CI
import { NEW_OPPORTUNITY, EMPTY_QUICK, validateQuick, eligibleOpportunities, runQuickCreate } from '../src/features/quotes/quoteQuickCreate.js';
import { SHEET_ROWS, isBlankLine, padLines, stripBlank, starterOf, starterLines, insertAbovePinned, remapLineErrors, parseGrid, pasteGrid } from '../src/features/quotes/quoteSheet.js';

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
import { fromVersion, emptyLine, toSaveBody, liveVnd } from '../src/features/quotes/quotesModel.js';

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
    assert.deepEqual([f.clientName, f.quoterName, f.quoteDate, f.validUntil, f.vatPercent], ['', '', '', '', 10]);   // VAT mặc định 10 % (Owner 07/12/2026)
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
  it('hàng mặc định của loại báo giá (mục 32): hàng điền sẵn ghim ở CUỐI bảng; hàng trống đệm và hàng thêm mới chèn LÊN TRÊN nó; chưa nhập số lượng thì coi như hàng trống', () => {
    const ST = { rows: 6, lines: [{ description: 'Phụ kiện mẫu', unit: 'm', unitPriceVnd: '12345', vatPercent: null }] };
    assert.equal(starterOf({ starter: ST }), ST);
    for (const bad of [null, {}, { starter: null }, { starter: { rows: '6', lines: ST.lines } }, { starter: { rows: 6, lines: [] } }, { starter: { rows: 6 } }]) assert.equal(starterOf(bad), null, JSON.stringify(bad));
    const pin = starterLines(ST);
    assert.deepEqual(pin, [{ ...emptyLine(), description: 'Phụ kiện mẫu', unit: 'm', unitPriceVnd: '12.345', pinned: true }]);
    assert.deepEqual(starterLines(null), []);
    const p = padLines(pin, ST.rows);
    assert.equal(p.length, 6); assert.equal(p[5].description, 'Phụ kiện mẫu'); assert.ok(p.slice(0, 5).every((l) => !l.pinned && isBlankLine(l)));
    const more = insertAbovePinned(p, L({ description: 'Ống thêm' }));
    assert.deepEqual(more.map((l) => l.description).slice(5), ['Ống thêm', 'Phụ kiện mẫu']);
    assert.deepEqual(insertAbovePinned([L({ description: 'A' })], L({ description: 'B' })).map((l) => l.description), ['A', 'B'], 'không có hàng ghim => thêm ở cuối như cũ');
    assert.equal(isBlankLine(pin[0]), true, 'chưa nhập số lượng => không lưu, không tính');
    assert.equal(isBlankLine({ ...pin[0], quantity: '3' }), false);
    assert.deepEqual(stripBlank(more).lines.map((l) => l.description), ['Ống thêm']);
    assert.equal(draftFromTemplate({ starter: ST }).starter, ST); assert.equal(draftFromTemplate({}).starter, null);
    assert.ok(!JSON.stringify(toSaveBody({ vatMode: 'QUOTE', vatPercent: 8, lines: [{ ...pin[0], quantity: '3' }] }, 1)).includes('pinned'), 'dấu ghim chỉ ở giao diện, không gửi máy chủ');
  });
  it('hàng điền sẵn có số lượng sẵn (Owner 07/12: dòng Vận chuyển, Lô, SL 1): hiện số lượng; chưa có đơn giá thì vẫn coi như hàng trống, nhập đơn giá thì được lưu', () => {
    const ST = { rows: 7, lines: [{ description: 'Phụ kiện mẫu', unit: 'm', unitPriceVnd: '12345', vatPercent: null, quantityFactor: '3.5', quantity: null }, { description: 'Vận chuyển', unit: 'Lô', unitPriceVnd: null, vatPercent: null, quantityFactor: null, quantity: '1' }] };
    const pin = starterLines(ST);
    assert.deepEqual(pin[1], { ...emptyLine(), description: 'Vận chuyển', unit: 'Lô', quantity: '1', pinned: true });
    assert.equal(pin[0].quantity, '', 'hàng tự tính khối lượng không nhận số lượng sẵn');
    const p = padLines(pin, ST.rows);
    assert.deepEqual(p.map((l) => l.description).slice(5), ['Phụ kiện mẫu', 'Vận chuyển'], 'Vận chuyển là hàng 7, dưới Phụ kiện');
    assert.deepEqual(insertAbovePinned(p, L({ description: 'Ống thêm' })).map((l) => l.description).slice(5), ['Ống thêm', 'Phụ kiện mẫu', 'Vận chuyển']);
    assert.equal(isBlankLine(pin[1]), true, 'có số lượng nhưng chưa có đơn giá => không lưu, không tính');
    assert.equal(isBlankLine({ ...pin[1], unitPriceVnd: '500.000' }), false);
    assert.equal(isBlankLine({ ...pin[1], quantity: '' , unitPriceVnd: '500.000' }), true, 'xoá số lượng => lại là hàng trống');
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

// ───── Tự tính giá theo loại báo giá (mục 28): diện tích ống = pi × D × (L + phần cộng thêm); số liệu ở đây là GIẢ, không phải giá thật.
describe('Tự tính giá ống gió vải (phần thuần)', async () => {
  const { priceLine, reprice, pricingInfo, isPriced, pricingOf, validatePricing } = await import('../src/features/quotes/quotePricing.js');
  const CFG = { kind: 'DUCT_AREA', diameterKey: 'dk', lengthKey: 'dai', pi: '3.14', extraLengthM: '0.5', calcUsdPerM2: '4', exchangeRate: '20000', factor: '2', costUsdPerM2: '3', bulkCostUsdPerM2: '2.5', bulkThresholdUsd: '1000' };
  const L = (dk, dai, quantity = '', over = {}) => ({ ...emptyLine(), extra: { dk, dai }, quantity, ...over });
  it('đơn giá một ống = diện tích × giá tính × tỷ giá × hệ số, làm tròn LÊN nghìn; giá vốn = diện tích × giá mua × tỷ giá, làm tròn đồng', () => {
    // S = 3,14 × 0,47 × (5,4 + 0,5) = 8,70722 m²; × 4 × 20000 × 2 = 1.393.155,2 => 1.394.000; vốn 8,70722 × 3 × 20000 = 522.433,2 => 522.433
    assert.deepEqual(priceLine(CFG, L('470', '5.4'), false), { unitPriceVnd: '1394000', costPriceVnd: '522433' });
    assert.deepEqual(priceLine(CFG, L('470', '5,4'), false), { unitPriceVnd: '1394000', costPriceVnd: '522433' }, 'dấu phẩy thập phân kiểu Việt Nam');
    assert.deepEqual(priceLine(CFG, L('500', '4.5'), false), { unitPriceVnd: '1256000', costPriceVnd: '471000' }, 'kết quả tròn sẵn thì giữ nguyên');
    assert.equal(priceLine(CFG, L('470', '5.4'), true).costPriceVnd, '435361', 'đơn lớn: dùng giá mua của đơn lớn');
    assert.equal(priceLine({ ...CFG, factor: '1.5' }, L('470', '5.4'), false).unitPriceVnd, '1045000', 'đổi hệ số => đổi giá bán');
  });
  it('thiếu / sai đường kính hoặc chiều dài => không tự tính (dòng nhập giá tay); không có cấu hình => không đụng gì', () => {
    for (const l of [L('', '5'), L('470', ''), L('abc', '5'), L('470', '-1'), L('0', '5'), emptyLine('SECTION')]) { assert.equal(isPriced(CFG, l), false); assert.equal(priceLine(CFG, l, false), null); }
    assert.equal(isPriced(null, L('470', '5')), false);
    const lines = [L('470', '5.4', '2', { unitPriceVnd: '99' })];
    assert.equal(reprice(null, lines), lines);
  });
  it('tính lại cả bảng: dòng có đường kính + chiều dài nhận đơn giá / giá vốn mới; dòng khác giữ nguyên; không có gì đổi => trả đúng mảng cũ', () => {
    const lines = [L('470', '5.4', '22'), { ...emptyLine(), description: 'Vận chuyển', quantity: '1', unitPriceVnd: '9.000.000' }, emptyLine()];
    const out = reprice(CFG, lines);
    assert.deepEqual([out[0].unitPriceVnd, out[0].costPriceVnd], ['1.394.000', '522.433']);
    assert.equal(out[1], lines[1]); assert.equal(out[2], lines[2]);
    assert.equal(reprice(CFG, out), out, 'ổn định: chạy lại không sinh mảng mới');
    assert.equal(reprice({ ...CFG, factor: '' }, out)[0].unitPriceVnd, '', 'tham số đang gõ dở => bỏ trống đơn giá, không giữ số cũ');
  });
  it('ngưỡng đơn lớn: tổng tiền mua vào (theo giá thường) của các dòng ống vượt ngưỡng => mọi dòng dùng giá mua của đơn lớn', () => {
    // một ống: 8,70722 m² × 3 USD = 26,12 USD; 22 ống = 574,68 (dưới 1000); 40 ống = 1044,87 (trên 1000)
    assert.deepEqual(pricingInfo(CFG, [L('470', '5.4', '22')]), { bulk: false, areaM2: '191.56', purchaseUsd: '574.68' });
    const big = [L('470', '5.4', '40'), L('470', '5.4', '')];
    assert.equal(pricingInfo(CFG, big).bulk, true);
    assert.deepEqual(reprice(CFG, big).map((l) => l.costPriceVnd), ['435.361', '435.361']);
  });
  it('tham số sale sửa được (hệ số, tỷ giá, giá tính): lấy từ cấu hình; kiểm số dương tối đa 4 chữ số thập phân', () => {
    assert.deepEqual(pricingOf({ pricing: CFG }), { factor: '2', exchangeRate: '20.000', calcUsdPerM2: '4' });
    assert.equal(pricingOf({ pricing: null }), null);
    assert.deepEqual(validatePricing({ factor: '1,25', exchangeRate: '20000', calcUsdPerM2: '4' }), {});
    assert.deepEqual(Object.keys(validatePricing({ factor: '', exchangeRate: '0', calcUsdPerM2: '1.23456' })).sort(), ['pricing.calcUsdPerM2', 'pricing.exchangeRate', 'pricing.factor']);
    assert.deepEqual(validatePricing(null), {});
  });
  it('người không được xem giá vốn: chỉ tính đơn giá, KHÔNG đụng ô giá vốn', () => {
    const out = reprice(CFG, [L('470', '5.4', '1', { costPriceVnd: '7' })], false);
    assert.deepEqual([out[0].unitPriceVnd, out[0].costPriceVnd], ['1.394.000', '7']);
  });
  it('nối vào biểu mẫu: phiên bản có cấu hình => biểu mẫu mang ba tham số; lưu gửi ba tham số đã chuẩn hoá; không có cấu hình => không gửi gì', async () => {
    const { toSaveBody, validateDraft } = await import('../src/features/quotes/quotesModel.js');
    const v = { vatMode: 'QUOTE', costVisible: true, lines: [], pricing: { ...CFG, factor: '1.6' } };
    const plain = { vatMode: 'QUOTE', costVisible: true, lines: [] };
    assert.deepEqual(fromVersion(v).pricing, { factor: '1.6', exchangeRate: '20.000', calcUsdPerM2: '4' });
    assert.equal(fromVersion(plain).pricing, null);
    const f = { ...fromVersion(v), pricing: { factor: ' 1,5 ', exchangeRate: '20000', calcUsdPerM2: '4' } };
    assert.deepEqual(toSaveBody(f, 3).pricing, { factor: '1.5', exchangeRate: '20000', calcUsdPerM2: '4' });
    assert.equal('pricing' in toSaveBody(fromVersion(plain), 3), false);
    assert.deepEqual(Object.keys(validateDraft({ ...f, pricing: { ...f.pricing, factor: 'x' } })), ['pricing.factor']);
    assert.deepEqual(validateDraft(f), {});
  });
  it('trang Tạo báo giá: bản nháp tại chỗ mang cấu hình của loại; khi gộp vào bản nháp máy chủ thì tham số người dùng đã sửa được giữ', () => {
    assert.equal(draftFromTemplate({ pricing: CFG }).pricing, CFG);
    assert.equal(draftFromTemplate({}).pricing, null);
    const server = fromVersion({ vatMode: 'QUOTE', costVisible: true, lines: [], pricing: CFG });
    assert.equal(mergeDraft(server, { lines: [], pricing: { factor: '1.5', exchangeRate: '20000', calcUsdPerM2: '4' } }).pricing.factor, '1.5');
    assert.equal(mergeDraft(server, { lines: [] }).pricing.factor, '2');
  });
});

// Owner 04/12/2026: số tiền hiện dấu chấm hàng nghìn NGAY KHI GÕ (15000 => 15.000; tỷ giá 25000 => 25.000) — quy tắc cho mọi ô tiền về sau.
describe('Dấu chấm hàng nghìn khi gõ số tiền; khối lượng hàng điền sẵn tự tính', async () => {
  const { liveRate, normParam, pricingOf, calcParams, reprice, validatePricing } = await import('../src/features/quotes/quotePricing.js');
  const { starterLines: SL } = await import('../src/features/quotes/quoteSheet.js');
  const CF = { kind: 'DUCT_AREA', diameterKey: 'dk', lengthKey: 'dai', pi: '3', extraLengthM: '0', calcUsdPerM2: '4', exchangeRate: '20000', factor: '2', costUsdPerM2: '3', bulkCostUsdPerM2: '2', bulkThresholdUsd: '999999' };
  it('ô tiền: gõ chữ số nào cũng nhóm lại theo nghìn; chữ không phải số thì giữ nguyên để báo lỗi; mở bản nháp cũ cũng hiện có dấu chấm; gửi máy chủ thì bỏ dấu', () => {
    assert.deepEqual(['15000', '999', '1000', '', '0012000', '1.234', '1.636.000'].map((x) => liveVnd(x)), ['15.000', '999', '1.000', '', '12.000', '1.234', '1.636.000']);
    assert.equal(liveVnd('15.0000', '15.000', true), '150.000', 'gõ thêm một chữ số vào số đã nhóm => nhóm lại');
    assert.equal(liveVnd('12a'), '12a'); assert.equal(liveVnd('1,5'), '1,5');
    const f = fromVersion({ vatMode: 'QUOTE', lines: [{ kind: 'ITEM', description: 'A', unit: 'm', quantity: '2', unitPriceVnd: '1636000', costPriceVnd: '900000', vatPercent: 8 }] });
    assert.deepEqual([f.lines[0].unitPriceVnd, f.lines[0].costPriceVnd], ['1.636.000', '900.000']);
    const b = toSaveBody({ ...f, costVisible: true }, 1);
    assert.deepEqual([b.lines[0].unitPriceVnd, b.lines[0].costPriceVnd], ['1636000', '900000']);
  });
  it('tỷ giá: chấm là hàng nghìn, phẩy là thập phân; hệ số / giá tính vẫn nhận cả chấm lẫn phẩy làm thập phân', () => {
    assert.deepEqual(['25000', '25000,5', '25.000,', '7', '25.000,5'].map((x) => liveRate(x)), ['25.000', '25.000,5', '25.000,', '7', '25.000,5']);
    assert.equal(liveRate('25.0005', '25.000', true), '250.005', 'gõ thêm một chữ số => nhóm lại');
    assert.equal(liveRate('abc'), 'abc');
    assert.deepEqual([normParam('25.000', 'exchangeRate'), normParam('25.000,5', 'exchangeRate'), normParam('1,5', 'factor'), normParam('1.5', 'factor')], ['25000', '25000.5', '1.5', '1.5']);
    assert.equal(pricingOf({ pricing: { ...CF, exchangeRate: '20000.5' } }).exchangeRate, '20.000,5');
    assert.deepEqual(calcParams({ factor: '1,5', exchangeRate: '20.000', calcUsdPerM2: '4' }), { factor: '1.5', exchangeRate: '20000', calcUsdPerM2: '4' });
    assert.deepEqual(validatePricing({ factor: '1,5', exchangeRate: '20.000', calcUsdPerM2: '4' }), {});
    assert.deepEqual(toSaveBody({ vatMode: 'QUOTE', vatPercent: 8, lines: [], pricing: { factor: '1,5', exchangeRate: '20.000', calcUsdPerM2: '4' } }, 1).pricing, { factor: '1.5', exchangeRate: '20000', calcUsdPerM2: '4' });
  });
  it('khối lượng hàng điền sẵn (mục 32): = hệ số × tổng (chiều dài × số lượng) các dòng ống, làm tròn LÊN số nguyên; chưa có dòng ống => để trống; không có hệ số => không đụng', () => {
    const pin = SL({ rows: 6, lines: [{ description: 'Phụ kiện mẫu', unit: 'm', unitPriceVnd: '12345', vatPercent: null, quantityFactor: '3.5' }] })[0];
    assert.equal(pin.quantityFactor, '3.5');
    const duct = { ...emptyLine(), description: 'Ống', extra: { dk: '1000', dai: '2,5' }, quantity: '3' };
    const out = reprice(CF, [duct, pin]);
    assert.equal(out[1].quantity, '27', '3,5 × (2,5 × 3) = 26,25 => 27');
    assert.equal(reprice(CF, out), out, 'không gì đổi => trả đúng mảng cũ');
    assert.equal(reprice(CF, [{ ...pin, quantity: '9' }])[0].quantity, '', 'hết dòng ống => xoá khối lượng');
    const manual = { ...pin, quantityFactor: undefined, quantity: '5' };
    assert.equal(reprice(CF, [duct, manual])[1].quantity, '5');
  });
  it('khối lượng hàng điền sẵn sửa tay được (Owner 07/12/2026): gõ số => giữ số đã gõ, không tự tính đè; xoá trống => tự tính lại', async () => {
    const { editQty } = await import('../src/features/quotes/quotePricing.js');
    const pin = SL({ rows: 6, lines: [{ description: 'Phụ kiện mẫu', unit: 'm', unitPriceVnd: '12345', vatPercent: null, quantityFactor: '3.5' }] })[0];
    const duct = { ...emptyLine(), description: 'Ống', extra: { dk: '1000', dai: '2,5' }, quantity: '3' };
    const typed = editQty({ ...pin, quantity: '27' }, '50');
    assert.deepEqual([typed.quantity, typed.qtyManual], ['50', true]);
    assert.equal(reprice(CF, [duct, typed])[1].quantity, '50', 'đã sửa tay => không tự tính đè');
    const cleared = editQty(typed, ' ');
    assert.equal(cleared.qtyManual, false);
    assert.equal(reprice(CF, [duct, cleared])[1].quantity, '27', 'xoá trống => tự tính lại');
    assert.deepEqual(editQty({ ...emptyLine(), quantity: '1' }, '2'), { ...emptyLine(), quantity: '2' }, 'dòng thường: chỉ đổi số lượng');
    assert.ok(!JSON.stringify(toSaveBody({ vatMode: 'QUOTE', vatPercent: 8, lines: [{ ...typed, description: 'x' }] }, 1)).includes('qtyManual'), 'dấu sửa tay chỉ ở giao diện');
  });
  it('PR278-R2B-FE-01: dán số lượng (Excel) vào hàng điền sẵn tự tính => giữ số dán sau khi tính lại; dán ô trống => tự tính lại', () => {
    const pin = SL({ rows: 6, lines: [{ description: 'Phụ kiện mẫu', unit: 'm', unitPriceVnd: '12345', vatPercent: null, quantityFactor: '3.5' }] })[0];
    const duct = { ...emptyLine(), description: 'Ống', extra: { dk: '1000', dai: '2,5' }, quantity: '3' };
    const auto = reprice(CF, [duct, pin]);
    assert.equal(auto[1].quantity, '27');
    const pasted = pasteGrid(auto, 1, ['quantity'], [['50']]);
    assert.equal(reprice(CF, pasted)[1].quantity, '50', 'dán 50 => sau khi tính lại vẫn 50');
    const blank = pasteGrid(pasted, 1, ['quantity'], [['']]);
    assert.equal(reprice(CF, blank)[1].quantity, '27', 'dán ô trống => tự tính lại');
    const plain = pasteGrid([{ ...emptyLine(), quantity: '1' }], 0, ['quantity'], [['7']]);
    assert.equal(plain[0].quantity, '7'); assert.equal(plain[0].qtyManual, undefined, 'dòng thường không có cờ sửa tay');
  });
});

// Review R1 PR278-R1-BIZ-01: chuẩn hoá dấu chấm KHÔNG được âm thầm đổi giá trị tiền. Chỉ bỏ dấu chấm khi tách đúng nhóm 3 chữ số
// hoặc khi người dùng đang gõ / xoá từng ký tự trên một số đã nhóm đúng; còn lại giữ nguyên chuỗi để bước kiểm dữ liệu báo lỗi.
describe('Hiển thị số thập phân kiểu Việt Nam (tiền USD, diện tích) — dấu chấm hàng nghìn, dấu phẩy thập phân', async () => {
  const { vnDec } = await import('../src/features/quotes/quotePricing.js');
  it('vnDec: 12345.67 => 12.345,67; 20000 => 20.000; 1234.56 => 1.234,56; 4 => 4; 1.5 => 1,5; rỗng => rỗng', () => {
    assert.deepEqual(['12345.67', '20000', '1234.56', '4', '1.5', '', '0.50', '1234567'].map(vnDec), ['12.345,67', '20.000', '1.234,56', '4', '1,5', '', '0,50', '1.234.567']);
  });
});
describe('PR278-R1-BIZ-01 — dấu chấm sai nhóm nghìn không bị đổi thành số khác', async () => {
  const { liveRate, normParam, calcParams, validatePricing } = await import('../src/features/quotes/quotePricing.js');
  const { normVnd, validateDraft } = await import('../src/features/quotes/quotesModel.js');
  const line = (unitPriceVnd) => ({ ...emptyLine(), description: 'A', unit: 'm', quantity: '1', unitPriceVnd, vatPercent: 8 });
  const form = (lines, pricing) => ({ vatMode: 'QUOTE', vatPercent: 8, quoteDate: '2026-12-05', validUntil: '2026-12-20', title: 'T', lines, ...(pricing ? { pricing } : {}) });
  it('ô tiền: dán / gõ cả chuỗi sai nhóm nghìn => giữ nguyên, không thành 15 hay 1234', () => {
    for (const x of ['1.5', '12.34', '1.2345', '0.500', '1..000', '.500', '1.000.00']) assert.equal(liveVnd(x), x, x);
    for (const x of ['1.5', '12.34', '0.500']) assert.equal(liveVnd(x, ''), x, 'dán vào ô trống: ' + x);
    assert.equal(liveVnd('12.34', '1.23'), '12.34', 'dán đè cả ô (không phải gõ một ký tự) => giữ nguyên');
    assert.equal(liveVnd('1.234'), '1.234'); assert.equal(liveVnd('1.234.567'), '1.234.567');
  });
  it('ô tiền: đang gõ / xoá TỪNG ký tự trên số đã nhóm đúng thì vẫn nhóm lại; gõ dấu chấm thì không nuốt mất dấu chấm', () => {
    assert.equal(liveVnd('1.2345', '1.234', true), '12.345', 'gõ thêm số cuối');
    assert.equal(liveVnd('12.45', '12.345', true), '1.245', 'xoá một chữ số giữa');
    assert.equal(liveVnd('1.23', '1.234', true), '123', 'xoá chữ số cuối');
    assert.equal(liveVnd('15000', '15.000', true), '15.000', 'xoá dấu chấm => nhóm lại như cũ');
    assert.equal(liveVnd('1.', '1', true), '1.', 'gõ dấu chấm vào số => giữ, để còn thấy và báo lỗi');
    assert.equal(liveVnd('1.5', '1.', true), '1.5', 'sau đó gõ 5 => vẫn là 1.5, không thành 15');
    assert.equal(liveVnd('15', '1.5', true), '15', 'người dùng tự xoá dấu chấm => 15 là ý người dùng');
  });
  it('ô tiền: giá trị thật gửi máy chủ — sai nhóm nghìn bị kiểm dữ liệu chặn, không gửi số khác', () => {
    assert.equal(normVnd('1.234'), '1234');
    for (const x of ['1.5', '12.34', '0.500', '1.000.00']) {
      assert.equal(normVnd(liveVnd(x)), x, 'không đổi: ' + x);
      assert.ok(validateDraft(form([line(liveVnd(x))]))['lines[0].unitPriceVnd'], 'phải báo lỗi: ' + x);
    }
    assert.equal(validateDraft(form([line(liveVnd('1.234'))]))['lines[0].unitPriceVnd'], undefined);
    assert.equal(toSaveBody(form([line(liveVnd('1.636.000'))]), 1).lines[0].unitPriceVnd, '1636000');
  });
  it('tỷ giá: 1.234 => 1234; 25.000,5 => 25000.5; 1.5 và 12.34 không tự thành 15 / 1234 mà bị kiểm dữ liệu chặn', () => {
    assert.equal(normParam(liveRate('1.234'), 'exchangeRate'), '1234');
    assert.equal(normParam(liveRate('25.000,5'), 'exchangeRate'), '25000.5');
    for (const x of ['1.5', '12.34', '0.500', '25.00,5', '1.2345']) {
      assert.equal(liveRate(x), x, 'giữ nguyên: ' + x);
      assert.notEqual(normParam(x, 'exchangeRate'), x.replace(/./g, ''), 'không bỏ dấu chấm: ' + x);
      assert.ok(validatePricing({ factor: '1,5', exchangeRate: x, calcUsdPerM2: '4' })['pricing.exchangeRate'], 'phải báo lỗi: ' + x);
      assert.equal(calcParams({ factor: '1,5', exchangeRate: x, calcUsdPerM2: '4' }).exchangeRate, '', 'không dùng để tính: ' + x);
    }
    assert.equal(liveRate('25.0005', '25.000', true), '250.005', 'đang gõ => vẫn nhóm lại');
    assert.equal(liveRate('2.500', '25.00', true), '2.500');
    assert.equal(liveRate('1.5', '1.', true), '1.5');
    // PR278-R1-BIZ-01 (R2): dán đè KHÔNG được coi là gõ một ký tự (typed=false) — phải giữ nguyên chuỗi dán để báo lỗi.
    assert.equal(liveRate('25.0005', '25.000'), '25.0005', 'dán đè tỷ giá: giữ nguyên');
    assert.equal(liveVnd('1.2345', '1.234'), '1.2345', 'dán đè đơn giá: giữ nguyên');
    assert.equal(liveVnd('12.34', '12.345'), '12.34', 'dán đè (bớt một ký tự): giữ nguyên');
    assert.deepEqual(validatePricing({ factor: '1,5', exchangeRate: '25.000,5', calcUsdPerM2: '4' }), {});
    assert.equal(toSaveBody(form([], { factor: '1,5', exchangeRate: liveRate('25.000,5'), calcUsdPerM2: '4' }), 1).pricing.exchangeRate, '25000.5');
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
