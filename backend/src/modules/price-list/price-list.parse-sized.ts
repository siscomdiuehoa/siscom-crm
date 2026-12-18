import { createHash } from 'node:crypto';
import { normalizeForMatch } from '../file-reader';
import type { Cell, Extract, Row, TableBlock } from '../file-reader';
import { LABEL_MAX, MODEL_MAX } from './price-list.parse';
import type { ParsedItem, ParsedNode, ParseResult, Skipped } from './price-list.parse';

// Bảng giá theo KÍCH THƯỚC (cửa gió nhựa AMIV — docs/PRICE_LIST_DESIGN.md mục 8, Owner chốt 18/12/2026) — HÀM THUẦN, không mạng / DB.
// Không bao giờ đưa số giá vào `skipped`.
//   Hàng tiêu đề: có cột kích thước mặt ("Kích thước mặt" / "KT phủ bì"), cột giá mua ("Giá mua vào" / "Giá áp dụng" / "Đơn giá") và cột mã
//   ("Mã sản phẩm" / "Model") hoặc tên ("Tên sản phẩm"). Tuỳ chọn: kích thước cổ, giá bán tối thiểu ("Giá tối thiểu…" / "Giá bán lẻ"), giá lưới lọc.
//   Đọc MỌI trang tính có hàng tiêu đề; trang tính mà mọi mã đều có ở một trang lớn hơn (bản trích "Dòng STANDARD", "Dòng ECO") bị bỏ.
//   Hàng có giá mua > 0 = một mã; "Tên sản phẩm" khác mã => mở dòng cha cấp 3 (tên cửa). Hàng chữ "DÒNG SẢN PHẨM…" hoặc chữ ở cột STT => cấp 1;
//   chữ khác => cấp 2. Hàng có mã mà không giá (hoa văn, màu) => bỏ qua (NO_COST). Dòng cha không còn mã nào bên dưới => bỏ.
//   Có giá lưới lọc => thêm mã "LUOI <mã>" (giá mua = giá lưới, hệ số giá bán riêng 1,3 — Q5/Q7).
//   Khối "AMIV STANDARD" của trang phi tiêu chuẩn => thêm bản Eco/Plus (× 1,2) và Luxury (× 1,3) — Q4.

export const SIZED_UNIT = 'Cái';
export const FILTER_MARKUP = '1.2';   // Owner 18/12/2026: hệ số lưới mặc định 1,2 (thay Q7 = 1,3); người lập đổi được ở ô "Hệ số lưới"
export const FILTER_PREFIX = 'LUOI ';
const VARIANTS: ReadonlyArray<{ tier: string; mult: bigint; label: string }> = [   // Q4: hệ số so với Standard, ×10
  { tier: 'Eco/Plus', mult: 12n, label: 'AMIV ECO / PLUS (phi tiêu chuẩn)' },
  { tier: 'Luxury', mult: 13n, label: 'AMIV LUXURY (phi tiêu chuẩn)' },
];
const COST_MAX = 999_999_999_999n;
const SIZE_MAX = 30;
const SKIP_TEXT_MAX = 80;
const SHEET_SHIFT = 1_000_000;   // seq = 2 × (thứ tự trang × 1.000.000 + số hàng) (+1 cho lưới)
const VARIANT_SHIFT = 300_000;  // bản Eco/Plus, Luxury nằm sau khối Standard cùng trang

const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim();
const cut = (s: string, n: number): string => (s.length > n ? s.slice(0, n) : s);
const sha = (s: string): string => createHash('sha256').update(s, 'utf8').digest('hex');
const keyPart = (s: string): string => oneLine(s.normalize('NFC')).toLowerCase();

// "600 x 95" / "600×95" / 310 => "600x95" / "310".
export function normSize(s: string): string { return cut(oneLine(s).replace(/\s*[x×X*]\s*/g, 'x').replace(/\s+/g, ''), SIZE_MAX); }
// "5600x150" => { len: 5600, h: 150 }; không phải dạng D x R => null.
export function sizeOf(s: string): { len: number; h: number } | null {
  const m = /^(\d{2,5})x(\d{2,4})$/.exec(normSize(s));
  return m ? { len: Number(m[1]), h: Number(m[2]) } : null;
}
// Họ mã = mã bỏ phần kích thước: "AME-15BA-BW10N2-1200x150" => "AME-15BA-BW10N2". Cửa dài ngoài bảng tìm cửa 1000 cùng họ.
export const familyOf = (model: string): string => oneLine(model.replace(/-?\d{2,5}\s*[x×]\s*\d{2,4}/i, '')).toUpperCase();

