// Run: node --test tests/priceListModel.test.mjs   (cũng chạy trong CI qua import ở tests/quotesModel.test.mjs).
// Bảng giá (docs/PRICE_LIST_DESIGN.md mục 4, 6) — model thuần: chèn model kèm dòng cha theo thứ tự bảng giá, xoá model thì bỏ dòng cha trống,
// đánh số tờ in kiểu Excel ("-" / I. / 1 / model không số). Mọi số liệu là giả.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseProfitFactor, profitUnitPrice, applyProfitFactor, PROFIT_FACTOR_DEFAULT, insertModel, removeLineAt, plNumbers, roman, plExtra, needsPositions, pickTyped, replaceTyped, accDefaults, accChoose, syncAccessories, accFromLines, accChoices, accRuleText, outdoorSystems, pickVariant, variantCandidates, swapLine, lineModel, suggestKey, wantsSuggest, aiQueries, nextAiMatch, aiMatched, aiReplace, codeTokens } from '../src/features/quotes/priceListModel.js';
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
    assert.equal(pickTyped([{ ...B, fuzzy: true }], 'rx6'), null);   // gợi ý gần đúng (Owner 21/12/2026): không tự thay dòng gõ tay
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
    for (const l of body.lines) { assert.equal('acc' in l, false); assert.equal('qtyManual' in l, false); assert.equal('model' in l, false); }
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

// Dàn lạnh trùng mã ở 2 hệ (Owner 12/12/2026): bản của hệ "mini VRV-S" chỉ dùng khi báo giá có dàn nóng VRV-S; chưa có dàn nóng => bản hệ VRV
// (hệ sau trong tệp). Dàn nóng luôn ở trên dàn lạnh của cùng hệ — theo thứ tự tệp. Số liệu giả.
const SYS2 = { key: K('6'), level: 1, label: 'Hệ thống VRV', seq: 204 };
const OUT2 = { key: K('7'), level: 2, label: 'Dàn nóng VRV 6A, Model:', seq: 206 };
const IN2 = { key: K('8'), level: 2, label: 'Dàn lạnh hệ VRV:', seq: 411 };
const WALL2 = { key: K('0'), level: 3, label: 'Loại Treo tường, Model:', seq: 412 };
const RXV = { key: K('h'), seq: 207, model: 'RXV8', description: 'RXV8', unit: 'Bộ', unitPriceVnd: '2000000', path: [SYS2, OUT2] };
const FX20V = { key: K('g'), seq: 413, model: 'FX20', description: 'FX20', unit: 'Bộ', unitPriceVnd: '400000', path: [SYS2, IN2, WALL2] };
const P2 = Object.fromEntries([SYS, OUT, IN, WALL, FX20, RX5, SYS2, OUT2, IN2, WALL2, RXV, FX20V].map((x) => [x.key, x.seq]));
const add = (lines, it, q = '1') => { const r = insertModel(lines, it, COLS, P2); return r.lines.map((l, j) => (j === r.index ? { ...l, quantity: q } : l)); };

