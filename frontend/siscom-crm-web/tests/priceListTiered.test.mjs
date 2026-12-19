// Run: node --test tests/priceListTiered.test.mjs
// Bảng giá nhiều mức (ống gió nhựa HDPE — docs/PRICE_LIST_DESIGN.md mục 9, Owner chốt 19/12/2026 Q1–Q6): chọn mức giá của báo giá (mặc định bán lẻ),
// mức thiếu giá => nhân viên gõ đơn giá, ô "Kèm hình ảnh minh hoạ". Mọi số liệu là giả.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { insertModel, applyProfitFactor, applyTier, itemUnitPrice, tierUnitPrice, TIER_OPTIONS } from '../src/features/quotes/priceListModel.js';
import { toSaveBody, fromVersion, validateDraft } from '../src/features/quotes/quotesModel.js';

const K = (c) => c.repeat(64);
const N1 = { key: K('1'), level: 1, label: 'Ống thử', seq: 10 };
const OT = { key: K('a'), seq: 12, model: 'OT75', description: 'Ống thử DN75', unit: 'm', costVnd: '9000', tierPrices: { SC_VAP: '11500', DAI_LY: '12000', BAN_LE: '14000' }, path: [N1] };

describe('Bảng giá nhiều mức — giao diện', () => {
  it('4 mức theo thứ tự tệp, mặc định bán lẻ', () => {
    assert.deepEqual(TIER_OPTIONS.map((o) => o.value), ['SC_VAP', 'DAI_LY', 'THO', 'BAN_LE']);
    assert.equal(TIER_OPTIONS.find((o) => o.value === 'BAN_LE').label, 'Giá bán lẻ');
  });
  it('đơn giá theo mức: hệ số 1 => đúng giá (không làm tròn); hệ số khác => làm tròn lên nghìn', () => {
    assert.equal(tierUnitPrice('11.500', '1'), '11.500');
    assert.equal(tierUnitPrice('11.500', '1,1'), '13.000');
    assert.equal(tierUnitPrice('', '1'), '');
  });
  it('ô Thêm model hiện giá của mức đang chọn', () => {
    assert.equal(itemUnitPrice(OT, '1', undefined, 'SC_VAP'), '11.500');
    assert.equal(itemUnitPrice(OT, '1', undefined, 'THO'), '');
    assert.equal(itemUnitPrice(OT, '1'), '14.000');   // không truyền mức => bán lẻ
  });
  it('thêm model => dòng nhớ giá các mức; đổi mức => đơn giá theo mức; mức thiếu giá => trống để gõ tay', () => {
    let lines = insertModel([], OT, [], {}).lines;
    const at = lines.findIndex((l) => l.kind === 'ITEM');
    assert.equal(lines[at].plTier, true);
    lines = applyProfitFactor(applyTier(lines, 'BAN_LE'), '1');
    assert.equal(lines[at].unitPriceVnd, '14.000');
    lines = applyProfitFactor(applyTier(lines, 'SC_VAP'), '1');
    assert.equal(lines[at].unitPriceVnd, '11.500');
    lines = applyProfitFactor(applyTier(lines, 'THO'), '1');
    assert.equal(lines[at].minSellVnd, '');
    assert.equal(lines[at].unitPriceVnd, '');
    const typed = lines.map((l, i) => (i === at ? { ...l, unitPriceVnd: '13.500' } : l));
    assert.equal(applyProfitFactor(typed, '1')[at].unitPriceVnd, '13.500');   // giá gõ tay giữ nguyên
    assert.equal(applyTier(typed, 'THO'), typed);                              // không đổi gì => cùng mảng
  });
  it('lưu: gửi mức giá + ô hình; dòng thiếu giá gửi đơn giá gõ tay, dòng có giá thì không', () => {
    let lines = applyProfitFactor(applyTier(insertModel([], OT, [], {}).lines, 'THO'), '1');
    const at = lines.findIndex((l) => l.kind === 'ITEM');
    lines = lines.map((l, i) => (i === at ? { ...l, unitPriceVnd: '13.500', quantity: '2' } : l));
    const b = toSaveBody({ vatMode: 'QUOTE', vatPercent: 10, profitFactor: '1', priceTier: 'THO', showImages: true, lines }, 3);
    assert.equal(b.priceTier, 'THO');
    assert.equal(b.showImages, true);
    assert.equal(b.lines[at].unitPriceVnd, '13500');
    assert.equal(b.lines[at].priceKey, OT.key);
    const b2 = toSaveBody({ vatMode: 'QUOTE', vatPercent: 10, profitFactor: '1', priceTier: 'BAN_LE', showImages: false, lines: applyProfitFactor(applyTier(lines, 'BAN_LE'), '1') }, 3);
    assert.equal(b2.lines[at].unitPriceVnd, undefined);
    assert.equal(b2.showImages, false);
    const plain = toSaveBody({ vatMode: 'QUOTE', vatPercent: 10, lines: [] }, 3);
    assert.equal('priceTier' in plain, false);
    assert.equal('showImages' in plain, false);
  });
  it('kiểm biểu mẫu: dòng thiếu giá của mức chưa gõ đơn giá => báo lỗi', () => {
    const lines = applyProfitFactor(applyTier(insertModel([], OT, [], {}).lines, 'THO'), '1').map((l) => (l.kind === 'ITEM' ? { ...l, quantity: '1' } : l));
    const at = lines.findIndex((l) => l.kind === 'ITEM');
    const e = validateDraft({ vatMode: 'QUOTE', vatPercent: 10, priceTier: 'THO', lines });
    assert.match(e['lines[' + at + '].unitPriceVnd'], /chưa có giá/);
  });
  it('mở lại báo giá đã lưu: mức giá, ô hình, dòng có giá mức (min) / dòng gõ tay', () => {
    const f = fromVersion({ vatMode: 'QUOTE', priceTier: 'SC_VAP', showImages: true, columns: [], lines: [
      { kind: 'ITEM', description: 'Ống thử DN75', unit: 'm', quantity: '1', unitPriceVnd: '11500', vatPercent: 10, priceKey: K('a'), priceFactor: '1', minPriceVnd: '11500' },
      { kind: 'ITEM', description: 'Ống thử DN90', unit: 'm', quantity: '1', unitPriceVnd: '13500', vatPercent: 10, priceKey: K('b'), priceFactor: '1', minPriceVnd: null },
    ] });
    assert.equal(f.priceTier, 'SC_VAP');
    assert.equal(f.showImages, true);
    assert.equal(f.profitFactor, '1');
    assert.deepEqual(f.lines.map((l) => [l.plTier, l.minSellVnd]), [[true, '11.500'], [true, '']]);
    assert.equal(applyProfitFactor(f.lines, '1')[1].unitPriceVnd, '13.500');
    const old = fromVersion({ vatMode: 'QUOTE', columns: [], lines: [] });
    assert.equal(old.priceTier, null);
    assert.equal(old.showImages, false);
  });
});
