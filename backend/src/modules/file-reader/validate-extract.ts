import { EXTRACT_VERSION } from './types';
import type { CellFlag, ColumnClass, ColumnRole, Extract, FileKind, RawType, SourceLocation, WarningCode } from './types';

// Kiểm cấu trúc bản trích ở TIẾN TRÌNH CHA (PR282-R1-SEC-02).
// Tiến trình con xử lý tệp không tin cậy bằng thư viện bên thứ ba, nên đầu ra của nó cũng không được tin: cha chỉ nhận
// bản trích khi MỌI tầng (khối, hàng, ô, vị trí gốc, cờ) đúng dạng đã khai trong types.ts. Trường lạ, sai kiểu, giá trị
// ngoài danh sách đóng => từ chối cả bản trích (OUTPUT_INVALID); không sửa, không cắt bớt, không đoán.
// Các danh sách dưới đây được trình biên dịch buộc phải đủ mọi giá trị của kiểu tương ứng (satisfies Record<...>):
// thêm một mã vào types.ts mà quên thêm ở đây thì không biên dịch được.

const keysOf = <K extends string>(o: Record<K, true>): ReadonlySet<string> => new Set(Object.keys(o));

const KINDS = keysOf({ xlsx: true, xls: true, docx: true, pdf: true } satisfies Record<FileKind, true>);
const WARNING_CODES = keysOf({
  HIDDEN_SHEET: true,
  VERY_HIDDEN_SHEET: true,
  HIDDEN_ROWS: true,
  FILTERED_ROWS: true,
  HIDDEN_COLUMNS: true,
  SHEETS_TRUNCATED: true,
  ROWS_TRUNCATED: true,
  COLUMNS_TRUNCATED: true,
  CELLS_TRUNCATED: true,
  MERGE_CLIPPED: true,
  MERGE_OVERLAP: true,
  MERGE_FROM_HIDDEN: true,
  SHEET_TARGET_REJECTED: true,
  FORMULA_WITHOUT_VALUE: true,
  CELL_ERROR: true,
  UNSUPPORTED_NUMBER_FORMAT: true,
  DATE_SYSTEM_1904: true,
  HAS_MACRO: true,
  HAS_EXTERNAL_LINKS: true,
  TRACKED_DELETIONS_SKIPPED: true,
  NESTED_TABLE_FLATTENED: true,
  SCANNED_PAGE: true,
  SPARSE_TEXT_PAGE: true,
  PAGES_TRUNCATED: true,
  TEXT_TRUNCATED: true,
} satisfies Record<WarningCode, true>);
const RAW_TYPES = keysOf({ number: true, date: true, string: true, boolean: true, error: true, empty: true } satisfies Record<RawType, true>);
const CELL_FLAGS = keysOf({
  FORMULA: true,
  FORMULA_WITHOUT_VALUE: true,
  ERROR: true,
  UNSUPPORTED_NUMBER_FORMAT: true,
  MONEY_TEXT: true,
  MERGED_FROM_HIDDEN: true,
} satisfies Record<CellFlag, true>);
const COLUMN_CLASSES = keysOf({ allowed: true, money: true, restricted: true, unknown: true } satisfies Record<ColumnClass, true>);
const COLUMN_ROLES = keysOf({
  ordinal: true,
  description: true,
  specification: true,
  model: true,
  brand: true,
  origin: true,
  unit: true,
  quantity: true,
  dimension: true,
  note: true,
} satisfies Record<ColumnRole, true>);
const PARTS = keysOf({ body: true, header: true, footer: true, footnote: true, endnote: true, textbox: true } satisfies Record<
  NonNullable<SourceLocation['part']>,
  true
>);

type Obj = Record<string, unknown>;

// Đối tượng thuần, chỉ có các khoá trong danh sách cho phép. Mảng và null không qua.
function obj(v: unknown, allowed: readonly string[]): v is Obj {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  for (const k of Object.keys(v)) if (!allowed.includes(k)) return false;
  return true;
}
const str = (v: unknown): v is string => typeof v === 'string';
const bool = (v: unknown): v is boolean => typeof v === 'boolean';
const count = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const opt = (v: unknown, check: (x: unknown) => boolean): boolean => v === undefined || check(v);
const oneOf =
  (set: ReadonlySet<string>) =>
  (v: unknown): boolean =>
    str(v) && set.has(v);
