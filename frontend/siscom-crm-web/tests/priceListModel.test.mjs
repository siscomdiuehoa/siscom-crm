// Run: node --test tests/priceListModel.test.mjs   (cũng chạy trong CI qua import ở tests/quotesModel.test.mjs).
// Bảng giá (docs/PRICE_LIST_DESIGN.md mục 4, 6) — model thuần: chèn model kèm dòng cha theo thứ tự bảng giá, xoá model thì bỏ dòng cha trống,
// đánh số tờ in kiểu Excel ("-" / I. / 1 / model không số). Mọi số liệu là giả.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { insertModel, removeLineAt, plNumbers, roman, plExtra, needsPositions, pickTyped, replaceTyped, accDefaults, accChoose, syncAccessories, accFromLines, accChoices, accRuleText } from '../src/features/quotes/priceListModel.js';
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

// Hàng đi kèm (Owner chốt 6 câu 11/12/2026): quy tắc đọc từ công thức cột Số lượng của tệp. Số liệu giả.
const ACC = { key: K('5'), level: 2, label: 'Phụ kiện:', seq: 600 };
const FX25 = { key: K('9'), seq: 51, model: 'FX25', description: 'FX25', unit: 'Bộ', unitPriceVnd: '310000', path: [SYS, IN, WALL] };
const REM1 = { key: K('d'), seq: 602, model: 'REM1', description: 'Điều khiển dây REM1', unit: 'Cái', unitPriceVnd: '20000', path: [SYS, ACC] };
const REM2 = { key: K('e'), seq: 603, model: 'REM2', description: 'Điều khiển dây REM2', unit: 'Cái', unitPriceVnd: '25000', path: [SYS, ACC] };
const PAN = { key: K('f'), seq: 652, model: 'PAN', description: 'Mặt nạ PAN', unit: 'Cái', unitPriceVnd: '5000', path: [SYS, ACC] };
const RULES = [
  { group: 0, optional: true, on: true, sources: [FX20.key, FX25.key], target: REM1 },
  { group: 0, optional: true, on: false, sources: [FX20.key, FX25.key], target: REM2 },
  { group: 1, optional: false, on: true, sources: [FX20.key], target: PAN },
];
const withQty = (lines, model, q) => lines.map((l) => (l.kind === 'ITEM' && l.description === model ? { ...l, quantity: q } : l));
const qtyOf = (lines, model) => (lines.find((l) => l.kind === 'ITEM' && l.description === model) || {}).quantity;
// Vị trí (số hàng) của các dòng đang có — trang hỏi máy chủ (POST /price-lists/positions) trước khi chèn.
const POS = Object.fromEntries([SYS, IN, WALL, FX20, FX25].map((x) => [x.key, x.seq]));
const base = (q20, q25) => {
  let r = insertModel([], FX20, COLS).lines;
  if (q25 !== undefined) r = insertModel(r, FX25, COLS, POS).lines;
  r = withQty(r, 'FX20', q20);
  return q25 !== undefined ? withQty(r, 'FX25', q25) : r;
};