interface Cols { stt: number | null; code: number | null; name: number | null; face: number; neck: number | null; cost: number; min: number | null; filter: number | null }
function findHeader(rows: readonly Row[]): { at: number; cols: Cols } | null {
  for (let i = 0; i < Math.min(rows.length, 60); i++) {
    const c: Partial<Record<keyof Cols, number>> = {};
    for (const cell of rows[i].cells) {
      const h = normalizeForMatch(cell.text);
      if (!h) continue;
      const set = (k: keyof Cols) => { if (c[k] === undefined) c[k] = cell.col; };
      if (h === 'stt') set('stt');
      else if (h === 'ma san pham' || h === 'model' || h === 'ma') set('code');
      else if (h.startsWith('ten san pham')) set('name');
      else if (h.startsWith('kich thuoc mat') || h.startsWith('kt phu bi') || h.startsWith('kt mat')) set('face');
      else if (h.startsWith('kich thuoc co') || h.startsWith('kt co')) set('neck');
      else if (h.startsWith('gia mua vao') || h.startsWith('gia ap dung') || h === 'don gia' || h.startsWith('gia nhap')) set('cost');
      else if (h.startsWith('gia toi thieu') || h.startsWith('gia ban le')) set('min');
      else if (h.startsWith('gia luoi')) set('filter');
    }
    if (c.face !== undefined && c.cost !== undefined && (c.code !== undefined || c.name !== undefined)) {
      return { at: i, cols: { stt: c.stt ?? null, code: c.code ?? null, name: c.name ?? null, face: c.face, neck: c.neck ?? null, cost: c.cost, min: c.min ?? null, filter: c.filter ?? null } };
    }
  }
  return null;
}

const cellAt = (r: Row, col: number | null): Cell | undefined => (col === null ? undefined : r.cells.find((c) => c.col === col));
const textAt = (r: Row, col: number | null): string => oneLine(cellAt(r, col)?.text ?? '');
// Tiền: null = trống / 0 / chữ (ví dụ "xem bảng giá riêng"); 'bad' = số nhưng không phải số nguyên dương hợp lệ.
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
const isCodeLike = (s: string): boolean => !/\s/.test(s) && /-/.test(s) && /\d+x\d+$/i.test(s);
// Tiêu đề bảng làm dòng cha in cho khách: bỏ "BẢNG GIÁ" đầu và năm cuối ("BẢNG GIÁ CỬA KHUẾCH TÁN 2026" => "CỬA KHUẾCH TÁN").
const groupTitle = (t: string): string => oneLine(t.replace(/^\s*b[ảa]ng\s+gi[áa]\s*[-:]?\s*/i, '').replace(/\s*(n[ăa]m\s*)?20\d\d\s*$/i, '')) || t;
const tierOf = (label: string): string | null => { const m = /\bamiv\s+([a-z]+)/i.exec(normalizeForMatch(label)); return m ? m[1].charAt(0).toUpperCase() + m[1].slice(1) : null; };
const ceilDiv = (a: bigint, b: bigint): bigint => (a + b - 1n) / b;
const roundThousand = (v: bigint): bigint => ((v + 500n) / 1000n) * 1000n;

interface SheetOut { sheet: string; nodes: ParsedNode[]; items: ParsedItem[]; skipped: Skipped[]; models: Set<string> }

