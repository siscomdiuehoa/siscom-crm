// Bản trích: đầu ra của bộ đọc tệp (docs/CUSTOMER_FILE_READER_DESIGN.md, Phần A mục 4.1 và Phần C mục C.4).
// Thuần dữ liệu JSON: đi qua đường ống từ tiến trình con về tiến trình cha, không chứa hàm hay lớp.
// Bộ đọc KHÔNG quyết định cái gì được gửi cho AI; nó chỉ gắn các cờ mà cổng kiểm (F-4, mục C.1) cần.

export const EXTRACT_VERSION = 1;

// 'xls' = Excel đời cũ (BIFF8); cùng khuôn bảng với 'xlsx' nhưng không có nội dung công thức.
export type FileKind = 'xlsx' | 'xls' | 'docx' | 'pdf';

// Mã lỗi cố định trả cho người dùng. Không bao giờ kèm nội dung tệp (Phần A mục 5).
export type ReadErrorCode =
  | 'FILE_EMPTY'
  | 'FILE_TOO_LARGE'
  | 'UNSUPPORTED_TYPE'
  | 'PASSWORD_PROTECTED'
  | 'FILE_CORRUPT'
  | 'ARCHIVE_TOO_LARGE'
  | 'XML_NOT_ALLOWED'
  | 'CONTENT_TOO_LARGE'
  | 'MEMORY_LIMIT'
  | 'TIMEOUT'
  | 'OUTPUT_TOO_LARGE'
  | 'OUTPUT_INVALID'
  | 'READER_CRASHED'
  | 'BUSY'
  | 'CANCELLED';

export type WarningCode =
  | 'HIDDEN_SHEET'
  | 'VERY_HIDDEN_SHEET'
  | 'HIDDEN_ROWS'
  | 'FILTERED_ROWS'
  | 'HIDDEN_COLUMNS'
  | 'SHEETS_TRUNCATED'
  | 'ROWS_TRUNCATED'
  | 'COLUMNS_TRUNCATED'
  | 'CELLS_TRUNCATED'
  | 'MERGE_CLIPPED'
  | 'MERGE_OVERLAP'
  | 'MERGE_FROM_HIDDEN'
  | 'SHEET_TARGET_REJECTED'
  | 'FORMULA_WITHOUT_VALUE'
  | 'CELL_ERROR'
  | 'UNSUPPORTED_NUMBER_FORMAT'
  | 'DATE_SYSTEM_1904'
  | 'HAS_MACRO'
  | 'HAS_EXTERNAL_LINKS'
  | 'TRACKED_DELETIONS_SKIPPED'
  | 'NESTED_TABLE_FLATTENED'
  | 'SCANNED_PAGE'
  | 'SPARSE_TEXT_PAGE'
  | 'PAGES_TRUNCATED'
  | 'TEXT_TRUNCATED';

export interface ExtractWarning {
  code: WarningCode;
  // Vị trí ở mức trang tính / trang, không chứa nội dung ô.
  where?: string;
  count?: number;
}

export interface SourceLocation {
  // Excel: tên trang tính + vùng ô. Word: phần của tài liệu + số thứ tự. PDF: số trang + số thứ tự khối.
  sheet?: string;
  range?: string;
  part?: 'body' | 'header' | 'footer' | 'footnote' | 'endnote' | 'textbox';
  index?: number;
  page?: number;
}

export type RawType = 'number' | 'date' | 'string' | 'boolean' | 'error' | 'empty';

export type CellFlag =
  | 'FORMULA'
  | 'FORMULA_WITHOUT_VALUE'
  | 'ERROR'
  | 'UNSUPPORTED_NUMBER_FORMAT'
  | 'MONEY_TEXT'
  // Ô thuộc vùng gộp mà ô gốc nằm ở HÀNG ẨN hoặc CỘT ẨN: nội dung của ô này là nội dung ẩn dù hàng / cột của nó đang hiện.
  // Cổng kiểm F-4 phải xử lý ô này như nội dung ẩn; không được chỉ nhìn row.hidden và column.hidden.
  | 'MERGED_FROM_HIDDEN';

