import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import { openSafeZip, type SafeZip } from '../file-reader/safe-zip';
import { parseZipXml } from '../file-reader/safe-xml';
import type { ParsedItem, ParsedNode } from './price-list.parse';

// Hình minh hoạ trong tệp bảng giá (docs/PRICE_LIST_DESIGN.md mục 9, Owner 19/12/2026: báo giá HDPE có ô "Kèm hình ảnh minh hoạ").
// Đọc bằng bộ giải nén / bộ đọc XML an toàn của file-reader (trần số tệp, dung lượng thật, cấm DOCTYPE). Chỉ nhận PNG / JPEG theo
// chữ ký byte đầu tệp, mỗi hình tối đa IMAGE_MAX_BYTES; tệp khác (SVG, EMF…) bị bỏ. Không bao giờ chạy hay giải mã hình.
//   Hàng của hình = hàng GIỮA hình (from/to của neo, 1-based). Vùng gộp chứa ô đó (cột Hình ảnh thường gộp dọc cả nhóm) => phạm vi.

export const IMAGE_MAX_BYTES = 2 * 1024 * 1024;
const MAX_ANCHORS = 300;
export type ImageType = 'png' | 'jpeg';
export interface SheetImage { row: number; rangeTop: number; rangeBottom: number; type: ImageType; bytes: Buffer; sha256: string }

const local = (n: string): string => n.slice(n.indexOf(':') + 1);
function resolve(base: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  return posix.normalize(posix.join(posix.dirname(base), target));
}
const relsOf = (part: string): string => posix.join(posix.dirname(part), '_rels', posix.basename(part) + '.rels');
async function rels(zip: SafeZip, part: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const name = relsOf(part);
  if (!zip.has(name)) return out;
  await parseZipXml(zip, name, { open: (n, a) => { if (local(n) === 'Relationship' && a.Id && a.Target) out.set(a.Id, resolve(part, a.Target)); } });
  return out;
}
function cellRef(ref: string): { col: number; row: number } | null {
  const m = /^([A-Z]{1,3})(\d{1,7})$/.exec(ref.trim().toUpperCase());
  if (!m) return null;
  let col = 0; for (const ch of m[1]) col = col * 26 + (ch.charCodeAt(0) - 64);
  return { col: col - 1, row: Number(m[2]) };
}
export function imageTypeOf(b: Buffer): ImageType | null {
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  return null;
}
async function readCapped(zip: SafeZip, name: string): Promise<Buffer | null> {
  const parts: Buffer[] = []; let n = 0;
  try {
    await zip.stream(name, (c) => { n += c.length; if (n > IMAGE_MAX_BYTES) throw new Error('too big'); parts.push(c); });
  } catch { return null; }
  return Buffer.concat(parts);
}

