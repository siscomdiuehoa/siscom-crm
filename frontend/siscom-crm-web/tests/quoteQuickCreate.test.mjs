// Run: node --test tests/quoteQuickCreate.test.mjs   (cũng chạy trong CI qua import ở tests/quotesApiUi.test.mjs — không đổi danh sách tệp của CI)
// Báo giá — "Tạo báo giá" một bước (docs/QUOTES_DESIGN.md mục 27): chọn khách + loại + hạng mục; cơ hội được tạo ngầm (hoặc dùng cơ hội đang mở),
// rồi lập báo giá trên cơ hội đó. Phần thuần (không React): kiểm biểu mẫu, lọc cơ hội dùng được, điều phối hai lệnh gọi.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import './quoteQuickCreateUi.test.mjs'; // phần giao diện: chạy kèm trong CI
import { NEW_OPPORTUNITY, EMPTY_QUICK, validateQuick, eligibleOpportunities, runQuickCreate } from '../src/features/quotes/quoteQuickCreate.js';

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
