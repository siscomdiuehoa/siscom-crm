import { isMoneyText } from '../classify';
import { LIMITS } from '../limits';
import { EXTRACT_VERSION, ReadError } from '../types';
import type { Cell, CellFlag, Extract, TableBlock } from '../types';
import { builtinFormat, formatNumber } from '../xlsx/number-format';
import { Warnings, buildTableBlock, clip, columnLetter, spreadMerges } from '../xlsx/xlsx-reader';
import type { ExtractBody, RawSheet } from '../xlsx/xlsx-reader';
import { openCfb } from './cfb';

// Bộ đọc Excel đời cũ (.xls, định dạng BIFF8 trong gói OLE), tự viết, không dùng thư viện ngoài.
// Chỉ đọc giá trị đã lưu của ô (không tính lại công thức, không chạy macro, không mở liên kết ngoài).
// Đầu ra cùng khuôn với bộ đọc .xlsx; phần dựng bảng, vùng gộp và định dạng số dùng chung mã với .xlsx.

const R = {
  BOF: 0x0809,
  EOF: 0x000a,
  FILEPASS: 0x002f,
  DATEMODE: 0x0022,
  FORMAT: 0x041e,
  XF: 0x00e0,
  BOUNDSHEET: 0x0085,
  SST: 0x00fc,
  CONTINUE: 0x003c,
  LABELSST: 0x00fd,
  LABEL: 0x0204,
  NUMBER: 0x0203,
  RK: 0x027e,
  MULRK: 0x00bd,
  FORMULA: 0x0006,
  STRING: 0x0207,
  BOOLERR: 0x0205,
  ROW: 0x0208,
  COLINFO: 0x007d,
  MERGEDCELLS: 0x00e5,
  FILTERMODE: 0x009b,
  AUTOFILTERINFO: 0x009d,
} as const;

// Các bản ghi mở đầu của BIFF2 / 3 / 4: tệp quá cũ, không hỗ trợ.
const OLD_BOF = new Set([0x0009, 0x0209, 0x0409]);
const BIFF8 = 0x0600;

const ERRORS: Record<number, string> = { 0x00: '#NULL!', 0x07: '#DIV/0!', 0x0f: '#VALUE!', 0x17: '#REF!', 0x1d: '#NAME?', 0x24: '#NUM!', 0x2a: '#N/A' };

const corrupt = (): never => {
  throw new ReadError('FILE_CORRUPT');
};

interface Rec {
  id: number;
  data: Buffer;
  next: number;
}

function recordAt(stream: Buffer, pos: number): Rec {
  if (pos < 0 || pos + 4 > stream.length) corrupt();
  const len = stream.readUInt16LE(pos + 2);
  if (pos + 4 + len > stream.length) corrupt();
  return { id: stream.readUInt16LE(pos), data: stream.subarray(pos + 4, pos + 4 + len), next: pos + 4 + len };
}

// Chuỗi trong một bản ghi thường (không vắt qua CONTINUE). lenBytes = số byte của trường độ dài.
function readString(data: Buffer, off: number, lenBytes: 1 | 2): string {
  if (off + lenBytes + 1 > data.length) corrupt();
  const cch = lenBytes === 1 ? data[off] : data.readUInt16LE(off);
  const flags = data[off + lenBytes];
  let p = off + lenBytes + 1;
  if (flags & 0x08) p += 2;
  if (flags & 0x04) p += 4;
  const bytes = flags & 0x01 ? cch * 2 : cch;
  if (p + bytes > data.length) corrupt();
  const keep = Math.min(cch, LIMITS.maxCellTextChars + 1);
  return flags & 0x01 ? data.subarray(p, p + keep * 2).toString('utf16le') : data.subarray(p, p + keep).toString('latin1');
}

