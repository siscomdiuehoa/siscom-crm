// Dựng tệp Excel đời cũ (.xls = BIFF8 trong gói OLE/CFB) ngay trong bài kiểm. Chỉ đủ dùng cho bài kiểm của bộ đọc;
// không phải bộ ghi .xls đầy đủ. Mọi dữ liệu là dữ liệu giả.

export type XlsCell =
  | { r: number; c: number; kind: 's'; v: string; xf?: number }
  | { r: number; c: number; kind: 'n'; v: number; xf?: number }
  | { r: number; c: number; kind: 'rk'; v: number; xf?: number; div100?: boolean }
  | { r: number; c: number; kind: 'mulrk'; vals: number[]; xf?: number }
  | { r: number; c: number; kind: 'b'; v: boolean; xf?: number }
  | { r: number; c: number; kind: 'e'; v: number; xf?: number }
  | { r: number; c: number; kind: 'label'; v: string; xf?: number }
  // Công thức: fn = kết quả số, fs = kết quả chữ (kèm bản ghi STRING), fb = đúng/sai, fe = lỗi, f0 = chữ rỗng.
  | { r: number; c: number; kind: 'fn'; v: number; xf?: number }
  | { r: number; c: number; kind: 'fs'; v: string; xf?: number }
  | { r: number; c: number; kind: 'fb'; v: boolean; xf?: number }
  | { r: number; c: number; kind: 'fe'; v: number; xf?: number }
  | { r: number; c: number; kind: 'f0'; xf?: number };

export interface XlsSheet {
  name: string;
  // 0 hiện, 1 ẩn, 2 ẩn sâu.
  hidden?: 0 | 1 | 2;
  cells: XlsCell[];
  // [hàng đầu, hàng cuối, cột đầu, cột cuối], tính từ 0.
  merges?: [number, number, number, number][];
  hiddenRows?: number[];
  hiddenCols?: number[];
  filtered?: boolean;
}

export interface XlsSpec {
  sheets: XlsSheet[];
  // Mã định dạng tự khai, đánh số từ 164.
  formats?: string[];
  // Mã định dạng của từng XF (chỉ số XF = vị trí trong mảng). Mặc định [0].
  xfs?: number[];
  date1904?: boolean;
  // Trần dữ liệu của một bản ghi SST / CONTINUE (mặc định 8224): đặt nhỏ để ép chuỗi vắt qua nhiều bản ghi.
  sstMax?: number;
  // Luồng Workbook nhỏ hơn 4096 byte nằm trong "luồng mini" của gói OLE.
  mini?: boolean;
  password?: boolean;
  // Phiên bản BIFF ghi trong BOF (mặc định 0x0600 = BIFF8).
  biffVersion?: number;
  macro?: boolean;
  // Tên luồng chứa sổ làm việc (mặc định "Workbook").
  streamName?: string;
}

const u8 = (n: number): Buffer => Buffer.from([n & 0xff]);
const u16 = (n: number): Buffer => {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(n & 0xffff);
  return b;
};
const u32 = (n: number): Buffer => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n >>> 0);
  return b;
};
const f64 = (n: number): Buffer => {
  const b = Buffer.alloc(8);
  b.writeDoubleLE(n);
  return b;
};
const rec = (id: number, data: Buffer = Buffer.alloc(0)): Buffer => Buffer.concat([u16(id), u16(data.length), data]);
const wide = (s: string): boolean => s.split('').some((ch) => ch.charCodeAt(0) > 0xff);
const chars = (s: string, w: boolean): Buffer => (w ? Buffer.from(s, 'utf16le') : Buffer.from(s, 'latin1'));
// Chuỗi có độ dài 2 byte + cờ.
const ustr = (s: string): Buffer => Buffer.concat([u16(s.length), u8(wide(s) ? 1 : 0), chars(s, wide(s))]);
// Chuỗi ngắn có độ dài 1 byte + cờ (tên trang tính).
const sstr = (s: string): Buffer => Buffer.concat([u8(s.length), u8(wide(s) ? 1 : 0), chars(s, wide(s))]);

const rkOf = (v: number, div100 = false): number => ((Math.round(div100 ? v * 100 : v) << 2) | 2 | (div100 ? 1 : 0)) >>> 0;

// Bảng chuỗi dùng chung, tự cắt thành SST + CONTINUE. Cắt giữa phần ký tự thì bản ghi CONTINUE mở đầu bằng một byte cờ.
function sstRecords(strings: string[], max: number): Buffer {
  const out: Buffer[] = [];
  let cur: Buffer[] = [u32(strings.length), u32(strings.length)];
  let size = 8;
  let id = 0x00fc;
  const flush = (): void => {
    out.push(rec(id, Buffer.concat(cur)));
    id = 0x003c;
    cur = [];
    size = 0;
  };
  for (const s of strings) {
    const w = wide(s);
    const unit = w ? 2 : 1;
    // Phần đầu chuỗi (độ dài + cờ) không được vắt qua hai bản ghi.
    if (size + 3 > max) flush();
    cur.push(u16(s.length), u8(w ? 1 : 0));
    size += 3;
    let done = 0;
    while (done < s.length) {
      let room = Math.floor((max - size) / unit);
      if (room <= 0) {
        flush();
        cur.push(u8(w ? 1 : 0));
        size = 1;
        room = Math.floor((max - size) / unit);
      }
      const take = Math.min(room, s.length - done);
      cur.push(chars(s.slice(done, done + take), w));
      size += take * unit;
      done += take;
    }
  }
  flush();
  return Buffer.concat(out);
}

