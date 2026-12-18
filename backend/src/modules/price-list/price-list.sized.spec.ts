import { deriveNeck, lengthCost, markedPrice, resolveSized, searchSized, sizedSellPrice, type SizedItem } from './price-list.sized';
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
  it('chiều cao khác => PRICE_SIZE_MISMATCH; không có cửa 1000 cùng họ => PRICE_SIZE_NO_BASE', () => {
    expect(resolveSized(D1000, SIB, '5600x200')).toEqual({ ok: false, code: 'PRICE_SIZE_MISMATCH' });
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
    expect(searchSized('TST-15B-5600x200', ITEMS, labels, 20)).toEqual([]);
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
