import { detectHeader, isMoneyText } from '../classify';
import { LIMITS } from '../limits';
import { EXTRACT_VERSION, ReadError } from '../types';
import type { Block, Cell, Row } from '../types';
import { Warnings } from '../xlsx/xlsx-reader';
import type { ExtractBody } from '../xlsx/xlsx-reader';

// Bộ đọc PDF gõ sẵn bằng unpdf (mục C.2 và C.5 của tài liệu thiết kế).
// unpdf là gói chỉ-ESM: tệp này CHỈ được nạp trong tiến trình con, không bao giờ trong tiến trình của backend hay Jest.
// Trần số trang và số ký tự được đếm trong lúc đọc; những gì thư viện làm trước khi trả chữ ra (giải nén luồng)
// không đếm được ở đây, nên lớp chặn cho các tệp gây quá tải là lớp canh bộ nhớ của tiến trình con.

interface TextItem {
  str?: string;
  transform?: number[];
  width?: number;
  height?: number;
}
interface PdfPage {
  getTextContent(): Promise<{ items: TextItem[] }>;
  cleanup(): void;
}
interface PdfDocument {
  numPages: number;
  getPage(n: number): Promise<PdfPage>;
  destroy?(): Promise<void>;
  cleanup?(): Promise<void>;
}
interface Unpdf {
  getDocumentProxy(data: Uint8Array, options?: Record<string, unknown>): Promise<PdfDocument>;
}

interface Piece {
  x: number;
  end: number;
  text: string;
}
interface Line {
  y: number;
  height: number;
  cells: Piece[];
}

const CELL_GAP = 18;
const COLUMN_TOLERANCE = 12;

function toLines(items: TextItem[]): Line[] {
  const pieces = items
    .filter((i) => typeof i.str === 'string' && i.str.trim() !== '' && Array.isArray(i.transform))
    .map((i) => {
      const t = i.transform as number[];
      return { x: t[4], y: t[5], w: i.width ?? 0, h: Math.abs(i.height ?? t[3] ?? 10) || 10, text: i.str as string };
    })
    .sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: { y: number; height: number; parts: typeof pieces }[] = [];
  for (const p of pieces) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(last.y - p.y) <= Math.max(2, last.height * 0.5)) last.parts.push(p);
    else lines.push({ y: p.y, height: p.h, parts: [p] });
  }
  return lines.map((l) => {
    const cells: Piece[] = [];
    for (const p of l.parts.sort((a, b) => a.x - b.x)) {
      const cur = cells[cells.length - 1];
      if (cur && p.x - cur.end <= CELL_GAP) {
        cur.text += (p.x - cur.end > 1 && !cur.text.endsWith(' ') ? ' ' : '') + p.text;
        cur.end = Math.max(cur.end, p.x + p.w);
      } else cells.push({ x: p.x, end: p.x + p.w, text: p.text });
    }
    for (const c of cells) c.text = c.text.replace(/\s+/g, ' ').trim();
    return { y: l.y, height: l.height, cells };
  });
}

// Dựng bảng theo toạ độ chữ, mức "cố gắng tốt nhất": các dòng liền nhau cùng có từ hai cụm chữ trở lên.
function tableFromLines(lines: Line[]): { rows: Row[]; columnCount: number } {
  const starts: number[] = [];
  for (const l of lines) for (const c of l.cells) if (!starts.some((s) => Math.abs(s - c.x) <= COLUMN_TOLERANCE)) starts.push(c.x);
  starts.sort((a, b) => a - b);
  const rows: Row[] = lines.map((l, i) => {
    const cells: Cell[] = [];
    for (const piece of l.cells) {
      let col = 0;
      for (let k = 0; k < starts.length; k++) if (Math.abs(starts[k] - piece.x) < Math.abs(starts[col] - piece.x)) col = k;
      const prev = cells.find((c) => c.col === col);
      if (prev) {
        prev.text += ` ${piece.text}`;
        prev.raw = prev.text;
      } else {
        const cell: Cell = { col, text: piece.text, rawType: 'string', raw: piece.text };
        cells.push(cell);
      }
    }
    for (const c of cells) if (isMoneyText(c.text)) c.flags = ['MONEY_TEXT'];
    return { n: i + 1, cells: cells.sort((a, b) => a.col - b.col) };
  });
  return { rows, columnCount: starts.length };
}