function sheetStream(sheet: XlsSheet, sstIndex: (s: string) => number, version: number): Buffer {
  const out: Buffer[] = [rec(0x0809, Buffer.concat([u16(version), u16(0x0010), u16(0), u16(0), u32(0), u32(0)]))];
  for (const c of sheet.hiddenCols ?? []) out.push(rec(0x007d, Buffer.concat([u16(c), u16(c), u16(0), u16(0), u16(1), u16(0)])));
  if (sheet.filtered) out.push(rec(0x009d, u16(1)));
  for (const r of sheet.hiddenRows ?? []) {
    out.push(rec(0x0208, Buffer.concat([u16(r), u16(0), u16(1), u16(0xff), u16(0), u16(0), u16(0x0020), u16(0)])));
  }
  for (const c of sheet.cells) {
    const head = Buffer.concat([u16(c.r), u16(c.c), u16(c.xf ?? 0)]);
    const formula = (result: Buffer): Buffer => rec(0x0006, Buffer.concat([head, result, u16(0), u32(0), u16(0)]));
    const special = (type: number, value: number): Buffer => Buffer.from([type, 0, value, 0, 0, 0, 0xff, 0xff]);
    if (c.kind === 's') out.push(rec(0x00fd, Buffer.concat([head, u32(sstIndex(c.v))])));
    else if (c.kind === 'label') out.push(rec(0x0204, Buffer.concat([head, ustr(c.v)])));
    else if (c.kind === 'n') out.push(rec(0x0203, Buffer.concat([head, f64(c.v)])));
    else if (c.kind === 'rk') out.push(rec(0x027e, Buffer.concat([head, u32(rkOf(c.v, c.div100))])));
    else if (c.kind === 'mulrk') {
      const body = c.vals.map((v) => Buffer.concat([u16(c.xf ?? 0), u32(rkOf(v))]));
      out.push(rec(0x00bd, Buffer.concat([u16(c.r), u16(c.c), ...body, u16(c.c + c.vals.length - 1)])));
    } else if (c.kind === 'b') out.push(rec(0x0205, Buffer.concat([head, u8(c.v ? 1 : 0), u8(0)])));
    else if (c.kind === 'e') out.push(rec(0x0205, Buffer.concat([head, u8(c.v), u8(1)])));
    else if (c.kind === 'fn') out.push(formula(f64(c.v)));
    else if (c.kind === 'fs') out.push(formula(special(0, 0)), rec(0x0207, ustr(c.v)));
    else if (c.kind === 'fb') out.push(formula(special(1, c.v ? 1 : 0)));
    else if (c.kind === 'fe') out.push(formula(special(2, c.v)));
    else out.push(formula(special(3, 0)));
  }
  if (sheet.merges?.length) {
    out.push(rec(0x00e5, Buffer.concat([u16(sheet.merges.length), ...sheet.merges.map(([r1, r2, c1, c2]) => Buffer.concat([u16(r1), u16(r2), u16(c1), u16(c2)]))])));
  }
  out.push(rec(0x000a));
  return Buffer.concat(out);
}

export function makeWorkbookStream(spec: XlsSpec): Buffer {
  const version = spec.biffVersion ?? 0x0600;
  const strings: string[] = [];
  const index = new Map<string, number>();
  const sstIndex = (s: string): number => {
    let i = index.get(s);
    if (i === undefined) {
      i = strings.length;
      strings.push(s);
      index.set(s, i);
    }
    return i;
  };
  const sheets = spec.sheets.map((s) => sheetStream(s, sstIndex, version));
  const globalsHead: Buffer[] = [rec(0x0809, Buffer.concat([u16(version), u16(0x0005), u16(0), u16(0), u32(0), u32(0)]))];
  if (spec.password) globalsHead.push(rec(0x002f, Buffer.alloc(6)));
  globalsHead.push(rec(0x0022, u16(spec.date1904 ? 1 : 0)));
  (spec.formats ?? []).forEach((f, i) => globalsHead.push(rec(0x041e, Buffer.concat([u16(164 + i), ustr(f)]))));
  for (const fmt of spec.xfs ?? [0]) globalsHead.push(rec(0x00e0, Buffer.concat([u16(0), u16(fmt), Buffer.alloc(16)])));
  const head = Buffer.concat(globalsHead);
  const sst = strings.length ? sstRecords(strings, spec.sstMax ?? 8224) : Buffer.alloc(0);
  const eof = rec(0x000a);
  const boundLen = spec.sheets.reduce((n, s) => n + 4 + 6 + sstr(s.name).length, 0);
  let pos = head.length + boundLen + sst.length + eof.length;
  const bounds = spec.sheets.map((s, i) => {
    const b = rec(0x0085, Buffer.concat([u32(pos), u8(s.hidden ?? 0), u8(0), sstr(s.name)]));
    pos += sheets[i].length;
    return b;
  });
  return Buffer.concat([head, ...bounds, sst, eof, ...sheets]);
}

