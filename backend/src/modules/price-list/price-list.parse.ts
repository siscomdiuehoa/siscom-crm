import { createHash } from 'node:crypto';
import { readAccessories } from './price-list.accessory';
import type { ParsedAccessory } from './price-list.accessory';
import { normalizeForMatch } from '../file-reader';
import type { Cell, Extract, Row, TableBlock } from '../file-reader';

// Bảng giá (docs/PRICE_LIST_DESIGN.md mục 2.2) — HÀM THUẦN: bản trích của tệp Excel giá nhập => cây dòng cha (cấp 1..3) + model.
// Không gọi mạng / DB. Không bao giờ đưa số giá vào `skipped` hay thông báo lỗi.
//   Hàng tiêu đề: hàng đầu tiên có ô "Chi tiết" VÀ một ô giá nhập ("Đơn giá, chưa VAT" — ưu tiên, Owner 14/12/2026 — / "Giá mau vào" / "Giá nhập" / "Giá mua vào" / "Giá gốc").
//   Model: ô giá nhập là số nguyên 1..999 999 999 999. Ô giá nhập = 0 hoặc trống => dòng chữ.
//   Dòng chữ: cột STT "-" => cấp 1 (hệ thống); số La Mã (I, II., I.0…) => cấp 2 (nhóm); giá trị khác => cấp 3 (loại); trống => bỏ qua NO_STT.
//   Cha của dòng chữ = dòng cấp nhỏ hơn gần nhất phía trên; model gắn vào dòng chữ gần nhất phía trên (sâu nhất đang mở).
//   Khoá (sha256 hex): dòng cha = đường dẫn nhãn; model = khoá dòng cha + mã model + chữ. Trùng => thêm số thứ tự.

export const LABEL_MAX = 500;
export const MODEL_MAX = 80;
const KW_MAX = 30;
const ORIGIN_MAX = 100;
const SKIP_TEXT_MAX = 80;
const COST_MAX = 999_999_999_999n;
export const DEFAULT_UNIT = 'Bộ';

const COST_HEADERS = ['gia mau vao', 'gia nhap', 'gia mua vao', 'gia goc', 'gia nhap vao'];
const ROMAN = /^(?:x{0,3})(?:ix|iv|v?i{0,3})(?:\.|\b)/i;

export interface ParsedNode { key: string; level: 1 | 2 | 3; label: string; parentIndex: number | null; seq: number; row?: number }
export interface ParsedItem { key: string; nodeIndex: number; seq: number; model: string; description: string; capacityKw: string; origin: string; unit: string; costVnd: bigint; vatPercent: 8 | 10 | null;
  // Bảng giá theo kích thước (price-list.parse-sized.ts, mục 8): KT mặt / KT cổ, giá bán tối thiểu, hệ số giá bán riêng (lưới '1.3'). Bảng giá VRV: để trống.
  faceSize?: string; neckSize?: string; minSellVnd?: bigint | null; markup?: string | null;
  // Bảng giá nhiều mức (ống gió nhựa HDPE, price-list.parse-tiered.ts, mục 9): giá bán theo mức (thiếu mức => không có khoá), nguồn giá vốn
  // dự phòng, số hàng Excel (gắn hình). Bảng giá khác: để trống.
  tierPrices?: Partial<Record<TierKey, bigint>>; costFallback?: 'PRICE_COL' | 'TIER'; row?: number }
export type TierKey = 'SC_VAP' | 'DAI_LY' | 'THO' | 'BAN_LE';
export type SkipReason = 'NO_STT' | 'NO_PARENT' | 'BAD_COST' | 'BAD_FORMULA' | 'NO_COST';
export interface Skipped { row: number; reason: SkipReason; text: string }
export type ParseResult = { ok: true; sheet: string; nodes: ParsedNode[]; items: ParsedItem[]; skipped: Skipped[]; accessories: ParsedAccessory[] } | { ok: false; code: 'HEADER_NOT_FOUND' | 'NO_ITEMS' };

const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim();
const cut = (s: string, n: number): string => (s.length > n ? s.slice(0, n) : s);
const sha = (s: string): string => createHash('sha256').update(s, 'utf8').digest('hex');
const keyPart = (s: string): string => oneLine(s.normalize('NFC')).toLowerCase();

