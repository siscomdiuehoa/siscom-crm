import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FixedLabelKey, headerLabels } from '../quotes.labels';

// Q9 / Q10 — phần dùng chung của tệp PDF và Excel (docs/QUOTES_DESIGN.md mục 35). Hàm THUẦN, cùng quy tắc với bản in trên giao diện
// (frontend quotesModel.js printLayout / fmtVnd / fmtQty và priceListModel.js plNumbers) — bài kiểm ở quote-export.layout.spec.ts.
// Đầu vào là phiên bản ĐÃ LƯU dạng KHÔNG có giá vốn (toVersionDetail(..., withCost = false)): tệp xuất không bao giờ có giá vốn (mục 7).

export interface ExportLine {
  lineNo: number; kind: string; description: string; unit: string | null; note: string | null; extra: unknown;
  quantity: string | null; unitPriceVnd: string | null; vatPercent: number | null; amountVnd: string | null;
  priceKey?: string | null; sectionLevel?: number | null;
}
export interface ExportColumn { key: string; label: string; unit?: string | null }
export interface ExportVersion {
  versionNo: number; status: string; codeSnapshot: string; printTemplate: string; title: string; columns: unknown; fixedLabels?: unknown; vatMode: string;
  quoteDate: string | null; validUntil: string | null; projectName: string | null; intro: string | null; terms: string | null; paymentInfo: string | null;
  client: { name: string | null; company: string | null; phone: string | null; email: string | null; address: string | null };
  quoter: { name: string | null; title: string | null; phone: string | null; email: string | null };
  subtotalVnd: string | null; base8Vnd: string | null; base10Vnd: string | null; vat8Vnd: string | null; vat10Vnd: string | null; totalVnd: string | null;
  lines: readonly ExportLine[];
  showImages?: boolean;   // ô "Kèm hình ảnh minh hoạ" (PRICE_LIST_DESIGN mục 9)
}
// Hình minh hoạ của dòng (theo priceKey: khoá mã => hình mã, khoá dòng cha => hình nhóm), lấy từ bảng giá đang dùng lúc tải tệp.
export interface ExportImage { bytes: Buffer; type: 'png' | 'jpeg' }
export type ExportImages = ReadonlyMap<string, ExportImage>;

// Khối "Ghi chú" (Owner 22/12/2026: "dãn chưa đều, đang lộn xộn"): bỏ dòng trống và khoảng trắng cuối dòng để các dòng cách đều;
// marker = dòng mở đầu bằng số thứ tự ("1.", "2)") hoặc gạch đầu dòng — chỉ những dòng này khi xuống hàng mới thụt vào sau dấu,
// dòng thường xuống hàng thẳng lề với dòng đầu..
export interface TermLine { text: string; marker: boolean }
const TERM_MARKER = /^(\d{1,2}[.)]|[-–—•+*])\s+\S/;
export function termLines(terms: string | null | undefined): TermLine[] {
  return String(terms ?? '').split('\n').map((l) => l.replace(/\s+$/, '')).filter((l) => l.trim() !== '')
    .map((l) => { const text = l.replace(/^\s+/, ''); return { text, marker: TERM_MARKER.test(text) }; });
}

// Thông tin liên hệ CÔNG KHAI của công ty (như đầu trang bản in siscom-v1 / siscom-pl1).
export const COMPANY = {
  name: 'CÔNG TY CỔ PHẦN THƯƠNG MẠI KỸ THUẬT SISCOM',
  address: 'Số 105 Hoàng Văn Thái - P. Phương Liệt - TP. Hà Nội',
  office: '458 Liên Phường - P. Phước Long - TP. HCM',
  tel: '0242.3480.777', mobile: '0969.777.854', email: 'contact@siscom.vn', website: 'siscom.vn',
} as const;

const group = (s: string) => s.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
export function fmtVnd(v: string | null | undefined): string {
  if (v === null || v === undefined || v === '') return '—';
  const neg = v.startsWith('-');
  return (neg ? '-' : '') + group(neg ? v.slice(1) : v);
}
export function fmtQty(v: string | null | undefined): string {
  if (v === null || v === undefined || v === '') return '—';
  const [w, f] = v.split('.');
  return group(w) + (f ? ',' + f : '');
}
export const dmy = (s: string | null | undefined) => (s ? s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4) : '');
const nonZero = (s: string | null | undefined) => s !== null && s !== undefined && s !== '0';

