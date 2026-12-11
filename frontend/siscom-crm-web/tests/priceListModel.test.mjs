// Run: node --test tests/priceListModel.test.mjs   (cũng chạy trong CI qua import ở tests/quotesModel.test.mjs).
// Bảng giá (docs/PRICE_LIST_DESIGN.md mục 4, 6) — model thuần: chèn model kèm dòng cha theo thứ tự bảng giá, xoá model thì bỏ dòng cha trống,
// đánh số tờ in kiểu Excel ("-" / I. / 1 / model không số). Mọi số liệu là giả.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { insertModel, removeLineAt, plNumbers, roman, plExtra, needsPositions, pickTyped, replaceTyped } from '../src/features/quotes/priceListModel.js';
import { toSaveBody, fromVersion, validateDraft } from '../src/features/quotes/quotesModel.js';

const K = (c) => c.repeat(64);
// Cây giả theo bố cục tệp thật: hệ thống S (dòng 22) > nhóm Dàn nóng (23) > model RX5 (25); nhóm Dàn lạnh (48) > loại Treo tường (49) > FX20 (50).
const SYS = { key: K('1'), level: 1, label: 'Hệ thống mini', seq: 22 };
const OUT = { key: K('2'), level: 2, label: 'Dàn nóng, Model:', seq: 23 };
const IN = { key: K('3'), level: 2, label: 'Dàn lạnh :', seq: 48 };
const WALL = { key: K('4'), level: 3, label: 'Loại Treo tường, Model:', seq: 49 };
const RX5 = { key: K('a'), seq: 25, model: 'RX5', description: 'RX5', capacityKw: '14.0', origin: 'Thái Lan', unit: 'Bộ', unitPriceVnd: '1000000', path: [SYS, OUT] };
const RX4 = { key: K('b'), seq: 24, model: 'RX4', description: 'RX4', capacityKw: '12.1', origin: 'Thái Lan', unit: 'Bộ', unitPriceVnd: '900000', path: [SYS, OUT] };
const FX20 = { key: K('c'), seq: 50, model: 'FX20', description: 'FX20', capacityKw: '2.2', origin: 'Thái Lan', unit: 'Bộ', unitPriceVnd: '300000', path: [SYS, IN, WALL] };
const COLS = [{ key: 'cong_suat_kw', label: 'Công suất (kW)' }, { key: 'xuat_xu', label: 'Xuất xứ' }];
const manual = { kind: 'ITEM', description: 'Vật tư phụ', unit: 'Gói', quantity: '1', unitPriceVnd: '5', note: '', extra: {}, vatPercent: null, costPriceVnd: '' };
const shape = (lines) => lines.map((l) => (l.kind === 'SECTION' ? 'S' + l.sectionLevel + ':' + l.description : 'I:' + l.description));

