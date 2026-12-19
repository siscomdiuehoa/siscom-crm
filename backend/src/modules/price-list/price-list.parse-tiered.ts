import { createHash } from 'node:crypto';
import { normalizeForMatch } from '../file-reader';
import type { Cell, Extract, Row, TableBlock } from '../file-reader';
import { LABEL_MAX, MODEL_MAX } from './price-list.parse';
import { parseProfitFactor } from './price-list.price';
import { sizedSellPrice } from './price-list.sized';
import type { ParsedItem, ParsedNode, ParseResult, Skipped, TierKey } from './price-list.parse';

// Bảng giá NHIỀU MỨC (ống gió nhựa HDPE — docs/PRICE_LIST_DESIGN.md mục 9, Owner chốt 19/12/2026) — HÀM THUẦN, không mạng / DB.
// Không bao giờ đưa số giá vào `skipped`.
//   Hàng tiêu đề: cột "STT", "Tên sản phẩm" + ít nhất một cột mức giá ("Giá SC-VAP", "Giá bán đại lí/lý", "Giá bán thợ", "Giá bán lẻ").
//   Tuỳ chọn: "Model", "Thông số kỹ thuật", "ĐVT", giá vốn "Mua tại kho…" / "Giá nhập" / "Giá mua", cột "Giá" (giá vốn dự phòng).
//   Hàng có số ở cột STT = một mã. Chữ một ký tự (A, B…) ở cột STT => dòng cha cấp 1 (tên ở cột kế); chữ khác ở cột STT => cấp 2.
//   Giá vốn (Q6=A): cột "Mua tại kho"; trống => cột "Giá"; trống => mức giá thấp nhất. Thiếu mọi giá => bỏ qua (NO_COST).
//   Q5=B: mức nào trống / 0 / "-" thì để trống — người lập gõ đơn giá tay. Model trống => dùng tên làm mã.

export const TIERS: ReadonlyArray<{ key: TierKey; label: string }> = [
  { key: 'SC_VAP', label: 'Giá SC-VAP' },
  { key: 'DAI_LY', label: 'Giá đại lý' },
  { key: 'THO', label: 'Giá thợ' },
  { key: 'BAN_LE', label: 'Giá bán lẻ' },
];
export const TIER_DEFAULT: TierKey = 'BAN_LE';   // Q1=A
export const isTierKey = (s: unknown): s is TierKey => typeof s === 'string' && TIERS.some((t) => t.key === s);
export const tierDescription = (k: string): string | null => TIERS.find((t) => t.key === k)?.label ?? null;

const DEFAULT_UNIT = 'Cái';
const COST_MAX = 999_999_999_999n;
const SKIP_TEXT_MAX = 80;
const UNIT_MAX = 30;

const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim();
const cut = (s: string, n: number): string => (s.length > n ? s.slice(0, n) : s);
const sha = (s: string): string => createHash('sha256').update(s, 'utf8').digest('hex');
const keyPart = (s: string): string => oneLine(s.normalize('NFC')).toLowerCase();

interface Cols { stt: number; code: number | null; name: number; spec: number | null; unit: number | null; cost: number | null; priceCol: number | null; tiers: Partial<Record<TierKey, number>> }
function tierOfHeader(h: string): TierKey | null {
  if (h.startsWith('gia sc vap')) return 'SC_VAP';
  if (/^gia (ban )?dai l[iy]\b/.test(h)) return 'DAI_LY';
  if (/^gia (ban )?tho\b/.test(h)) return 'THO';
  if (/^gia ban le\b/.test(h)) return 'BAN_LE';
  return null;
}
function findHeader(rows: readonly Row[]): { at: number; cols: Cols } | null {
  for (let i = 0; i < Math.min(rows.length, 40); i++) {
    const c: Partial<Omit<Cols, 'tiers'>> = {}; const tiers: Partial<Record<TierKey, number>> = {};
    for (const cell of rows[i].cells) {
      const h = normalizeForMatch(cell.text);
      if (!h) continue;
      const set = (k: keyof Omit<Cols, 'tiers'>) => { if (c[k] === undefined) c[k] = cell.col; };
      const t = tierOfHeader(h);
      if (t) { if (tiers[t] === undefined) tiers[t] = cell.col; continue; }
      if (h === 'stt') set('stt');
      else if (h === 'model' || h === 'ma san pham' || h === 'ma sp') set('code');
      else if (h.startsWith('ten san pham')) set('name');
      else if (h.startsWith('thong so')) set('spec');
      else if (h === 'dvt' || h === 'don vi tinh') set('unit');
      else if (h.startsWith('mua tai kho') || h.startsWith('gia nhap') || h.startsWith('gia mua')) set('cost');
      else if (h === 'gia') set('priceCol');
    }
    if (c.name !== undefined && c.stt !== undefined && Object.keys(tiers).length > 0) {
      return { at: i, cols: { stt: c.stt, code: c.code ?? null, name: c.name, spec: c.spec ?? null, unit: c.unit ?? null, cost: c.cost ?? null, priceCol: c.priceCol ?? null, tiers } };
    }
  }
  return null;
}