function parseOne(sheet: string, rows: readonly Row[], h: { at: number; cols: Cols }, seqBase: number): SheetOut {
  const nodes: ParsedNode[] = []; const items: ParsedItem[] = []; const skipped: Skipped[] = []; const models = new Set<string>();
  const open: (number | null)[] = [null, null, null];
  const usedNode = new Map<string, number>(); const usedItem = new Map<string, number>();
  const uniq = (base: string, used: Map<string, number>): string => { const k = used.get(base) ?? 0; used.set(base, k + 1); return k === 0 ? base : base + '#' + (k + 1); };
  const pathOf = (i: number): string[] => { const p: string[] = []; for (let n: number | null = i; n !== null; n = nodes[n].parentIndex) p.unshift(keyPart(nodes[n].label)); return p; };
  const addNode = (level: 1 | 2 | 3, label: string, seq: number): number => {
    let parentIndex: number | null = null;
    for (let l = level - 1; l >= 1; l--) if (open[l - 1] !== null) { parentIndex = open[l - 1]; break; }
    const idx = nodes.length;
    const lab = cut(label.replace(/\s*:\s*$/, ''), LABEL_MAX);
    nodes.push({ key: '', level, label: lab, parentIndex, seq });
    nodes[idx].key = sha(uniq([keyPart(sheet), ...(parentIndex === null ? [] : pathOf(parentIndex)), keyPart(lab)].join('\u001f'), usedNode));
    open[level - 1] = idx; for (let l = level; l < 3; l++) open[l] = null;
    return idx;
  };
  const addItem = (nodeIndex: number, seq: number, model: string, description: string, face: string, neck: string, cost: bigint, minSell: bigint | null, markup: string | null) => {
    const m = cut(model, MODEL_MAX);
    const key = sha(uniq(nodes[nodeIndex].key + '\u001f' + keyPart(m) + '\u001f' + keyPart(description), usedItem));
    items.push({ key, nodeIndex, seq, model: m, description: cut(description, LABEL_MAX), capacityKw: '', origin: '', unit: SIZED_UNIT, costVnd: cost, vatPercent: null, faceSize: face, neckSize: neck, minSellVnd: minSell, markup });
    models.add(m.toUpperCase());
  };
  const deepest = (): number | null => open[2] ?? open[1] ?? open[0];
  // Tiêu đề bảng: ô chữ đầu tiên ở các hàng trên hàng tiêu đề ("BẢNG GIÁ CỬA KHUẾCH TÁN 2026").
  const title = cut(oneLine(rows.slice(0, h.at).map((r) => r.cells.find((c) => c.rawType === 'string' && c.text.trim())?.text ?? '').filter(Boolean).pop() ?? ''), LABEL_MAX);

  for (const r of rows.slice(h.at + 1)) {
    const stt = textAt(r, h.cols.stt); let code = textAt(r, h.cols.code); let name = textAt(r, h.cols.name);
    // Ô gộp nhiều cột (tiêu đề nhóm) => bộ đọc chép cùng chữ sang mọi cột của vùng gộp: chỉ giữ ở cột đầu.
    if (code && (code === name || code === stt)) code = '';
    if (name && name === stt) name = '';
    const cost = moneyOf(cellAt(r, h.cols.cost));
    const label = name || code || stt;
    if (cost === 'bad') { skipped.push({ row: r.n, reason: 'BAD_COST', text: cut(label, SKIP_TEXT_MAX) }); continue; }
    if (cost === null) {
      if (code && !/^[A-Z]?\d*$/i.test(code) || (code && name)) { skipped.push({ row: r.n, reason: 'NO_COST', text: cut(oneLine(name || code), SKIP_TEXT_MAX) }); continue; }
      if (name) { addNode(/^dong san pham\b/.test(normalizeForMatch(name)) ? 1 : 2, name, 2 * (seqBase + r.n)); continue; }
      if (stt && !/^[0-9IVXLC.]+$|^[A-Z]$/i.test(stt)) { addNode(1, stt, 2 * (seqBase + r.n)); continue; }
      if (code) skipped.push({ row: r.n, reason: 'NO_COST', text: cut(code, SKIP_TEXT_MAX) });
      continue;
    }
    // Hàng có giá: một mã. Trang không có hàng "DÒNG SẢN PHẨM" / mục: dòng cha gốc = tiêu đề bảng (hoặc tên trang).
    if (open[0] === null && open[1] === null) addNode(1, groupTitle(title) || sheet, 2 * (seqBase + h.at));
    let model = code; let desc = '';
    if (name && code && !isCodeLike(name)) {   // ô Tên gộp dọc => bộ đọc chép tên xuống mọi hàng: cùng tên với dòng cha cấp 3 đang mở => không mở lại
      if (open[2] === null || nodes[open[2]].label !== cut(name, LABEL_MAX)) addNode(3, name, 2 * (seqBase + r.n));
      desc = name;
    }
    else if (!code && name && isCodeLike(name)) model = name;                                    // trang phi tiêu chuẩn: cột Tên chứa mã
    else if (!code && name) { model = name; desc = name; }                                         // louver, hai khung, hộp gió: tên làm mã
    const at = deepest()!;
    if (!desc) {
      const l1 = open[0] === null ? '' : nodes[open[0]].label;
      const tier = isCodeLike(model) ? tierOf(l1) : null;
      desc = tier ? 'Cửa gió khung viền ' + tier : nodes[at].label;
    }
    const face = normSize(textAt(r, h.cols.face)); const neck = normSize(textAt(r, h.cols.neck));
    const min = moneyOf(cellAt(r, h.cols.min)); const filt = moneyOf(cellAt(r, h.cols.filter));
    addItem(at, 2 * (seqBase + r.n), model, oneLine(desc), face, neck, cost, typeof min === 'bigint' ? min : null, null);
    if (typeof filt === 'bigint') addItem(at, 2 * (seqBase + r.n) + 1, FILTER_PREFIX + model, 'Lưới lọc bụi', face, '', filt, null, FILTER_MARKUP);
  }
  // Q4: khối "AMIV STANDARD" (trang phi tiêu chuẩn) => bản Eco/Plus, Luxury.
  const stdRoots = nodes.map((n, i) => ({ n, i })).filter((x) => x.n.level === 1 && tierOf(x.n.label) === 'Standard' && /phi tieu chuan/.test(normalizeForMatch(sheet)));
  for (const root of stdRoots) {
    const base = items.filter((it) => it.nodeIndex === root.i && !it.model.startsWith(FILTER_PREFIX));
    for (const [k, v] of VARIANTS.entries()) {
      if (base.length === 0) break;
      const shift = 2 * (k + 1) * VARIANT_SHIFT;
      open[0] = null; open[1] = null; open[2] = null;
      const vi = addNode(1, v.label, root.n.seq + shift);
      for (const it of base) {
        const cost = ceilDiv(it.costVnd * v.mult, 10n);
        const min = it.minSellVnd ? roundThousand(it.minSellVnd * v.mult / 10n) : null;
        addItem(vi, it.seq + shift, it.model + ' ' + v.tier.toUpperCase(), 'Cửa gió khung viền ' + v.tier, it.faceSize ?? '', it.neckSize ?? '', cost, min, null);
        const lu = items.find((x) => x.model === FILTER_PREFIX + it.model);
        if (lu) addItem(vi, it.seq + shift + 1, FILTER_PREFIX + it.model + ' ' + v.tier.toUpperCase(), lu.description, lu.faceSize ?? '', '', lu.costVnd, null, FILTER_MARKUP);
      }
    }
  }
  return prune({ sheet, nodes, items, skipped, models });
}