describe('Bảng giá — dàn lạnh trùng mã ở hệ VRV-S và hệ VRV', () => {
  it('outdoorSystems: hệ có dòng model dưới nhóm "Dàn nóng"', () => {
    assert.deepEqual([...outdoorSystems(add([], FX20))], []);
    assert.deepEqual([...outdoorSystems(add([], RX5))], [SYS.key]);
    assert.deepEqual([...outdoorSystems(add(add([], RX5), RXV))].sort(), [SYS.key, SYS2.key].sort());
  });
  // Owner 14/12/2026: "Đơn giá dàn lạnh em lấy theo VRV không cần theo dàn nóng VRV S" — thay quy tắc theo dàn nóng của 12/12.
  it('pickVariant: mã có ở 2 hệ => LUÔN bản hệ VRV (không phải hệ mini VRV-S), dù báo giá có dàn nóng nào', () => {
    assert.equal(pickVariant([FX20, FX20V], []), FX20V);
    assert.equal(pickVariant([FX20, FX20V], add([], RX5)), FX20V);
    assert.equal(pickVariant([FX20V, FX20], add([], RXV)), FX20V);
    assert.equal(pickVariant([FX20, FX20V], add(add([], RX5), RXV)), FX20V);
    assert.equal(pickVariant([FX20], add([], RX5)), FX20);
  });
  it('pickTyped: gõ mã có ở 2 hệ => bản hệ VRV, kể cả khi đã có dàn nóng VRV-S', () => {
    assert.equal(pickTyped([FX20, FX20V], 'fx20', []), FX20V);
    assert.equal(pickTyped([FX20, FX20V], 'FX20', add([], RX5)), FX20V);
  });
  it('dàn nóng ở trên cùng: gõ dàn lạnh trước rồi thêm dàn nóng VRV => dàn nóng nằm trên dàn lạnh', () => {
    const lines = add(add([], FX20V, '2'), RXV);
    assert.deepEqual(shape(lines), ['S1:Hệ thống VRV', 'S2:Dàn nóng VRV 6A, Model:', 'I:RXV8', 'S2:Dàn lạnh hệ VRV:', 'S3:Loại Treo tường, Model:', 'I:FX20']);
  });
  it('variantCandidates: mọi dòng dàn lạnh của bảng giá (cần xem có bản hệ VRV không); dòng dưới "Dàn nóng" không tính', () => {
    const lines = add(add([], FX20, '2'), RXV);
    assert.deepEqual(variantCandidates(lines).map((i) => lines[i].priceKey), [FX20.key]);
    const l2 = add(add([], RX5), FX20);   // dàn nóng VRV-S + dàn lạnh bản VRV-S => vẫn phải xem lại (đổi sang bản VRV)
    assert.deepEqual(variantCandidates(l2).map((i) => l2[i].priceKey), [FX20.key]);
  });
  it('swapLine: đổi dòng sang bản kia, giữ SL / ghi chú; dòng cha của bản cũ không còn hàng thì bỏ', () => {
    const lines = add(add([], FX20, '2'), RXV).map((l) => (l.priceKey === FX20.key ? { ...l, note: 'tầng 2' } : l));
    const i = lines.findIndex((l) => l.priceKey === FX20.key);
    const out = swapLine(lines, i, FX20V, COLS, P2);
    assert.deepEqual(shape(out), ['S1:Hệ thống VRV', 'S2:Dàn nóng VRV 6A, Model:', 'I:RXV8', 'S2:Dàn lạnh hệ VRV:', 'S3:Loại Treo tường, Model:', 'I:FX20']);
    const l = out.find((x) => x.priceKey === FX20V.key);
    assert.equal(l.quantity, '2'); assert.equal(l.note, 'tầng 2');
  });
  it('lineModel: mã model của dòng (trường model, chữ sau "Model:", hoặc cả ô nếu là một từ)', () => {
    assert.equal(lineModel(add([], FX20V).find((l) => l.kind === 'ITEM')), 'FX20');
    assert.equal(lineModel({ description: 'Điều khiển dây Model: BRC1E63' }), 'BRC1E63');
    assert.equal(lineModel({ description: 'FXAQ25BVM' }), 'FXAQ25BVM');
    assert.equal(lineModel({ description: 'Vật tư phụ' }), null);
  });
});

describe('Giá vốn từ bảng giá (Owner 12/12/2026)', () => {
  it('dòng chèn từ bảng giá mang giá vốn máy chủ trả, có dấu chấm hàng nghìn', () => {
    const l = insertModel([], { ...RX5, costVnd: '750000' }, COLS).lines.find((x) => x.priceKey === RX5.key);
    assert.equal(l.costPriceVnd, '750.000');
  });
  it('máy chủ không trả giá vốn thì để trống', () => {
    const l = insertModel([], RX5, COLS).lines.find((x) => x.priceKey === RX5.key);
    assert.equal(l.costPriceVnd, '');
  });
  it('giá vốn dòng bảng giá không gửi lên khi lưu (máy chủ tự lấy lại)', () => {
    const lines = insertModel([], { ...RX5, costVnd: '750000' }, COLS).lines;
    const b = toSaveBody({ ...fromVersion({ versionNo: 1, status: 'DRAFT', vatMode: 'QUOTE', costVisible: true, columns: [], lines: [] }), lines });
    for (const l of b.lines) assert.equal('costPriceVnd' in l, false);
  });
});