// Bảng chuỗi dùng chung: dữ liệu nối qua SST + nhiều CONTINUE. Khi phần ký tự của một chuỗi vắt sang bản ghi kế,
// bản ghi kế mở đầu bằng MỘT byte cờ (chuỗi có thể đổi giữa 1 byte / 2 byte mỗi ký tự); các phần khác nối liền không có cờ.
class Chunks {
  private i = 0;
  private o = 0;
  constructor(private readonly chunks: Buffer[]) {}

  private settle(): boolean {
    while (this.i < this.chunks.length && this.o >= this.chunks[this.i].length) {
      this.i++;
      this.o = 0;
    }
    return this.i < this.chunks.length;
  }
  get done(): boolean {
    return !this.settle();
  }
  private byte(): number {
    if (!this.settle()) corrupt();
    return this.chunks[this.i][this.o++];
  }
  u8(): number {
    return this.byte();
  }
  u16(): number {
    return this.byte() | (this.byte() << 8);
  }
  u32(): number {
    return (this.u16() | (this.u16() << 16)) >>> 0;
  }
  skip(n: number): void {
    let left = n;
    while (left > 0) {
      if (!this.settle()) corrupt();
      const take = Math.min(left, this.chunks[this.i].length - this.o);
      this.o += take;
      left -= take;
    }
  }
  chars(cch: number, wideFirst: boolean, keep: number): string {
    let wide = wideFirst;
    let left = cch;
    let out = '';
    while (left > 0) {
      if (this.i >= this.chunks.length) corrupt();
      if (this.o >= this.chunks[this.i].length) {
        this.i++;
        this.o = 0;
        if (this.i >= this.chunks.length) corrupt();
        wide = (this.byte() & 0x01) === 1;
        continue;
      }
      const chunk = this.chunks[this.i];
      const unit = wide ? 2 : 1;
      const avail = Math.floor((chunk.length - this.o) / unit);
      if (avail === 0) corrupt();
      const take = Math.min(avail, left);
      if (out.length < keep) {
        const n = Math.min(take, keep - out.length);
        out += wide ? chunk.subarray(this.o, this.o + n * 2).toString('utf16le') : chunk.subarray(this.o, this.o + n).toString('latin1');
      }
      this.o += take * unit;
      left -= take;
    }
    return out;
  }
}

function readSst(chunks: Buffer[]): string[] {
  const c = new Chunks(chunks);
  c.u32();
  const unique = c.u32();
  if (unique > LIMITS.maxSharedStrings) throw new ReadError('CONTENT_TOO_LARGE');
  const out: string[] = [];
  for (let n = 0; n < unique && !c.done; n++) {
    const cch = c.u16();
    const flags = c.u8();
    const runs = flags & 0x08 ? c.u16() : 0;
    const ext = flags & 0x04 ? c.u32() : 0;
    out.push(c.chars(cch, (flags & 0x01) === 1, LIMITS.maxCellTextChars + 1));
    c.skip(runs * 4);
    c.skip(ext);
  }
  return out;
}

function rkValue(rk: number): number {
  let v: number;
  if (rk & 0x02) v = rk >> 2;
  else {
    const b = Buffer.alloc(8);
    b.writeUInt32LE((rk & 0xfffffffc) >>> 0, 4);
    v = b.readDoubleLE(0);
  }
  return rk & 0x01 ? v / 100 : v;
}

interface SheetDecl {
  name: string;
  pos: number;
  state: number;
}

interface Globals {
  sheets: SheetDecl[];
  shared: string[];
  formats: string[];
  date1904: boolean;
}

