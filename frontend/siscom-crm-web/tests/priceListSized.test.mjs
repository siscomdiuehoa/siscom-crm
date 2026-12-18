// Run: node --test tests/priceListSized.test.mjs
// Bảng giá theo kích thước (cửa gió nhựa — docs/PRICE_LIST_DESIGN.md mục 8, Owner chốt 18/12/2026): chèn phẳng (không dòng cha), điền KT mặt / KT cổ,
// lưới đi theo cửa, giá có hệ số riêng (lưới 1,3), cảnh báo dưới giá bán tối thiểu, đổi KT mặt. Mọi số liệu là giả.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { insertModel, replaceTyped, applyProfitFactor, plExtra, markedUnitPrice, itemUnitPrice, belowMin, filterQuery, pickFilter, addFilterAfter, syncFilters, pendingResize, resizeLine, familyOf, pickTyped } from '../src/features/quotes/priceListModel.js';
import { toSaveBody, fromVersion } from '../src/features/quotes/quotesModel.js';

const K = (c) => c.repeat(64);
const L1 = { key: K('1'), level: 1, label: 'DÒNG SẢN PHẨM - THỬ', seq: 20 };
const N3 = { key: K('3'), level: 3, label: 'Cửa gió khung viền thử', seq: 28 };
const COLS = [{ key: 'kt_mat', label: 'KT mặt', unit: 'mm' }, { key: 'kt_co', label: 'KT cổ', unit: 'mm' }];
const D1000 = { key: K('a'), seq: 30, model: 'TST-15B-1000x150', description: 'Cửa gió khung viền thử', unit: 'Cái', costVnd: '100000', minSellVnd: '120000', markup: null, faceSize: '1000x150', neckSize: '978x128', path: [L1, N3] };
const D5600 = { ...D1000, costVnd: '599200', minSellVnd: '719040', faceSize: '5600x150', neckSize: '5578x128', derivedFrom: '1000x150' };
const LU1000 = { key: K('b'), seq: 31, model: 'LUOI TST-15B-1000x150', description: 'Lưới lọc bụi', unit: 'Cái', costVnd: '20000', minSellVnd: null, markup: '1.3', faceSize: '1000x150', neckSize: '', path: [L1, N3] };
const manual = { kind: 'ITEM', description: 'Nhân công', unit: 'Gói', quantity: '1', unitPriceVnd: '5', note: '', extra: {}, vatPercent: null, costPriceVnd: '' };

describe('giá có hệ số riêng (mirror price-list.sized.ts markedPrice)', () => {
  it('không hệ số riêng => như hệ số lợi nhuận; lưới × 1,3', () => {
    assert.equal(markedUnitPrice('599.200', null, '1.02'), '612.000');
    assert.equal(markedUnitPrice('20.000', '1.3', '1.02'), '27.000');
    assert.equal(markedUnitPrice('20.000', '1.3', '1'), '26.000');
    assert.equal(itemUnitPrice(LU1000, '1,02'), '27.000');
  });
  it('applyProfitFactor dùng hệ số riêng của dòng', () => {
    const lines = [{ kind: 'ITEM', priceKey: K('b'), costPriceVnd: '20.000', markup: '1.3', unitPriceVnd: '' }];
    assert.equal(applyProfitFactor(lines, '1,02')[0].unitPriceVnd, '27.000');
  });
});