function roman(n: number): string {
  const t: Array<[number, string]> = [[10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
  let s = ''; let x = n;
  for (const [v, r] of t) while (x >= v) { s += r; x -= v; }
  return s;
}
const oneLine = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim();
// Số thứ tự kiểu Excel của báo giá lấy từ bảng giá ("-" hệ thống, I. II. nhóm, 1 2 loại; dòng model không số). null = không phải báo giá bảng giá.
export function plNumbers(lines: readonly ExportLine[]): string[] | null {
  if (!lines.some((l) => l.kind === 'SECTION' && l.sectionLevel)) return null;
  let g = 0; let t = 0;
  return lines.map((l) => {
    if (l.kind === 'SECTION') {
      if (l.sectionLevel === 1) { g = 0; t = 0; return '-'; }
      if (l.sectionLevel === 2) { g += 1; t = 0; return roman(g) + '.'; }
      if (l.sectionLevel === 3) { t += 1; return String(t); }
      return '';
    }
    if (l.priceKey) return '';
    if (!oneLine(l.description) && !String(l.quantity ?? '').trim() && !String(l.unitPriceVnd ?? '').trim()) return '';
    t += 1;
    return String(t);
  });
}

export interface ExportRow { line: ExportLine; no: string }
export interface ExportLayout {
  columns: ExportColumn[]; landscape: boolean; vatColumn: boolean; vatRows: Array<{ percent: 8 | 10; value: string | null }>;
  draft: boolean; rows: ExportRow[]; codeLabel: string; sectionNumbers: boolean;
  // Tên 8 cột cố định của phiên bản (mục 36): tên đã đổi, còn lại tên mặc định.
  labels: Record<FixedLabelKey, string>;
}
export function exportColumns(raw: unknown): ExportColumn[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((c): c is ExportColumn => !!c && typeof (c as ExportColumn).key === 'string' && typeof (c as ExportColumn).label === 'string');
}
// Cùng printLayout của giao diện. sectionNumbers: bố cục siscom-pl1 / siscom-pl2 in số ở ô TT của dòng tiêu đề (siscom-v1 để trống).
export function exportLayout(v: ExportVersion, quoteCode: string): ExportLayout {
  const columns = exportColumns(v.columns);
  const vatRows: ExportLayout['vatRows'] = [];
  if (nonZero(v.base8Vnd)) vatRows.push({ percent: 8, value: v.vat8Vnd });
  if (nonZero(v.base10Vnd)) vatRows.push({ percent: 10, value: v.vat10Vnd });
  const pl = plNumbers(v.lines);
  let n = 0;
  const rows = v.lines.map((line, i) => ({ line, no: pl ? pl[i] : line.kind === 'ITEM' ? String(++n) : '' }));
  return {
    columns, landscape: columns.length > 3, vatColumn: v.vatMode === 'LINE' && vatRows.length === 2, vatRows, draft: v.status === 'DRAFT', rows,
    codeLabel: (v.codeSnapshot || quoteCode) + (v.versionNo > 1 ? ' (v' + v.versionNo + ')' : ''),
    sectionNumbers: v.printTemplate === 'siscom-pl1' || v.printTemplate === 'siscom-pl2',
    labels: headerLabels(v.fixedLabels),
  };
}
export const extraOf = (l: ExportLine, key: string): string => {
  const e = l.extra;
  if (!e || typeof e !== 'object') return '';
  const val = (e as Record<string, unknown>)[key];
  return val === null || val === undefined ? '' : String(val);
};

// Tệp đi kèm (logo, phông Arimo OFL-1.1) nằm ở backend/assets — chạy từ src (ts-jest) hay dist đều lùi 4 cấp từ thư mục export về backend/.
export const ASSET_DIR = join(__dirname, '..', '..', '..', '..', 'assets');
let logoCache: Buffer | null = null;
export function logoPng(): Buffer {
  if (!logoCache) logoCache = readFileSync(join(ASSET_DIR, 'logo-siscom.png'));
  return logoCache;
}
export function pngSize(b: Buffer): { w: number; h: number } { return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) }; }
// Kích thước JPEG: đọc khung SOFn đầu tiên. Không đọc được => null (bên gọi dùng khung mặc định).
export function jpegSize(b: Buffer): { w: number; h: number } | null {
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return null;
    const m = b[i + 1]; const len = b.readUInt16BE(i + 2);
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) };
    if (len < 2) return null;
    i += 2 + len;
  }
  return null;
}
export function imageSize(img: ExportImage): { w: number; h: number } {
  const s = img.type === 'png' ? (img.bytes.length >= 24 ? pngSize(img.bytes) : null) : jpegSize(img.bytes);
  return s && s.w > 0 && s.h > 0 ? s : { w: 4, h: 3 };
}
// Hình của từng dòng (theo lineNo), chỉ khi tick ô hình. Owner 19/12/2026 tối: hình nhóm KHÔNG ở dòng tiêu đề nhóm mà xuống dòng mã
// đầu tiên bên dưới chưa có hình riêng (như tệp Excel gốc: hình nằm cạnh các dòng mã). Nhóm có hình mà không còn dòng mã nào trước nhóm
// có hình kế tiếp => để hình ở dòng tiêu đề nhóm cho khỏi mất.
export function placeImages(v: ExportVersion, images: ExportImages | undefined): ReadonlyMap<number, ExportImage> {
  const out = new Map<number, ExportImage>();
  if (v.showImages !== true || !images || images.size === 0) return out;
  // Hình nhóm chờ dòng mã trong chính nhóm đó (kể cả nhóm con); gặp nhóm cùng cấp hoặc cấp trên => hết phạm vi, để ở dòng tiêu đề nhóm.
  let pending: { lineNo: number; level: number; im: ExportImage } | null = null;
  const flush = () => { if (pending) out.set(pending.lineNo, pending.im); pending = null; };
  for (const l of v.lines) {
    const im = l.priceKey ? images.get(l.priceKey) ?? null : null;
    if (l.kind === 'SECTION') {
      const level = l.sectionLevel ?? 1;
      if (pending && (im || level <= pending.level)) flush();
      if (im) pending = { lineNo: l.lineNo, level, im };
      continue;
    }
    if (im) { out.set(l.lineNo, im); continue; }
    if (pending) { out.set(l.lineNo, pending.im); pending = null; }
  }
  flush();
  return out;
}