const cellAt = (r: Row, col: number | null): Cell | undefined => (col === null ? undefined : r.cells.find((c) => c.col === col));
const textAt = (r: Row, col: number | null): string => oneLine(cellAt(r, col)?.text ?? '');
// Tiền: null = trống / 0 / chữ ("-"); 'bad' = số nhưng không phải số nguyên dương hợp lệ.
function moneyOf(c: Cell | undefined): bigint | null | 'bad' {
  if (!c || c.rawType === 'empty') return null;
  if (c.rawType === 'number' && typeof c.raw === 'number') {
    if (c.raw === 0) return null;
    const v = Math.round(c.raw);
    if (Math.abs(c.raw - v) > 1e-6 || v < 1 || v > Number(COST_MAX)) return 'bad';
    return BigInt(v);
  }
  const t = c.text.trim();
  if (!/^\d{1,3}([.,]\d{3})+$|^\d+$/.test(t)) return null;
  const v = BigInt(t.replace(/[.,]/g, ''));
  return v === 0n ? null : v > COST_MAX ? 'bad' : v;
}
// "- Đường kính ngoài: 75 mm\n- Quy cách: 50m/cuộn" => "Đường kính ngoài: 75 mm; Quy cách: 50m/cuộn".
const specText = (s: string): string => s.split(/\r?\n/).map((l) => oneLine(l.replace(/^\s*[-•+]\s*/, ''))).filter(Boolean).join('; ');

function parseOne(sheet: string, rows: readonly Row[], h: { at: number; cols: Cols }): { nodes: ParsedNode[]; items: ParsedItem[]; skipped: Skipped[] } {
  const nodes: ParsedNode[] = []; const items: ParsedItem[] = []; const skipped: Skipped[] = [];
  const open: (number | null)[] = [null, null];
  const usedNode = new Map<string, number>(); const usedItem = new Map<string, number>();
  const uniq = (base: string, used: Map<string, number>): string => { const k = used.get(base) ?? 0; used.set(base, k + 1); return k === 0 ? base : base + '#' + (k + 1); };
  const addNode = (level: 1 | 2, label: string, rowNo: number): void => {
    const parentIndex = level === 2 ? open[0] : null;
    const lab = cut(label.replace(/\s*:\s*$/, ''), LABEL_MAX);
    const path = [keyPart(sheet), ...(parentIndex === null ? [] : [keyPart(nodes[parentIndex].label)]), keyPart(lab)];
    nodes.push({ key: sha(uniq(path.join('\u001f'), usedNode)), level, label: lab, parentIndex, seq: 2 * rowNo, row: rowNo });
    open[level - 1] = nodes.length - 1; if (level === 1) open[1] = null;
  };
  const tierCols = TIERS.filter((t) => h.cols.tiers[t.key] !== undefined);

  for (const r of rows.slice(h.at + 1)) {
    const sttCell = cellAt(r, h.cols.stt);
    const stt = textAt(r, h.cols.stt);
    const name = textAt(r, h.cols.name);
    let code = textAt(r, h.cols.code);
    if (code && (code === name || code === stt)) code = '';   // ô gộp ngang (tên nhóm) => bộ đọc chép chữ sang mọi cột
    if (!stt && !name && !code) continue;
    const isItem = sttCell?.rawType === 'number' || /^\d+$/.test(stt);
    if (!isItem) {
      if (/^[A-Z]$|^[IVX]+$/i.test(stt)) { const lab = code || name; if (lab) addNode(1, lab, r.n); continue; }
      if (stt) addNode(open[0] === null ? 1 : 2, stt, r.n);
      continue;
    }
    const label = name || code;
    if (!label) continue;
    const tierPrices: Partial<Record<TierKey, bigint>> = {};
    let bad = false;
    for (const t of tierCols) {
      const v = moneyOf(cellAt(r, h.cols.tiers[t.key] ?? null));
      if (v === 'bad') bad = true; else if (v !== null) tierPrices[t.key] = v;
    }
    const k = moneyOf(cellAt(r, h.cols.cost)); const g = moneyOf(cellAt(r, h.cols.priceCol));
    if (bad || k === 'bad' || g === 'bad') { skipped.push({ row: r.n, reason: 'BAD_COST', text: cut(label, SKIP_TEXT_MAX) }); continue; }
    const tierVals = Object.values(tierPrices) as bigint[];
    const lowest = tierVals.length ? tierVals.reduce((a, b) => (b < a ? b : a)) : null;
    const cost = k ?? g ?? lowest;
    if (cost === null) { skipped.push({ row: r.n, reason: 'NO_COST', text: cut(label, SKIP_TEXT_MAX) }); continue; }
    if (open[0] === null && open[1] === null) addNode(1, sheet || 'Bảng giá', h.at + 1);
    const nodeIndex = (open[1] ?? open[0]) as number;
    const model = cut(code || name, MODEL_MAX);
    const spec = specText(cellAt(r, h.cols.spec)?.text ?? '');
    const specNew = spec && !normalizeForMatch(name).includes(normalizeForMatch(spec));   // "DN75" đã có trong tên => không lặp
    const description = cut(name && specNew ? name + ' (' + spec + ')' : name || code, LABEL_MAX);
    const key = sha(uniq(nodes[nodeIndex].key + '\u001f' + keyPart(model) + '\u001f' + keyPart(name), usedItem));
    items.push({
      key, nodeIndex, seq: 2 * r.n, model, description, capacityKw: '', origin: '', unit: cut(textAt(r, h.cols.unit), UNIT_MAX) || DEFAULT_UNIT, costVnd: cost, vatPercent: null,
      tierPrices, row: r.n, ...(k !== null ? {} : { costFallback: g !== null ? 'PRICE_COL' as const : 'TIER' as const }),
    });
  }
  return prune(nodes, items, skipped);
}