// Mã model trong ô Chi tiết: sau "Model:" nếu có; ô một từ => chính nó; còn lại => cả dòng đầu (cắt 80).
export function extractModel(text: string): string {
  const m = /model\s*:\s*([^\s,;]+)/i.exec(text);
  if (m && !/^[….]+$/.test(m[1])) return cut(m[1], MODEL_MAX);
  return cut(oneLine(text), MODEL_MAX);
}

interface Cols { stt: number; desc: number; kw: number | null; origin: number | null; vat: number | null; qty: number | null; cost: number }
function findHeader(rows: readonly Row[]): { at: number; cols: Cols } | null {
  for (let i = 0; i < rows.length; i++) {
    let stt: number | null = null; let desc: number | null = null; let kw: number | null = null; let origin: number | null = null; let vat: number | null = null; let qty: number | null = null; let cost: number | null = null; let net: number | null = null;
    for (const c of rows[i].cells) {
      const h = normalizeForMatch(c.text);
      if (!h) continue;
      if (h === 'stt' && stt === null) stt = c.col;
      else if (h === 'chi tiet' && desc === null) desc = c.col;
      else if (h.startsWith('cong suat') && h.includes('kw') && kw === null) kw = c.col;
      else if ((h.startsWith('nuoc san xuat') || h.startsWith('xuat xu')) && origin === null) origin = c.col;
      else if (/^vat ?%?$|^thue (suat )?(gtgt|vat)/.test(h) && vat === null) vat = c.col;
      else if ((h === 'so luong' || h === 'sl') && qty === null) qty = c.col;
      else if (/^don gia\W*chua vat/.test(h) && net === null) net = c.col;
      else if (COST_HEADERS.includes(h) && cost === null) cost = c.col;
    }
    // Owner 14/12/2026: có cột "Đơn giá, chưa VAT" thì giá nhập lấy ở cột đó (ô công thức dùng giá trị Excel đã tính); không có thì "Giá mau vào" / "Giá nhập".
    if (net !== null) cost = net;
    if (desc !== null && cost !== null) return { at: i, cols: { stt: stt ?? 0, desc, kw, origin, vat, qty, cost } };
  }
  return null;
}

const cellAt = (r: Row, col: number | null): Cell | undefined => (col === null ? undefined : r.cells.find((c) => c.col === col));
const textAt = (r: Row, col: number | null): string => cellAt(r, col)?.text ?? '';

// Giá nhập: null = ô trống / 0 (dòng chữ); 'bad' = có giá trị nhưng không phải số nguyên dương hợp lệ.
function costOf(c: Cell | undefined): bigint | null | 'bad' {
  if (!c || c.rawType === 'empty') return null;
  if (c.rawType === 'number' && typeof c.raw === 'number') {
    if (c.raw === 0) return null;
    if (!Number.isInteger(c.raw) || c.raw < 1 || c.raw > Number(COST_MAX)) return 'bad';
    return BigInt(c.raw);
  }
  const t = c.text.trim();
  if (t === '' || t === '-') return null;
  if (!/^\d{1,3}([.,]\d{3})*$|^\d+$/.test(t)) return 'bad';
  const v = BigInt(t.replace(/[.,]/g, ''));
  if (v === 0n) return null;
  return v > COST_MAX ? 'bad' : v;
}

// Thuế suất VAT của model: ô 0.08 / 0.1 (định dạng %), 8 / 10, hoặc chữ "8%" / "10 %" => 8 | 10; trống hoặc mức khác => null (người lập tự chọn).
function vatOf(c: Cell | undefined): 8 | 10 | null {
  if (!c || c.rawType === 'empty') return null;
  const n = c.rawType === 'number' && typeof c.raw === 'number' ? c.raw : Number(c.text.trim().replace(/\s*%$/, '').replace(',', '.'));
  if (!Number.isFinite(n)) return null;
  const pct = n > 0 && n < 1 ? Math.round(n * 1000) / 10 : n;
  return pct === 8 ? 8 : pct === 10 ? 10 : null;
}

