import { detectHeader, isMoneyText } from '../classify';
import { LIMITS } from '../limits';
import type { SafeZip } from '../safe-zip';
import { parseZipXml } from '../safe-xml';
import { EXTRACT_VERSION, ReadError } from '../types';
import type { Block, Cell, Row, SourceLocation, TableBlock, TextBlock } from '../types';
import { Warnings } from '../xlsx/xlsx-reader';
import type { ExtractBody } from '../xlsx/xlsx-reader';

// Bộ đọc .docx trên yauzl + sax (mục C.4.2 của tài liệu thiết kế).
// Chỉ mở: word/document.xml, word/header*.xml, word/footer*.xml, word/footnotes.xml, word/endnotes.xml.
// Không mở tệp quan hệ, macro, ảnh, đối tượng nhúng; không đi theo bất kỳ liên kết nào.

const MAX_PARAGRAPH_CHARS = 20_000;
const HEADING_STYLE = /^(heading|title|tiu|tieu|tiêu)/i;

type Part = NonNullable<SourceLocation['part']>;

interface Para {
  text: string;
  heading: boolean;
  list: boolean;
  textbox: boolean;
}

interface TCell {
  parts: string[];
  span: number;
  vMerge?: 'restart' | 'continue';
}

interface Table {
  rows: TCell[][];
  row?: TCell[];
  cell?: TCell;
}

interface State {
  blocks: Block[];
  warnings: Warnings;
  truncated: boolean;
}

function pushBlock(state: State, block: Block): void {
  if (state.blocks.length >= LIMITS.maxDocxBlocks) {
    if (!state.truncated) state.warnings.add('TEXT_TRUNCATED');
    state.truncated = true;
    return;
  }
  state.blocks.push(block);
}

function buildTable(table: Table, id: string, source: SourceLocation): TableBlock | null {
  const rows: Row[] = [];
  // Ô gộp dọc: ô "continue" lấy chữ của ô phía trên cùng cột.
  const above = new Map<number, { text: string; origin: string }>();
  let columnCount = 0;
  table.rows.forEach((tr, ri) => {
    const cells: Cell[] = [];
    let col = 0;
    for (const tc of tr) {
      const span = Math.max(1, Math.min(tc.span, LIMITS.maxColumnsPerSheet));
      let text = tc.parts.join('\n').trim();
      let origin = `r${ri + 1}c${col + 1}`;
      let merged = false;
      if (tc.vMerge === 'continue') {
        const up = above.get(col);
        if (up) {
          text = up.text;
          origin = up.origin;
          merged = true;
        }
      }
      for (let k = 0; k < span && col < LIMITS.maxColumnsPerSheet; k++, col++) {
        if (tc.vMerge) above.set(col, { text, origin });
        else above.delete(col);
        if (text === '') continue;
        const cell: Cell = { col, text, rawType: 'string', raw: text };
        if (merged || k > 0) cell.mergedFrom = origin;
        if (isMoneyText(text)) cell.flags = ['MONEY_TEXT'];
        cells.push(cell);
      }
    }
    columnCount = Math.max(columnCount, col);
    if (cells.length) rows.push({ n: ri + 1, cells });
  });
  if (rows.length === 0) return null;
  const header = detectHeader(rows, columnCount);
  return { id, type: 'table', source, columnCount, headerRows: header.headerRows, columns: header.columns, rows };
}