function pageBlocks(lines: Line[], page: number): Block[] {
  const blocks: Block[] = [];
  let i = 0;
  let index = 0;
  while (i < lines.length) {
    const tabular = lines[i].cells.length >= 2;
    let j = i + 1;
    while (j < lines.length) {
      const sameKind = lines[j].cells.length >= 2 === tabular;
      const gap = lines[j - 1].y - lines[j].y;
      // Khoảng trống dọc lớn hơn gần hai dòng là hết một đoạn văn.
      if (!sameKind || (!tabular && gap > Math.max(lines[j - 1].height, lines[j].height) * 1.8)) break;
      j++;
    }
    const group = lines.slice(i, j);
    const id = `p${page}b${++index}`;
    if (tabular && group.length >= 2) {
      const t = tableFromLines(group);
      const header = detectHeader(t.rows, t.columnCount);
      blocks.push({
        id,
        type: 'table',
        source: { page, index },
        bestEffort: true,
        columnCount: t.columnCount,
        headerRows: header.headerRows,
        columns: header.columns,
        rows: t.rows,
      });
    } else {
      const text = group.map((l) => l.cells.map((c) => c.text).join('  ')).join('\n');
      blocks.push({ id, type: 'paragraph', source: { page, index }, text });
    }
    i = j;
  }
  return blocks;
}

export async function readPdf(buf: Buffer): Promise<ExtractBody> {
  // Nạp bằng require lúc chạy: Node 24 nạp được gói ESM từ mã CommonJS, không cần đổi tsconfig (mục C.5, K3).
  const load = require as unknown as (id: string) => unknown;
  const unpdf = load('unpdf') as Unpdf;
  const warnings = new Warnings();
  let doc: PdfDocument;
  try {
    doc = await unpdf.getDocumentProxy(new Uint8Array(buf), { isEvalSupported: false, useSystemFonts: false, stopAtErrors: false, verbosity: 0 });
  } catch (error) {
    const name = (error as { name?: string } | null)?.name;
    throw new ReadError(name === 'PasswordException' ? 'PASSWORD_PROTECTED' : 'FILE_CORRUPT');
  }
  const blocks: Block[] = [];
  const pageCount = doc.numPages;
  let total = 0;
  try {
    if (pageCount > LIMITS.maxPdfPages) warnings.add('PAGES_TRUNCATED', undefined, pageCount - LIMITS.maxPdfPages);
    for (let n = 1; n <= Math.min(pageCount, LIMITS.maxPdfPages); n++) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      page.cleanup();
      let chars = 0;
      const kept: TextItem[] = [];
      for (const item of content.items) {
        const len = typeof item.str === 'string' ? item.str.length : 0;
        if (chars + len > LIMITS.maxPdfCharsPerPage || total + len > LIMITS.maxPdfCharsTotal) {
          warnings.add('TEXT_TRUNCATED', `page ${n}`);
          break;
        }
        chars += len;
        total += len;
        kept.push(item);
      }
      const visible = kept.reduce((s, i) => s + (i.str ?? '').replace(/\s/g, '').length, 0);
      if (visible === 0) {
        // Trang không có chữ nào: trang ảnh quét, bản đầu chưa đọc được (Phần A mục 4.1).
        warnings.add('SCANNED_PAGE', `page ${n}`);
        continue;
      }
      // Trang ít chữ: chữ đã đọc được thì KHÔNG bỏ; chỉ báo để người dùng biết trang có thể còn phần ảnh chưa đọc.
      if (visible < LIMITS.pdfSparsePageChars) warnings.add('SPARSE_TEXT_PAGE', `page ${n}`);
      blocks.push(...pageBlocks(toLines(kept), n));
      if (total >= LIMITS.maxPdfCharsTotal) break;
    }
  } catch (error) {
    if (error instanceof ReadError) throw error;
    throw new ReadError('FILE_CORRUPT');
  } finally {
    // Dọn tài nguyên của thư viện; tiến trình con đằng nào cũng thoát ngay sau lượt đọc.
    await Promise.resolve(doc.destroy ? doc.destroy() : doc.cleanup?.()).catch(() => undefined);
  }
  return { version: EXTRACT_VERSION, kind: 'pdf', pageCount, warnings: warnings.list(), blocks };
}
