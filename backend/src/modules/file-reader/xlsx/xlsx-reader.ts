import { detectHeader, isMoneyText } from '../classify';
import { LIMITS } from '../limits';
import type { SafeZip } from '../safe-zip';
import { parseZipXml } from '../safe-xml';
import { EXTRACT_VERSION, ReadError } from '../types';
import type { Cell, CellFlag, Extract, ExtractWarning, Row, TableBlock, WarningCode } from '../types';
import { builtinFormat, formatNumber } from './number-format';

// Bộ đọc .xlsx trên yauzl + sax (mục C.4 của tài liệu thiết kế).
// Chỉ mở đúng các tệp con sau: xl/workbook.xml, xl/_rels/workbook.xml.rels, xl/styles.xml, xl/sharedStrings.xml
// và các trang tính mà sổ làm việc khai báo. Macro, liên kết ngoài, ảnh, chú thích ô không bao giờ được giải nén.

export type ExtractBody = Omit<Extract, 'sha256'>;

const local = (name: string): string => {
  const i = name.indexOf(':');
  return i < 0 ? name : name.slice(i + 1);
};
const truthy = (v: string | undefined): boolean => v === '1' || v === 'true';

export class Warnings {
  private readonly map = new Map<string, ExtractWarning>();
  add(code: WarningCode, where?: string, count = 1): void {
    const key = `${code}\u0000${where ?? ''}`;
    const w = this.map.get(key);
    if (w) w.count = (w.count ?? 1) + count;
    else this.map.set(key, where === undefined ? { code, count } : { code, where, count });
  }
  list(): ExtractWarning[] {
    return [...this.map.values()];
  }
}

