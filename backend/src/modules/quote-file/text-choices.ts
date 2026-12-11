import type { Cell, Extract, TableBlock } from '../file-reader';
import { sellerCellKeys, stripSellerLines } from './seller';

// Đoạn chữ người dùng có thể chọn gửi AI: đoạn văn / tiêu đề, và các hàng nằm TRÊN dòng tiêu đề của bảng (tên công ty, dự án…).
// Một nguồn duy nhất cho cả trang (trả kèm lượt đọc tệp) và cổng gửi AI (ai/quote-file/gate.ts kiểm mã người dùng chọn): mã và chữ
// khớp nhau. Bỏ ô / dòng của bên báo giá (Owner chốt 11/12/2026) và chữ chép lại của ô gộp. Hàm thuần.

export interface TextChoice {
  id: string;
  text: string;
}

export const firstHeader = (b: TableBlock): number => (b.headerRows.length ? Math.min(...b.headerRows) : 0);
export const visibleCells = (b: TableBlock, cells: Cell[]): Cell[] => {
  const hidden = new Set(b.columns.filter((c) => c.hidden).map((c) => c.col));
  return cells.filter((c) => !hidden.has(c.col) && !c.flags?.includes('MERGED_FROM_HIDDEN') && c.text.trim() !== '');
};

// Chữ của một hàng phía trên dòng tiêu đề: bỏ ô thuộc khối bên báo giá (`seller` = sellerCellKeys của bảng) và ô chép từ ô gộp
// (mergedFrom: chữ của ô gộp chỉ lấy một lần).
export const headText = (b: TableBlock, r: TableBlock['rows'][number], seller: Set<string>): string =>
  visibleCells(b, r.cells).filter((c) => !c.mergedFrom && !seller.has(`${r.n}:${c.col}`)).map((c) => c.text.trim()).join(' ');

export function textChoices(ex: Extract): TextChoice[] {
  const out: TextChoice[] = [];
  for (const b of ex.blocks) {
    if (b.type !== 'table') {
      const t = stripSellerLines(b.text);
      if (t.trim()) out.push({ id: b.id, text: t });
      continue;
    }
    if (b.hidden) continue;
    const top = firstHeader(b);
    const seller = sellerCellKeys(b);
    for (const r of b.rows) {
      if (r.hidden || r.n >= top) continue;
      const t = headText(b, r, seller);
      if (t) out.push({ id: `${b.id}#${r.n}`, text: t });
    }
  }
  return out;
}