async function readPart(zip: SafeZip, path: string, part: Part, state: State, requireBody: boolean): Promise<void> {
  const paras: Para[] = [];
  const tables: Table[] = [];
  let skip = 0;
  let textbox = 0;
  let inText = false;
  let inPPr = 0;
  let sawBody = false;
  let ordinal = 0;

  const addToCell = (text: string): boolean => {
    const cell = tables[tables.length - 1]?.cell;
    if (!cell) return false;
    cell.parts.push(text);
    return true;
  };

  await parseZipXml(zip, path, {
    open: (name, a) => {
      if (name === 'w:body') sawBody = true;
      if (name === 'mc:Fallback' || name === 'w:del' || name === 'w:moveFrom') skip++;
      if (name === 'w:delText') state.warnings.add('TRACKED_DELETIONS_SKIPPED');
      if (skip > 0) return;
      const para = paras[paras.length - 1];
      const table = tables[tables.length - 1];
      switch (name) {
        case 'w:txbxContent':
          textbox++;
          break;
        case 'w:p':
          paras.push({ text: '', heading: false, list: false, textbox: textbox > 0 });
          break;
        case 'w:pPr':
          inPPr++;
          break;
        case 'w:pStyle':
          if (para && inPPr > 0 && HEADING_STYLE.test(String(a['w:val'] ?? ''))) para.heading = true;
          break;
        case 'w:outlineLvl':
          if (para && inPPr > 0 && Number(a['w:val']) >= 0 && Number(a['w:val']) <= 8) para.heading = true;
          break;
        case 'w:numPr':
          if (para && inPPr > 0) para.list = true;
          break;
        case 'w:t':
          inText = true;
          break;
        case 'w:tab':
          if (para && inPPr === 0) para.text += '\t';
          break;
        case 'w:br':
        case 'w:cr':
          if (para) para.text += '\n';
          break;
        case 'w:noBreakHyphen':
          if (para) para.text += '-';
          break;
        case 'w:tbl':
          tables.push({ rows: [] });
          break;
        case 'w:tr':
          if (table) table.row = [];
          break;
        case 'w:tc':
          if (table) table.cell = { parts: [], span: 1 };
          break;
        case 'w:gridSpan':
          if (table?.cell) table.cell.span = Number(a['w:val']) || 1;
          break;
        case 'w:vMerge':
          if (table?.cell) table.cell.vMerge = a['w:val'] === 'restart' ? 'restart' : 'continue';
          break;
        default:
      }
    },
    text: (t) => {
      const para = paras[paras.length - 1];
      if (skip === 0 && inText && para && para.text.length < MAX_PARAGRAPH_CHARS) para.text += t;
    },
    close: (name) => {
      if (name === 'mc:Fallback' || name === 'w:del' || name === 'w:moveFrom') {
        skip--;
        return;
      }
      if (skip > 0) return;
      const table = tables[tables.length - 1];
      switch (name) {
        case 'w:t':
          inText = false;
          break;
        case 'w:pPr':
          inPPr--;
          break;
        case 'w:txbxContent':
          textbox--;
          break;
        case 'w:p': {
          const para = paras.pop();
          if (!para) break;
          const text = para.text.trim();
          if (text === '') break;
          if (addToCell(text)) break;
          const block: TextBlock = {
            id: `b${state.blocks.length + 1}`,
            type: para.heading ? 'heading' : 'paragraph',
            source: { part: para.textbox ? 'textbox' : part, index: ++ordinal },
            text,
          };
          if (para.list) block.list = true;
          pushBlock(state, block);
          break;
        }
        case 'w:tc':
          if (table?.cell && table.row) table.row.push(table.cell);
          if (table) table.cell = undefined;
          break;
        case 'w:tr':
          if (table?.row) table.rows.push(table.row);
          if (table) table.row = undefined;
          break;
        case 'w:tbl': {
          const done = tables.pop();
          if (!done) break;
          if (tables.length > 0) {
            // Bảng lồng trong ô: không dựng thành khối riêng, gộp chữ vào ô chứa nó và gắn cảnh báo.
            state.warnings.add('NESTED_TABLE_FLATTENED');
            addToCell(done.rows.map((r) => r.map((c) => c.parts.join(' ')).join(' | ')).join('\n'));
            break;
          }
          const block = buildTable(done, `b${state.blocks.length + 1}`, { part, index: ++ordinal });
          if (block) pushBlock(state, block);
          break;
        }
        default:
      }
    },
  });
  if (requireBody && !sawBody) throw new ReadError('FILE_CORRUPT');
}

const natural = (a: string, b: string): number => a.localeCompare(b, 'en', { numeric: true });

export async function readDocx(zip: SafeZip): Promise<ExtractBody> {
  const state: State = { blocks: [], warnings: new Warnings(), truncated: false };
  if (zip.names.some((n) => n.toLowerCase().endsWith('vbaproject.bin'))) state.warnings.add('HAS_MACRO');
  await readPart(zip, 'word/document.xml', 'body', state, true);
  for (const name of zip.names.filter((n) => /^word\/header\d*\.xml$/.test(n)).sort(natural)) await readPart(zip, name, 'header', state, false);
  for (const name of zip.names.filter((n) => /^word\/footer\d*\.xml$/.test(n)).sort(natural)) await readPart(zip, name, 'footer', state, false);
  if (zip.has('word/footnotes.xml')) await readPart(zip, 'word/footnotes.xml', 'footnote', state, false);
  if (zip.has('word/endnotes.xml')) await readPart(zip, 'word/endnotes.xml', 'endnote', state, false);
  return { version: EXTRACT_VERSION, kind: 'docx', warnings: state.warnings.list(), blocks: state.blocks };
}