// Owner 14/12/2026: báo giá VRV Daikin — nhân viên nhập hệ số lợi nhuận (mặc định 1,02; không dưới 1; =1 để xem tổng giá mua vào).
describe('Bảng giá — hệ số lợi nhuận', () => {
  it('đọc hệ số: nhận dấu phẩy hoặc chấm, 1 → 99,9999; dưới 1 / sai mẫu => null', () => {
    assert.equal(PROFIT_FACTOR_DEFAULT, '1,02');
    assert.equal(parseProfitFactor('1,02'), '1.02');
    assert.equal(parseProfitFactor(' 1.05 '), '1.05');
    assert.equal(parseProfitFactor('1'), '1');
    for (const bad of ['0,99', '0', '100', '1,00001', 'abc', '', null]) assert.equal(parseProfitFactor(bad), null, String(bad));
  });
  it('đơn giá = giá nhập × hệ số, làm tròn LÊN nghìn; hệ số 1 => đúng giá nhập (giống máy chủ)', () => {
    assert.equal(profitUnitPrice('10.000.000', '1.02'), '10.200.000');
    assert.equal(profitUnitPrice('1.234.567', '1.02'), '1.260.000');
    assert.equal(profitUnitPrice('1.234.567', '1'), '1.234.567');
    assert.equal(profitUnitPrice('', '1.02'), '');
  });
  it('applyProfitFactor: chỉ dòng model bảng giá có giá vốn được tính lại; dòng gõ tay giữ; không đổi gì => trả đúng mảng cũ', () => {
    const pl = { ...manual, description: 'RX5', priceKey: K('a'), costPriceVnd: '1.000.000', unitPriceVnd: '1.150.000' };
    const lines = [pl, manual];
    const out = applyProfitFactor(lines, '1,02');
    assert.equal(out[0].unitPriceVnd, '1.020.000');
    assert.equal(out[1], manual);
    assert.equal(applyProfitFactor(out, '1,02'), out);
    assert.equal(applyProfitFactor(lines, '0,5'), lines);   // hệ số sai => không tính lại
  });
  it('lưu: mọi dòng model bảng giá gửi priceFactor; đọc lại: lấy hệ số của dòng bảng giá đầu, chưa có => 1,02; dưới 1 => lỗi ô hệ số', () => {
    const f = { vatMode: 'QUOTE', vatPercent: 10, costVisible: true, profitFactor: '1,05', lines: [{ ...manual, description: 'RX5', priceKey: K('a'), costPriceVnd: '1.000.000', quantity: '1' }, manual] };
    const b = toSaveBody(f, 3);
    assert.equal(b.lines[0].priceFactor, '1.05');
    assert.equal('priceFactor' in b.lines[1], false);
    assert.equal('profitFactor' in b, false);
    const v = { vatMode: 'QUOTE', lines: [{ kind: 'ITEM', description: 'RX5', priceKey: K('a'), priceFactor: '1.1', quantity: '1', unitPriceVnd: '1100000', vatPercent: 10 }] };
    assert.equal(fromVersion(v).profitFactor, '1,1');
    assert.equal(fromVersion({ vatMode: 'QUOTE', lines: [] }).profitFactor, '1,02');
    assert.ok(validateDraft({ ...f, profitFactor: '0,98' }).profitFactor);
    assert.equal(validateDraft(f).profitFactor, undefined);
  });
});

// Gợi ý ngay dưới ô Nội dung của bảng (Owner 21/12/2026): gõ là hiện danh sách như ô "Thêm model".
describe('gợi ý trong ô Nội dung', () => {
  it('wantsSuggest: chỉ dòng hàng gõ tay (chưa từ bảng giá), từ 2 ký tự', () => {
    assert.equal(wantsSuggest({ kind: 'ITEM', description: 'ong d75' }), true);
    assert.equal(wantsSuggest({ kind: 'ITEM', description: ' o ' }), false);
    assert.equal(wantsSuggest({ kind: 'ITEM', description: 'HG75', priceKey: 'k1' }), false);
    assert.equal(wantsSuggest({ kind: 'SECTION', description: 'Ống gió' }), false);
    assert.equal(wantsSuggest(undefined), false);
  });
  it('suggestKey: mũi tên chọn trong danh sách, Enter lấy hàng đang chọn, Esc đóng', () => {
    assert.deepEqual(suggestKey('ArrowDown', 3, 0), { act: 'move', active: 1 });
    assert.deepEqual(suggestKey('ArrowDown', 3, 2), { act: 'move', active: 2 });
    assert.deepEqual(suggestKey('ArrowUp', 3, 0), { act: 'move', active: 0 });
    assert.deepEqual(suggestKey('ArrowDown', 3, -1), { act: 'move', active: 0 });
    assert.deepEqual(suggestKey('Enter', 3, 1), { act: 'pick', index: 1 });
    assert.deepEqual(suggestKey('Escape', 3, 1), { act: 'close' });
    assert.equal(suggestKey('Tab', 3, 1), null);
  });
  it('suggestKey: chưa chọn hàng nào (gợi ý gần đúng) => Enter không tự lấy', () => {
    assert.equal(suggestKey('Enter', 3, -1), null);
    assert.equal(suggestKey('ArrowDown', 0, -1), null);
  });
});


