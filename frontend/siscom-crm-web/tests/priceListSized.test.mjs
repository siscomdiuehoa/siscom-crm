// Run: node --test tests/priceListSized.test.mjs
// Bảng giá theo kích thước (cửa gió nhựa — docs/PRICE_LIST_DESIGN.md mục 8, Owner chốt 18/12/2026): chèn kèm dòng cha cấp 1–2 (bỏ dòng cha trùng tên hàng), điền KT mặt / KT cổ,
// lưới đi theo cửa, giá có hệ số riêng (lưới 1,3), cảnh báo dưới giá bán tối thiểu, đổi KT mặt. Mọi số liệu là giả.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { insertModel, replaceTyped, applyProfitFactor, plExtra, markedUnitPrice, itemUnitPrice, belowMin, filterQuery, pickFilter, addFilterAfter, syncFilters, pendingResize, resizeLine, familyOf, pickTyped } from '../src/features/quotes/priceListModel.js';
import { toSaveBody, fromVersion } from '../src/features/quotes/quotesModel.js';
import { pickFamily, insertFamily, resizeAt as resizeAt2, filterQty, FILTER_FACTOR_DEFAULT } from '../src/features/quotes/priceListModel.js';

const K = (c) => c.repeat(64);
const L1 = { key: K('1'), level: 1, label: 'DÒNG SẢN PHẨM - THỬ', seq: 20 };
const L2 = { key: K('2'), level: 2, label: 'LOẠI CỬA GIÓ KHUNG VIỀN THỬ', seq: 24 };
const L1K = { key: K('4'), level: 1, label: 'CỬA KHUẾCH TÁN THỬ', seq: 80 };
const N3 = { key: K('3'), level: 3, label: 'Cửa gió khung viền thử', seq: 28 };
const COLS = [{ key: 'kt_mat', label: 'KT mặt', unit: 'mm' }, { key: 'kt_co', label: 'KT cổ', unit: 'mm' }];
const D1000 = { key: K('a'), seq: 30, model: 'TST-15B-1000x150', description: 'Cửa gió khung viền thử', unit: 'Cái', costVnd: '100000', minSellVnd: '120000', markup: null, faceSize: '1000x150', neckSize: '978x128', path: [L1, L2, N3] };
const D5600 = { ...D1000, costVnd: '599200', minSellVnd: '719040', faceSize: '5600x150', neckSize: '5578x128', derivedFrom: '1000x150' };
const LU1000 = { key: K('b'), seq: 31, model: 'LUOI TST-15B-1000x150', description: 'Lưới lọc bụi', unit: 'Cái', costVnd: '20000', minSellVnd: null, markup: '1.3', faceSize: '1000x150', neckSize: '', path: [L1, L2, N3] };
const manual = { kind: 'ITEM', description: 'Nhân công', unit: 'Gói', quantity: '1', unitPriceVnd: '5', note: '', extra: {}, vatPercent: null, costPriceVnd: '' };

describe('giá có hệ số riêng (mirror price-list.sized.ts markedPrice)', () => {
  it('không hệ số riêng => như hệ số lợi nhuận; lưới × 1,3', () => {
    assert.equal(markedUnitPrice('599.200', null, '1.02'), '612.000');
    assert.equal(markedUnitPrice('20.000', '1.3', '1.02'), '27.000');
    assert.equal(markedUnitPrice('20.000', '1.3', '1'), '26.000');
    assert.equal(itemUnitPrice(LU1000, '1,02'), '24.000');   // lưới: giá mua × hệ số lưới mặc định 1,2, không nhân hệ số lợi nhuận (C4)
  });
  it('applyProfitFactor dùng hệ số riêng của dòng', () => {
    const lines = [{ kind: 'ITEM', priceKey: K('b'), costPriceVnd: '20.000', markup: '1.3', unitPriceVnd: '' }];
    assert.equal(applyProfitFactor(lines, '1,02')[0].unitPriceVnd, '24.000');
  });
});