const SECTOR = 512;
const END = 0xfffffffe;
const FREE = 0xffffffff;
const FATSECT = 0xfffffffd;

function dirEntry(name: string, type: number, start: number, size: number, child = FREE): Buffer {
  const e = Buffer.alloc(128);
  const n = Buffer.from(name, 'utf16le');
  n.copy(e, 0);
  e.writeUInt16LE(name === '' ? 0 : n.length + 2, 64);
  e[66] = type;
  e[67] = 1;
  e.writeUInt32LE(FREE, 68);
  e.writeUInt32LE(FREE, 72);
  e.writeUInt32LE(child, 76);
  e.writeUInt32LE(start >>> 0, 116);
  e.writeUInt32LE(size >>> 0, 120);
  return e;
}

const pad = (b: Buffer, unit: number): Buffer => (b.length % unit === 0 ? b : Buffer.concat([b, Buffer.alloc(unit - (b.length % unit))]));

// Gói OLE/CFB bản 3 (cung 512 byte) chứa đúng một luồng. Luồng >= 4096 byte nằm trong cung thường; nhỏ hơn và mini=true thì nằm trong luồng mini.
export function wrapCfb(stream: Buffer, opts: { mini?: boolean; macro?: boolean; streamName?: string } = {}): Buffer {
  const name = opts.streamName ?? 'Workbook';
  const useMini = opts.mini === true && stream.length < 4096;
  const body = useMini ? stream : stream.length < 4096 ? Buffer.concat([stream, Buffer.alloc(4096 - stream.length)]) : stream;
  const size = body.length;

  // Bố cục cung: [dữ liệu lớn hoặc vật chứa luồng mini] [bảng mini FAT] [thư mục] [FAT...]
  const miniSectors = useMini ? Math.ceil(size / 64) : 0;
  const container = useMini ? pad(Buffer.concat([body, Buffer.alloc(miniSectors * 64 - size)]), SECTOR) : pad(body, SECTOR);
  const dataSectors = container.length / SECTOR;
  const miniFatSectors = useMini ? 1 : 0;
  const dirSector = dataSectors + miniFatSectors;
  let fatSectors = 1;
  while (fatSectors * 128 < dirSector + 1 + fatSectors) fatSectors++;
  const total = dirSector + 1 + fatSectors;

  const fat = Buffer.alloc(fatSectors * SECTOR, 0xff);
  for (let i = 0; i < dataSectors; i++) fat.writeUInt32LE(i === dataSectors - 1 ? END : i + 1, i * 4);
  if (useMini) fat.writeUInt32LE(END, dataSectors * 4);
  fat.writeUInt32LE(END, dirSector * 4);
  for (let i = 0; i < fatSectors; i++) fat.writeUInt32LE(FATSECT, (dirSector + 1 + i) * 4);

  const miniFat = Buffer.alloc(miniFatSectors * SECTOR, 0xff);
  for (let i = 0; i < miniSectors; i++) miniFat.writeUInt32LE(i === miniSectors - 1 ? END : i + 1, i * 4);

  const entries = [
    dirEntry('Root Entry', 5, useMini ? 0 : END, useMini ? miniSectors * 64 : 0, 1),
    dirEntry(name, 2, 0, size),
    opts.macro ? dirEntry('_VBA_PROJECT_CUR', 1, 0, 0) : dirEntry('', 0, 0, 0),
    dirEntry('', 0, 0, 0),
  ];
  const dir = Buffer.concat(entries);

  const header = Buffer.alloc(SECTOR);
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(header, 0);
  header.writeUInt16LE(0x003e, 24);
  header.writeUInt16LE(3, 26);
  header.writeUInt16LE(0xfffe, 28);
  header.writeUInt16LE(9, 30);
  header.writeUInt16LE(6, 32);
  header.writeUInt32LE(0, 40);
  header.writeUInt32LE(fatSectors, 44);
  header.writeUInt32LE(dirSector, 48);
  header.writeUInt32LE(0, 52);
  header.writeUInt32LE(4096, 56);
  header.writeUInt32LE(useMini ? dataSectors : END, 60);
  header.writeUInt32LE(miniFatSectors, 64);
  header.writeUInt32LE(END, 68);
  header.writeUInt32LE(0, 72);
  for (let i = 0; i < 109; i++) header.writeUInt32LE(i < fatSectors ? dirSector + 1 + i : FREE, 76 + i * 4);

  const file = Buffer.concat([header, container, miniFat, dir, fat]);
  if (file.length !== (total + 1) * SECTOR) throw new Error('xls-writer: bố cục cung sai');
  return file;
}

export function makeXls(spec: XlsSpec): Buffer {
  return wrapCfb(makeWorkbookStream(spec), { mini: spec.mini, macro: spec.macro, streamName: spec.streamName });
}