function readGlobals(stream: Buffer): Globals {
  let rec = recordAt(stream, 0);
  if (OLD_BOF.has(rec.id)) throw new ReadError('UNSUPPORTED_TYPE');
  if (rec.id !== R.BOF || rec.data.length < 4) corrupt();
  if (rec.data.readUInt16LE(0) !== BIFF8) throw new ReadError('UNSUPPORTED_TYPE');
  const sheets: SheetDecl[] = [];
  const custom = new Map<number, string>();
  const xfIds: number[] = [];
  let shared: string[] = [];
  let date1904 = false;
  for (;;) {
    rec = recordAt(stream, rec.next);
    const d = rec.data;
    if (rec.id === R.EOF) break;
    if (rec.id === R.FILEPASS) throw new ReadError('PASSWORD_PROTECTED');
    if (rec.id === R.DATEMODE && d.length >= 2) date1904 = d.readUInt16LE(0) === 1;
    else if (rec.id === R.FORMAT && d.length >= 5) custom.set(d.readUInt16LE(0), readString(d, 2, 2));
    else if (rec.id === R.XF && d.length >= 4) xfIds.push(d.readUInt16LE(2));
    else if (rec.id === R.BOUNDSHEET && d.length >= 8) {
      // Chỉ lấy trang tính thường (kiểu 0); trang biểu đồ, trang macro không có ô dữ liệu.
      if (d[5] === 0) sheets.push({ pos: d.readUInt32LE(0), state: d[4] & 0x03, name: readString(d, 6, 1) });
    } else if (rec.id === R.SST) {
      const chunks = [d];
      for (let n = recordAt(stream, rec.next); n.id === R.CONTINUE; n = recordAt(stream, n.next)) {
        chunks.push(n.data);
        rec = n;
      }
      shared = readSst(chunks);
    }
  }
  return { sheets, shared, date1904, formats: xfIds.map((id) => custom.get(id) ?? builtinFormat(id) ?? 'General') };
}

interface SheetContext {
  shared: string[];
  formats: string[];
  date1904: boolean;
  warnings: Warnings;
  budget: { cells: number };
}

