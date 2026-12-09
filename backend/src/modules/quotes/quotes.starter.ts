// Báo giá — hàng mặc định theo loại báo giá (docs/QUOTES_DESIGN.md mục 32): bảng dòng hàng của trang "Tạo báo giá" mở sẵn `rows` hàng, trong đó
// các hàng `lines` được điền sẵn và ghim ở CUỐI bảng. Máy chủ CHỈ lưu và kiểm cấu hình trên loại báo giá; KHÔNG dùng nó khi lập báo giá và KHÔNG
// chép vào phiên bản. Cùng hình dạng với hàm fn_quote_starter_ok của DB (CHECK ck_qt_starter). Đơn giá là CHUỖI chữ số (không qua Number), cùng
// mẫu với đơn giá của dòng hàng (quotes.money.ts); hệ số số lượng là CHUỖI thập phân cùng mẫu với `factor` của cấu hình tính giá (quotes.pricing.ts)
// — máy chủ chỉ lưu, việc tự tính số lượng là của giao diện. Thông báo lỗi chỉ nêu TÊN TRƯỜNG và vị trí — không bao giờ lặp lại giá trị hay tên khoá lạ do
// người gọi gửi (mục 7.3).
import { parseQuantity, parseVnd } from './quotes.money';
import { PRICING_DECIMAL } from './quotes.pricing';

export const STARTER_MAX_ROWS = 50;
export const STARTER_MAX_LINES = 10;
const DESCRIPTION_MAX = 500;
const UNIT_MAX = 20;
export const STARTER_FIELDS = ['rows', 'lines'] as const;
export const STARTER_LINE_FIELDS = ['description', 'unit', 'unitPriceVnd', 'vatPercent', 'quantityFactor', 'quantity'] as const;

export interface StarterLine {
  description: string; // đã bỏ khoảng trắng hai đầu, 1–500 ký tự
  unit: string; // đã bỏ khoảng trắng hai đầu, 0–20 ký tự
  unitPriceVnd: string | null; // chuỗi chữ số như đơn giá của dòng hàng; null = để trống
  vatPercent: 8 | 10 | null; // null = để trống
  // Chuỗi thập phân > 0 (tối đa 9 chữ số nguyên, 4 chữ số thập phân) hoặc null. Giao diện dùng: số lượng của hàng này tự tính = làm tròn LÊN số nguyên
  // của quantityFactor × tổng (chiều dài × số lượng) của các dòng tự tính giá. null = không tự tính.
  quantityFactor: string | null;
  // Số lượng điền sẵn (Owner 07/12/2026: dòng "Vận chuyển", 1 Lô): chuỗi như số lượng của dòng hàng (> 0, tối đa 6 chữ số nguyên, 3 thập phân)
  // hoặc null. Không đi cùng quantityFactor (hàng tự tính thì số lượng do giao diện tính).
  quantity: string | null;
}
export interface StarterConfig {
  rows: number; // số hàng mở sẵn của bảng, KỂ CẢ các hàng điền sẵn; 1–50 và ≥ lines.length
  lines: StarterLine[]; // 1–10 hàng điền sẵn, ghim ở cuối bảng, theo đúng thứ tự này
}
export interface StarterErr { field: string; code: string; message: string }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isVat = (v: unknown): v is 8 | 10 => v === 8 || v === 10;
const isZero = (s: string): boolean => /^0+(\.0+)?$/.test(s);
const NOT_OBJECT: StarterErr = { field: 'starter', code: 'INVALID_STARTER', message: 'Hàng mặc định phải là một đối tượng { rows, lines }.' };
const required = (field: string, k: string): StarterErr => ({ field, code: 'STARTER_FIELD_REQUIRED', message: 'Thiếu ' + k + ' trong cấu hình hàng mặc định.' });
const unknownField = (field: string): StarterErr => ({ field, code: 'STARTER_UNKNOWN_FIELD', message: 'Cấu hình hàng mặc định có trường không được hỗ trợ.' });

