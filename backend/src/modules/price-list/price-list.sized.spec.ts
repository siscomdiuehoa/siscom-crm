import { deriveNeck, lengthCost, markedPrice, resolveSized, searchSized, sizedLinePrice, sizedSellPrice, type SizedItem } from './price-list.sized';
import { parseProfitFactor } from './price-list.price';

// MỌI số ở đây là giả.
const mk = (model: string, face: string, neck: string, cost: number, min: number | null = null, nodeId = 'n1'): SizedItem =>
  ({ itemKey: 'k-' + model, nodeId, model, faceSize: face, neckSize: neck, costVnd: BigInt(cost), minSellVnd: min === null ? null : BigInt(min) });
const D600 = mk('TST-15B-600x150', '600x150', '578x128', 60000, 72000);
const D1000 = mk('TST-15B-1000x150', '1000x150', '978x128', 100000, 120000);
const D1200 = mk('TST-15B-1200x150', '1200x150', '1178x128', 120000, 144000);
const L1000 = mk('LUOI TST-15B-1000x150', '1000x150', '', 20000);
const OTHER1000 = mk('TSX-20B-1000x150', '1000x150', '960x110', 999000);
const SIB = [D600, D1000, D1200, L1000, OTHER1000];
const pf = (s: string) => parseProfitFactor(s)!;

describe('lengthCost — cửa dài tính từ cửa 1000 (Owner 18/12/2026)', () => {
  it('dài < 3800: giá 1000 × dài / 1000', () => { expect(lengthCost(100000n, 2400)).toBe(240000n); });
  it('dài ≥ 3800: nhân thêm 1,07', () => {
    expect(lengthCost(100000n, 5600)).toBe(599200n);
    expect(lengthCost(100000n, 3800)).toBe(406600n);
    expect(lengthCost(100000n, 3799)).toBe(379900n);
  });
  it('làm tròn LÊN tới đồng', () => { expect(lengthCost(33333n, 5600)).toBe(199732n); });   // 33333 × 5,6 × 1,07 = 199731,34…
});

describe('deriveNeck', () => {
  it('giữ độ lệch dài và chiều cao cổ của cửa gốc', () => {
    expect(deriveNeck('1000x150', '978x128', '5600x150')).toBe('5578x128');
    expect(deriveNeck('1000x95', '1004x99', '2400x95')).toBe('2404x99');
  });
  it('cổ gốc không phải D x R => trống', () => { expect(deriveNeck('310', 'D250', '400')).toBe(''); });
});

describe('resolveSized', () => {
  it('không gõ KT mặt hoặc gõ đúng KT của mã => dùng mã đó', () => {
    expect(resolveSized(D1000, SIB, '')).toMatchObject({ ok: true, item: D1000, costVnd: 100000n, derived: false });
    expect(resolveSized(D1000, SIB, '1000 x 150')).toMatchObject({ ok: true, item: D1000, derived: false });
  });
  it('gõ KT có trong bảng cùng họ => dùng mã đó', () => {
    expect(resolveSized(D1000, SIB, '1200x150')).toMatchObject({ ok: true, item: D1200, costVnd: 120000n, minSellVnd: 144000n, faceSize: '1200x150', neckSize: '1178x128', derived: false });
  });
  it('cửa 5600x150 = giá cửa 1000 cùng họ × 5,6 × 1,07; giá tối thiểu cùng cách; KT cổ tự tính', () => {
    expect(resolveSized(D600, SIB, '5600x150')).toMatchObject({ ok: true, item: D1000, costVnd: 599200n, minSellVnd: 719040n, faceSize: '5600x150', neckSize: '5578x128', derived: true });
  });
  it('cửa 2400x150 không nhân hao hụt', () => {
    expect(resolveSized(D1200, SIB, '2400x150')).toMatchObject({ ok: true, costVnd: 240000n, derived: true });
  });
  it('lưới dài: lấy lưới 1000 cùng họ, không có KT cổ', () => {
    const r = resolveSized(L1000, SIB, '5600x150');
    expect(r).toMatchObject({ ok: true, item: L1000, costVnd: 119840n, neckSize: '', derived: true });
  });
  it('thấp hơn mọi chiều cao trong bảng => PRICE_SIZE_MISMATCH; không có cửa 1000 cùng họ => PRICE_SIZE_NO_BASE', () => {
    expect(resolveSized(D1000, SIB, '5600x90')).toEqual({ ok: false, code: 'PRICE_SIZE_MISMATCH' });
    const lone = mk('TSY-1-600x150', '600x150', '578x128', 50000);
    expect(resolveSized(lone, [lone], '2400x150')).toEqual({ ok: false, code: 'PRICE_SIZE_NO_BASE' });
  });
  it('mã không có KT mặt (bảng giá VRV) => luôn dùng chính nó', () => {
    const vrv = mk('RXT4A', '', '', 1000000);
    expect(resolveSized(vrv, [vrv], '5600x150')).toMatchObject({ ok: true, item: vrv, derived: false });
  });
});