function readSheet(stream: Buffer, decl: SheetDecl, ctx: SheetContext): RawSheet {
  const sheet: RawSheet = { rows: new Map(), hiddenRows: new Set(), hiddenCols: new Set(), merges: [], filtered: false };
  const { warnings } = ctx;
  const name = decl.name;

  const put = (row0: number, col: number, out: Cell | null, flags: CellFlag[]): void => {
    const rowN = row0 + 1;
    if (rowN > LIMITS.maxRowsPerSheet) {
      warnings.add('ROWS_TRUNCATED', name);
      return;
    }
    if (col >= LIMITS.maxColumnsPerSheet) {
      warnings.add('COLUMNS_TRUNCATED', name);
      return;
    }
    if (!out) return;
    out.col = col;
    out.ref = `${columnLetter(col)}${rowN}`;
    if (flags.length) out.flags = flags;
    if (ctx.budget.cells <= 0) {
      warnings.add('CELLS_TRUNCATED', name);
      return;
    }
    ctx.budget.cells--;
    let row = sheet.rows.get(rowN);
    if (!row) sheet.rows.set(rowN, (row = new Map()));
    row.set(col, out);
  };

  const text = (raw: string, flags: CellFlag[]): Cell | null => {
    const t = clip(raw, warnings, name);
    if (t.trim() === '') return null;
    if (isMoneyText(t)) flags.push('MONEY_TEXT');
    return { col: 0, text: t, rawType: 'string', raw: t };
  };
  const number = (num: number, xf: number, flags: CellFlag[]): Cell => {
    if (!Number.isFinite(num)) {
      flags.push('ERROR');
      warnings.add('CELL_ERROR', name);
      return { col: 0, text: '', rawType: 'error', raw: String(num) };
    }
    const format = ctx.formats[xf] ?? 'General';
    const f = formatNumber(num, format, ctx.date1904);
    const out: Cell = { col: 0, text: f.text, rawType: f.kind === 'date' ? 'date' : 'number', raw: num };
    if (format !== 'General') out.format = format;
    if (f.iso) out.iso = f.iso;
    if (f.unitHint) out.unitHint = f.unitHint;
    if (f.currency) out.currency = true;
    if (!f.supported) {
      flags.push('UNSUPPORTED_NUMBER_FORMAT');
      warnings.add('UNSUPPORTED_NUMBER_FORMAT', name);
    }
    return out;
  };
  const bool = (v: boolean): Cell => ({ col: 0, text: v ? 'TRUE' : 'FALSE', rawType: 'boolean', raw: v });
  const error = (code: number, flags: CellFlag[]): Cell => {
    const t = ERRORS[code] ?? '#ERR';
    flags.push('ERROR');
    warnings.add('CELL_ERROR', name);
    return { col: 0, text: t, rawType: 'error', raw: t };
  };
  const noValue = (flags: CellFlag[]): Cell => {
    // Công thức chưa có giá trị lưu sẵn: không tự tính lại, chỉ gắn cờ.
    flags.push('FORMULA_WITHOUT_VALUE');
    warnings.add('FORMULA_WITHOUT_VALUE', name);
    return { col: 0, text: '', rawType: 'empty' };
  };

  // Công thức cho kết quả chữ: giá trị nằm ở bản ghi STRING ngay sau.
  let pending: { row: number; col: number } | null = null;
  const settlePending = (): void => {
    if (!pending) return;
    const flags: CellFlag[] = ['FORMULA'];
    put(pending.row, pending.col, noValue(flags), flags);
    pending = null;
  };

  let rec = recordAt(stream, decl.pos);
  if (rec.id !== R.BOF) corrupt();
  // Trang tính có thể lồng các đoạn con (biểu đồ nhúng) cũng mở bằng BOF và đóng bằng EOF: chỉ đọc bản ghi ở mức ngoài cùng.
  let depth = 1;
  while (depth > 0) {
    rec = recordAt(stream, rec.next);
    const d = rec.data;
    if (rec.id === R.BOF) {
      depth++;
      continue;
    }
    if (rec.id === R.EOF) {
      depth--;
      continue;
    }
    if (depth !== 1) continue;
    if (rec.id === R.STRING) {
      if (pending) {
        const flags: CellFlag[] = ['FORMULA'];
        const cell = text(readString(d, 0, 2), flags);
        put(pending.row, pending.col, cell ?? noValue(flags), flags);
        pending = null;
      }
      continue;
    }
    if (rec.id === R.CONTINUE) continue;
    settlePending();
    const row = d.length >= 2 ? d.readUInt16LE(0) : 0;
    const col = d.length >= 4 ? d.readUInt16LE(2) : 0;
    const xf = d.length >= 6 ? d.readUInt16LE(4) : 0;
    const flags: CellFlag[] = [];
    switch (rec.id) {
      case R.LABELSST:
        if (d.length < 10) corrupt();
        put(row, col, text(ctx.shared[d.readUInt32LE(6)] ?? '', flags), flags);
        break;
      case R.LABEL:
        put(row, col, text(readString(d, 6, 2), flags), flags);
        break;
      case R.NUMBER:
        if (d.length < 14) corrupt();
        put(row, col, number(d.readDoubleLE(6), xf, flags), flags);
        break;
      case R.RK:
        if (d.length < 10) corrupt();
        put(row, col, number(rkValue(d.readUInt32LE(6)), xf, flags), flags);
        break;
      case R.MULRK: {
        if (d.length < 6) corrupt();
        const count = Math.floor((d.length - 6) / 6);
        for (let k = 0; k < count; k++) {
          const f: CellFlag[] = [];
          put(row, col + k, number(rkValue(d.readUInt32LE(4 + k * 6 + 2)), d.readUInt16LE(4 + k * 6), f), f);
        }
        break;
      }
      case R.BOOLERR:
        if (d.length < 8) corrupt();
        put(row, col, d[7] ? error(d[6], flags) : bool(d[6] !== 0), flags);
        break;
      case R.FORMULA: {
        if (d.length < 14) corrupt();
        flags.push('FORMULA');
        if (d.readUInt16LE(12) !== 0xffff) put(row, col, number(d.readDoubleLE(6), xf, flags), flags);
        else if (d[6] === 0) pending = { row, col };
        else if (d[6] === 1) put(row, col, bool(d[8] !== 0), flags);
        else if (d[6] === 2) put(row, col, error(d[8], flags), flags);
        else put(row, col, noValue(flags), flags);
        break;
      }
      case R.ROW:
        if (d.length >= 14 && d.readUInt16LE(12) & 0x0020 && row + 1 <= LIMITS.maxRowsPerSheet) sheet.hiddenRows.add(row + 1);
        break;
      case R.COLINFO:
        if (d.length >= 10 && d.readUInt16LE(8) & 0x0001) {
          const last = Math.min(d.readUInt16LE(2), LIMITS.maxColumnsPerSheet - 1);
          for (let c = d.readUInt16LE(0); c <= last; c++) sheet.hiddenCols.add(c);
        }
        break;
      case R.MERGEDCELLS: {
        const count = d.length >= 2 ? Math.min(d.readUInt16LE(0), Math.floor((d.length - 2) / 8)) : 0;
        for (let k = 0; k < count; k++) {
          const o = 2 + k * 8;
          const [r1, r2, c1, c2] = [d.readUInt16LE(o), d.readUInt16LE(o + 2), d.readUInt16LE(o + 4), d.readUInt16LE(o + 6)];
          sheet.merges.push(`${columnLetter(c1)}${r1 + 1}:${columnLetter(c2)}${r2 + 1}`);
        }
        break;
      }
      case R.FILTERMODE:
      case R.AUTOFILTERINFO:
        sheet.filtered = true;
        break;
      default:
        break;
    }
  }
  settlePending();
  return sheet;
}