describe('chèn cửa: dòng cha, điền KT mặt / KT cổ', () => {
  it('plExtra điền KT mặt / cổ theo tên cột', () => {
    assert.deepEqual(plExtra(COLS, D5600), { kt_mat: '5600x150', kt_co: '5578x128' });
  });
  it('insertModel chèn dòng cha cấp 1–2 (Owner 18/12: hiện thư mục cha), bỏ dòng cha trùng tên hàng; dòng mang KT mặt, giá tối thiểu, mã theo KT', () => {
    const r = insertModel([manual], D5600, COLS, {});
    assert.deepEqual(r.lines.map((l) => l.kind + ':' + l.description), ['SECTION:DÒNG SẢN PHẨM - THỬ', 'SECTION:LOẠI CỬA GIÓ KHUNG VIỀN THỬ', 'ITEM:Cửa gió khung viền thử', 'ITEM:Nhân công']);
    assert.deepEqual(r.lines.slice(0, 2).map((l) => l.sectionLevel), [1, 2]);
    assert.equal(r.index, 2);
    const l = r.lines[2];
    assert.equal(l.plFace, '5600x150'); assert.equal(l.minSellVnd, '719.040'); assert.equal(l.model, 'TST-15B-5600x150');
  });
  it('cùng mã khác KT (1000 và 5600 dùng chung khoá) => hai dòng; cùng KT => không thêm', () => {
    const a = insertModel([], D1000, COLS, {});
    const b = insertModel(a.lines, D5600, COLS, {});
    assert.equal(b.added, true); assert.equal(b.lines.length, 4); assert.equal(b.index, 3);
    const c = insertModel(b.lines, D5600, COLS, {});
    assert.equal(c.added, false); assert.equal(c.index, 3);
  });
  it('gõ đủ mã rồi Enter: hàng đã gõ thành dòng model kèm dòng cha, giữ SL; chọn đúng bản theo mã hiển thị', () => {
    const typed = { ...manual, description: 'TST-15B-5600x150', quantity: '4' };
    const r = replaceTyped([manual, typed], 1, D5600, COLS, {});
    assert.deepEqual(r.lines.map((l) => l.kind + ':' + l.description), ['SECTION:DÒNG SẢN PHẨM - THỬ', 'SECTION:LOẠI CỬA GIÓ KHUNG VIỀN THỬ', 'ITEM:Cửa gió khung viền thử', 'ITEM:Nhân công']);
    assert.equal(r.lines[r.index].quantity, '4'); assert.equal(r.lines[r.index].plFace, '5600x150');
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
  it('thêm lưới ngay sau cửa, SL = nửa SL cửa; SL cửa đổi => SL lưới đổi; xoá cửa => bỏ lưới', () => {
    const a = insertModel([manual], D5600, COLS, {});
    const lines = a.lines.map((l, j) => (j === a.index ? { ...l, quantity: '3' } : l));
    const luDerived = { ...LU1000, faceSize: '5600x150', costVnd: '119840', derivedFrom: '1000x150' };
    const b = addFilterAfter(lines, a.index, luDerived, COLS); const f = a.index + 1;
    assert.equal(b[f].model, 'LUOI TST-15B-5600x150'); assert.equal(b[f].quantity, '1'); assert.deepEqual(b[f].extra, { kt_mat: '5600x150' });
    const c = syncFilters(b.map((l, j) => (j === a.index ? { ...l, quantity: '5' } : l)));
    assert.equal(c[f].quantity, '2');
    assert.deepEqual(syncFilters([b[f], manual]).map((l) => l.description), ['Nhân công']);
    assert.equal(syncFilters(b), b);
  });
});

describe('đổi KT mặt trên dòng', () => {
  it('KT mặt khác KT đã tính => cần tra lại (chuỗi tìm theo họ mã); lưới thì thêm chữ "lưới"', () => {
    const a = insertModel([], D1000, COLS, {});
    const l = { ...a.lines[a.index], extra: { ...a.lines[a.index].extra, kt_mat: '2400 x 150' } };
    assert.deepEqual(pendingResize([l, manual], COLS), [{ index: 0, face: '2400x150', query: 'TST-15B 2400x150' }]);
    assert.deepEqual(pendingResize(a.lines, COLS), []);
    const lu = { ...l, model: 'LUOI TST-15B-1000x150' };
    assert.equal(pendingResize([lu], COLS)[0].query, 'lưới TST-15B 2400x150');
  });
  it('resizeLine đổi giá mua, giá tối thiểu, KT cổ, giữ SL / ghi chú', () => {
    const a = insertModel([], D1000, COLS, {});
    const l = { ...a.lines[a.index], quantity: '2', note: 'tầng 1', extra: { kt_mat: '5600x150', kt_co: '978x128' } };
    const r = resizeLine(l, D5600, COLS);
    assert.equal(r.plFace, '5600x150'); assert.equal(r.costPriceVnd, '599.200'); assert.equal(r.minSellVnd, '719.040');
    assert.deepEqual(r.extra, { kt_mat: '5600x150', kt_co: '5578x128' });
    assert.equal(r.quantity, '2'); assert.equal(r.note, 'tầng 1');
  });
});

describe('lưu / mở lại', () => {
  it('không gửi trường giao diện (plFace, minSellVnd, markup, filterFor); mở lại có giá tối thiểu + hệ số riêng', () => {
    const a = insertModel([], D5600, COLS, {});
    const body = toSaveBody({ vatMode: 'QUOTE', vatPercent: 10, profitFactor: '1,02', lines: [{ ...a.lines[a.index], quantity: '1', filterFor: 'x', filterQtyFrom: '2' }] }, 1);
    assert.deepEqual(Object.keys(body.lines[0]).sort(), ['description', 'extra', 'kind', 'priceFactor', 'priceKey', 'quantity', 'unit']);
    const f = fromVersion({ vatMode: 'QUOTE', lines: [{ kind: 'ITEM', description: 'x', priceKey: K('a'), extra: { kt_mat: '5600x150' }, unitPriceVnd: '612000', costPriceVnd: '599200', minPriceVnd: '719040', priceMarkup: null, priceFactor: '1.02' }] });
    assert.equal(f.lines[0].minSellVnd, '719.040'); assert.equal(f.lines[0].plFace, '5600x150'); assert.equal(f.lines[0].markup, null);
  });
});

describe('đổi KT cửa có lưới', () => {
  it('resizeAt: cửa nhận KT mới, lưới đi theo (đổi KT mặt để tra lại, giữ liên kết)', async () => {
    const { resizeAt } = await import('../src/features/quotes/priceListModel.js');
    const a = insertModel([], D1000, COLS, {});
    const i = a.index;
    const b = addFilterAfter(a.lines.map((l, j) => (j === i ? { ...l, quantity: '2', extra: { ...l.extra, kt_mat: '5600x150' } } : l)), i, LU1000, COLS);
    const out = resizeAt(b, i, D5600, COLS);
    assert.equal(out[i].plFace, '5600x150');
    assert.equal(out[i + 1].filterFor, out[i].priceKey + '|5600x150');
    assert.equal(out[i + 1].extra.kt_mat, '5600x150');
    assert.deepEqual(pendingResize(out, COLS).map((x) => x.index), [i + 1]);
    assert.equal(syncFilters(out), out);
  });
});

describe('chỗ chèn cửa mới', () => {
  it('cửa mới vào trong nhóm cha của nó, ngay sau dòng cùng loại (và lưới của dòng đó); khác nhóm => nhóm cha riêng', () => {
    const a = insertModel([], D1000, COLS, {});
    const b = addFilterAfter(a.lines.map((l, j) => (j === a.index ? { ...l, quantity: '4' } : l)), a.index, LU1000, COLS);
    const KT1 = { key: K('k'), seq: 90, model: 'TST-KT-605x605', description: 'Cửa gió khuếch tán thử', unit: 'Cái', costVnd: '200000', minSellVnd: null, markup: null, faceSize: '605x605', neckSize: '363x363', path: [L1K] };
    const pos = { [L1.key]: L1.seq, [L2.key]: L2.seq, [D1000.key]: D1000.seq, [LU1000.key]: LU1000.seq };   // vị trí dòng đang có (QuoteEditor tra máy chủ)
    const c = insertModel(b, KT1, COLS, pos);
    const d = insertModel(c.lines, D5600, COLS, { ...pos, [L1K.key]: L1K.seq, [KT1.key]: KT1.seq });
    assert.deepEqual(d.lines.map((l) => (l.kind === 'SECTION' ? '#' + l.description : (l.model || l.description) + '')), ['#DÒNG SẢN PHẨM - THỬ', '#LOẠI CỬA GIÓ KHUNG VIỀN THỬ', 'TST-15B-1000x150', 'LUOI TST-15B-1000x150', 'TST-15B-5600x150', '#CỬA KHUẾCH TÁN THỬ', 'TST-KT-605x605']);
  });
});

describe('Owner 18/12/2026: đơn giá = giá tối thiểu bán cho khách trực tiếp', () => {
  it('kết quả tìm có giá tối thiểu => đơn giá = giá tối thiểu × hệ số (làm tròn lên nghìn); lưới (không giá tối thiểu) = giá mua × hệ số lưới (mặc định 1,2)', () => {
    assert.equal(itemUnitPrice(D1000, '1'), '120.000');
    assert.equal(itemUnitPrice({ ...D1000, minSellVnd: '142000' }, '1,1'), '157.000');
    assert.equal(itemUnitPrice(LU1000, '1'), '24.000');
  });
  it('applyProfitFactor: dòng có giá tối thiểu (cửa dài: chưa tròn) => tròn lên nghìn', () => {
    const l = { kind: 'ITEM', priceKey: K('a'), plFace: '5600x150', costPriceVnd: '599.200', minSellVnd: '850.864', markup: null, unitPriceVnd: '' };
    assert.equal(applyProfitFactor([l], '1')[0].unitPriceVnd, '851.000');
    assert.equal(applyProfitFactor([{ ...l, costPriceVnd: '' }], '1')[0].unitPriceVnd, '851.000');   // vai trò không thấy giá mua
  });
});

describe('gõ họ mã (ví dụ AMS-NB) rồi Enter, nhập KT mặt sau', () => {
  const W10 = { ...D1000, key: K('w'), seq: 40, model: 'AMS-NB-W10-1000x125', faceSize: '1000x125' };
  const W10b = { ...W10, key: K('x'), seq: 41, model: 'AMS-NB-W10-800x95', faceSize: '800x95' };
  const LB = { ...D1000, key: K('y'), seq: 90, model: 'AMS-NB-LB/WG-1000x125', faceSize: '1000x125' };
  const NBA = { ...D1000, key: K('z'), seq: 60, model: 'AMS-NBA-W10-1000x125', faceSize: '1000x125' };
  it('pickFamily: họ đúng bằng chữ gõ trước; không có => họ bắt đầu bằng chữ gõ + "-", lấy họ đứng trước trong bảng giá; báo họ khác', () => {
    const r = pickFamily([LB, NBA, W10b, W10], 'ams-nb');
    assert.equal(r.family, 'AMS-NB-W10'); assert.equal(r.item, W10); assert.deepEqual(r.others, ['AMS-NB-LB/WG']);
    assert.equal(pickFamily([LB, W10], 'AMS-NB-LB/WG').family, 'AMS-NB-LB/WG');
    assert.equal(pickFamily([NBA], 'AMS-NB'), null);
    assert.equal(pickFamily([{ ...LU1000 }], 'LUOI'), null);
  });
  it('insertFamily: thay hàng đã gõ bằng dòng chờ KT (chưa có giá, chưa có khoá), kèm dòng cha, giữ SL', () => {
    const typed = { ...manual, description: 'AMS-NB', quantity: '3' };
    const r = insertFamily([manual, typed], 1, W10, 'AMS-NB-W10', COLS, {});
    assert.deepEqual(r.lines.map((l) => l.kind), ['SECTION', 'SECTION', 'ITEM', 'ITEM']);
    const l = r.lines[r.index];
    assert.equal(l.plFamily, 'AMS-NB-W10'); assert.equal(l.model, 'AMS-NB-W10'); assert.equal(l.priceKey, null);
    assert.equal(l.unitPriceVnd, ''); assert.deepEqual(l.extra, { kt_mat: '', kt_co: '' }); assert.equal(l.quantity, '3');
    assert.deepEqual(pendingResize(r.lines, COLS), []);
    const typedFace = r.lines.map((x, j) => (j === r.index ? { ...x, extra: { ...x.extra, kt_mat: '2400 x 125' } } : x));
    assert.deepEqual(pendingResize(typedFace, COLS), [{ index: r.index, face: '2400x125', query: 'AMS-NB-W10 2400x125' }]);
    const hit = { ...W10, faceSize: '2400x125', neckSize: '2404x129', derivedFrom: '1000x125' };
    const done = resizeAt2(typedFace, r.index, hit, COLS)[r.index];
    assert.equal(done.priceKey, W10.key); assert.equal(done.plFace, '2400x125'); assert.equal(done.model, 'AMS-NB-W10-2400x125'); assert.equal(done.quantity, '3');
    assert.deepEqual(pendingResize(resizeAt2(typedFace, r.index, hit, COLS), COLS), []);
  });
});

describe('Owner 18/12/2026: SL lưới = 1/2 SL cửa (lẻ thì giảm 1), sửa tay được; hệ số lưới chỉnh được, không nhân hệ số lợi nhuận', () => {
  it('filterQty: 3 → 1, 5 → 2, 4 → 2; 1 cửa vẫn 1 lưới (SL phải > 0); trống => trống', () => {
    assert.deepEqual(['3', '5', '4', '1', '', '10'].map(filterQty), ['1', '2', '2', '1', '', '5']);
  });
  it('SL lưới đã sửa tay thì giữ khi SL cửa đổi; chưa sửa thì theo nửa SL cửa', () => {
    const a = insertModel([], D1000, COLS, {});
    const lines = a.lines.map((l, j) => (j === a.index ? { ...l, quantity: '4' } : l));
    const b = addFilterAfter(lines, a.index, LU1000, COLS); const f = a.index + 1;
    assert.equal(b[f].quantity, '2');
    assert.equal(syncFilters(b.map((l, j) => (j === a.index ? { ...l, quantity: '6' } : l)))[f].quantity, '3');
    const hand = b.map((l, j) => (j === f ? { ...l, quantity: '7' } : l));
    assert.equal(syncFilters(hand.map((l, j) => (j === a.index ? { ...l, quantity: '6' } : l)))[f].quantity, '7');
  });
  it('applyProfitFactor: lưới = giá mua × hệ số lưới (mặc định 1,2 — Owner 18/12/2026), cửa = giá tối thiểu × hệ số lợi nhuận', () => {
    assert.equal(FILTER_FACTOR_DEFAULT, '1,2');
    const door = { kind: 'ITEM', priceKey: K('a'), costPriceVnd: '100.000', minSellVnd: '120.000', markup: null, unitPriceVnd: '' };
    const lu = { kind: 'ITEM', priceKey: K('b'), costPriceVnd: '20.000', minSellVnd: '', markup: '1.3', unitPriceVnd: '' };
    const out = applyProfitFactor([door, lu], '1,1', '1,5');
    assert.equal(out[0].unitPriceVnd, '132.000'); assert.equal(out[1].unitPriceVnd, '30.000');
    assert.equal(applyProfitFactor([lu], '1,1')[0].unitPriceVnd, '24.000');
    assert.equal(itemUnitPrice(LU1000, '1,1', '1,5'), '30.000');
  });
  it('lưu: dòng lưới gửi hệ số lưới, dòng cửa gửi hệ số lợi nhuận; mở lại: hệ số lợi nhuận lấy từ dòng cửa, hệ số lưới từ dòng lưới', () => {
    const door = { ...insertModel([], D1000, COLS, {}).lines.at(-1), quantity: '2' };
    const lu = { ...addFilterAfter([door], 0, LU1000, COLS)[1] };
    const body = toSaveBody({ vatMode: 'QUOTE', vatPercent: 10, profitFactor: '1,1', filterFactor: '1,5', lines: [door, lu] }, 1);
    assert.deepEqual(body.lines.map((l) => l.priceFactor), ['1.1', '1.5']);
    assert.equal(body.filterFactor, undefined);
    const v = { vatMode: 'QUOTE', lines: [
      { kind: 'ITEM', description: 'Lưới lọc bụi', priceKey: K('b'), extra: { kt_mat: '1000x150' }, unitPriceVnd: '30000', costPriceVnd: '20000', minPriceVnd: null, priceMarkup: '1.5', priceFactor: '1.5' },
      { kind: 'ITEM', description: 'Cửa', priceKey: K('a'), extra: { kt_mat: '1000x150' }, unitPriceVnd: '132000', costPriceVnd: '100000', minPriceVnd: '120000', priceMarkup: null, priceFactor: '1.1' }] };
    const f = fromVersion(v);
    assert.equal(f.profitFactor, '1,1'); assert.equal(f.filterFactor, '1,5');
    assert.equal(fromVersion({ vatMode: 'QUOTE', lines: [] }).filterFactor, '1,2');
  });
});