describe('markedPrice', () => {
  it('không có hệ số riêng => như hệ số lợi nhuận: ROUNDUP(giá × hs, -3)', () => {
    expect(markedPrice(599200n, null, pf('1.02'))).toBe(612000n);
    expect(markedPrice(100000n, null, pf('1'))).toBe(100000n);
  });
  it('lưới: ROUNDUP(giá × 1,3 × hs, -3)', () => {
    expect(markedPrice(20000n, '1.3', pf('1.02'))).toBe(27000n);   // 26520 => 27000
    expect(markedPrice(20000n, '1.3', pf('1'))).toBe(26000n);
  });
});

describe('searchSized — ô "Thêm model" của bảng giá cửa gió', () => {
  type S = SizedItem & { description: string; seq: number };
  const row = (x: SizedItem, seq: number, description = 'Cửa gió khung viền thử nan bầu dục'): S => ({ ...x, description, seq });
  const ITEMS: S[] = [row(D600, 1), row(D1000, 2), row(D1200, 3), row(L1000, 4, 'Lưới lọc bụi cho cửa 1000x150'), row(OTHER1000, 5, 'Cửa gió khung viền khác')];
  const labels = (id: string) => (id === 'n1' ? 'DÒNG SẢN PHẨM - THỬ SAVE AIR' : '');
  const models = (r: { item: S }[]) => r.map((x) => x.item.model);
  it('khớp mã, tên (bỏ dấu), dòng cha; lưới bị ẩn', () => {
    expect(models(searchSized('tst-15b', ITEMS, labels, 20))).toEqual(['TST-15B-600x150', 'TST-15B-1000x150', 'TST-15B-1200x150']);
    expect(models(searchSized('nan bau duc 1200', ITEMS, labels, 20))).toEqual(['TST-15B-1200x150']);
    expect(models(searchSized('save air khac', ITEMS, labels, 20))).toEqual(['TSX-20B-1000x150']);
  });
  it('gõ "lưới" => chỉ lưới', () => {
    expect(models(searchSized('lưới tst-15b', ITEMS, labels, 20))).toEqual(['LUOI TST-15B-1000x150']);
  });
  it('có KT trong bảng => chỉ mã đúng KT mặt (kể cả gõ liền trong mã)', () => {
    expect(models(searchSized('TST-15B-1200x150', ITEMS, labels, 20))).toEqual(['TST-15B-1200x150']);
    expect(models(searchSized('nan bầu dục 600 x 150', ITEMS, labels, 20))).toEqual(['TST-15B-600x150']);
  });
  it('KT ngoài bảng => cửa 1000 cùng loại, tính sẵn giá + KT cổ cho KT đã gõ', () => {
    const r = searchSized('TST-15B-5600x150', ITEMS, labels, 20);
    expect(r).toEqual([{ item: ITEMS[1], costVnd: 599200n, minSellVnd: 719040n, faceSize: '5600x150', neckSize: '5578x128', derived: true }]);
    expect(searchSized('TST-15B-5600x90', ITEMS, labels, 20)).toEqual([]);   // thấp hơn mọi chiều cao (C1=A: 200 thì tính theo 150)
  });
  it('gõ sai một chữ (Owner 21/12/2026 mức 2) => gợi ý gần đúng, đánh dấu fuzzy', () => {
    const r = searchSized('tsr-15b 1200', ITEMS, labels, 20);
    expect(models(r)).toEqual(['TST-15B-1200x150']);
    expect(r[0].fuzzy).toBe(true);
    expect(searchSized('tst-15b', ITEMS, labels, 20)[0].fuzzy).toBeUndefined();
  });
});