describe('chèn cửa: phẳng, điền KT mặt / KT cổ', () => {
  it('plExtra điền KT mặt / cổ theo tên cột', () => {
    assert.deepEqual(plExtra(COLS, D5600), { kt_mat: '5600x150', kt_co: '5578x128' });
  });
  it('insertModel không chèn dòng cha; dòng mang KT mặt, giá tối thiểu, mã hiển thị theo KT', () => {
    const r = insertModel([manual], D5600, COLS, {});
    assert.equal(r.lines.length, 2);
    assert.equal(r.index, 0);
    assert.deepEqual(r.lines.map((l) => l.kind), ['ITEM', 'ITEM']);
    assert.equal(r.lines[0].plFace, '5600x150');
    assert.equal(r.lines[0].minSellVnd, '719.040');
    assert.equal(r.lines[0].model, 'TST-15B-5600x150');
    assert.equal(r.lines[0].description, 'Cửa gió khung viền thử');
  });
  it('cùng mã khác KT (1000 và 5600 dùng chung khoá) => hai dòng; cùng KT => không thêm', () => {
    const a = insertModel([], D1000, COLS, {});
    const b = insertModel(a.lines, D5600, COLS, {});
    assert.equal(b.added, true); assert.equal(b.lines.length, 2); assert.equal(b.index, 1);
    const c = insertModel(b.lines, D5600, COLS, {});
    assert.equal(c.added, false); assert.equal(c.index, 1);
  });
  it('gõ mã rồi Enter: thay đúng hàng đó, giữ SL; chọn đúng bản theo mã hiển thị', () => {
    const typed = { ...manual, description: 'TST-15B-5600x150', quantity: '4' };
    const r = replaceTyped([manual, typed], 1, D5600, COLS, {});
    assert.equal(r.index, 1); assert.equal(r.lines[1].quantity, '4'); assert.equal(r.lines[1].plFace, '5600x150');
    assert.equal(pickTyped([D1000, D5600], 'tst-15b-5600x150'), D5600);
  });
});

describe('cảnh báo dưới giá bán tối thiểu', () => {
  it('chỉ dòng có giá tối thiểu mà đơn giá thấp hơn', () => {
    const lines = [
      { kind: 'ITEM', priceKey: K('a'), unitPriceVnd: '110.000', minSellVnd: '120.000' },
      { kind: 'ITEM', priceKey: K('a'), unitPriceVnd: '120.000', minSellVnd: '120.000' },
      { kind: 'ITEM', priceKey: K('b'), unitPriceVnd: '1.000', minSellVnd: '' },
      manual,
    ];
    assert.deepEqual(belowMin(lines), [0]);
  });
});

describe('lưới đi theo cửa', () => {
  it('chuỗi tìm lưới + chọn lưới cùng họ', () => {
    assert.equal(familyOf('LUOI TST-15B-1000x150'), 'LUOI TST-15B');
    assert.equal(filterQuery(D5600), 'lưới TST-15B 5600x150');
    const other = { ...LU1000, model: 'LUOI TSX-15B-1000x150' };
    assert.equal(pickFilter([other, LU1000], D5600), LU1000);
  });
  it('thêm lưới ngay sau cửa, cùng SL; SL cửa đổi => SL lưới đổi; xoá cửa => bỏ lưới', () => {
    const a = insertModel([manual], D5600, COLS, {});
    const lines = a.lines.map((l, j) => (j === a.index ? { ...l, quantity: '3' } : l));
    const luDerived = { ...LU1000, faceSize: '5600x150', costVnd: '119840', derivedFrom: '1000x150' };
    const b = addFilterAfter(lines, a.index, luDerived, COLS);
    assert.equal(b[1].model, 'LUOI TST-15B-5600x150'); assert.equal(b[1].quantity, '3'); assert.deepEqual(b[1].extra, { kt_mat: '5600x150' });
    const c = syncFilters(b.map((l, j) => (j === 0 ? { ...l, quantity: '5' } : l)));
    assert.equal(c[1].quantity, '5');
    assert.deepEqual(syncFilters([b[1], manual]).map((l) => l.description), ['Nhân công']);
    assert.equal(syncFilters(b), b);
  });
});

describe('đổi KT mặt trên dòng', () => {
  it('KT mặt khác KT đã tính => cần tra lại (chuỗi tìm theo họ mã); lưới thì thêm chữ "lưới"', () => {
    const a = insertModel([], D1000, COLS, {});
    const l = { ...a.lines[0], extra: { ...a.lines[0].extra, kt_mat: '2400 x 150' } };
    assert.deepEqual(pendingResize([l, manual], COLS), [{ index: 0, face: '2400x150', query: 'TST-15B 2400x150' }]);
    assert.deepEqual(pendingResize(a.lines, COLS), []);
    const lu = { ...l, model: 'LUOI TST-15B-1000x150' };
    assert.equal(pendingResize([lu], COLS)[0].query, 'lưới TST-15B 2400x150');
  });
  it('resizeLine đổi giá mua, giá tối thiểu, KT cổ, giữ SL / ghi chú', () => {
    const a = insertModel([], D1000, COLS, {});
    const l = { ...a.lines[0], quantity: '2', note: 'tầng 1', extra: { kt_mat: '5600x150', kt_co: '978x128' } };
    const r = resizeLine(l, D5600, COLS);
    assert.equal(r.plFace, '5600x150'); assert.equal(r.costPriceVnd, '599.200'); assert.equal(r.minSellVnd, '719.040');
    assert.deepEqual(r.extra, { kt_mat: '5600x150', kt_co: '5578x128' });
    assert.equal(r.quantity, '2'); assert.equal(r.note, 'tầng 1');
  });
});

