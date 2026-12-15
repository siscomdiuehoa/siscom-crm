import { factorKeyOfItem, factorKeyOfNode, parseFactor, parseProfitFactor, profitPrice, PROFIT_FACTOR_DEFAULT, resolveFactor, sellPrice } from './price-list.price';

// Owner 14/12/2026: báo giá VRV Daikin — nhân viên nhập hệ số lợi nhuận (mặc định 1,02, không dưới 1; =1 để xem tổng giá mua vào).
describe('Bảng giá — hệ số lợi nhuận của báo giá', () => {
  it('mặc định 1.02; nhận 1 → 99.9999 (tối đa 4 chữ số thập phân); dưới 1, sai mẫu => null', () => {
    expect(PROFIT_FACTOR_DEFAULT).toBe('1.02');
    expect(parseProfitFactor('1')).toBe(10_000n);
    expect(parseProfitFactor('1.02')).toBe(10_200n);
    expect(parseProfitFactor('99.9999')).toBe(999_999n);
    for (const bad of ['0.99', '0', '100', '1.00001', '1,02', ' 1.02', '-1', 'abc', '']) expect([bad, parseProfitFactor(bad)]).toEqual([bad, null]);
  });
  it('đơn giá = giá nhập × hệ số, làm tròn LÊN hàng nghìn; hệ số đúng 1 => đúng giá nhập (xem tổng giá mua vào)', () => {
    expect(profitPrice(10_000_000n, parseProfitFactor('1.02')!)).toBe(10_200_000n);
    expect(profitPrice(1_234_567n, parseProfitFactor('1.02')!)).toBe(1_260_000n);
    expect(profitPrice(1_234_567n, parseProfitFactor('1')!)).toBe(1_234_567n);
    expect(profitPrice(999_999_999_999n, parseProfitFactor('1.5')!)).toBeNull();
  });
});

// Bảng giá — giá bán = ROUNDUP(giá nhập × hệ số, -3) của Excel (làm tròn LÊN hàng nghìn), tính bằng BigInt. Mọi số là giả.
describe('Bảng giá — hệ số và giá bán', () => {
  it('đọc hệ số: chuỗi thập phân > 0, tối đa 5 chữ số nguyên và 4 chữ số thập phân; trả về dạng nhân 10^4', () => {
    expect(parseFactor('1')).toBe(10000n);
    expect(parseFactor('1.25')).toBe(12500n);
    expect(parseFactor('0.9500')).toBe(9500n);
    expect(parseFactor('12345.6789')).toBe(123456789n);
    for (const bad of ['0', '0.0000', '-1', '1.23456', '123456', 'abc', '', ' 1', '1,2']) expect(parseFactor(bad)).toBeNull();
  });
  it('giá bán làm tròn LÊN hàng nghìn như ROUNDUP(Q*R,-3)', () => {
    expect(sellPrice(12_345_678n, parseFactor('1')!)).toBe(12_346_000n);
    expect(sellPrice(12_345_000n, parseFactor('1')!)).toBe(12_345_000n);
    expect(sellPrice(10_000_000n, parseFactor('1.15')!)).toBe(11_500_000n);
    expect(sellPrice(10_000_001n, parseFactor('1.15')!)).toBe(11_501_000n);
    expect(sellPrice(1n, parseFactor('0.0001')!)).toBe(1_000n);
  });
  it('giá bán vượt trần đơn giá của dòng báo giá (12 chữ số) => null', () => {
    expect(sellPrice(999_999_999_999n, parseFactor('2')!)).toBeNull();
  });
  it('hệ số gần model nhất thắng: riêng model > dòng cha sâu nhất > dòng cha trên > chung; không có => null', () => {
    const item = 'a'.repeat(64);
    const [deep, mid, top] = ['b', 'c', 'd'].map((x) => x.repeat(64));
    const f = new Map<string, string>([['ALL', '1.1'], [factorKeyOfNode(top), '1.2'], [factorKeyOfNode(mid), '1.3']]);
    expect(resolveFactor(f, item, [deep, mid, top])).toEqual({ factor: '1.3', source: 'NODE' });
    f.set(factorKeyOfItem(item), '1.4');
    expect(resolveFactor(f, item, [deep, mid, top])).toEqual({ factor: '1.4', source: 'ITEM' });
    expect(resolveFactor(new Map([['ALL', '1.1']]), item, [deep])).toEqual({ factor: '1.1', source: 'ALL' });
    expect(resolveFactor(new Map(), item, [deep])).toBeNull();
  });
});