// Bỏ dòng cha không còn mã nào bên dưới (hoa văn, màu, tiêu đề trống) và đánh lại chỉ số.
function prune(s: SheetOut): SheetOut {
  const keep = new Set<number>();
  for (const it of s.items) for (let n: number | null = it.nodeIndex; n !== null; n = s.nodes[n].parentIndex) keep.add(n);
  const map = new Map<number, number>(); const nodes: ParsedNode[] = [];
  s.nodes.forEach((n, i) => { if (keep.has(i)) { map.set(i, nodes.length); nodes.push({ ...n, parentIndex: n.parentIndex === null ? null : map.get(n.parentIndex) ?? null }); } });
  return { ...s, nodes, items: s.items.map((it) => ({ ...it, nodeIndex: map.get(it.nodeIndex)! })) };
}

export function parseSizedSheets(x: Extract): ParseResult {
  const sheets = x.blocks.filter((b): b is TableBlock => b.type === 'table' && !b.hidden);
  const outs: SheetOut[] = [];
  let seqBase = 0;
  for (const b of sheets) {
    const h = findHeader(b.rows);
    if (!h) continue;
    outs.push(parseOne(b.source.sheet ?? '', b.rows, h, seqBase));
    seqBase += SHEET_SHIFT;
  }
  if (outs.length === 0) return { ok: false, code: 'HEADER_NOT_FOUND' };
  // Bản trích: mọi mã đều có ở một trang tính khác nhiều mã hơn => bỏ cả trang.
  const kept = outs.filter((o) => o.items.length > 0 && !outs.some((p) => p !== o && p.models.size > o.models.size && [...o.models].every((m) => p.models.has(m))));
  const nodes: ParsedNode[] = []; const items: ParsedItem[] = []; const skipped: Skipped[] = [];
  for (const o of kept) {
    const off = nodes.length;
    nodes.push(...o.nodes.map((n) => ({ ...n, parentIndex: n.parentIndex === null ? null : n.parentIndex + off })));
    items.push(...o.items.map((it) => ({ ...it, nodeIndex: it.nodeIndex + off })));
    skipped.push(...o.skipped);
  }
  if (items.length === 0) return { ok: false, code: 'NO_ITEMS' };
  return { ok: true, sheet: kept.map((o) => o.sheet).join(' + '), nodes, items, skipped, accessories: [] };
}
