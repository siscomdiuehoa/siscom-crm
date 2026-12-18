import type { Actor, Permission, Scope } from '../../common/auth/actor';
import { seesVersionCost } from './quotes.access';
import { LineRow, toLine, toLineWithCost } from './quotes.mapper';
import { applyPriced, parseLines } from './quotes.write.service';
import type { QuoteLineDto } from './dto/write-quotes.dto';

// Bảng giá (docs/PRICE_LIST_DESIGN.md mục 5) — dòng báo giá lấy từ bảng giá: máy chủ tự tính đơn giá + giá vốn; người đọc được phiên bản thấy giá vốn (Owner 12/12/2026), hệ số chỉ quote.cost.
const A: Actor = { employeeId: 'emp-a', departmentId: 'd1' };
const scopes = (m: Partial<Record<Permission, Scope>>) => (p: Permission): Scope | null => m[p] ?? null;
const SALES = scopes({ 'quote.create': 'OWN', 'quote.update': 'OWN' });
const ADMIN = scopes({ 'quote.create': 'ALL', 'quote.update': 'ALL', 'quote.cost': 'ALL' });
const K = (c: string) => c.repeat(64);

describe('Bảng giá — ai thấy giá vốn của phiên bản', () => {
  // Owner 12/12/2026: Kinh doanh và Kế toán thấy giá vốn (giá nhập) của báo giá có dòng từ bảng giá để cân đối giá bán.
  const ACCOUNTANT = scopes({ 'quote.read': 'ALL', 'quote.export': 'ALL' });
  it('phiên bản có dòng từ bảng giá: mọi người đã đọc được phiên bản đều thấy (Quản trị CRM, Kinh doanh, Kế toán)', () => {
    expect(seesVersionCost(A, ADMIN, 'emp-x', true)).toBe(true);
    expect(seesVersionCost(A, SALES, 'emp-a', true)).toBe(true);
    expect(seesVersionCost(A, SALES, 'emp-b', true)).toBe(true);
    expect(seesVersionCost(A, ACCOUNTANT, 'emp-x', true)).toBe(true);
  });
  it('phiên bản không có dòng từ bảng giá: giữ quy tắc cũ (quote.cost hoặc người tạo)', () => {
    expect(seesVersionCost(A, SALES, 'emp-a', false)).toBe(true);
    expect(seesVersionCost(A, SALES, 'emp-b', false)).toBe(false);
    expect(seesVersionCost(A, ACCOUNTANT, 'emp-x', false)).toBe(false);
  });
});

describe('Bảng giá — dạng trả về của dòng', () => {
  const line: LineRow = { lineNo: 1, kind: 'ITEM', description: 'RX1', unit: 'Bộ', note: null, extra: {}, quantity: { toString: () => '1' }, unitPriceVnd: 2000n, vatPercent: 10, amountVnd: 2000n, costPriceVnd: 1000n, priceKey: K('a'), sectionLevel: null };
  it('có priceKey và sectionLevel ở cả hai dạng; dạng không giá vốn vẫn không có khoá costPriceVnd', () => {
    expect(toLine(line)).toMatchObject({ priceKey: K('a'), sectionLevel: null });
    expect(Object.keys(toLine(line))).not.toContain('costPriceVnd');
    expect(toLineWithCost({ ...line, kind: 'SECTION', priceKey: K('b'), sectionLevel: 2 })).toMatchObject({ priceKey: K('b'), sectionLevel: 2 });
  });
});

