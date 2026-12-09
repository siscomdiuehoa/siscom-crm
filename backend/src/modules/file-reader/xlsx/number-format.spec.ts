import { builtinFormat, formatNumber } from './number-format';
import reference from '../../../../test/helpers/file-reader/sheetjs-number-format-reference.json';

// Tiêu chí C.4.2 "Chữ hiển thị": ít nhất 25 mã định dạng hay gặp phải khớp SheetJS ở mọi mã thuộc tập hỗ trợ,
// trừ ngày viết theo quy ước riêng; mã ngoài tập hỗ trợ: trống + cờ, không ném lỗi, không đoán.
describe('chữ hiển thị của ô số Excel', () => {
  const rows = reference.rows as [number, string, string][];

  it('bảng đối chiếu có ít nhất 25 mã định dạng', () => {
    expect(new Set(rows.map((r) => r[1])).size).toBeGreaterThanOrEqual(25);
  });

  it.each(rows)('%p với mã %p hiện %p như SheetJS', (value, format, expected) => {
    const out = formatNumber(value, format);
    expect(out.supported).toBe(true);
    expect(out.text).toBe(expected);
  });

  // Ở các ca dưới đây SheetJS làm tròn số âm về phía dương (-1234,5 → -1234) và bỏ dấu của số âm tròn về 0.
  // Excel thật hiện -1235 và -0.0M. Bộ đọc theo Excel; đây là chỗ khác SheetJS có chủ ý.
  it.each([
    [-1234.5, '0', '-1235'],
    [-3.5, '0', '-4'],
    [-0.5, '0', '-1'],
    [-1234.5, '0" bộ"', '-1235 bộ'],
    [-1500, '0.0,,"M"', '-0.0M'],
  ])('số âm ở ranh giới làm tròn: %p với %p hiện %p (theo Excel)', (value, format, expected) => {
    expect(formatNumber(value, format)).toMatchObject({ supported: true, text: expected });
  });

  it.each([
    [46363, 'dd/mm/yyyy', '2026-12-07'],
    [46363, 'm/d/yy', '2026-12-07'],
    [46363, 'd-mmm-yy', '2026-12-07'],
    [46363, 'mmm-yy', '2026-12-07'],
    [46363, '[$-409]dd/mm/yyyy', '2026-12-07'],
    [46363.5, 'dd/mm/yyyy hh:mm', '2026-12-07 12:00'],
    [46363.75, 'm/d/yy h:mm:ss', '2026-12-07 18:00:00'],
    [0.75, 'hh:mm:ss', '18:00:00'],
    [0.75, 'h:mm AM/PM', '18:00'],
    [0.5, 'mm:ss', '12:00:00'],
    [1, 'dd/mm/yyyy', '1900-01-01'],
    [59, 'dd/mm/yyyy', '1900-02-28'],
    [61, 'dd/mm/yyyy', '1900-03-01'],
  ])('ngày giờ viết theo quy ước không mơ hồ: %p với %p hiện %p', (value, format, expected) => {
    const out = formatNumber(value, format);
    expect(out).toMatchObject({ supported: true, kind: 'date', text: expected, iso: expected });
  });

  it('hệ ngày 1904 lệch 1462 ngày so với hệ 1900', () => {
    expect(formatNumber(44901, 'dd/mm/yyyy', true).text).toBe('2026-12-07');
    expect(formatNumber(0, 'dd/mm/yyyy', true).text).toBe('1904-01-01');
  });

  it('giây làm tròn lên đủ một ngày thì sang ngày kế', () => {
    expect(formatNumber(46363.999999, 'dd/mm/yyyy hh:mm:ss').text).toBe('2026-12-08 00:00:00');
  });

  it.each([
    [1.5, '[h]:mm'],
    [1234.5, '[>1000]0.0;0'],
    [1234.5, '0-00'],
    [1234.56, '# ##0.00'],
    [1234.5, '#,##0.0#,0'],
    [2.25, '# ?/4'],
    [12.5, '?0.0'],
    [0.125, '0.0?'],
    [12, '0 kg'],
    [12, '0"chưa đóng'],
    [12345.678, '##0.0E+0'],
    [1e21, 'General'],
    [123456789012, 'General'],
    [60, 'dd/mm/yyyy'],
    [-5, 'dd/mm/yyyy'],
    [9999999, 'dd/mm/yyyy'],
    [5, '0;0;0;@;0'],
  ])('mã ngoài tập hỗ trợ: %p với %p để trống kèm cờ, không ném lỗi', (value, format) => {
    const out = formatNumber(value, format);
    expect(out.supported).toBe(false);
    expect(out.text).toBe('');
  });

  // PR282-R1-BIZ-01: có ký tự y m d h s nhưng cú pháp ngoài tập hỗ trợ thì KHÔNG dựng ngày.
  it.each([
    [12, '0.0 d'],
    [12, '# m'],
    [5, '0 h'],
    [46363, 'dd/mm/yyyy 0'],
    [46363, 'dd/mm/yyyy e'],
    [46363, 'ddddd'],
    [46363, 'yyyyy-mm-dd'],
    [46363, 'mmmmmm'],
    [0.5, 'hhh:mm'],
    [0.5, 'h:mm:sss'],
    [0.5, 'h:mm:ss.00'],
    [0.5, 'mmss.0'],
    [46363, '[>100]dd/mm/yyyy'],
    [1.5, '[mm]:ss'],
    [46363, 'dd/mm/yyyy [unclosed'],
    [46363, 'bbbb-mm-dd'],
    [46363, 'gggee.mm.dd'],
  ])('mã ngày giờ ngoài tập hỗ trợ: %p với %p giữ giá trị gốc, để trống kèm cờ, không dựng ngày', (value, format) => {
    const out = formatNumber(value, format);
    expect(out).toMatchObject({ supported: false, text: '' });
    expect(out.iso).toBeUndefined();
  });

  it.each([
    [46363, 'yyyy"年"m"月"d"日"', '2026-12-07'],
    [46363, '[Red]dd/mm/yyyy', '2026-12-07'],
    [46363, 'dddd, d mmmm yyyy', '2026-12-07'],
    [46363, 'dd\\.mm\\.yyyy', '2026-12-07'],
    [46363.5, 'd/m/yy h:mm A/P', '2026-12-07 12:00'],
  ])('mã ngày giờ thuộc tập hỗ trợ vẫn dựng được: %p với %p hiện %p', (value, format, expected) => {
    expect(formatNumber(value, format)).toMatchObject({ supported: true, kind: 'date', text: expected, iso: expected });
  });

  // PR282-R1-BIZ-02: làm tròn nửa lên trên chuỗi thập phân, như Excel hiện; Math.round(v * 10^n) sai ở các ca này.
  it.each([
    [1.005, '0.00', '1.01'],
    [10.075, '0.00', '10.08'],
    [2.675, '0.00', '2.68'],
    [8.345, '0.00', '8.35'],
    [1.45, '0.0', '1.5'],
    [0.285, '0%', '29%'],
    [0.145, '0%', '15%'],
    [1.005, '#,##0.00', '1.01'],
    [1234.565, '#,##0.00', '1,234.57'],
    [-1.005, '0.00', '-1.01'],
    [-10.075, '0.00', '-10.08'],
    [0.5, '0', '1'],
    [2.5, '0', '3'],
    [999.995, '0.00', '1000.00'],
    [0.1 + 0.2, '0.0000000000', '0.3000000000'],
    [1e21, '0', '1000000000000000000000'],
    [1.5e-7, '0.000000', '0.000000'],
    [5e-7, '0.000000', '0.000001'],
    [123456789.125, '0.00', '123456789.13'],
  ])('làm tròn ở ranh giới .5: %p với %p hiện %p', (value, format, expected) => {
    expect(formatNumber(value, format)).toMatchObject({ supported: true, text: expected });
  });

  it('không ném lỗi với mã định dạng rác', () => {
    for (const fmt of ['"', '[', '\\', '_', '*', ';;;;;;', '[$', 'E+', '/', '0/', '%%%', '\u0000']) {
      expect(() => formatNumber(1.5, fmt)).not.toThrow();
      expect(() => formatNumber(-1.5, fmt)).not.toThrow();
    }
  });

  it('chữ trong mã định dạng thành gợi ý đơn vị', () => {
    expect(formatNumber(12, '0" bộ"')).toMatchObject({ text: '12 bộ', unitHint: 'bộ' });
    expect(formatNumber(3.5, '#,##0.0" m³/h"')).toMatchObject({ text: '3.5 m³/h', unitHint: 'm³/h' });
    expect(formatNumber(12, '0').unitHint).toBeUndefined();
  });

  it.each(['#,##0 [$₫-42A]', '#,##0\\ "₫"', '"$"#,##0.00', '#,##0" VND"', '#,##0"đ"', '[$$-409]#,##0.00'])(
    'định dạng tiền tệ %p được gắn cờ tiền, không thành gợi ý đơn vị',
    (format) => {
      const out = formatNumber(1500000, format);
      expect(out.supported).toBe(true);
      expect(out.currency).toBe(true);
      expect(out.unitHint).toBeUndefined();
    },
  );

  it('mã @ trả nguyên giá trị dạng chữ', () => {
    expect(formatNumber(1234, '@')).toMatchObject({ text: '1234', kind: 'text', supported: true });
  });

  it('thiếu mã định dạng thì coi là General', () => {
    expect(formatNumber(85.5, undefined).text).toBe('85.5');
    expect(formatNumber(85.5, '').text).toBe('85.5');
  });

  it('số không qua chuỗi làm tròn ở General', () => {
    expect(formatNumber(0.1 + 0.2, 'General').text).toBe('0.3');
    expect(formatNumber(1234567.891, 'General').text).toBe('1234567.891');
  });

  it('bảng mã dựng sẵn có các mã hay gặp', () => {
    expect(builtinFormat(0)).toBe('General');
    expect(builtinFormat(4)).toBe('#,##0.00');
    expect(builtinFormat(14)).toBe('m/d/yy');
    expect(builtinFormat(49)).toBe('@');
    expect(builtinFormat(999)).toBeUndefined();
  });
});
