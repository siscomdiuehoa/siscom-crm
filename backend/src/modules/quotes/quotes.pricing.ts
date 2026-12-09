// Báo giá — cấu hình tính giá theo loại báo giá (docs/QUOTES_DESIGN.md mục 28): ống gió vải, đơn giá suy từ đường kính và chiều dài.
// Máy chủ CHỈ lưu và kiểm cấu hình; KHÔNG tính đơn giá (đơn giá vẫn là giá trị của dòng hàng do người lập gửi — mục 6). Cùng hình dạng với
// hàm fn_quote_pricing_ok của DB (CHECK ck_qt_pricing / ck_qv_pricing). Mọi số là CHUỖI thập phân (không qua Number). Thông báo lỗi chỉ nêu
// TÊN TRƯỜNG — không bao giờ lặp lại giá trị hay tên khoá lạ do người gọi gửi (mục 7.3).

export const PRICING_KIND = 'DUCT_AREA';
// Tối đa 9 chữ số nguyên và 4 chữ số thập phân.
export const PRICING_DECIMAL = /^\d{1,9}(\.\d{1,4})?$/;
const KEY_FIELDS = ['diameterKey', 'lengthKey'] as const;
const NUM_FIELDS = ['pi', 'extraLengthM', 'calcUsdPerM2', 'exchangeRate', 'factor', 'costUsdPerM2', 'bulkCostUsdPerM2', 'bulkThresholdUsd'] as const;
export const PRICING_FIELDS = ['kind', ...KEY_FIELDS, ...NUM_FIELDS] as const;
// Ba ô người lập sửa được trên bản nháp (PUT /quotes/:id/versions/:no); tám trường còn lại chỉ đổi ở loại báo giá.
export const DRAFT_PRICING_FIELDS = ['factor', 'exchangeRate', 'calcUsdPerM2'] as const;
// Trường được phép bằng 0.
const ZERO_OK: ReadonlySet<string> = new Set(['extraLengthM']);

type NumField = (typeof NUM_FIELDS)[number];
export interface PricingConfig {
  kind: typeof PRICING_KIND;
  diameterKey: string; // key của cột riêng chứa đường kính (mm)
  lengthKey: string; // key của cột riêng chứa chiều dài (m); khác diameterKey
  pi: string;
  extraLengthM: string; // ≥ 0
  calcUsdPerM2: string;
  exchangeRate: string; // VND cho 1 USD
  factor: string;
  costUsdPerM2: string;
  bulkCostUsdPerM2: string;
  bulkThresholdUsd: string;
}
export interface PricingErr { field: string; code: string; message: string }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isZero = (s: string): boolean => /^0+(\.0+)?$/.test(s);
const known = (k: string): boolean => (PRICING_FIELDS as readonly string[]).includes(k);
const NOT_OBJECT: PricingErr = { field: 'pricing', code: 'INVALID_PRICING', message: 'Cấu hình tính giá phải là một đối tượng.' };
const UNKNOWN: PricingErr = { field: 'pricing', code: 'PRICING_UNKNOWN_FIELD', message: 'Cấu hình tính giá có trường không được hỗ trợ.' };

// Một số của cấu hình: chuỗi thập phân đúng mẫu; > 0 (riêng extraLengthM ≥ 0). Trả lỗi hoặc null.
function numErr(k: NumField, v: unknown): PricingErr | null {
  if (typeof v !== 'string' || !PRICING_DECIMAL.test(v)) return { field: 'pricing.' + k, code: 'INVALID_DECIMAL', message: k + ' phải là chuỗi số thập phân, tối đa 9 chữ số nguyên và 4 chữ số thập phân.' };
  if (!ZERO_OK.has(k) && isZero(v)) return { field: 'pricing.' + k, code: 'DECIMAL_NOT_POSITIVE', message: k + ' phải lớn hơn 0.' };
  return null;
}

