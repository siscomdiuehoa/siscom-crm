// Báo giá — hàng mặc định theo loại báo giá (docs/QUOTES_DESIGN.md mục 32). Kiểm thuần: hình dạng (đúng 2 khoá rows + lines; mỗi hàng đúng 6 khoá),
// giới hạn số hàng, chuẩn hoá chữ, đơn giá là CHUỖI chữ số, hệ số số lượng là CHUỖI thập phân. Nội dung ở đây là chữ và số BỊA để kiểm — không phải hàng hoá hay giá thật.
import { parseStarter, starterKey, starterOf } from './quotes.starter';

const LINE = { description: 'Phụ kiện mẫu', unit: 'bộ', unitPriceVnd: '12345', vatPercent: 8, quantityFactor: '3.5', quantity: null };
const BLANK = { description: 'Vận chuyển mẫu', unit: '', unitPriceVnd: null, vatPercent: null, quantityFactor: null, quantity: null };
const OK = { rows: 15, lines: [LINE, BLANK] };
const fields = (r: { errs: Array<{ field: string; code: string }> }) => r.errs.map((e) => e.field + ':' + e.code).sort();

describe('parseStarter — hàng mặc định của loại báo giá', () => {
  it('hợp lệ => trả đúng 2 khoá, mỗi hàng đúng 6 khoá theo thứ tự cố định, không lỗi', () => {
    const r = parseStarter({ lines: [{ quantity: null, quantityFactor: '3.5', vatPercent: 8, unitPriceVnd: '12345', unit: 'bộ', description: 'Phụ kiện mẫu' }, { ...BLANK }], rows: 15 });
    expect(r.errs).toEqual([]);
    expect(r.starter).toEqual(OK);
    expect(Object.keys(r.starter!)).toEqual(['rows', 'lines']);
    expect(Object.keys(r.starter!.lines[0]!)).toEqual(['description', 'unit', 'unitPriceVnd', 'vatPercent', 'quantityFactor', 'quantity']);
  });
  it('số lượng điền sẵn: null hoặc chuỗi như số lượng của dòng hàng (> 0, tối đa 6 chữ số nguyên và 3 chữ số thập phân); sai => INVALID_QUANTITY; có cả hệ số số lượng => STARTER_QUANTITY_CONFLICT', () => {
    for (const quantity of ['1', '0.5', '999999.999', null]) expect(parseStarter({ rows: 3, lines: [{ ...BLANK, quantity }] }).errs).toEqual([]);
    expect(parseStarter({ rows: 3, lines: [{ ...BLANK, unit: 'Lô', quantity: '1' }] }).starter!.lines[0]).toMatchObject({ unit: 'Lô', quantity: '1' });
    for (const quantity of [1, '0', '0.000', '1,5', '', '1234567', '1.0001', '-1', true]) expect({ quantity, f: fields(parseStarter({ rows: 3, lines: [{ ...BLANK, quantity }] })) }).toEqual({ quantity, f: ['starter.lines[0].quantity:INVALID_QUANTITY'] });
    expect(fields(parseStarter({ rows: 3, lines: [{ ...LINE, quantity: '1' }] }))).toEqual(['starter.lines[0].quantity:STARTER_QUANTITY_CONFLICT']);
  });
  it('giới hạn: rows 1..50, lines 1..10, rows = số hàng điền sẵn được; đơn giá 0 và 12 chữ số được; VAT 8 / 10 / null; hệ số số lượng thập phân > 0 hoặc null', () => {
    expect(parseStarter({ rows: 1, lines: [LINE] }).errs).toEqual([]);
    expect(parseStarter({ rows: 50, lines: Array.from({ length: 10 }, () => ({ ...LINE })) }).errs).toEqual([]);
    expect(parseStarter({ rows: 2, lines: [LINE, BLANK] }).errs).toEqual([]);
    for (const unitPriceVnd of ['0', '999999999999', null]) expect(parseStarter({ rows: 3, lines: [{ ...LINE, unitPriceVnd }] }).errs).toEqual([]);
    for (const vatPercent of [8, 10, null]) expect(parseStarter({ rows: 3, lines: [{ ...LINE, vatPercent }] }).errs).toEqual([]);
    for (const quantityFactor of ['1', '0.0001', '999999999.9999', null]) expect(parseStarter({ rows: 3, lines: [{ ...LINE, quantityFactor }] }).errs).toEqual([]);
  });
  it('chuẩn hoá: bỏ khoảng trắng hai đầu của nội dung và đơn vị; độ dài tính SAU khi bỏ', () => {
    const r = parseStarter({ rows: 3, lines: [{ ...LINE, description: '  ' + 'x'.repeat(500) + ' ', unit: ' ' + 'y'.repeat(20) + '  ' }] });
    expect(r.errs).toEqual([]);
    expect(r.starter!.lines[0]).toMatchObject({ description: 'x'.repeat(500), unit: 'y'.repeat(20) });
  });
  it('không phải đối tượng (mảng, chuỗi, số, true) => lỗi ở trường starter', () => {
    for (const v of [[], 'x', 5, true]) expect(fields(parseStarter(v))).toEqual(['starter:INVALID_STARTER']);
  });
  it('khoá lạ => lỗi ở starter / ở hàng, KHÔNG lặp lại tên khoá lạ; thiếu khoá => lỗi theo từng trường', () => {
    const r = parseStarter({ ...OK, formula: '=1+1' });
    expect(fields(r)).toEqual(['starter:STARTER_UNKNOWN_FIELD']);
    expect(JSON.stringify(r.errs)).not.toMatch(/formula/);
    const l = parseStarter({ rows: 5, lines: [LINE, { ...BLANK, bimat: 1 }] });
    expect(fields(l)).toEqual(['starter.lines[1]:STARTER_UNKNOWN_FIELD']);
    expect(JSON.stringify(l.errs)).not.toMatch(/bimat/);
    expect(fields(parseStarter({}))).toEqual(['starter.lines:STARTER_FIELD_REQUIRED', 'starter.rows:STARTER_FIELD_REQUIRED']);
    expect(fields(parseStarter({ rows: 5 }))).toEqual(['starter.lines:STARTER_FIELD_REQUIRED']);
    const { unit: _u, vatPercent: _v, ...rest } = LINE;
    expect(fields(parseStarter({ rows: 5, lines: [rest] }))).toEqual(['starter.lines[0].unit:STARTER_FIELD_REQUIRED', 'starter.lines[0].vatPercent:STARTER_FIELD_REQUIRED']);
  });
  it('rows sai: 0, 51, số lẻ, chuỗi, null => lỗi ở starter.rows; nhỏ hơn số hàng điền sẵn => STARTER_ROWS_TOO_FEW', () => {
    for (const rows of [0, 51, -1, 2.5, '15', null, NaN]) expect({ rows, f: fields(parseStarter({ rows, lines: [LINE] })) }).toEqual({ rows, f: ['starter.rows:INVALID_STARTER_ROWS'] });
    expect(fields(parseStarter({ rows: 1, lines: [LINE, BLANK] }))).toEqual(['starter.rows:STARTER_ROWS_TOO_FEW']);
  });
  it('lines sai: không phải mảng, rỗng, 11 phần tử => lỗi ở starter.lines; phần tử không phải đối tượng => lỗi theo vị trí', () => {
    for (const lines of ['x', {}, null, [], Array.from({ length: 11 }, () => ({ ...LINE }))]) expect(fields(parseStarter({ rows: 50, lines }))).toEqual(['starter.lines:INVALID_STARTER_LINES']);
    expect(fields(parseStarter({ rows: 5, lines: [LINE, 'x', null, []] }))).toEqual(['starter.lines[1]:INVALID_STARTER_LINE', 'starter.lines[2]:INVALID_STARTER_LINE', 'starter.lines[3]:INVALID_STARTER_LINE']);
  });
  it('giá trị của hàng sai => lỗi theo trường và vị trí, không lặp lại giá trị', () => {
    const bad: Array<[object, string]> = [
      [{ description: '   ' }, 'starter.lines[0].description:INVALID_STARTER_DESCRIPTION'], [{ description: '' }, 'starter.lines[0].description:INVALID_STARTER_DESCRIPTION'],
      [{ description: 'x'.repeat(501) }, 'starter.lines[0].description:INVALID_STARTER_DESCRIPTION'], [{ description: 5 }, 'starter.lines[0].description:INVALID_STARTER_DESCRIPTION'],
      [{ description: null }, 'starter.lines[0].description:INVALID_STARTER_DESCRIPTION'],
      [{ unit: 'y'.repeat(21) }, 'starter.lines[0].unit:INVALID_STARTER_UNIT'], [{ unit: null }, 'starter.lines[0].unit:INVALID_STARTER_UNIT'], [{ unit: 3 }, 'starter.lines[0].unit:INVALID_STARTER_UNIT'],
      [{ unitPriceVnd: 12345 }, 'starter.lines[0].unitPriceVnd:INVALID_UNIT_PRICE'], [{ unitPriceVnd: '1.5' }, 'starter.lines[0].unitPriceVnd:INVALID_UNIT_PRICE'],
      [{ unitPriceVnd: '-1' }, 'starter.lines[0].unitPriceVnd:INVALID_UNIT_PRICE'], [{ unitPriceVnd: '' }, 'starter.lines[0].unitPriceVnd:INVALID_UNIT_PRICE'],
      [{ unitPriceVnd: '1 000' }, 'starter.lines[0].unitPriceVnd:INVALID_UNIT_PRICE'], [{ unitPriceVnd: '1234567890123' }, 'starter.lines[0].unitPriceVnd:INVALID_UNIT_PRICE'],
      [{ quantityFactor: 3.5 }, 'starter.lines[0].quantityFactor:INVALID_DECIMAL'], [{ quantityFactor: '1.00005' }, 'starter.lines[0].quantityFactor:INVALID_DECIMAL'],
      [{ quantityFactor: '-1' }, 'starter.lines[0].quantityFactor:INVALID_DECIMAL'], [{ quantityFactor: '' }, 'starter.lines[0].quantityFactor:INVALID_DECIMAL'],
      [{ quantityFactor: '1e3' }, 'starter.lines[0].quantityFactor:INVALID_DECIMAL'], [{ quantityFactor: '1,5' }, 'starter.lines[0].quantityFactor:INVALID_DECIMAL'],
      [{ quantityFactor: '1234567890' }, 'starter.lines[0].quantityFactor:INVALID_DECIMAL'], [{ quantityFactor: true }, 'starter.lines[0].quantityFactor:INVALID_DECIMAL'],
      [{ quantityFactor: '0' }, 'starter.lines[0].quantityFactor:DECIMAL_NOT_POSITIVE'], [{ quantityFactor: '0.0000' }, 'starter.lines[0].quantityFactor:DECIMAL_NOT_POSITIVE'],
      [{ vatPercent: 5 }, 'starter.lines[0].vatPercent:INVALID_VAT_PERCENT'], [{ vatPercent: '8' }, 'starter.lines[0].vatPercent:INVALID_VAT_PERCENT'], [{ vatPercent: 0 }, 'starter.lines[0].vatPercent:INVALID_VAT_PERCENT'],
    ];
    for (const [patch, want] of bad) expect({ patch, f: fields(parseStarter({ rows: 5, lines: [{ ...LINE, ...patch }] })) }).toEqual({ patch, f: [want] });
    const r = parseStarter({ rows: 5, lines: [LINE, { ...LINE, unitPriceVnd: 'bimat-77' }] });
    expect(fields(r)).toEqual(['starter.lines[1].unitPriceVnd:INVALID_UNIT_PRICE']);
    expect(JSON.stringify(r.errs)).not.toMatch(/bimat-77/);
    expect(r.starter).toBeNull();
  });
});

describe('starterOf / starterKey — đọc bản đã lưu', () => {
  it('starterOf liệt kê tường minh (bỏ mọi khoá khác, ở cả hai tầng); null / không phải đối tượng / thiếu lines => null', () => {
    expect(starterOf({ ...OK, la: 'x', lines: [{ ...LINE, la: 1 }, BLANK] })).toEqual(OK);
    expect(starterOf(null)).toBeNull();
    expect(starterOf(undefined)).toBeNull();
    expect(starterOf([])).toBeNull();
    expect(starterOf({ rows: 5 })).toBeNull();
  });
  it('starterKey không phụ thuộc thứ tự khoá (JSONB tự sắp lại khoá) nhưng PHỤ THUỘC thứ tự hàng; null khác mọi cấu hình', () => {
    const reordered = { lines: OK.lines.map((l) => Object.fromEntries(Object.entries(l).reverse())), rows: 15 };
    expect(starterKey(reordered)).toBe(starterKey(OK));
    expect(starterKey({ rows: 15, lines: [BLANK, LINE] })).not.toBe(starterKey(OK));
    expect(starterKey(null)).not.toBe(starterKey(OK));
    expect(starterKey({ ...OK, rows: 16 })).not.toBe(starterKey(OK));
  });
});