describe('Bảng giá — thêm model', () => {
  it('model đầu tiên: chèn hệ thống + nhóm phía trên, dòng model có SL trống; trả chỉ số dòng model', () => {
    const r = insertModel([], RX5, COLS);
    assert.deepEqual(shape(r.lines), ['S1:Hệ thống mini', 'S2:Dàn nóng, Model:', 'I:RX5']);
    assert.equal(r.index, 2);
    assert.equal(r.added, true);
    assert.deepEqual(r.lines[2].extra, { cong_suat_kw: '14.0', xuat_xu: 'Thái Lan' });
    assert.equal(r.lines[2].quantity, '');
    assert.equal(r.lines[2].unit, 'Bộ');
    assert.equal(r.lines[2].priceKey, K('a'));
    assert.equal(r.lines[0].priceKey, SYS.key);
  });
  it('model thứ hai cùng nhóm, đứng trước trong bảng giá => xếp đúng thứ tự, không lặp dòng cha', () => {
    const a = insertModel([], RX5, COLS).lines;
    const r = insertModel(a, RX4, COLS, { [RX5.key]: 25, [SYS.key]: 22, [OUT.key]: 23 });
    assert.deepEqual(shape(r.lines), ['S1:Hệ thống mini', 'S2:Dàn nóng, Model:', 'I:RX4', 'I:RX5']);
    assert.equal(r.index, 2);
  });
  it('model ở nhóm khác: chèn nhóm + loại còn thiếu, đặt trước dòng gõ tay ở cuối', () => {
    const a = insertModel([], RX5, COLS).lines.concat([manual]);
    const r = insertModel(a, FX20, COLS, { [RX5.key]: 25, [SYS.key]: 22, [OUT.key]: 23 });
    assert.deepEqual(shape(r.lines), ['S1:Hệ thống mini', 'S2:Dàn nóng, Model:', 'I:RX5', 'S2:Dàn lạnh :', 'S3:Loại Treo tường, Model:', 'I:FX20', 'I:Vật tư phụ']);
    assert.equal(r.index, 5);
  });
  it('model đã có => không thêm, trả chỉ số dòng đó', () => {
    const a = insertModel([], RX5, COLS).lines;
    const r = insertModel(a, RX5, COLS, {});
    assert.equal(r.lines, a);
    assert.equal(r.added, false);
    assert.equal(r.index, 2);
  });
  it('mô tả nhiều dòng của tệp => một dòng', () => {
    const r = insertModel([], { ...RX5, description: 'Điều khiển dây\nModel: BRC1' }, COLS);
    assert.equal(r.lines[2].description, 'Điều khiển dây Model: BRC1');
  });
  it('needsPositions: các khoá bảng giá đang có trong bảng mà chưa biết vị trí', () => {
    const a = insertModel([], RX5, COLS).lines.concat([manual]);
    assert.deepEqual(needsPositions(a, { [SYS.key]: 22 }).sort(), [OUT.key, RX5.key].sort());
  });
  it('plExtra: tìm cột kW / xuất xứ theo tên cột; loại không có cột thì bỏ', () => {
    assert.deepEqual(plExtra([], RX5), {});
    assert.deepEqual(plExtra([{ key: 'kw', label: 'Công suất (kW)' }, { key: 'nsx', label: 'Nước sản xuất' }], RX5), { kw: '14.0', nsx: 'Thái Lan' });
  });
});

describe('Bảng giá — gõ mã model trong ô Nội dung rồi Enter (Owner 11/12/2026)', () => {
  const A = { ...RX5, vatPercent: 8 }; const B = { ...RX4, model: 'RX5B', vatPercent: 10 };
  it('pickTyped: trùng đúng mã (không phân biệt hoa thường / khoảng trắng) thắng; một kết quả => chọn; nhiều mà không trùng => null', () => {
    assert.equal(pickTyped([B, A], ' rx5 '), A);
    assert.equal(pickTyped([B], 'rx5'), B);
    assert.equal(pickTyped([A, B], 'RX'), null);
    assert.equal(pickTyped([], 'RX5'), null);
    assert.equal(pickTyped([A], ''), null);
  });
  it('model chèn vào nhận mức VAT của bảng giá; model không có VAT => null', () => {
    assert.equal(insertModel([], A, COLS).lines[2].vatPercent, 8);
    assert.equal(insertModel([], RX5, COLS).lines[2].vatPercent, null);
  });
  it('replaceTyped: bỏ hàng đã gõ, chèn model + dòng cha, giữ SL đã gõ ở hàng đó; trả chỉ số dòng model', () => {
    const blank = { ...manual, description: '', unit: '', quantity: '', unitPriceVnd: '' };
    const typed = { ...blank, description: 'rx5', quantity: '2' };
    const r = replaceTyped([typed, blank, blank], 0, A, COLS, {});
    assert.deepEqual(shape(r.lines), ['S1:Hệ thống mini', 'S2:Dàn nóng, Model:', 'I:RX5', 'I:', 'I:']);
    assert.equal(r.index, 2);
    assert.equal(r.lines[2].quantity, '2');
    assert.equal(r.lines[2].vatPercent, 8);
  });
  it('replaceTyped: model đã có trong báo giá => bỏ hàng đã gõ, trỏ về dòng model sẵn có', () => {
    const a = insertModel([], A, COLS).lines.concat([{ ...manual, description: 'RX5', quantity: '' }]);
    const r = replaceTyped(a, 3, A, COLS, {});
    assert.deepEqual(shape(r.lines), ['S1:Hệ thống mini', 'S2:Dàn nóng, Model:', 'I:RX5']);
    assert.equal(r.index, 2);
    assert.equal(r.added, false);
  });
});