describe('AI đọc tệp — tự khớp dòng AI với bảng giá (Owner 21/12/2026)', () => {
  it('aiQueries: cả câu trước, rồi các mã có chữ lẫn số từ 5 ký tự; tối đa 3 câu, không trùng', () => {
    assert.deepEqual(aiQueries('Dàn lạnh âm trần nối ống gió FXSQ80PAVE9 28.000BTU'), ['Dàn lạnh âm trần nối ống gió FXSQ80PAVE9 28.000BTU', 'FXSQ80PAVE9']);
    assert.deepEqual(aiQueries('RXMQ5AVE'), ['RXMQ5AVE']);
    assert.deepEqual(aiQueries('Ống HDPE D75'), ['Ống HDPE D75']);
    assert.deepEqual(aiQueries(' a '), []);
    assert.equal(aiQueries('AB123 CD456 EF789 GH012 x').length, 3);
  });
  it('nextAiMatch: dòng AI chưa có model và chưa thử', () => {
    const L = (o) => ({ kind: 'ITEM', description: 'Cửa gió', ...o });
    assert.equal(nextAiMatch([L({}), L({ ai: true, priceKey: 'k' }), L({ ai: true, aiPl: 'miss' }), L({ ai: true })]), 3);
    assert.equal(nextAiMatch([L({ ai: true, description: ' ' }), { kind: 'SECTION', ai: true, description: 'Nhóm' }]), -1);
    assert.equal(nextAiMatch(null), -1);
  });
  it('aiMatched: đếm dòng AI đã khớp / chưa khớp bảng giá', () => {
    assert.deepEqual(aiMatched([{ kind: 'ITEM', ai: true, priceKey: 'k' }, { kind: 'ITEM', ai: true, aiPl: 'miss' }, { kind: 'ITEM', ai: true, aiPl: 'miss' }, { kind: 'ITEM' }]), { hit: 1, miss: 2 });
  });
});

describe('AI đọc tệp — thay dòng AI bằng model của bảng giá (Owner 21/12/2026)', () => {
  const ai = (d, q) => ({ kind: 'ITEM', description: d, unit: '', quantity: q, unitPriceVnd: '', note: '', extra: {}, ai: true });
  it('khớp: dòng thành model + dòng cha, giữ SL, vẫn mang dấu AI (Hoàn tác gỡ được cả dòng cha mới thêm)', () => {
    const r = aiReplace([ai('Dàn nóng RX5', '3'), manual], 0, RX5, COLS, {});
    assert.equal(r.added, true);
    assert.deepEqual(shape(r.lines), ['S1:Hệ thống mini', 'S2:Dàn nóng, Model:', 'I:RX5', 'I:Vật tư phụ']);
    const m = r.lines[2];
    assert.equal(m.priceKey, RX5.key); assert.equal(m.quantity, '3'); assert.equal(m.ai, true); assert.equal(m.aiPl, 'hit');
    assert.equal(r.lines[0].ai, true); assert.equal(r.lines[1].ai, true); assert.equal(r.lines[3].ai, undefined);
  });
  it('dòng cha đã có sẵn thì không bị gắn dấu AI', () => {
    const base = insertModel([], RX4, COLS, {}).lines;
    const r = aiReplace(base.concat([ai('RX5', '1')]), base.length, RX5, COLS, {});
    assert.equal(r.lines.filter((l) => l.kind === 'SECTION').every((l) => !l.ai), true);
  });
  it('model đã có trong báo giá: giữ nguyên dòng AI, đánh dấu chưa khớp (không mất số lượng)', () => {
    const base = insertModel([], RX5, COLS, {}).lines;
    const lines = base.concat([ai('RX5 lần hai', '4')]);
    const r = aiReplace(lines, base.length, RX5, COLS, {});
    assert.equal(r.added, false); assert.equal(r.lines.length, lines.length);
    assert.equal(r.lines[base.length].quantity, '4'); assert.equal(r.lines[base.length].aiPl, 'miss');
  });
  it('item rỗng: đánh dấu chưa khớp', () => {
    const r = aiReplace([ai('Gì đó', '1')], 0, null, COLS, {});
    assert.equal(r.lines[0].aiPl, 'miss'); assert.equal(r.added, false);
  });
});

describe('codeTokens — mã model trong một đoạn chữ', () => {
  it('lấy cụm có cả chữ lẫn số từ 5 ký tự; bỏ số đo kèm đơn vị', () => {
    assert.deepEqual(codeTokens('Dàn lạnh FXSQ80PAVE9 28.000BTU, cửa AME-NBA-BW10N2-1000x95'), ['FXSQ80PAVE9', 'AME-NBA-BW10N2-1000x95']);
    assert.deepEqual(codeTokens('Nhân công lắp đặt 1200mm'), []);
    assert.deepEqual(codeTokens(''), []);
  });
});