const STREAM_NAMES = new Set(['workbook', 'book']);
const MACRO_NAMES = new Set(['_vba_project_cur', '_vba_project', 'vba']);

export function readXls(buf: Buffer): ExtractBody {
  const cfb = openCfb(buf);
  const entry = cfb.entries.find((e) => e.type === 2 && STREAM_NAMES.has(e.name.toLowerCase()));
  // Gói OLE không có sổ làm việc: Word .doc, PowerPoint .ppt, .msg... — không phải Excel.
  if (!entry) throw new ReadError('UNSUPPORTED_TYPE');
  const stream = cfb.read(entry);
  const warnings = new Warnings();
  if (cfb.entries.some((e) => MACRO_NAMES.has(e.name.toLowerCase()))) warnings.add('HAS_MACRO');

  const g = readGlobals(stream);
  if (g.date1904) warnings.add('DATE_SYSTEM_1904');
  const ctx: SheetContext = { shared: g.shared, formats: g.formats, date1904: g.date1904, warnings, budget: { cells: LIMITS.maxCellsPerFile } };

  const blocks: TableBlock[] = [];
  const listed: NonNullable<Extract['sheets']> = [];
  for (let i = 0; i < g.sheets.length; i++) {
    const decl = g.sheets[i];
    const hidden = decl.state !== 0;
    if (i >= LIMITS.maxSheets) {
      warnings.add('SHEETS_TRUNCATED');
      listed.push({ name: decl.name, hidden, read: false });
      continue;
    }
    listed.push({ name: decl.name, hidden, read: true });
    if (hidden) warnings.add(decl.state === 2 ? 'VERY_HIDDEN_SHEET' : 'HIDDEN_SHEET', decl.name);
    const raw = readSheet(stream, decl, ctx);
    spreadMerges(raw, decl.name, ctx);
    if (raw.rows.size === 0) continue;
    blocks.push(buildTableBlock(raw, decl.name, i, hidden, warnings));
  }
  return { version: EXTRACT_VERSION, kind: 'xls', sheetCount: g.sheets.length, sheets: listed, warnings: warnings.list(), blocks };
}