export function columnLetter(col: number): string {
  let s = '';
  for (let n = col + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

function parseRef(ref: string | undefined): { row: number; col: number } | null {
  const m = ref ? /^\$?([A-Z]{1,3})\$?(\d{1,7})$/.exec(ref) : null;
  if (!m) return null;
  let col = 0;
  for (const ch of m[1]) col = col * 26 + (ch.charCodeAt(0) - 64);
  return { row: Number(m[2]), col: col - 1 };
}

export function clip(text: string, warnings: Warnings, where: string): string {
  if (text.length <= LIMITS.maxCellTextChars) return text;
  warnings.add('TEXT_TRUNCATED', where);
  return text.slice(0, LIMITS.maxCellTextChars);
}

interface SheetDecl {
  name: string;
  rid: string;
  state: string;
}

async function readWorkbook(zip: SafeZip): Promise<{ sheets: SheetDecl[]; date1904: boolean }> {
  const sheets: SheetDecl[] = [];
  let date1904 = false;
  await parseZipXml(zip, 'xl/workbook.xml', {
    open: (name, a) => {
      const n = local(name);
      if (n === 'workbookPr') date1904 = truthy(a.date1904);
      else if (n === 'sheet') sheets.push({ name: String(a.name ?? ''), rid: String(a['r:id'] ?? a.id ?? ''), state: String(a.state ?? 'visible') });
    },
  });
  return { sheets, date1904 };
}

// Đích được phép của một trang tính: ĐÚNG một tệp .xml nằm trực tiếp trong xl/worksheets/ (PR282-R1-SEC-03).
// Mọi tệp XML khác trong xl/ (styles.xml, sharedStrings.xml, workbook.xml, comments, drawings, thư mục con...) đều bị từ chối,
// kể cả khi quan hệ khai kiểu "worksheet". Hai trang tính không được trỏ chung một tệp.
const SHEET_TARGET = /^xl\/worksheets\/[^/\\]+\.xml$/;

interface SheetTargets {
  paths: Map<string, string>;
  rejected: Set<string>;
}

async function readSheetTargets(zip: SafeZip): Promise<SheetTargets> {
  const paths = new Map<string, string>();
  const rejected = new Set<string>();
  const out = { paths, rejected };
  const used = new Set<string>();
  if (!zip.has('xl/_rels/workbook.xml.rels')) return out;
  await parseZipXml(zip, 'xl/_rels/workbook.xml.rels', {
    open: (name, a) => {
      if (local(name) !== 'Relationship' || a.TargetMode === 'External') return;
      if (!String(a.Type ?? '').endsWith('/worksheet')) return;
      const target = String(a.Target ?? '');
      const path = target.startsWith('/') ? target.slice(1) : `xl/${target}`;
      const id = String(a.Id ?? '');
      if (path.includes('..') || !SHEET_TARGET.test(path) || used.has(path) || paths.has(id)) {
        rejected.add(id);
        return;
      }
      used.add(path);
      paths.set(id, path);
    },
  });
  return out;
}

async function readStyles(zip: SafeZip): Promise<string[]> {
  const custom = new Map<number, string>();
  const xfIds: number[] = [];
  if (!zip.has('xl/styles.xml')) return [];
  let inCellXfs = false;
  await parseZipXml(zip, 'xl/styles.xml', {
    open: (name, a) => {
      const n = local(name);
      if (n === 'numFmt') custom.set(Number(a.numFmtId), String(a.formatCode ?? ''));
      else if (n === 'cellXfs') inCellXfs = true;
      else if (n === 'xf' && inCellXfs) xfIds.push(Number(a.numFmtId ?? 0));
    },
    close: (name) => {
      if (local(name) === 'cellXfs') inCellXfs = false;
    },
  });
  return xfIds.map((id) => custom.get(id) ?? builtinFormat(id) ?? 'General');
}

async function readSharedStrings(zip: SafeZip): Promise<string[]> {
  const out: string[] = [];
  if (!zip.has('xl/sharedStrings.xml')) return out;
  let cur: string | null = null;
  let inT = false;
  let phonetic = 0;
  await parseZipXml(zip, 'xl/sharedStrings.xml', {
    open: (name) => {
      const n = local(name);
      if (n === 'si') {
        if (out.length >= LIMITS.maxSharedStrings) throw new ReadError('CONTENT_TOO_LARGE');
        cur = '';
      } else if (n === 'rPh') phonetic++;
      else if (n === 't') inT = true;
    },
    text: (t) => {
      // Bỏ phần phiên âm (rPh): đó là chữ đọc của tiếng Nhật, không phải nội dung ô.
      if (cur !== null && inT && phonetic === 0 && cur.length <= LIMITS.maxCellTextChars) cur += t;
    },
    close: (name) => {
      const n = local(name);
      if (n === 't') inT = false;
      else if (n === 'rPh') phonetic--;
      else if (n === 'si' && cur !== null) {
        out.push(cur);
        cur = null;
      }
    },
  });
  return out;
}

export interface MergeContext {
  warnings: Warnings;
  budget: { cells: number };
}

interface SheetContext extends MergeContext {
  shared: string[];
  formats: string[];
  date1904: boolean;
  formulas: boolean;
}

export interface RawSheet {
  rows: Map<number, Map<number, Cell>>;
  hiddenRows: Set<number>;
  hiddenCols: Set<number>;
  merges: string[];
  filtered: boolean;
}

async function readSheet(zip: SafeZip, path: string, sheetName: string, ctx: SheetContext): Promise<RawSheet> {
  const sheet: RawSheet = { rows: new Map(), hiddenRows: new Set(), hiddenCols: new Set(), merges: [], filtered: false };
  const { warnings } = ctx;
  let rowN = 0;
  let nextCol = 0;
  let cell: { ref?: string; row: number; col: number; t: string; s: number; v: string; hasV: boolean; f: boolean; fx: string; drop: boolean } | null = null;
  let capture: 'v' | 't' | 'f' | null = null;
  let phonetic = 0;
  let rootSeen = false;

  const finish = (): void => {
    if (!cell || cell.drop) return;
    const c = cell;
    const ref = `${columnLetter(c.col)}${c.row}`;
    const where = `${sheetName}!${ref}`;
    const flags: CellFlag[] = c.f ? ['FORMULA'] : [];
    let out: Cell | null = null;
    if (c.t === 's' || c.t === 'str' || c.t === 'inlineStr') {
      const raw = c.t === 's' ? (ctx.shared[Number(c.v)] ?? '') : c.v;
      const text = clip(raw, warnings, sheetName);
      if (text.trim() !== '') {
        out = { col: c.col, ref, text, rawType: 'string', raw: text };
        if (isMoneyText(text)) flags.push('MONEY_TEXT');
      }
    } else if (c.t === 'b') {
      if (c.hasV) out = { col: c.col, ref, text: truthy(c.v) ? 'TRUE' : 'FALSE', rawType: 'boolean', raw: truthy(c.v) };
    } else if (c.t === 'e') {
      out = { col: c.col, ref, text: clip(c.v, warnings, sheetName), rawType: 'error', raw: c.v };
      flags.push('ERROR');
      warnings.add('CELL_ERROR', sheetName);
    } else if (c.t === 'd') {
      if (c.hasV) {
        const iso = c.v.trim().replace('T', ' ').replace(/Z$/, '');
        out = { col: c.col, ref, text: iso, rawType: 'date', raw: c.v.trim(), iso };
      }
    } else if (c.hasV && c.v.trim() !== '') {
      const num = Number(c.v);
      if (!Number.isFinite(num)) {
        out = { col: c.col, ref, text: '', rawType: 'error', raw: c.v.slice(0, 64) };
        flags.push('ERROR');
        warnings.add('CELL_ERROR', sheetName);
      } else {
        const format = ctx.formats[c.s] ?? 'General';
        const f = formatNumber(num, format, ctx.date1904);
        out = { col: c.col, ref, text: f.text, rawType: f.kind === 'date' ? 'date' : 'number', raw: num };
        if (format !== 'General') out.format = format;
        if (f.iso) out.iso = f.iso;
        if (f.unitHint) out.unitHint = f.unitHint;
        if (f.currency) out.currency = true;
        if (!f.supported) {
          flags.push('UNSUPPORTED_NUMBER_FORMAT');
          warnings.add('UNSUPPORTED_NUMBER_FORMAT', sheetName);
        }
      }
    }
    if (!out && c.f) {
      // Công thức chưa có giá trị lưu sẵn: không tự tính lại (Phần A mục 4.1), chỉ gắn cờ.
      out = { col: c.col, ref, text: '', rawType: 'empty' };
      flags.push('FORMULA_WITHOUT_VALUE');
      warnings.add('FORMULA_WITHOUT_VALUE', sheetName);
    }
    if (!out) return;
    if (flags.length) out.flags = flags;
    if (ctx.formulas && c.fx && c.fx.length <= LIMITS.maxCellTextChars) out.formula = c.fx;
    if (ctx.budget.cells <= 0) {
      warnings.add('CELLS_TRUNCATED', where.split('!')[0]);
      return;
    }
    ctx.budget.cells--;
    let row = sheet.rows.get(c.row);
    if (!row) sheet.rows.set(c.row, (row = new Map()));
    row.set(c.col, out);
  };

  await parseZipXml(zip, path, {
    open: (name, a) => {
      const n = local(name);
      if (!rootSeen) {
        // Tệp được khai là trang tính thì thẻ gốc phải là <worksheet>; XML loại khác là tệp sai, không cố đọc.
        if (n !== 'worksheet') throw new ReadError('FILE_CORRUPT');
        rootSeen = true;
        return;
      }
      if (n === 'row') {
        const r = Number(a.r);
        rowN = Number.isInteger(r) && r > 0 ? r : rowN + 1;
        nextCol = 0;
        if (rowN > LIMITS.maxRowsPerSheet) warnings.add('ROWS_TRUNCATED', sheetName);
        else if (truthy(a.hidden)) sheet.hiddenRows.add(rowN);
      } else if (n === 'c') {
        const pos = parseRef(a.r);
        const col = pos ? pos.col : nextCol;
        nextCol = col + 1;
        const drop = rowN > LIMITS.maxRowsPerSheet || col >= LIMITS.maxColumnsPerSheet || rowN < 1;
        if (col >= LIMITS.maxColumnsPerSheet && rowN <= LIMITS.maxRowsPerSheet) warnings.add('COLUMNS_TRUNCATED', sheetName);
        cell = { row: rowN, col, t: String(a.t ?? 'n'), s: Number(a.s ?? 0), v: '', hasV: false, f: false, fx: '', drop };
      } else if (cell && n === 'v') {
        capture = 'v';
        cell.hasV = true;
      } else if (cell && n === 'f') {
        cell.f = true;
        if (ctx.formulas) capture = 'f';
      }
      else if (cell && n === 'rPh') phonetic++;
      else if (cell && n === 't' && cell.t === 'inlineStr') capture = 't';
      else if (n === 'dimension' && a.ref) {
        // Vùng dữ liệu tự khai vượt trần: không từ chối cả tệp, chỉ đọc phần trong trần và LUÔN gắn cảnh báo cắt bớt,
        // kể cả khi mọi ô thật đều nằm trong trần (C.2.5 điểm 1a, quyết định Q1 của Owner; PR282-R2-DOC-01).
        // Chỉ dùng để cảnh báo; không cấp phát hay lặp theo kích thước khai báo.
        const parts = String(a.ref).split(':');
        const end = parts.length <= 2 ? parseRef(parts[parts.length - 1]) : null;
        if (end && end.row > LIMITS.maxRowsPerSheet) warnings.add('ROWS_TRUNCATED', sheetName);
        if (end && end.col >= LIMITS.maxColumnsPerSheet) warnings.add('COLUMNS_TRUNCATED', sheetName);
      } else if (n === 'mergeCell' && a.ref) sheet.merges.push(String(a.ref));
      else if (n === 'col' && truthy(a.hidden)) {
        const min = Math.max(1, Number(a.min) || 1);
        const max = Math.min(LIMITS.maxColumnsPerSheet, Number(a.max) || min);
        for (let c = min; c <= max; c++) sheet.hiddenCols.add(c - 1);
      } else if (n === 'autoFilter') sheet.filtered = true;
    },
    text: (t) => {
      if (cell && !cell.drop && capture === 'f') {
        if (cell.fx.length <= LIMITS.maxCellTextChars) cell.fx += t;
      } else if (cell && !cell.drop && capture && phonetic === 0 && cell.v.length <= LIMITS.maxCellTextChars) cell.v += t;
    },
    close: (name) => {
      const n = local(name);
      if (n === 'v' || n === 't' || n === 'f') capture = null;
      else if (n === 'rPh') phonetic = Math.max(0, phonetic - 1);
      else if (n === 'c') {
        finish();
        cell = null;
      }
    },
  });
  return sheet;
}

// Trải giá trị của ô góc trên trái ra cả vùng gộp (Phần A mục 4.1).
export function spreadMerges(sheet: RawSheet, sheetName: string, ctx: MergeContext): void {
  const taken = new Set<number>();
  const key = (r: number, c: number): number => r * 1000 + c;
  for (const ref of sheet.merges) {
    const [a, b] = ref.split(':');
    const p = parseRef(a);
    const q = parseRef(b ?? a);
    if (!p || !q || q.row < p.row || q.col < p.col) continue;
    const lastRow = Math.min(q.row, LIMITS.maxRowsPerSheet);
    const lastCol = Math.min(q.col, LIMITS.maxColumnsPerSheet - 1);
    if (lastRow < q.row || lastCol < q.col) ctx.warnings.add('MERGE_CLIPPED', sheetName);
    if (p.row > lastRow || p.col > lastCol) continue;
    let overlap = false;
    for (let r = p.row; r <= lastRow && !overlap; r++) for (let c = p.col; c <= lastCol; c++) if (taken.has(key(r, c))) overlap = true;
    if (overlap) {
      // Hai vùng gộp chồng nhau là tệp sai: giữ vùng khai trước, bỏ vùng sau, gắn cờ.
      ctx.warnings.add('MERGE_OVERLAP', sheetName);
      continue;
    }
    const anchor = sheet.rows.get(p.row)?.get(p.col);
    // Ô gốc nằm ở hàng ẩn / cột ẩn: mọi ô nhận nội dung từ nó đều mang cờ nguồn ẩn, kể cả khi hàng / cột của ô nhận đang hiện
    // (PR282-R1-SEC-01). Bộ đọc không tự bỏ nội dung; cổng kiểm F-4 quyết định, nhưng không thể không biết.
    const fromHidden = sheet.hiddenRows.has(p.row) || sheet.hiddenCols.has(p.col);
    let flagged = 0;
    for (let r = p.row; r <= lastRow; r++) {
      for (let c = p.col; c <= lastCol; c++) {
        taken.add(key(r, c));
        if (!anchor || (r === p.row && c === p.col)) continue;
        if (ctx.budget.cells <= 0) {
          ctx.warnings.add('CELLS_TRUNCATED', sheetName);
          return;
        }
        ctx.budget.cells--;
        let row = sheet.rows.get(r);
        if (!row) sheet.rows.set(r, (row = new Map()));
        const copy: Cell = { ...anchor, col: c, ref: `${columnLetter(c)}${r}`, mergedFrom: anchor.ref };
        if (fromHidden) {
          copy.flags = [...(anchor.flags ?? []), 'MERGED_FROM_HIDDEN'];
          if (flagged++ === 0) ctx.warnings.add('MERGE_FROM_HIDDEN', sheetName);
        }
        row.set(c, copy);
      }
    }
  }
}

// Dựng một khối bảng từ các ô đã đọc của MỘT trang tính (dùng chung cho .xlsx và .xls). Trang tính phải có ít nhất một ô.
export function buildTableBlock(raw: RawSheet, name: string, index: number, hidden: boolean, warnings: Warnings): TableBlock {
  const rowNs = [...raw.rows.keys()].sort((a, b) => a - b);
  let maxCol = 0;
  const rows: Row[] = rowNs.map((n) => {
    const cells = [...(raw.rows.get(n) as Map<number, Cell>).values()].sort((a, b) => a.col - b.col);
    maxCol = Math.max(maxCol, cells[cells.length - 1].col);
    const row: Row = { n, cells };
    if (raw.hiddenRows.has(n)) row.hidden = true;
    return row;
  });
  const hiddenRowCount = rows.filter((r) => r.hidden).length;
  if (hiddenRowCount) warnings.add(raw.filtered ? 'FILTERED_ROWS' : 'HIDDEN_ROWS', name, hiddenRowCount);
  const hiddenCols = new Set([...raw.hiddenCols].filter((c) => c <= maxCol));
  if (hiddenCols.size) warnings.add('HIDDEN_COLUMNS', name, hiddenCols.size);
  const header = detectHeader(rows, maxCol + 1, { letters: true, hiddenColumns: hiddenCols });
  const block: TableBlock = {
    id: `s${index + 1}`,
    type: 'table',
    source: { sheet: name, range: `A${rowNs[0]}:${columnLetter(maxCol)}${rowNs[rowNs.length - 1]}` },
    columnCount: maxCol + 1,
    headerRows: header.headerRows,
    columns: header.columns,
    rows,
  };
  if (hidden) block.hidden = true;
  return block;
}

export async function readXlsx(zip: SafeZip, opts: { formulas?: boolean } = {}): Promise<ExtractBody> {
  const warnings = new Warnings();
  if (zip.names.some((n) => n.toLowerCase().endsWith('vbaproject.bin'))) warnings.add('HAS_MACRO');
  if (zip.names.some((n) => n.startsWith('xl/externalLinks/'))) warnings.add('HAS_EXTERNAL_LINKS');

  const { sheets, date1904 } = await readWorkbook(zip);
  const targets = await readSheetTargets(zip);
  const formats = await readStyles(zip);
  const shared = await readSharedStrings(zip);
  if (date1904) warnings.add('DATE_SYSTEM_1904');
  const ctx: SheetContext = { shared, formats, date1904, warnings, budget: { cells: LIMITS.maxCellsPerFile }, formulas: opts.formulas === true };

  const blocks: TableBlock[] = [];
  const listed: NonNullable<Extract['sheets']> = [];
  // Thứ tự theo sổ làm việc, không theo tên tệp con.
  for (let i = 0; i < sheets.length; i++) {
    const decl = sheets[i];
    const hidden = decl.state === 'hidden' || decl.state === 'veryHidden';
    const path = targets.paths.get(decl.rid);
    if (i >= LIMITS.maxSheets) {
      warnings.add('SHEETS_TRUNCATED');
      listed.push({ name: decl.name, hidden, read: false });
      continue;
    }
    if (!path || !zip.has(path)) {
      if (targets.rejected.has(decl.rid)) warnings.add('SHEET_TARGET_REJECTED', decl.name);
      listed.push({ name: decl.name, hidden, read: false });
      continue;
    }
    listed.push({ name: decl.name, hidden, read: true });
    if (hidden) warnings.add(decl.state === 'veryHidden' ? 'VERY_HIDDEN_SHEET' : 'HIDDEN_SHEET', decl.name);
    const raw = await readSheet(zip, path, decl.name, ctx);
    spreadMerges(raw, decl.name, ctx);
    if (raw.rows.size === 0) continue;

    blocks.push(buildTableBlock(raw, decl.name, i, hidden, warnings));
  }
  return { version: EXTRACT_VERSION, kind: 'xlsx', sheetCount: sheets.length, sheets: listed, warnings: warnings.list(), blocks };
}
