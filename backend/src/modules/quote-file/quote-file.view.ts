import type { Block, CellFlag, ColumnInfo, Extract, ExtractWarning, FileKind, SourceLocation } from '../file-reader';

// Đọc tệp báo giá — bản xem gửi về trình duyệt để nhân viên xem tệp đã đọc. Chỉ gồm chữ hiển thị và các cờ (ẩn, tiền, loại
// cột); bỏ mã băm, giá trị thô, định dạng số. Giá trong tệp chỉ để XEM (Owner chốt 08/12/2026). Hàm thuần.
export const MAX_VIEW_ROWS = 500;

export interface ViewCell { col: number; text: string; currency?: boolean; flags?: CellFlag[] }
export interface ViewRow { n: number; hidden?: boolean; cells: ViewCell[] }
export type ViewBlock =
  | {
      id: string; type: 'table'; source: SourceLocation; hidden?: boolean; bestEffort?: boolean;
      columnCount: number; headerRows: number[]; columns: ColumnInfo[]; rows: ViewRow[]; rowCount: number;
    }
  | { id: string; type: 'paragraph' | 'heading'; source: SourceLocation; text: string; list?: boolean };

export interface FileView {
  kind: FileKind;
  sheetCount?: number;
  pageCount?: number;
  sheets?: { name: string; hidden: boolean; read: boolean }[];
  warnings: ExtractWarning[];
  blocks: ViewBlock[];
}

function viewBlock(b: Block): ViewBlock {
  if (b.type !== 'table') return { id: b.id, type: b.type, source: b.source, text: b.text, ...(b.list ? { list: true } : {}) };
  return {
    id: b.id, type: 'table', source: b.source,
    ...(b.hidden ? { hidden: true } : {}), ...(b.bestEffort ? { bestEffort: true } : {}),
    columnCount: b.columnCount, headerRows: b.headerRows, columns: b.columns, rowCount: b.rows.length,
    rows: b.rows.slice(0, MAX_VIEW_ROWS).map((r) => ({
      n: r.n, ...(r.hidden ? { hidden: true } : {}),
      cells: r.cells.map((c) => ({ col: c.col, text: c.text, ...(c.currency ? { currency: true } : {}), ...(c.flags?.length ? { flags: c.flags } : {}) })),
    })),
  };
}

export function toClientView(e: Extract): FileView {
  return {
    kind: e.kind,
    ...(e.sheetCount !== undefined ? { sheetCount: e.sheetCount } : {}),
    ...(e.pageCount !== undefined ? { pageCount: e.pageCount } : {}),
    ...(e.sheets ? { sheets: e.sheets } : {}),
    warnings: e.warnings,
    blocks: e.blocks.map(viewBlock),
  };
}