describe('sizedSellPrice — Owner 18/12/2026: đơn giá = giá tối thiểu bán cho khách trực tiếp × hệ số lợi nhuận', () => {
  const pf = (x: string) => parseProfitFactor(x) as bigint;
  it('có giá tối thiểu => lấy giá tối thiểu (hệ số 1 => đúng bằng), không dùng giá mua', () => {
    expect(String(sizedSellPrice(100_000n, 142_000n, null, pf('1')))).toBe('142000');
    expect(String(sizedSellPrice(100_000n, 142_000n, null, pf('1.1')))).toBe('157000');   // 156.200 làm tròn lên nghìn
  });
  it('cửa dài: giá tối thiểu đã nhân theo chiều dài (và 1,07) => làm tròn lên nghìn', () => {
    expect(String(sizedSellPrice(599_200n, 850_864n, null, pf('1')))).toBe('851000');
  });
  it('không có giá tối thiểu (lưới) => giá mua × hệ số riêng × hệ số lợi nhuận', () => {
    expect(String(sizedSellPrice(20_000n, null, '1.3', pf('1')))).toBe('26000');
  });
});

describe('chiều cao không có trong bảng (Owner 18/12/2026, C1=A): lấy chiều cao nhỏ hơn gần nhất', () => {
  const H125 = mk('TST-15B-1000x125', '1000x125', '1004x129', 87000, 95000);
  const H125b = mk('TST-15B-1200x125', '1200x125', '1204x129', 99000, 110000);
  const H95 = mk('TST-15B-1000x95', '1000x95', '1004x99', 70000, 80000);
  const L125 = mk('LUOI TST-15B-1000x125', '1000x125', '', 15000);
  const S = [...SIB, H125, H125b, H95, L125];
  it('1000x130 = giá 1000x125 (giá mua, giá tối thiểu giữ nguyên); KT cổ giữ độ chênh: 1004x134', () => {
    expect(resolveSized(H125, S, '1000x130')).toMatchObject({ ok: true, item: H125, costVnd: 87000n, minSellVnd: 95000n, faceSize: '1000x130', neckSize: '1004x134', derived: true });
  });
  it('1200x140 => 1200x125; 1000x100 => 1000x95; 1000x200 => 1000x150', () => {
    expect(resolveSized(H125, S, '1200x140')).toMatchObject({ ok: true, item: H125b, costVnd: 99000n, neckSize: '1204x144' });
    expect(resolveSized(H125, S, '1000x100')).toMatchObject({ ok: true, item: H95, costVnd: 70000n, neckSize: '1004x104' });
    expect(resolveSized(H125, S, '1000x200')).toMatchObject({ ok: true, item: D1000, costVnd: 100000n, neckSize: '978x178' });
  });
  it('cửa dài 4200x130 = giá 1000x125 × 4,2 × 1,07', () => {
    expect(resolveSized(H125, S, '4200x130')).toMatchObject({ ok: true, item: H125, costVnd: lengthCost(87000n, 4200), minSellVnd: lengthCost(95000n, 4200), neckSize: '4204x134' });
  });
  it('lưới 1000x130 = lưới 1000x125', () => {
    expect(resolveSized(L125, S, '1000x130')).toMatchObject({ ok: true, item: L125, costVnd: 15000n, neckSize: '' });
  });
  it('ô tìm "TST-15B 1000x130" => cửa 1000x125 tính sẵn cho 1000x130', () => {
    const items = S.map((x, i) => ({ ...x, description: 'Cửa thử', seq: i }));
    const r = searchSized('TST-15B 1000x130', items, () => '', 10);
    expect(r.map((h) => [h.item.model, h.faceSize, h.neckSize])).toEqual([['TST-15B-1000x125', '1000x130', '1004x134']]);
  });
});

describe('sizedLinePrice — đơn giá dòng khi lưu (Owner 18/12/2026 C3/C4: hệ số lưới chỉnh được, lưới không nhân hệ số lợi nhuận)', () => {
  it('cửa: giá tối thiểu × hệ số lợi nhuận', () => {
    expect(String(sizedLinePrice('TST-15B-1000x125', 87000n, 95000n, null, '1.1', true)?.sell)).toBe('105000');
  });
  it('lưới: giá mua × hệ số lưới người lập gửi (không nhân hệ số lợi nhuận); không gửi => hệ số riêng của mã (1,3)', () => {
    expect(sizedLinePrice('LUOI TST-15B-1000x125', 20000n, null, '1.3', '1.5', true)).toEqual({ sell: 30000n, markup: '1.5' });
    expect(sizedLinePrice('LUOI TST-15B-1000x125', 20000n, null, '1.3', '1.02', false)).toEqual({ sell: 26000n, markup: '1.3' });
  });
  it('hệ số dưới 1 => null', () => {
    expect(sizedLinePrice('LUOI TST-15B-1000x125', 20000n, null, '1.3', '0.9', true)).toBeNull();
  });
});