// Một hàng điền sẵn: đối tượng đúng 6 khoá. Trả hàng đã chuẩn hoá hoặc null (lỗi đã ghi vào errs theo vị trí).
function parseLine(input: unknown, i: number, errs: StarterErr[]): StarterLine | null {
  const at = 'starter.lines[' + i + ']';
  const nth = 'Hàng điền sẵn thứ ' + (i + 1);
  if (!isObj(input)) { errs.push({ field: at, code: 'INVALID_STARTER_LINE', message: nth + ' phải là một đối tượng.' }); return null; }
  const before = errs.length;
  if (Object.keys(input).some((k) => !(STARTER_LINE_FIELDS as readonly string[]).includes(k))) errs.push(unknownField(at));
  for (const k of STARTER_LINE_FIELDS) if (input[k] === undefined) errs.push(required(at + '.' + k, k));
  if (errs.length > before) return null;

  const description = typeof input.description === 'string' ? input.description.trim() : '';
  if (description.length < 1 || description.length > DESCRIPTION_MAX) errs.push({ field: at + '.description', code: 'INVALID_STARTER_DESCRIPTION', message: nth + ': nội dung phải là chữ, 1–' + DESCRIPTION_MAX + ' ký tự.' });
  const unit = typeof input.unit === 'string' ? input.unit.trim() : null;
  if (unit === null || unit.length > UNIT_MAX) errs.push({ field: at + '.unit', code: 'INVALID_STARTER_UNIT', message: nth + ': đơn vị phải là chữ, tối đa ' + UNIT_MAX + ' ký tự.' });
  const price = input.unitPriceVnd;
  if (price !== null && parseVnd(price) === null) errs.push({ field: at + '.unitPriceVnd', code: 'INVALID_UNIT_PRICE', message: nth + ': đơn giá phải là chuỗi chữ số (tối đa 12 chữ số) hoặc null.' });
  const vat = input.vatPercent;
  if (vat !== null && !isVat(vat)) errs.push({ field: at + '.vatPercent', code: 'INVALID_VAT_PERCENT', message: nth + ': vatPercent chỉ nhận 8, 10 hoặc null.' });
  const factor = input.quantityFactor;
  if (factor !== null) {
    if (typeof factor !== 'string' || !PRICING_DECIMAL.test(factor)) errs.push({ field: at + '.quantityFactor', code: 'INVALID_DECIMAL', message: nth + ': quantityFactor phải là chuỗi số thập phân (tối đa 9 chữ số nguyên và 4 chữ số thập phân) hoặc null.' });
    else if (isZero(factor)) errs.push({ field: at + '.quantityFactor', code: 'DECIMAL_NOT_POSITIVE', message: nth + ': quantityFactor phải lớn hơn 0.' });
  }
  const qty = input.quantity;
  if (qty !== null && parseQuantity(qty) === null) errs.push({ field: at + '.quantity', code: 'INVALID_QUANTITY', message: nth + ': quantity phải là chuỗi số lượng lớn hơn 0 (tối đa 6 chữ số nguyên và 3 chữ số thập phân) hoặc null.' });
  else if (qty !== null && factor !== null) errs.push({ field: at + '.quantity', code: 'STARTER_QUANTITY_CONFLICT', message: nth + ': không đặt cùng lúc quantity và quantityFactor.' });
  if (errs.length > before) return null;
  return { description, unit: unit as string, unitPriceVnd: price as string | null, vatPercent: vat as 8 | 10 | null, quantityFactor: factor as string | null, quantity: qty as string | null };
}

// Cấu hình ĐẦY ĐỦ của loại báo giá (POST / PATCH /quotes/templates): đúng 2 khoá; rows nguyên 1–50; lines 1–10 hàng; rows ≥ số hàng điền sẵn.
export function parseStarter(input: unknown): { starter: StarterConfig | null; errs: StarterErr[] } {
  if (!isObj(input)) return { starter: null, errs: [NOT_OBJECT] };
  const errs: StarterErr[] = [];
  if (Object.keys(input).some((k) => !(STARTER_FIELDS as readonly string[]).includes(k))) errs.push(unknownField('starter'));
  for (const k of STARTER_FIELDS) if (input[k] === undefined) errs.push(required('starter.' + k, k));
  if (errs.length) return { starter: null, errs };

  const rows = input.rows;
  const rowsOk = typeof rows === 'number' && Number.isInteger(rows) && rows >= 1 && rows <= STARTER_MAX_ROWS;
  if (!rowsOk) errs.push({ field: 'starter.rows', code: 'INVALID_STARTER_ROWS', message: 'rows phải là số nguyên từ 1 đến ' + STARTER_MAX_ROWS + '.' });
  const raw = input.lines;
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > STARTER_MAX_LINES) {
    errs.push({ field: 'starter.lines', code: 'INVALID_STARTER_LINES', message: 'lines phải là mảng từ 1 đến ' + STARTER_MAX_LINES + ' hàng điền sẵn.' });
    return { starter: null, errs };
  }
  const lines = raw.map((l, i) => parseLine(l, i, errs));
  if (rowsOk && (rows as number) < raw.length) errs.push({ field: 'starter.rows', code: 'STARTER_ROWS_TOO_FEW', message: 'rows không được nhỏ hơn số hàng điền sẵn.' });
  if (errs.length) return { starter: null, errs };
  return { starter: { rows: rows as number, lines: lines as StarterLine[] }, errs };
}

// Bản đã lưu (JSONB) => đối tượng trả về: LIỆT KÊ TƯỜNG MINH từng trường theo thứ tự cố định (cùng cách quotes.mapper.ts), null khi không có.
// Dữ liệu đã qua CHECK ck_qt_starter nên luôn đúng dạng; ở đây chỉ chép lại, không kiểm.
export function starterOf(v: unknown): StarterConfig | null {
  if (!isObj(v) || typeof v.rows !== 'number' || !Array.isArray(v.lines)) return null;
  return {
    rows: v.rows,
    lines: v.lines.filter(isObj).map((l) => ({
      description: String(l.description ?? ''), unit: String(l.unit ?? ''),
      unitPriceVnd: typeof l.unitPriceVnd === 'string' ? l.unitPriceVnd : null, vatPercent: isVat(l.vatPercent) ? l.vatPercent : null,
      quantityFactor: typeof l.quantityFactor === 'string' ? l.quantityFactor : null,
      quantity: typeof l.quantity === 'string' ? l.quantity : null,
    })),
  };
}
// So sánh không phụ thuộc thứ tự khoá (JSONB của PostgreSQL tự sắp lại khoá của đối tượng); thứ tự HÀNG thì có nghĩa.
export const starterKey = (v: unknown): string => {
  const s = starterOf(v);
  return s === null ? 'null' : JSON.stringify([s.rows, s.lines.map((l) => STARTER_LINE_FIELDS.map((k) => l[k]))]);
};