// Ném lỗi khi tệp hỏng / không phải zip — bên gọi bỏ qua hình (bảng giá vẫn nạp được).
export async function readSheetImages(buf: Buffer, sheetName: string): Promise<{ images: SheetImage[]; rejected: number }> {
  const zip = await openSafeZip(buf);
  try {
    if (!zip.has('xl/workbook.xml')) return { images: [], rejected: 0 };
    let rid: string | null = null;
    const want = sheetName.normalize('NFC');
    await parseZipXml(zip, 'xl/workbook.xml', { open: (n, a) => { if (local(n) === 'sheet' && rid === null && (a.name ?? '').normalize('NFC') === want) rid = a['r:id'] ?? null; } });
    const sheetPart = rid ? (await rels(zip, 'xl/workbook.xml')).get(rid) : undefined;
    if (!sheetPart || !zip.has(sheetPart)) return { images: [], rejected: 0 };
    const merges: Array<{ c1: number; r1: number; c2: number; r2: number }> = [];
    let drawingRid: string | null = null;
    await parseZipXml(zip, sheetPart, { open: (n, a) => {
      const t = local(n);
      if (t === 'mergeCell' && a.ref) { const [p, q] = a.ref.split(':'); const s = cellRef(p); const e = cellRef(q ?? p); if (s && e) merges.push({ c1: s.col, r1: s.row, c2: e.col, r2: e.row }); }
      else if (t === 'drawing' && drawingRid === null) drawingRid = a['r:id'] ?? null;
    } });
    const drawingPart = drawingRid ? (await rels(zip, sheetPart)).get(drawingRid) : undefined;
    if (!drawingPart || !zip.has(drawingPart)) return { images: [], rejected: 0 };
    // Neo: from/to (0-based) + r:embed của a:blip.
    const anchors: Array<{ col: number; from: number; to: number | null; embed: string | null }> = [];
    let cur: { col: number; from: number; to: number | null; embed: string | null } | null = null;
    let where: 'from' | 'to' | null = null; let field: 'col' | 'row' | null = null; let txt = '';
    await parseZipXml(zip, drawingPart, {
      open: (n, a) => {
        const t = local(n);
        if (t === 'twoCellAnchor' || t === 'oneCellAnchor') cur = { col: -1, from: -1, to: null, embed: null };
        else if (cur && (t === 'from' || t === 'to')) where = t;
        else if (cur && where && (t === 'col' || t === 'row')) { field = t; txt = ''; }
        else if (cur && t === 'blip' && a['r:embed']) cur.embed = a['r:embed'];
      },
      text: (s) => { if (field) txt += s; },
      close: (n) => {
        const t = local(n);
        if (cur && field && t === field) {
          const v = Number(txt.trim());
          if (Number.isInteger(v) && v >= 0) { if (where === 'from') { if (field === 'col') cur.col = v; else cur.from = v; } else if (where === 'to' && field === 'row') cur.to = v; }
          field = null;
        } else if (t === 'from' || t === 'to') where = null;
        else if ((t === 'twoCellAnchor' || t === 'oneCellAnchor') && cur) { if (anchors.length < MAX_ANCHORS) anchors.push(cur); cur = null; }
      },
    });
    const media = await rels(zip, drawingPart);
    const images: SheetImage[] = []; let rejected = 0;
    for (const an of anchors) {
      const part = an.embed ? media.get(an.embed) : undefined;
      if (!part || !zip.has(part) || an.from < 0 || an.col < 0) { rejected++; continue; }
      const bytes = await readCapped(zip, part);
      const type = bytes ? imageTypeOf(bytes) : null;
      if (!bytes || !type) { rejected++; continue; }
      const row = Math.floor((an.from + Math.max(an.from, an.to ?? an.from)) / 2) + 1;
      const m = merges.find((g) => an.col >= g.c1 && an.col <= g.c2 && row >= g.r1 && row <= g.r2);
      images.push({ row, rangeTop: m ? m.r1 : row, rangeBottom: m ? m.r2 : row, type, bytes, sha256: createHash('sha256').update(bytes).digest('hex') });
    }
    return { images, rejected };
  } finally { zip.close(); }
}

// Q3=A: vùng của hình phủ MỌI mã của một dòng cha => hình dòng cha; phủ một phần => hình của mã đầu vùng; trúng hàng dòng cha => dòng cha.
// Hình không trúng hàng nào, hoặc chỗ đã có hình => không dùng (đếm `unused`).
export function assignImages(nodes: readonly ParsedNode[], items: readonly ParsedItem[], images: readonly SheetImage[]) {
  const nodeImages = new Map<number, SheetImage>(); const itemImages = new Map<number, SheetImage>(); let unused = 0;
  for (const img of images) {
    const hit = items.map((it, i) => ({ it, i })).filter((x) => x.it.row !== undefined && x.it.row >= img.rangeTop && x.it.row <= img.rangeBottom);
    if (hit.length === 0) {
      const ni = nodes.findIndex((n) => n.row !== undefined && n.row >= img.rangeTop && n.row <= img.rangeBottom);
      if (ni >= 0 && !nodeImages.has(ni)) nodeImages.set(ni, img); else unused++;
      continue;
    }
    const node = hit[0].it.nodeIndex;
    const all = items.filter((it) => it.nodeIndex === node).length;
    const whole = hit.every((x) => x.it.nodeIndex === node) && hit.length === all && hit.length > 1;
    if (whole) { if (!nodeImages.has(node)) nodeImages.set(node, img); else unused++; continue; }
    const first = hit[0].i;
    if (!itemImages.has(first)) itemImages.set(first, img); else unused++;
  }
  return { nodeImages, itemImages, unused };
}