describe('Bảng giá — hàng đi kèm', () => {
  it('mặc định: quy tắc có ô chọn theo tệp (REM1 bật, REM2 tắt); quy tắc không ô chọn luôn bật', () => {
    assert.deepEqual(accDefaults(RULES), { [REM1.key]: true, [REM2.key]: false, [PAN.key]: true });
  });
  it('gõ SL dàn lạnh => thêm điều khiển + mặt nạ cùng dòng cha "Phụ kiện", SL = tổng SL dàn lạnh nguồn', () => {
    const r = syncAccessories(base('2', '1'), RULES, accDefaults(RULES), COLS, POS);
    assert.equal(qtyOf(r.lines, 'Điều khiển dây REM1'), '3');
    assert.equal(qtyOf(r.lines, 'Mặt nạ PAN'), '2');
    assert.equal(r.lines.some((l) => l.description === 'Điều khiển dây REM2'), false);
    assert.deepEqual(shape(r.lines), ['S1:Hệ thống mini', 'S2:Dàn lạnh :', 'S3:Loại Treo tường, Model:', 'I:FX20', 'I:FX25', 'S2:Phụ kiện:', 'I:Điều khiển dây REM1', 'I:Mặt nạ PAN']);
  });
  it('không có gì đổi => trả đúng mảng cũ (hiệu ứng tự dừng)', () => {
    const r = syncAccessories(base('2'), RULES, accDefaults(RULES), COLS, POS);
    const again = syncAccessories(r.lines, RULES, accDefaults(RULES), COLS, r.pos);
    assert.equal(again.lines, r.lines);
    const empty = base('');
    assert.equal(syncAccessories(empty, RULES, accDefaults(RULES), COLS, POS).lines, empty);
  });
  it('SL dàn lạnh đổi => SL hàng đi kèm đổi theo; về 0 => bỏ hàng đi kèm và dòng cha trống', () => {
    const r = syncAccessories(base('2'), RULES, accDefaults(RULES), COLS, POS);
    const r2 = syncAccessories(withQty(r.lines, 'FX20', '4'), RULES, accDefaults(RULES), COLS, r.pos);
    assert.equal(qtyOf(r2.lines, 'Điều khiển dây REM1'), '4');
    const r3 = syncAccessories(withQty(r2.lines, 'FX20', ''), RULES, accDefaults(RULES), COLS, r2.pos);
    assert.deepEqual(shape(r3.lines), ['S1:Hệ thống mini', 'S2:Dàn lạnh :', 'S3:Loại Treo tường, Model:', 'I:FX20']);
  });
  it('bấm đổi trong nhóm: chọn REM2 => REM1 tắt và bị bỏ, REM2 được thêm', () => {
    const sel = accChoose(RULES, accDefaults(RULES), REM2.key, true);
    assert.deepEqual(sel, { [REM1.key]: false, [REM2.key]: true, [PAN.key]: true });
    const r = syncAccessories(base('2'), RULES, sel, COLS, POS);
    assert.equal(r.lines.some((l) => l.description === 'Điều khiển dây REM1'), false);
    assert.equal(qtyOf(r.lines, 'Điều khiển dây REM2'), '2');
    assert.deepEqual(accChoose(RULES, sel, REM2.key, false), { [REM1.key]: false, [REM2.key]: false, [PAN.key]: true });
  });
  it('SL gõ tay được giữ; xoá trống => tự tính lại; gõ 0 => bỏ dòng và tắt quy tắc', () => {
    const r = syncAccessories(base('2'), RULES, accDefaults(RULES), COLS, POS);
    const typed = r.lines.map((l) => (l.description === 'Điều khiển dây REM1' ? { ...l, quantity: '5', qtyManual: true } : l));
    const r2 = syncAccessories(typed, RULES, r.sel, COLS, r.pos);
    assert.equal(r2.lines, typed);
    const cleared = typed.map((l) => (l.description === 'Điều khiển dây REM1' ? { ...l, quantity: '', qtyManual: false } : l));
    assert.equal(qtyOf(syncAccessories(cleared, RULES, r.sel, COLS, r.pos).lines, 'Điều khiển dây REM1'), '2');
    const zero = typed.map((l) => (l.description === 'Điều khiển dây REM1' ? { ...l, quantity: '0', qtyManual: true } : l));
    const r4 = syncAccessories(zero, RULES, r.sel, COLS, r.pos);
    assert.equal(r4.lines.some((l) => l.description === 'Điều khiển dây REM1'), false);
    assert.equal(r4.sel[REM1.key], false);
  });
  it('dòng đi kèm không gửi cờ riêng của giao diện khi lưu', () => {
    const r = syncAccessories(base('2'), RULES, accDefaults(RULES), COLS, POS);
    const body = toSaveBody({ ...fromVersion({ lines: [] }), lines: r.lines });
    for (const l of body.lines) { assert.equal('acc' in l, false); assert.equal('qtyManual' in l, false); }
  });
  it('mở lại bản nháp: hàng đi kèm có sẵn => bật đúng quy tắc trong nhóm; SL khác số tự tính => coi là gõ tay', () => {
    let lines = syncAccessories(base('2'), RULES, accChoose(RULES, accDefaults(RULES), REM2.key, true), COLS, POS).lines;
    lines = withQty(lines, 'Điều khiển dây REM2', '3').map(({ acc, ...l }) => l);
    const r = accFromLines(RULES, lines);
    assert.equal(r.sel[REM1.key], false);
    assert.equal(r.sel[REM2.key], true);
    assert.equal(r.lines.find((l) => l.description === 'Điều khiển dây REM2').qtyManual, true);
    assert.equal(syncAccessories(r.lines, RULES, r.sel, COLS, POS).lines.some((l) => l.description === 'Điều khiển dây REM1'), false);
  });
  it('ô chọn hiện cho người lập: chỉ quy tắc có ô chọn mà báo giá đang có model nguồn; gom theo nhóm', () => {
    assert.deepEqual(accChoices(RULES, base('')), []);
    const g = accChoices(RULES, base('2'));
    assert.equal(g.length, 1);
    assert.deepEqual(g[0].map((r) => r.target.model), ['REM1', 'REM2']);
  });
  it('tắt hẳn một lựa chọn => bỏ dòng dù SL đã gõ tay', () => {
    const r = syncAccessories(base('2'), RULES, accDefaults(RULES), COLS, POS);
    const typed = r.lines.map((l) => (l.description === 'Điều khiển dây REM1' ? { ...l, quantity: '5', qtyManual: true } : l));
    const off = syncAccessories(typed, RULES, accChoose(RULES, r.sel, REM1.key, false), COLS, r.pos);
    assert.equal(off.lines.some((l) => l.description === 'Điều khiển dây REM1'), false);
  });
  it('trang Bảng giá: mô tả quy tắc cho Quản trị xem trước khi Áp dụng (dòng tệp, kiểu chọn, họ model nguồn, chỗ đã chỉnh)', () => {
    const all = [
      { group: 0, optional: true, on: true, fixes: [], target: { seq: 602, model: 'REM1' }, sourceModels: ['FX20', 'FX25', 'FXS50'] },
      { group: 0, optional: true, on: false, fixes: [{ code: 'NAMED_MODELS', detail: 'FX20' }], target: { seq: 603, model: 'REM2' }, sourceModels: ['FX20'] },
      { group: 1, optional: false, on: true, fixes: [{ code: 'CHECKBOX_OWN_ROW', detail: 'A735 → A734' }], target: { seq: 652, model: 'PAN' }, sourceModels: ['FX20'] },
    ];
    assert.equal(accRuleText(all[0], all), 'Hàng 602 · REM1 · có ô chọn, mặc định bật · chọn một với REM2 · SL = tổng 3 model: FX, FXS');
    assert.equal(accRuleText(all[1], all), 'Hàng 603 · REM2 · có ô chọn, mặc định tắt · chọn một với REM1 · SL = tổng 1 model: FX · đã chỉnh theo chữ trong ô: chỉ các model ghi trong ô (FX20)');
    assert.equal(accRuleText(all[2], all), 'Hàng 652 · PAN · luôn kèm · SL = tổng 1 model: FX · đã chỉnh theo chữ trong ô: ô chọn của chính hàng (A735 → A734)');
  });
});