const all = (v: unknown, check: (x: unknown) => boolean): boolean => Array.isArray(v) && v.every(check);

const isWarning = (v: unknown): boolean => obj(v, ['code', 'where', 'count']) && oneOf(WARNING_CODES)(v.code) && opt(v.where, str) && opt(v.count, count);

const isSource = (v: unknown): boolean =>
  obj(v, ['sheet', 'range', 'part', 'index', 'page']) &&
  opt(v.sheet, str) &&
  opt(v.range, str) &&
  opt(v.part, oneOf(PARTS)) &&
  opt(v.index, count) &&
  opt(v.page, count);

const isRaw = (v: unknown): boolean => str(v) || bool(v) || (typeof v === 'number' && Number.isFinite(v));

const isCell = (v: unknown): boolean =>
  obj(v, ['col', 'ref', 'text', 'rawType', 'raw', 'iso', 'format', 'unitHint', 'currency', 'mergedFrom', 'flags', 'formula']) &&
  count(v.col) &&
  str(v.text) &&
  oneOf(RAW_TYPES)(v.rawType) &&
  opt(v.ref, str) &&
  opt(v.raw, isRaw) &&
  opt(v.iso, str) &&
  opt(v.format, str) &&
  opt(v.unitHint, str) &&
  opt(v.currency, bool) &&
  opt(v.mergedFrom, str) &&
  opt(v.flags, (f) => all(f, oneOf(CELL_FLAGS))) &&
  opt(v.formula, str) &&
  // Cờ "ô gộp lấy nội dung từ vùng ẩn" chỉ có nghĩa khi ô ghi rõ ô gốc.
  (!(Array.isArray(v.flags) && v.flags.includes('MERGED_FROM_HIDDEN')) || str(v.mergedFrom));

const isRow = (v: unknown): boolean => obj(v, ['n', 'hidden', 'cells']) && count(v.n) && opt(v.hidden, bool) && all(v.cells, isCell);

const isColumn = (v: unknown): boolean =>
  obj(v, ['col', 'letter', 'header', 'cls', 'role', 'hidden']) &&
  count(v.col) &&
  str(v.header) &&
  oneOf(COLUMN_CLASSES)(v.cls) &&
  opt(v.letter, str) &&
  opt(v.role, oneOf(COLUMN_ROLES)) &&
  opt(v.hidden, bool);

function isBlock(v: unknown): boolean {
  if (typeof v !== 'object' || v === null) return false;
  const type = (v as Obj).type;
  if (type === 'table') {
    return (
      obj(v, ['id', 'type', 'source', 'hidden', 'bestEffort', 'columnCount', 'headerRows', 'columns', 'rows']) &&
      str(v.id) &&
      isSource(v.source) &&
      opt(v.hidden, bool) &&
      opt(v.bestEffort, bool) &&
      count(v.columnCount) &&
      all(v.headerRows, count) &&
      all(v.columns, isColumn) &&
      all(v.rows, isRow)
    );
  }
  if (type === 'paragraph' || type === 'heading') {
    return obj(v, ['id', 'type', 'source', 'text', 'list']) && str(v.id) && isSource(v.source) && str(v.text) && opt(v.list, bool);
  }
  return false;
}

const isSheet = (v: unknown): boolean => obj(v, ['name', 'hidden', 'read']) && str(v.name) && bool(v.hidden) && bool(v.read);

// Không bao giờ ném lỗi: dữ liệu vào có thể là bất cứ thứ gì JSON.parse trả về.
export function isExtractBody(v: unknown): v is Omit<Extract, 'sha256'> {
  return (
    obj(v, ['version', 'kind', 'sheetCount', 'pageCount', 'sheets', 'warnings', 'blocks']) &&
    v.version === EXTRACT_VERSION &&
    oneOf(KINDS)(v.kind) &&
    opt(v.sheetCount, count) &&
    opt(v.pageCount, count) &&
    opt(v.sheets, (s) => all(s, isSheet)) &&
    all(v.warnings, isWarning) &&
    all(v.blocks, isBlock)
  );
}