describe('Bảng giá — xoá model', () => {
  const pos = { [RX5.key]: 25, [SYS.key]: 22, [OUT.key]: 23 };
  it('xoá model cuối cùng dưới loại/nhóm => bỏ luôn loại và nhóm trống; hệ thống còn model khác thì giữ', () => {
    const a = insertModel(insertModel([], RX5, COLS).lines, FX20, COLS, pos).lines;
    const r = removeLineAt(a, 5);
    assert.deepEqual(shape(r), ['S1:Hệ thống mini', 'S2:Dàn nóng, Model:', 'I:RX5']);
  });
  it('xoá model duy nhất => bỏ cả hệ thống', () => {
    assert.deepEqual(removeLineAt(insertModel([], RX5, COLS).lines, 2), []);
  });
  it('chạy thử 11/12: dòng gõ tay nằm SAU loại vừa hết model không giữ loại đó lại (dòng gõ tay là "loại" ngang hàng, như cách đánh số)', () => {
    const a = insertModel(insertModel([], RX5, COLS).lines, FX20, COLS, pos).lines.concat([manual]);
    const r = removeLineAt(a, 5);
    assert.deepEqual(shape(r), ['S1:Hệ thống mini', 'S2:Dàn nóng, Model:', 'I:RX5', 'I:Vật tư phụ']);
  });
  it('xoá dòng gõ tay hoặc dòng tiêu đề tay: không đụng dòng khác', () => {
    const a = insertModel([], RX5, COLS).lines.concat([manual]);
    assert.deepEqual(shape(removeLineAt(a, 3)), ['S1:Hệ thống mini', 'S2:Dàn nóng, Model:', 'I:RX5']);
  });
});

describe('Bảng giá — số thứ tự kiểu Excel', () => {
  it('roman', () => { assert.deepEqual([1, 2, 3, 4, 9, 14].map(roman), ['I', 'II', 'III', 'IV', 'IX', 'XIV']); });
  it('"-" / I. / 1 / model không số; nhóm đếm lại theo hệ thống, loại đếm lại theo nhóm; dòng gõ tay đếm tiếp như loại', () => {
    const a = insertModel(insertModel([], RX5, COLS).lines, FX20, COLS, { [RX5.key]: 25, [SYS.key]: 22, [OUT.key]: 23 }).lines.concat([manual]);
    assert.deepEqual(plNumbers(a), ['-', 'I.', '', 'II.', '1', '', '2']);
  });
  it('báo giá không có dòng bảng giá => null (giữ cách đánh số cũ)', () => {
    assert.equal(plNumbers([manual]), null);
  });
});

describe('Bảng giá — hàng trống của bảng tính không có số (chạy thử 11/12)', () => {
  it('hàng trống (không nội dung, SL, đơn giá) => không số, không làm lệch số của dòng gõ tay phía sau', () => {
    const blank = { ...manual, description: '', unit: '', quantity: '', unitPriceVnd: '' };
    const a = insertModel([], RX5, COLS).lines.concat([blank, manual, blank]);
    assert.deepEqual(plNumbers(a), ['-', 'I.', '', '', '1', '']);
  });
});

describe('Bảng giá — lưu nháp', () => {
  it('fromVersion / toSaveBody giữ priceKey + sectionLevel; dòng bảng giá không gửi đơn giá', () => {
    const v = { vatMode: 'QUOTE', lines: [
      { kind: 'SECTION', description: 'H', priceKey: K('1'), sectionLevel: 1 },
      { kind: 'ITEM', description: 'RX5', unit: 'Bộ', quantity: '1', unitPriceVnd: '1000000', vatPercent: 10, priceKey: K('a'), sectionLevel: null },
    ] };
    const f = fromVersion(v);
    assert.equal(f.lines[1].priceKey, K('a'));
    const b = toSaveBody({ ...f, vatPercent: 10 }, 3);
    assert.deepEqual(b.lines[0], { kind: 'SECTION', description: 'H', priceKey: K('1'), sectionLevel: 1 });
    assert.equal(b.lines[1].priceKey, K('a'));
    assert.equal('unitPriceVnd' in b.lines[1], false);
  });
  it('validateDraft: dòng bảng giá chưa có đơn giá (chưa đặt hệ số) không báo lỗi đơn giá; vẫn bắt buộc số lượng', () => {
    const e = validateDraft({ vatMode: 'QUOTE', vatPercent: 10, lines: [{ kind: 'ITEM', description: 'RX5', quantity: '', unitPriceVnd: '', priceKey: K('a'), extra: {} }] });
    assert.equal(e['lines[0].unitPriceVnd'], undefined);
    assert.ok(e['lines[0].quantity']);
  });
});
