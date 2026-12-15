// Tên cột cố định theo loại báo giá (docs/QUOTES_DESIGN.md mục 36; Owner 15/12/2026). Hàm THUẦN, cùng quy tắc với frontend quotesModel.js
// (FIXED_LABEL_KEYS / headerLabels) và với CHECK ck_qt_fixed_labels / ck_qv_fixed_labels của DB.
// Lưu: đối tượng { khoá: tên } CHỈ gồm các cột được đổi tên; khoá vắng = tên mặc định. Tên: một dòng, 1–40 ký tự, không khoảng trắng đầu/cuối.
// Loại báo giá giữ bản đang dùng; phiên bản báo giá giữ bản CHÉP lúc lập / tạo bản mới (như `columns`) => sửa loại không đổi báo giá đã lập.

export const FIXED_LABEL_KEYS = ['tt', 'description', 'unit', 'quantity', 'unit_price', 'vat', 'amount', 'note'] as const;
export type FixedLabelKey = (typeof FIXED_LABEL_KEYS)[number];
export type FixedLabels = Partial<Record<FixedLabelKey, string>>;

export const DEFAULT_FIXED_LABELS: Readonly<Record<FixedLabelKey, string>> = {
  tt: 'TT', description: 'Nội dung công việc', unit: 'ĐVT', quantity: 'SL', unit_price: 'Đơn giá', vat: 'VAT %', amount: 'Thành tiền', note: 'Ghi chú',
};
export const FIXED_LABEL_MAX = 40;

const isKey = (k: string): k is FixedLabelKey => (FIXED_LABEL_KEYS as readonly string[]).includes(k);
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();

// Đầu vào API (đối tượng hoặc null). Chuỗi rỗng / chỉ khoảng trắng / null = dùng tên mặc định (bỏ khỏi bản lưu); tên trùng tên mặc định cũng bỏ.
export function parseFixedLabels(input: unknown): { labels: FixedLabels; errs: Array<{ field: string; code: string; message: string }> } {
  const errs: Array<{ field: string; code: string; message: string }> = [];
  const labels: FixedLabels = {};
  if (input === null || input === undefined) return { labels, errs };
  if (typeof input !== 'object' || Array.isArray(input)) {
    errs.push({ field: 'fixedLabels', code: 'INVALID_FIXED_LABELS', message: 'fixedLabels phải là đối tượng { cột: tên }.' });
    return { labels, errs };
  }
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    const field = 'fixedLabels.' + k;
    if (!isKey(k)) { errs.push({ field, code: 'UNKNOWN_FIXED_LABEL', message: 'Không có cột cố định "' + k + '".' }); continue; }
    if (v === null) continue;
    if (typeof v !== 'string') { errs.push({ field, code: 'INVALID_FIXED_LABEL', message: 'Tên cột phải là chữ.' }); continue; }
    const s = oneLine(v);
    if (s === '' || s === DEFAULT_FIXED_LABELS[k]) continue;
    if ([...s].length > FIXED_LABEL_MAX) { errs.push({ field, code: 'FIXED_LABEL_TOO_LONG', message: 'Tên cột tối đa ' + FIXED_LABEL_MAX + ' ký tự.' }); continue; }
    labels[k] = s;
  }
  return { labels, errs };
}

// Bản đọc từ DB (đã qua CHECK) => chỉ giữ khoá hợp lệ có tên chuỗi khác rỗng.
export function fixedLabelsOf(raw: unknown): FixedLabels {
  const out: FixedLabels = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const k of FIXED_LABEL_KEYS) {
    const v = (raw as Record<string, unknown>)[k];
    if (typeof v === 'string' && v.trim() !== '') out[k] = v;
  }
  return out;
}

// Khoá so sánh không phụ thuộc thứ tự (JSONB tự sắp lại khoá).
export const fixedLabelsKey = (raw: unknown): string => JSON.stringify(FIXED_LABEL_KEYS.map((k) => fixedLabelsOf(raw)[k] ?? null));

// Tên hiển thị đầy đủ của 8 cột cố định.
export function headerLabels(raw: unknown): Record<FixedLabelKey, string> {
  return { ...DEFAULT_FIXED_LABELS, ...fixedLabelsOf(raw) };
}
