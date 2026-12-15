import { DEFAULT_FIXED_LABELS, fixedLabelsKey, fixedLabelsOf, headerLabels, parseFixedLabels } from './quotes.labels';

// Tên cột cố định theo loại báo giá (mục 36, Owner 15/12/2026).
describe('parseFixedLabels', () => {
  it('giữ tên đã đổi, gộp khoảng trắng, bỏ ô rỗng / null / trùng tên mặc định', () => {
    const r = parseFixedLabels({ tt: 'STT', description: '  Chi   tiết\n', quantity: '', unit: null, note: 'Ghi chú' });
    expect(r.errs).toEqual([]);
    expect(r.labels).toEqual({ tt: 'STT', description: 'Chi tiết' });
  });

  it('null / không gửi => {} (tên mặc định)', () => {
    expect(parseFixedLabels(null)).toEqual({ labels: {}, errs: [] });
    expect(parseFixedLabels(undefined)).toEqual({ labels: {}, errs: [] });
  });

  it('khoá lạ, giá trị không phải chữ, quá 40 ký tự => lỗi theo trường', () => {
    const r = parseFixedLabels({ cost: 'Giá vốn', unit_price: 5, amount: 'ư'.repeat(41) });
    expect(r.errs.map((e) => [e.field, e.code])).toEqual([
      ['fixedLabels.cost', 'UNKNOWN_FIXED_LABEL'],
      ['fixedLabels.unit_price', 'INVALID_FIXED_LABEL'],
      ['fixedLabels.amount', 'FIXED_LABEL_TOO_LONG'],
    ]);
  });

  it('đúng 40 ký tự (đếm theo ký tự Unicode) vẫn nhận', () => {
    expect(parseFixedLabels({ amount: 'ư'.repeat(40) }).errs).toEqual([]);
  });

  it('mảng / chuỗi => lỗi INVALID_FIXED_LABELS', () => {
    expect(parseFixedLabels([]).errs[0].code).toBe('INVALID_FIXED_LABELS');
    expect(parseFixedLabels('STT').errs[0].code).toBe('INVALID_FIXED_LABELS');
  });
});

describe('headerLabels / fixedLabelsOf / fixedLabelsKey', () => {
  it('khoá vắng => tên mặc định; khoá lạ trong DB bị bỏ qua', () => {
    expect(headerLabels({ quantity: 'Số lượng', zz: 'x' })).toEqual({ ...DEFAULT_FIXED_LABELS, quantity: 'Số lượng' });
    expect(headerLabels(null)).toEqual(DEFAULT_FIXED_LABELS);
    expect(fixedLabelsOf({ zz: 'x', tt: '' })).toEqual({});
  });

  it('so sánh không phụ thuộc thứ tự khoá', () => {
    expect(fixedLabelsKey({ tt: 'STT', note: 'GC' })).toBe(fixedLabelsKey({ note: 'GC', tt: 'STT' }));
    expect(fixedLabelsKey({ tt: 'STT' })).not.toBe(fixedLabelsKey({}));
  });
});
