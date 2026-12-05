// Báo giá — cấu hình tính giá theo loại báo giá (docs/QUOTES_DESIGN.md mục 28). Kiểm thuần: hình dạng (đúng 11 khoá, số là CHUỖI thập phân),
// khoá cột phải thuộc danh sách cột, gộp ba ô sửa được của bản nháp. Số liệu ở đây là số BỊA để kiểm — không phải giá thật.
import { mergeDraftPricing, parsePricing, pricingKey, pricingOf } from './quotes.pricing';

const COLS = new Set(['dk', 'dai', 'mau']);
const OK = { kind: 'DUCT_AREA', diameterKey: 'dk', lengthKey: 'dai', pi: '3.14', extraLengthM: '0.5', calcUsdPerM2: '4', exchangeRate: '20000', factor: '2', costUsdPerM2: '3', bulkCostUsdPerM2: '2.5', bulkThresholdUsd: '1000' };
const fields = (r: { errs: Array<{ field: string; code: string }> }) => r.errs.map((e) => e.field + ':' + e.code).sort();

describe('parsePricing — cấu hình của loại báo giá', () => {
  it('hợp lệ => trả đúng 11 khoá theo thứ tự cố định, không lỗi; extraLengthM = 0 được', () => {
    const r = parsePricing({ ...OK }, COLS);
    expect(r.errs).toEqual([]);
    expect(r.pricing).toEqual(OK);
    expect(Object.keys(r.pricing!)).toEqual(['kind', 'diameterKey', 'lengthKey', 'pi', 'extraLengthM', 'calcUsdPerM2', 'exchangeRate', 'factor', 'costUsdPerM2', 'bulkCostUsdPerM2', 'bulkThresholdUsd']);
    expect(parsePricing({ ...OK, extraLengthM: '0' }, COLS).errs).toEqual([]);
    expect(parsePricing({ ...OK, exchangeRate: '999999999.9999' }, COLS).errs).toEqual([]);
  });
  it('không phải đối tượng (mảng, chuỗi, số) => lỗi ở trường pricing', () => {
    for (const v of [[], 'x', 5, true]) expect(fields(parsePricing(v, COLS))).toEqual(['pricing:INVALID_PRICING']);
  });
  it('khoá lạ => lỗi ở trường pricing, KHÔNG lặp lại tên khoá lạ; thiếu khoá => lỗi theo từng trường', () => {
    const r = parsePricing({ ...OK, formula: '=1+1' }, COLS);
    expect(fields(r)).toEqual(['pricing:PRICING_UNKNOWN_FIELD']);
    expect(JSON.stringify(r.errs)).not.toMatch(/formula/);
    const { factor: _f, pi: _p, ...rest } = OK;
    expect(fields(parsePricing(rest, COLS))).toEqual(['pricing.factor:PRICING_FIELD_REQUIRED', 'pricing.pi:PRICING_FIELD_REQUIRED']);
  });
  it('kind khác DUCT_AREA => lỗi pricing.kind', () => {
    expect(fields(parsePricing({ ...OK, kind: 'FLAT' }, COLS))).toEqual(['pricing.kind:INVALID_PRICING_KIND']);
    expect(fields(parsePricing({ ...OK, kind: 1 }, COLS))).toEqual(['pricing.kind:INVALID_PRICING_KIND']);
  });
  it('số sai dạng: số JSON, 5 chữ số thập phân, 10 chữ số nguyên, âm, 1e3, dấu phẩy, khoảng trắng, rỗng => INVALID_DECIMAL theo trường; không lặp lại giá trị', () => {
    for (const bad of [2, '1.00005', '1234567890', '-1', '1e3', '1,5', ' 2', '', '.5', '5.', null]) {
      const r = parsePricing({ ...OK, factor: bad }, COLS);
      expect({ bad, f: fields(r) }).toEqual({ bad, f: ['pricing.factor:INVALID_DECIMAL'] });
    }
    expect(JSON.stringify(parsePricing({ ...OK, factor: '77777.123456' }, COLS).errs)).not.toMatch(/77777/);
  });
  it('bằng 0: chỉ extraLengthM được; bảy số còn lại phải > 0', () => {
    for (const k of ['pi', 'calcUsdPerM2', 'exchangeRate', 'factor', 'costUsdPerM2', 'bulkCostUsdPerM2', 'bulkThresholdUsd']) {
      expect({ k, f: fields(parsePricing({ ...OK, [k]: '0.0000' }, COLS)) }).toEqual({ k, f: ['pricing.' + k + ':DECIMAL_NOT_POSITIVE'] });
    }
  });
  it('khoá cột: không thuộc danh sách cột / không phải chuỗi / hai khoá trùng nhau', () => {
    expect(fields(parsePricing({ ...OK, diameterKey: 'khac' }, COLS))).toEqual(['pricing.diameterKey:PRICING_COLUMN_MISSING']);
    expect(fields(parsePricing({ ...OK, lengthKey: 7 }, COLS))).toEqual(['pricing.lengthKey:PRICING_COLUMN_MISSING']);
    expect(fields(parsePricing({ ...OK, lengthKey: 'dk' }, COLS))).toEqual(['pricing.lengthKey:PRICING_SAME_COLUMN']);
    expect(fields(parsePricing({ ...OK }, new Set(['dk'])))).toEqual(['pricing.lengthKey:PRICING_COLUMN_MISSING']);
  });
});