function levelOf(stt: Cell | undefined): 1 | 2 | 3 | null {
  if (!stt || stt.rawType === 'empty') return null;
  const t = stt.text.trim();
  if (t === '') return null;
  if (t === '-') return 1;
  if (ROMAN.test(t) && /^[ivx]/i.test(t)) return 2;
  return 3;
}

function sheetRows(x: Extract): { sheet: string; rows: Row[] }[] {
  return x.blocks.filter((b): b is TableBlock => b.type === 'table' && !b.hidden).map((b) => ({ sheet: b.source.sheet ?? '', rows: b.rows }));
}

export function parsePriceSheet(x: Extract): ParseResult {
  for (const { sheet, rows } of sheetRows(x)) {
    const h = findHeader(rows);
    if (!h) continue;
    const nodes: ParsedNode[] = [];
    const items: ParsedItem[] = [];
    const skipped: Skipped[] = [];
    const open: (number | null)[] = [null, null, null]; // chỉ số dòng cha đang mở theo cấp 1..3
    let current: number | null = null;
    const usedNode = new Map<string, number>();
    const usedItem = new Map<string, number>();
    const pathOf = (i: number): string[] => { const p: string[] = []; for (let n: number | null = i; n !== null; n = nodes[n].parentIndex) p.unshift(keyPart(nodes[n].label)); return p; };
    const uniq = (base: string, used: Map<string, number>): string => { const k = used.get(base) ?? 0; used.set(base, k + 1); return k === 0 ? base : base + '#' + (k + 1); };

    for (const r of rows.slice(h.at + 1)) {
      const desc = textAt(r, h.cols.desc).replace(/\r\n?/g, '\n').trim();
      if (!desc) continue;
      const cost = costOf(cellAt(r, h.cols.cost));
      if (cost === 'bad') { skipped.push({ row: r.n, reason: 'BAD_COST', text: cut(oneLine(desc), SKIP_TEXT_MAX) }); continue; }
      if (cost !== null) {
        if (current === null) { skipped.push({ row: r.n, reason: 'NO_PARENT', text: cut(oneLine(desc), SKIP_TEXT_MAX) }); continue; }
        const model = extractModel(desc);
        const key = sha(uniq(nodes[current].key + '\u001f' + keyPart(model) + '\u001f' + keyPart(desc), usedItem));
        items.push({
          key, nodeIndex: current, seq: r.n, model, description: cut(desc, LABEL_MAX),
          capacityKw: cut(oneLine(textAt(r, h.cols.kw)), KW_MAX), origin: cut(oneLine(textAt(r, h.cols.origin)), ORIGIN_MAX), unit: DEFAULT_UNIT, costVnd: cost, vatPercent: vatOf(cellAt(r, h.cols.vat)),
        });
        continue;
      }
      const level = levelOf(cellAt(r, h.cols.stt));
      if (level === null) { skipped.push({ row: r.n, reason: 'NO_STT', text: cut(oneLine(desc), SKIP_TEXT_MAX) }); continue; }
      let parentIndex: number | null = null;
      for (let l = level - 1; l >= 1; l--) if (open[l - 1] !== null) { parentIndex = open[l - 1]; break; }
      const label = cut(desc, LABEL_MAX);
      const idx = nodes.length;
      const parentPath = parentIndex === null ? [] : pathOf(parentIndex);
      nodes.push({ key: '', level, label, parentIndex, seq: r.n });
      nodes[idx].key = sha(uniq([...parentPath, keyPart(label)].join('\u001f'), usedNode));
      open[level - 1] = idx;
      for (let l = level; l < 3; l++) open[l] = null;
      current = idx;
    }
    if (items.length === 0) return { ok: false, code: 'NO_ITEMS' };
    // Hàng đi kèm: công thức cột Số lượng => quy tắc (price-list.accessory.ts); công thức không đọc được => liệt kê BAD_FORMULA.
    const acc = readAccessories(rows.slice(h.at + 1), h.cols.qty, items);
    for (const seq of acc.bad) { const it = items.find((x) => x.seq === seq); if (it) skipped.push({ row: seq, reason: 'BAD_FORMULA', text: cut(oneLine(it.description), SKIP_TEXT_MAX) }); }
    return { ok: true, sheet, nodes, items, skipped, accessories: acc.accessories };
  }
  return { ok: false, code: 'HEADER_NOT_FOUND' };
}