// Cấu hình ĐẦY ĐỦ của loại báo giá (POST / PATCH /quotes/templates): đúng 11 khoá; hai khoá cột khác nhau và thuộc danh sách cột của loại.
export function parsePricing(input: unknown, columnKeys: ReadonlySet<string>): { pricing: PricingConfig | null; errs: PricingErr[] } {
  if (!isObj(input)) return { pricing: null, errs: [NOT_OBJECT] };
  const errs: PricingErr[] = [];
  if (Object.keys(input).some((k) => !known(k))) errs.push(UNKNOWN);
  for (const k of PRICING_FIELDS) {
    if (!(k in input) || input[k] === undefined) errs.push({ field: 'pricing.' + k, code: 'PRICING_FIELD_REQUIRED', message: 'Thiếu ' + k + ' trong cấu hình tính giá.' });
  }
  if (errs.length) return { pricing: null, errs };
  if (input.kind !== PRICING_KIND) errs.push({ field: 'pricing.kind', code: 'INVALID_PRICING_KIND', message: 'kind chỉ nhận ' + PRICING_KIND + '.' });
  for (const k of KEY_FIELDS) {
    const v = input[k];
    if (typeof v !== 'string' || !columnKeys.has(v)) errs.push({ field: 'pricing.' + k, code: 'PRICING_COLUMN_MISSING', message: k + ' phải là key của một cột riêng của loại báo giá.' });
  }
  if (!errs.some((e) => e.code === 'PRICING_COLUMN_MISSING') && input.diameterKey === input.lengthKey) errs.push({ field: 'pricing.lengthKey', code: 'PRICING_SAME_COLUMN', message: 'Cột chiều dài phải khác cột đường kính.' });
  for (const k of NUM_FIELDS) { const e = numErr(k, input[k]); if (e) errs.push(e); }
  return errs.length ? { pricing: null, errs } : { pricing: pricingOf(input), errs };
}

// Bản nháp: gộp ba ô sửa được lên bản chép đang lưu của phiên bản. current = null (phiên bản không có cấu hình) mà thân yêu cầu có pricing => lỗi.
export function mergeDraftPricing(current: unknown, patch: unknown): { pricing: PricingConfig | null; changed: boolean; errs: PricingErr[] } {
  if (!isObj(patch)) return { pricing: null, changed: false, errs: [NOT_OBJECT] };
  const cur = pricingOf(current);
  if (!cur) return { pricing: null, changed: false, errs: [{ field: 'pricing', code: 'PRICING_NOT_CONFIGURED', message: 'Phiên bản này không có cấu hình tính giá.' }] };
  const errs: PricingErr[] = [];
  const next: PricingConfig = { ...cur };
  let unknown = false;
  for (const k of Object.keys(patch)) {
    const editable = DRAFT_PRICING_FIELDS.find((f) => f === k);
    if (!editable) {
      if (!known(k)) unknown = true;
      else errs.push({ field: 'pricing.' + k, code: 'PRICING_FIELD_NOT_EDITABLE', message: k + ' chỉ sửa được ở loại báo giá.' });
      continue;
    }
    const e = numErr(editable, patch[k]);
    if (e) errs.push(e); else next[editable] = patch[k] as string;
  }
  if (unknown) errs.push(UNKNOWN);
  if (errs.length) return { pricing: null, changed: false, errs };
  return { pricing: next, changed: pricingKey(next) !== pricingKey(cur), errs };
}

// Bản đã lưu (JSONB) => đối tượng trả về: LIỆT KÊ TƯỜNG MINH 11 trường theo thứ tự cố định (cùng cách quotes.mapper.ts), null khi không có.
export function pricingOf(v: unknown): PricingConfig | null {
  if (!isObj(v)) return null;
  const s = (k: string): string => String(v[k] ?? '');
  return {
    kind: PRICING_KIND, diameterKey: s('diameterKey'), lengthKey: s('lengthKey'), pi: s('pi'), extraLengthM: s('extraLengthM'), calcUsdPerM2: s('calcUsdPerM2'),
    exchangeRate: s('exchangeRate'), factor: s('factor'), costUsdPerM2: s('costUsdPerM2'), bulkCostUsdPerM2: s('bulkCostUsdPerM2'), bulkThresholdUsd: s('bulkThresholdUsd'),
  };
}
// So sánh không phụ thuộc thứ tự khoá (JSONB của PostgreSQL tự sắp lại khoá của đối tượng).
export const pricingKey = (v: unknown): string => { const p = pricingOf(v); return p === null ? 'null' : JSON.stringify(PRICING_FIELDS.map((k) => p[k])); };
