import { ReadError } from '../types';

// Đọc gói OLE / CFB (vỏ của tệp Office đời cũ) chỉ ở mức cần cho bộ đọc .xls: liệt kê mục thư mục và lấy nội dung một luồng.
// Mọi con trỏ trong tệp đều bị coi là không đáng tin: kiểm biên, đếm bước, phát hiện vòng lặp; sai là báo tệp hỏng.

const END_OF_CHAIN = 0xfffffffe;
const MAX_DIR_ENTRIES = 4096;

export interface CfbEntry {
  name: string;
  // 1 = thư mục con, 2 = luồng, 5 = gốc.
  type: number;
  start: number;
  size: number;
}

export interface Cfb {
  entries: CfbEntry[];
  read(entry: CfbEntry): Buffer;
}

const corrupt = (): never => {
  throw new ReadError('FILE_CORRUPT');
};

export function openCfb(buf: Buffer): Cfb {
  if (buf.length < 512) corrupt();
  const sectorShift = buf.readUInt16LE(30);
  const miniShift = buf.readUInt16LE(32);
  if ((sectorShift !== 9 && sectorShift !== 12) || miniShift !== 6) corrupt();
  const ss = 1 << sectorShift;
  const maxSectors = Math.ceil(buf.length / ss);
  const perSector = ss / 4;

  const sector = (id: number): Buffer => {
    const off = (id + 1) * ss;
    if (!Number.isInteger(id) || id < 0 || off + ss > buf.length) corrupt();
    return buf.subarray(off, off + ss);
  };

  // Danh sách cung chứa bảng FAT: 109 mục trong phần đầu tệp, phần còn lại nối qua các cung DIFAT.
  const fatSectorIds: number[] = [];
  const fatCount = buf.readUInt32LE(44);
  if (fatCount > maxSectors) corrupt();
  for (let i = 0; i < 109 && fatSectorIds.length < fatCount; i++) fatSectorIds.push(buf.readUInt32LE(76 + i * 4));
  let difat = buf.readUInt32LE(68);
  for (let steps = 0; fatSectorIds.length < fatCount && difat !== END_OF_CHAIN; steps++) {
    if (steps > maxSectors) corrupt();
    const s = sector(difat);
    for (let i = 0; i < perSector - 1 && fatSectorIds.length < fatCount; i++) fatSectorIds.push(s.readUInt32LE(i * 4));
    difat = s.readUInt32LE(ss - 4);
  }
  if (fatSectorIds.length < fatCount) corrupt();
  const fat = new Uint32Array(fatCount * perSector);
  fatSectorIds.forEach((id, n) => {
    const s = sector(id);
    for (let i = 0; i < perSector; i++) fat[n * perSector + i] = s.readUInt32LE(i * 4);
  });

  // Đi theo chuỗi cung, lấy tối đa `need` cung. Chuỗi trỏ ra ngoài, trỏ vòng hoặc hết sớm đều là tệp hỏng.
  const chain = (start: number, need: number, table: Uint32Array, limit: number): number[] => {
    const out: number[] = [];
    const seen = new Set<number>();
    let id = start;
    while (out.length < need) {
      if (id >= table.length || id >= limit || seen.has(id)) corrupt();
      seen.add(id);
      out.push(id);
      id = table[id];
    }
    return out;
  };

  const readBig = (start: number, size: number): Buffer => {
    if (size > buf.length) corrupt();
    const need = Math.ceil(size / ss);
    return Buffer.concat(chain(start, need, fat, maxSectors).map(sector)).subarray(0, size);
  };

  // Thư mục: đọc hết chuỗi cung của nó (không biết trước độ dài nên đi tới dấu kết thúc).
  const entries: CfbEntry[] = [];
  {
    const seen = new Set<number>();
    let id = buf.readUInt32LE(48);
    while (id !== END_OF_CHAIN) {
      if (id >= fat.length || seen.has(id) || seen.size > maxSectors) corrupt();
      seen.add(id);
      const s = sector(id);
      for (let off = 0; off + 128 <= ss; off += 128) {
        const type = s[off + 66];
        if (type === 0) continue;
        if (entries.length >= MAX_DIR_ENTRIES) corrupt();
        const nameBytes = Math.min(64, Math.max(2, s.readUInt16LE(off + 64)));
        entries.push({
          name: s.subarray(off, off + nameBytes - 2).toString('utf16le'),
          type,
          start: s.readUInt32LE(off + 116),
          size: s.readUInt32LE(off + 120),
        });
      }
      id = fat[id];
    }
  }

  const cutoff = buf.readUInt32LE(56);
  let mini: { container: Buffer; fat: Uint32Array } | null = null;
  const loadMini = (): { container: Buffer; fat: Uint32Array } => {
    if (mini) return mini;
    const root = entries.find((e) => e.type === 5);
    const miniFatCount = buf.readUInt32LE(64);
    if (!root || miniFatCount > maxSectors) return corrupt();
    const container = readBig(root.start, root.size);
    const raw = Buffer.concat(chain(buf.readUInt32LE(60), miniFatCount, fat, maxSectors).map(sector));
    const table = new Uint32Array(raw.length / 4);
    for (let i = 0; i < table.length; i++) table[i] = raw.readUInt32LE(i * 4);
    mini = { container, fat: table };
    return mini;
  };

  const read = (entry: CfbEntry): Buffer => {
    if (entry.type !== 2) corrupt();
    if (entry.size >= cutoff) return readBig(entry.start, entry.size);
    const m = loadMini();
    const need = Math.ceil(entry.size / 64);
    const parts = chain(entry.start, need, m.fat, Math.floor(m.container.length / 64)).map((id) => m.container.subarray(id * 64, id * 64 + 64));
    return Buffer.concat(parts).subarray(0, entry.size);
  };

  return { entries, read };
}