// Bỏ dòng cha không còn mã nào bên dưới và đánh lại chỉ số.
function prune(nodes0: ParsedNode[], items0: ParsedItem[], skipped: Skipped[]) {
  const keep = new Set<number>();
  for (const it of items0) for (let n: number | null = it.nodeIndex; n !== null; n = nodes0[n].parentIndex) keep.add(n);
  const map = new Map<number, number>(); const nodes: ParsedNode[] = [];
  nodes0.forEach((n, i) => { if (keep.has(i)) { map.set(i, nodes.length); nodes.push({ ...n, parentIndex: n.parentIndex === null ? null : map.get(n.parentIndex) ?? null }); } });
  return { nodes, items: items0.map((it) => ({ ...it, nodeIndex: map.get(it.nodeIndex)! })), skipped };
}

// Đọc trang tính ĐẦU TIÊN (không ẩn) có hàng tiêu đề bảng giá nhiều mức.
export function parseTieredSheet(x: Extract): ParseResult {
  for (const b of x.blocks.filter((b): b is TableBlock => b.type === 'table' && !b.hidden)) {
    const h = findHeader(b.rows);
    if (!h) continue;
    const sheet = b.source.sheet ?? '';
    const r = parseOne(sheet, b.rows, h);
    if (r.items.length === 0) return { ok: false, code: 'NO_ITEMS' };
    return { ok: true, sheet, nodes: r.nodes, items: r.items, skipped: r.skipped, accessories: [] };
  }
  return { ok: false, code: 'HEADER_NOT_FOUND' };
}

// ───── Đơn giá khi lưu báo giá (Owner 19/12/2026 Q1=A, Q5=B) ─────
// Cột price_item.tier_prices: {"BAN_LE": "14000", ...}. Sai dạng (không phải object, khoá lạ, không phải số nguyên dương) => null.
export function readTierPrices(v: unknown): Partial<Record<TierKey, bigint>> | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  const out: Partial<Record<TierKey, bigint>> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    if (!isTierKey(k) || typeof x !== 'string' || !/^[1-9]\d{0,11}$/.test(x)) return null;
    out[k] = BigInt(x);
  }
  return out;   // {} = bảng giá nhiều mức nhưng model không có giá mức nào (gõ tay)
}
const PRICE_TEXT = /^\d{1,12}$/;
// Mức có giá: không gửi hệ số => đúng giá của mức; có hệ số => giá mức × hệ số, làm tròn lên nghìn (hệ số 1 => đúng giá).
//   min = giá của mức (lưu vào quote_line.min_price_vnd để giao diện tính lại khi đổi hệ số).
// Mức không có giá: đơn giá nhân viên gõ (typed), min = null; không gõ => PRICE_TIER_MISSING.
export function tierLinePrice(tiers: Partial<Record<TierKey, bigint>>, tier: TierKey, priceFactor: string | null | undefined, factorSent: boolean, typed: unknown):
  { ok: true; sell: bigint; min: bigint | null } | { ok: false; code: 'PRICE_FACTOR_TOO_LOW' | 'PRICE_TIER_MISSING' | 'AMOUNT_OUT_OF_RANGE' } {
  const t = tiers[tier];
  if (t === undefined) {
    if (typed === undefined || typed === null || typed === '') return { ok: false, code: 'PRICE_TIER_MISSING' };
    return typeof typed === 'string' && PRICE_TEXT.test(typed) ? { ok: true, sell: BigInt(typed), min: null } : { ok: false, code: 'AMOUNT_OUT_OF_RANGE' };
  }
  const pf = parseProfitFactor(factorSent && priceFactor ? priceFactor : '1');
  if (pf === null) return { ok: false, code: 'PRICE_FACTOR_TOO_LOW' };
  const sell = pf === 10_000n ? t : sizedSellPrice(t, t, null, pf);
  return sell === null || sell > 999_999_999_999n ? { ok: false, code: 'AMOUNT_OUT_OF_RANGE' } : { ok: true, sell, min: t };
}