describe('lưu / mở lại', () => {
  it('không gửi trường giao diện (plFace, minSellVnd, markup, filterFor); mở lại có giá tối thiểu + hệ số riêng', () => {
    const a = insertModel([], D5600, COLS, {});
    const body = toSaveBody({ vatMode: 'QUOTE', vatPercent: 10, profitFactor: '1,02', lines: [{ ...a.lines[0], quantity: '1', filterFor: 'x' }] }, 1);
    assert.deepEqual(Object.keys(body.lines[0]).sort(), ['description', 'extra', 'kind', 'priceFactor', 'priceKey', 'quantity', 'unit']);
    const f = fromVersion({ vatMode: 'QUOTE', lines: [{ kind: 'ITEM', description: 'x', priceKey: K('a'), extra: { kt_mat: '5600x150' }, unitPriceVnd: '612000', costPriceVnd: '599200', minPriceVnd: '719040', priceMarkup: null, priceFactor: '1.02' }] });
    assert.equal(f.lines[0].minSellVnd, '719.040'); assert.equal(f.lines[0].plFace, '5600x150'); assert.equal(f.lines[0].markup, null);
  });
});

describe('đổi KT cửa có lưới', () => {
  it('resizeAt: cửa nhận KT mới, lưới đi theo (đổi KT mặt để tra lại, giữ liên kết)', async () => {
    const { resizeAt } = await import('../src/features/quotes/priceListModel.js');
    const a = insertModel([], D1000, COLS, {});
    const b = addFilterAfter(a.lines.map((l) => ({ ...l, quantity: '2', extra: { ...l.extra, kt_mat: '5600x150' } })), 0, LU1000, COLS);
    const out = resizeAt(b, 0, D5600, COLS);
    assert.equal(out[0].plFace, '5600x150');
    assert.equal(out[1].filterFor, out[0].priceKey + '|5600x150');
    assert.equal(out[1].extra.kt_mat, '5600x150');
    assert.deepEqual(pendingResize(out, COLS).map((x) => x.index), [1]);
    assert.equal(syncFilters(out), out);
  });
});

describe('chỗ chèn cửa mới', () => {
  it('cửa mới vào ngay sau dòng cùng loại (và lưới của dòng đó), không rơi xuống nhóm khác', () => {
    const KT = { key: K('k'), seq: 90, model: 'TST-KT-605x605', description: 'Cửa gió khuếch tán thử', unit: 'Cái', costVnd: '200000', minSellVnd: null, markup: null, faceSize: '605x605', neckSize: '363x363', path: [L1] };
    const saved = [
      { kind: 'SECTION', description: 'KHUNG VIỀN', sectionLevel: 1, extra: {} },
      { kind: 'ITEM', description: 'Cửa gió khung viền thử', priceKey: K('a'), plFace: '1000x150', quantity: '4', extra: { kt_mat: '1000x150' } },
      { kind: 'ITEM', description: 'Lưới lọc bụi', priceKey: K('b'), plFace: '1000x150', quantity: '4', extra: { kt_mat: '1000x150' } },
      { kind: 'SECTION', description: 'KHUẾCH TÁN', sectionLevel: 1, extra: {} },
      { kind: 'ITEM', description: 'Cửa gió khuếch tán thử', priceKey: K('k'), plFace: '605x605', quantity: '2', extra: { kt_mat: '605x605' } },
    ];
    const r = insertModel(saved, D5600, COLS, {});
    assert.equal(r.index, 3);
    assert.equal(r.lines[3].plFace, '5600x150');
    assert.equal(r.lines[4].kind, 'SECTION');
    const r2 = insertModel(saved, { ...KT, key: K('m'), faceSize: '450x450', model: 'TST-KT-450x450' }, COLS, {});
    assert.equal(r2.index, 5);
  });
});