describe('Bảng giá — đọc dòng khi lưu nháp', () => {
  const cols = new Set<string>();
  const dto = (o: Partial<QuoteLineDto>): QuoteLineDto => ({ kind: 'ITEM', description: 'x', ...o }) as QuoteLineDto;
  it('dòng tiêu đề nhóm nhận sectionLevel 1..3 và priceKey của dòng cha', () => {
    const r = parseLines([dto({ kind: 'SECTION', description: 'Hệ thống', sectionLevel: 1, priceKey: K('b') })], 'QUOTE', cols, null);
    expect(r.errs).toEqual([]);
    expect(r.rows[0]).toMatchObject({ kind: 'SECTION', sectionLevel: 1, priceKey: K('b') });
  });
  it('sectionLevel ngoài 1..3 hoặc ở dòng hàng => lỗi; priceKey sai mẫu => lỗi', () => {
    expect(parseLines([dto({ kind: 'SECTION', sectionLevel: 4 as never })], 'QUOTE', cols, null).errs.map((e) => e.code)).toContain('INVALID_SECTION_LEVEL');
    expect(parseLines([dto({ quantity: '1', unitPriceVnd: '5', sectionLevel: 1 })], 'QUOTE', cols, 10).errs.map((e) => e.code)).toContain('INVALID_SECTION_LEVEL');
    expect(parseLines([dto({ quantity: '1', priceKey: 'abc' })], 'QUOTE', cols, 10).errs.map((e) => e.code)).toContain('INVALID_PRICE_KEY');
  });
  // Owner 14/12/2026: hệ số lợi nhuận do nhân viên nhập, lưu trên từng dòng bảng giá.
  it('dòng bảng giá: priceFactor gửi lên được giữ; không gửi => 1.02; dưới 1 / sai mẫu => lỗi; dòng gõ tay gửi priceFactor => lỗi', () => {
    const ok = parseLines([dto({ quantity: '1', priceKey: K('a'), priceFactor: '1.1' }), dto({ quantity: '1', priceKey: K('b') }), dto({ quantity: '1', priceKey: K('c'), priceFactor: '1' })], 'QUOTE', cols, 10);
    expect(ok.errs).toEqual([]);
    expect(ok.rows.map((r) => (r as { priceFactor?: unknown }).priceFactor)).toEqual(['1.1', '1.02', '1']);
    const codes = (o: Partial<QuoteLineDto>) => parseLines([dto({ quantity: '1', ...o })], 'QUOTE', cols, 10).errs.map((e) => e.code);
    expect(codes({ priceKey: K('a'), priceFactor: '0.99' })).toContain('PRICE_FACTOR_TOO_LOW');
    expect(codes({ priceKey: K('a'), priceFactor: '1,05' })).toContain('INVALID_PRICE_FACTOR');
    expect(codes({ priceKey: K('a'), priceFactor: 1.05 as never })).toContain('INVALID_PRICE_FACTOR');
    expect(codes({ unitPriceVnd: '1000', priceFactor: '1.05' })).toContain('PRICE_FACTOR_NOT_ALLOWED');
    expect(parseLines([dto({ quantity: '1', unitPriceVnd: '1000' })], 'QUOTE', cols, 10).rows[0]).toMatchObject({ priceFactor: null });
  });
  it('dòng hàng có priceKey: không bắt buộc gửi đơn giá; đơn giá / giá vốn gửi lên bị bỏ qua (máy chủ tính)', () => {
    const r = parseLines([dto({ quantity: '2', priceKey: K('a'), unitPriceVnd: '1', costPriceVnd: '999' })], 'QUOTE', cols, 10);
    expect(r.errs).toEqual([]);
    expect(r.rows[0]).toMatchObject({ priceKey: K('a'), unitPriceVnd: null, costPriceVnd: null });
  });
  it('applyPriced ghi đơn giá + giá vốn do máy chủ tính vào đúng dòng', () => {
    const r = parseLines([dto({ kind: 'SECTION', description: 'H' }), dto({ quantity: '2', priceKey: K('a') })], 'QUOTE', cols, 10);
    applyPriced(r, [{ index: 1, unitPriceVnd: 5000n, costPriceVnd: 4000n, vatPercent: null }], 'QUOTE');
    expect(r.rows[1]).toMatchObject({ unitPriceVnd: 5000n, costPriceVnd: 4000n });
    expect(r.ins[1]).toMatchObject({ kind: 'ITEM', price: 5000n, cost: 4000n });
  });
  it('VAT theo dòng: dòng bảng giá nhận mức VAT của model (ghi đè mức gửi lên); model không có VAT => giữ mức người lập chọn', () => {
    const r = parseLines([dto({ quantity: '1', priceKey: K('a'), vatPercent: 10 }), dto({ quantity: '1', priceKey: K('b'), vatPercent: 10 })], 'LINE', cols, null);
    expect(r.errs).toEqual([]);
    applyPriced(r, [{ index: 0, unitPriceVnd: 100n, costPriceVnd: 90n, vatPercent: 8 }, { index: 1, unitPriceVnd: 100n, costPriceVnd: 90n, vatPercent: null }], 'LINE');
    expect([r.rows[0].vatPercent, r.ins[0]]).toEqual([8, expect.objectContaining({ vat: 8 })]);
    expect([r.rows[1].vatPercent, r.ins[1]]).toEqual([10, expect.objectContaining({ vat: 10 })]);
  });
  it('VAT cho cả báo giá: mức VAT của model bị bỏ qua (dùng mức chung)', () => {
    const r = parseLines([dto({ quantity: '1', priceKey: K('a') })], 'QUOTE', cols, 10);
    applyPriced(r, [{ index: 0, unitPriceVnd: 100n, costPriceVnd: 90n, vatPercent: 8 }], 'QUOTE');
    expect([r.rows[0].vatPercent, r.ins[0]]).toEqual([10, expect.objectContaining({ vat: 10 })]);
  });
  // Owner 14/12/2026: "dàn lạnh FXAQ20BVM sao thiếu công suất không được điền vào ô" — dòng bảng giá lưu thiếu cột riêng.
  it('cột Công suất / Xuất xứ trống ở dòng bảng giá => máy chủ điền từ bảng giá; ô người lập đã gõ thì giữ', () => {
    const vrvCols = [{ key: 'cong_suat_kw', label: 'Công suất', unit: 'kW' }, { key: 'xuat_xu', label: 'Xuất xứ' }, { key: 'ghi_chu_rieng', label: 'Khác' }];
    const keys = new Set(vrvCols.map((c) => c.key));
    const r = parseLines([
      dto({ quantity: '1', priceKey: K('a') }),
      dto({ quantity: '1', priceKey: K('b'), extra: { cong_suat_kw: '', xuat_xu: 'Nhật Bản' } }),
      dto({ quantity: '1', description: 'Gõ tay', unitPriceVnd: '1000' }),
    ], 'QUOTE', keys, 10);
    expect(r.errs).toEqual([]);
    applyPriced(r, [
      { index: 0, unitPriceVnd: 100n, costPriceVnd: 90n, vatPercent: null, capacityKw: '2.2', origin: 'Thái Lan' },
      { index: 1, unitPriceVnd: 100n, costPriceVnd: 90n, vatPercent: null, capacityKw: '2.8', origin: 'Thái Lan' },
    ], 'QUOTE', vrvCols);
    expect(r.rows[0].extra).toEqual({ cong_suat_kw: '2.2', xuat_xu: 'Thái Lan' });
    expect(r.rows[1].extra).toEqual({ cong_suat_kw: '2.8', xuat_xu: 'Nhật Bản' });
    expect(r.rows[2].extra).toEqual({});
  });
  it('cửa gió nhựa (mục 8): KT mặt / KT cổ trống => điền từ bảng giá; lưu giá bán tối thiểu + hệ số riêng của mã', () => {
    const cgnCols = [{ key: 'kt_mat', label: 'KT mặt', unit: 'mm' }, { key: 'kt_co', label: 'KT cổ', unit: 'mm' }];
    const r = parseLines([
      dto({ quantity: '2', priceKey: K('c'), extra: { kt_mat: '5600x150' } }),
      dto({ quantity: '2', priceKey: K('d') }),
    ], 'QUOTE', new Set(cgnCols.map((c) => c.key)), 10);
    expect(r.errs).toEqual([]);
    applyPriced(r, [
      { index: 0, unitPriceVnd: 612000n, costPriceVnd: 599200n, vatPercent: null, faceSize: '5600x150', neckSize: '5578x128', minPriceVnd: 719040n, priceMarkup: null },
      { index: 1, unitPriceVnd: 27000n, costPriceVnd: 20000n, vatPercent: null, faceSize: '1000x150', neckSize: '', minPriceVnd: null, priceMarkup: '1.3' },
    ], 'QUOTE', cgnCols);
    expect(r.rows[0]).toMatchObject({ extra: { kt_mat: '5600x150', kt_co: '5578x128' }, minPriceVnd: 719040n, priceMarkup: null, unitPriceVnd: 612000n });
    expect(r.rows[1]).toMatchObject({ extra: { kt_mat: '1000x150' }, minPriceVnd: null, priceMarkup: '1.3' });
  });
});