export interface Cell {
  // Cột tính từ 0 trong khối.
  col: number;
  // Địa chỉ ô gốc (Excel), ví dụ "B7".
  ref?: string;
  // Chữ hiển thị DỰNG LẠI theo một quy ước cố định; không phải ảnh chụp màn hình của khách (mục C.4.1).
  text: string;
  rawType: RawType;
  // Giá trị gốc: số không qua chuỗi làm tròn; ngày là số sê-ri gốc.
  raw?: number | string | boolean;
  // Ngày theo ISO (YYYY-MM-DD hoặc kèm giờ) khi rawType = 'date'.
  iso?: string;
  format?: string;
  // Chữ nằm trong mã định dạng, ví dụ "bộ" của 0" bộ" (gợi ý đơn vị).
  unitHint?: string;
  // Ô có định dạng tiền tệ.
  currency?: boolean;
  // Ô thuộc vùng gộp: địa chỉ ô góc trên trái chứa giá trị thật.
  mergedFrom?: string;
  flags?: CellFlag[];
  // Nội dung công thức (không có dấu =) — CHỈ khi gọi bộ đọc với tuỳ chọn formulas (bảng giá đọc quy tắc hàng đi kèm từ cột Số lượng).
  // Công thức dùng chung chỉ có ở ô gốc; dài quá trần chữ của ô thì bỏ (không cắt — công thức cắt dở sẽ sai).
  formula?: string;
}

export interface Row {
  // Số hàng gốc (Excel, tính từ 1) hoặc số thứ tự hàng trong bảng (Word, PDF, tính từ 1).
  n: number;
  hidden?: boolean;
  cells: Cell[];
}

// Vai trò cột thuộc từ vựng được phép (mục C.1.2 điểm 3).
export type ColumnRole =
  | 'ordinal'
  | 'description'
  | 'specification'
  | 'model'
  | 'brand'
  | 'origin'
  | 'unit'
  | 'quantity'
  | 'dimension'
  | 'note';

// Phân loại sơ bộ của cột theo tiêu đề và định dạng; cổng kiểm F-4 quyết định cuối cùng.
export type ColumnClass = 'allowed' | 'money' | 'restricted' | 'unknown';

export interface ColumnInfo {
  col: number;
  letter?: string;
  header: string;
  cls: ColumnClass;
  role?: ColumnRole;
  hidden?: boolean;
}

export interface TableBlock {
  id: string;
  type: 'table';
  source: SourceLocation;
  // Trang tính ẩn (Excel).
  hidden?: boolean;
  // Bảng dựng lại theo toạ độ chữ của PDF: chỉ ở mức "cố gắng tốt nhất".
  bestEffort?: boolean;
  columnCount: number;
  // Số hàng gốc của (các) dòng tiêu đề nhận ra được; rỗng nghĩa là không nhận ra.
  headerRows: number[];
  columns: ColumnInfo[];
  rows: Row[];
}

export interface TextBlock {
  id: string;
  type: 'paragraph' | 'heading';
  source: SourceLocation;
  text: string;
  list?: boolean;
}

export type Block = TableBlock | TextBlock;

export interface Extract {
  version: typeof EXTRACT_VERSION;
  kind: FileKind;
  // Mã băm SHA-256 của tệp, do tiến trình cha tính.
  sha256: string;
  sheetCount?: number;
  pageCount?: number;
  // Tên trang tính theo thứ tự của sổ làm việc, kèm cờ ẩn (cổng kiểm cần cho mục C.1.2 điểm 2).
  sheets?: { name: string; hidden: boolean; read: boolean }[];
  warnings: ExtractWarning[];
  blocks: Block[];
}

export type ReadOutcome = { ok: true; extract: Extract } | { ok: false; code: ReadErrorCode };

// Lỗi có mã cố định; thông điệp không bao giờ lấy từ nội dung tệp.
export class ReadError extends Error {
  constructor(public readonly code: ReadErrorCode) {
    super(code);
    this.name = 'ReadError';
  }
}