describe('mergeDraftPricing — ba ô sửa được ở bản nháp', () => {
  it('gộp factor / exchangeRate / calcUsdPerM2 lên bản chép; tám trường còn lại giữ nguyên; báo có đổi', () => {
    const r = mergeDraftPricing(OK, { factor: '2.5', exchangeRate: '21000' });
    expect(r.errs).toEqual([]);
    expect(r.pricing).toEqual({ ...OK, factor: '2.5', exchangeRate: '21000' });
    expect(r.changed).toBe(true);
    expect(mergeDraftPricing(OK, { calcUsdPerM2: '4.5' }).pricing).toEqual({ ...OK, calcUsdPerM2: '4.5' });
  });
  it('gửi đúng giá trị đang lưu hoặc đối tượng rỗng => không đổi', () => {
    expect(mergeDraftPricing(OK, { factor: '2' })).toMatchObject({ errs: [], changed: false, pricing: OK });
    expect(mergeDraftPricing(OK, {})).toMatchObject({ errs: [], changed: false, pricing: OK });
  });
  it('trường của cấu hình nhưng không sửa được ở bản nháp => lỗi theo trường; khoá lạ => lỗi ở pricing, không lặp lại tên', () => {
    for (const k of ['kind', 'diameterKey', 'lengthKey', 'pi', 'extraLengthM', 'costUsdPerM2', 'bulkCostUsdPerM2', 'bulkThresholdUsd']) {
      expect({ k, f: fields(mergeDraftPricing(OK, { [k]: '1' })) }).toEqual({ k, f: ['pricing.' + k + ':PRICING_FIELD_NOT_EDITABLE'] });
    }
    const r = mergeDraftPricing(OK, { factor: '3', bimat: '1' });
    expect(fields(r)).toEqual(['pricing:PRICING_UNKNOWN_FIELD']);
    expect(JSON.stringify(r.errs)).not.toMatch(/bimat/);
  });
  it('giá trị sai dạng / bằng 0 => lỗi theo trường; không phải đối tượng (kể cả null, mảng) => lỗi ở pricing', () => {
    expect(fields(mergeDraftPricing(OK, { factor: 2 }))).toEqual(['pricing.factor:INVALID_DECIMAL']);
    expect(fields(mergeDraftPricing(OK, { exchangeRate: '0' }))).toEqual(['pricing.exchangeRate:DECIMAL_NOT_POSITIVE']);
    for (const v of [null, [], 'x']) expect(fields(mergeDraftPricing(OK, v))).toEqual(['pricing:INVALID_PRICING']);
  });
  it('phiên bản không có bản chép cấu hình mà thân yêu cầu có pricing => lỗi PRICING_NOT_CONFIGURED (kể cả đối tượng rỗng)', () => {
    expect(fields(mergeDraftPricing(null, { factor: '2' }))).toEqual(['pricing:PRICING_NOT_CONFIGURED']);
    expect(fields(mergeDraftPricing(null, {}))).toEqual(['pricing:PRICING_NOT_CONFIGURED']);
  });
});

describe('pricingOf / pricingKey — đọc bản đã lưu', () => {
  it('pricingOf liệt kê tường minh 11 trường (bỏ mọi khoá khác); null / không phải đối tượng => null', () => {
    expect(pricingOf({ ...OK, la: 'x' })).toEqual(OK);
    expect(pricingOf(null)).toBeNull();
    expect(pricingOf(undefined)).toBeNull();
    expect(pricingOf([])).toBeNull();
  });
  it('pricingKey không phụ thuộc thứ tự khoá (JSONB tự sắp lại khoá); null khác mọi cấu hình', () => {
    const reordered = Object.fromEntries(Object.entries(OK).reverse());
    expect(pricingKey(reordered)).toBe(pricingKey(OK));
    expect(pricingKey(null)).not.toBe(pricingKey(OK));
    expect(pricingKey({ ...OK, factor: '3' })).not.toBe(pricingKey(OK));
  });
});
