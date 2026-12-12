import type { Cell, Row } from '../file-reader';

// Hàng đi kèm (Owner 11/12/2026, docs/PRICE_LIST_DESIGN.md mục 2.5): trong tệp giá, SL của hàng đi kèm (điều khiển, mặt nạ, bộ nối,
// phin lọc…) là CÔNG THỨC ở cột "Số lượng" tính từ SL các model khác. Ở đây đọc công thức đó thành quy tắc: hàng nào đi kèm, theo những
// model nào, có ô chọn bật / tắt không. Chỉ đọc vài dạng cố định; dạng khác => không thành quy tắc (liệt kê để Quản trị xem).
//   SUM(ref, ref, ...)                  ref = ô hoặc vùng của cột Số lượng ($ tuỳ ý)
//   SUMIF(vùng mã, "mã" | ô, vùng SL)    nguồn = model có mã đó ở cột mã nhóm (vùng SL cùng hàng với vùng mã)
//   IF($A$n=TRUE, <một trong hai dạng trên>, 0)   ô chọn: TRUE bật / FALSE tắt mặc định
// Chỉnh theo chữ trong ô (Owner chọn "làm theo chữ ghi trong ô"): ô chọn của hàng khác => ô chọn của chính hàng; mô tả ghi đúng mã model
// => nguồn là các model đó; mô tả ghi họ model (FXFQ, FXCQ20-40…) => bỏ model nguồn ngoài các họ đó. Mỗi chỗ chỉnh được ghi lại.

export type AccessoryFix = { code: 'CHECKBOX_OWN_ROW' | 'NAMED_MODELS' | 'NAMED_FAMILIES'; detail: string };
// target / sources: chỉ số trong danh sách model; group: các quy tắc có ô chọn và cùng nguồn chung một nhóm (chọn một trong nhóm).
export interface ParsedAccessory { target: number; sources: number[]; optional: boolean; on: boolean; group: number; fixes: AccessoryFix[] }
export interface AccessoryItem { seq: number; model: string; description: string }

type Ref = { col: string; row: number };
type Part = { kind: 'range'; col: string; r1: number; r2: number } | { kind: 'sumif'; keyCol: string; r1: number; r2: number; crit: string | Ref; sumCol: string; s1: number; s2: number };
interface Formula { check: Ref | null; parts: Part[] }

const FORMULA_MAX = 2000;
const REF = String.raw`\$?([A-Z]{1,3})\$?(\d{1,7})`;
const RANGE = new RegExp(`^${REF}(?::${REF})?$`);
const toRef = (m: RegExpExecArray, i: number): Ref => ({ col: m[i], row: Number(m[i + 1]) });

// Tách đối số ở cấp ngoài cùng (không tách dấu phẩy trong ngoặc / chuỗi).
function args(s: string): string[] | null {
  const out: string[] = []; let depth = 0; let q = false; let cur = '';
  for (const ch of s) {
    if (ch === '"') q = !q;
    if (!q && ch === '(') depth++;
    if (!q && ch === ')') depth--;
    if (depth < 0) return null;
    if (!q && depth === 0 && ch === ',') { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  if (q || depth !== 0) return null;
  out.push(cur.trim());
  return out;
}
function call(s: string, name: string): string[] | null {
  const m = new RegExp(`^${name}\\((.*)\\)$`, 'i').exec(s);
  return m ? args(m[1]) : null;
}
function range(s: string): { col: string; r1: number; r2: number } | null {
  const m = RANGE.exec(s.toUpperCase());
  if (!m) return null;
  const a = toRef(m, 1); const b = m[3] ? toRef(m, 3) : a;
  if (a.col !== b.col || b.row < a.row) return null;
  return { col: a.col, r1: a.row, r2: b.row };
}
function sumPart(s: string): Part[] | null {
  const sum = call(s, 'SUM');
  if (sum) {
    const parts: Part[] = [];
    for (const a of sum) { const r = range(a); if (!r) return null; parts.push({ kind: 'range', ...r }); }
    return parts.length ? parts : null;
  }
  const si = call(s, 'SUMIF');
  if (si && si.length === 3) {
    const k = range(si[0]); const v = range(si[2]);
    if (!k || !v || v.r2 - v.r1 !== k.r2 - k.r1) return null;
    const lit = /^"([^"]*)"$/.exec(si[1]);
    const cref = lit ? null : RANGE.exec(si[1].toUpperCase());
    const crit: string | Ref | null = lit ? lit[1] : cref && !cref[3] ? toRef(cref, 1) : null;
    if (crit === null) return null;
    return [{ kind: 'sumif', keyCol: k.col, r1: k.r1, r2: k.r2, crit, sumCol: v.col, s1: v.r1, s2: v.r2 }];
  }
  const one = range(s);
  return one ? [{ kind: 'range', ...one }] : null;
}
export function parseQtyFormula(raw: string): Formula | null {
  const s = raw.replace(/^=/, '').replace(/\s+/g, '');
  if (!s || s.length > FORMULA_MAX) return null;
  const iff = call(s, 'IF');
  if (iff) {
    if (iff.length < 2 || iff.length > 3 || (iff.length === 3 && iff[2] !== '0')) return null;
    const c = new RegExp(`^${REF}(?:=TRUE)?$`, 'i').exec(iff[0].toUpperCase());
    if (!c) return null;
    const parts = sumPart(iff[1]);
    return parts ? { check: toRef(c, 1), parts } : null;
  }
  const parts = sumPart(s);
  return parts ? { check: null, parts } : null;
}

const letter = (col: number): string => { let s = ''; let n = col + 1; while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); } return s; };
const refOf = (c: Cell, rowN: number): string => (c.ref ? c.ref.toUpperCase() : letter(c.col) + rowN);
const TOKEN = /\b[A-Z][A-Z0-9-]*[A-Z0-9]\b/g;
const famOf = (t: string): string | null => { const m = /^[A-Z]{3,}/.exec(t); return m ? m[0] : null; };
const sameSet = (a: number[], b: number[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

// rows: các hàng sau hàng tiêu đề; qtyCol: cột "Số lượng" (theo hàng tiêu đề) hoặc null; items: model đã đọc (seq = số hàng Excel).
// bad: số hàng có công thức ở cột Số lượng nhưng không đọc được thành quy tắc.
export function readAccessories(rows: readonly Row[], qtyCol: number | null, items: readonly AccessoryItem[]): { accessories: ParsedAccessory[]; bad: number[] } {
  const accessories: ParsedAccessory[] = []; const bad: number[] = [];
  if (qtyCol === null) return { accessories, bad };
  const byRef = new Map<string, Cell>();
  for (const r of rows) for (const c of r.cells) byRef.set(refOf(c, r.n), c);
  const at = (col: string, row: number): Cell | undefined => byRef.get(col + row);
  const itemAt = new Map<number, number>();
  items.forEach((it, i) => itemAt.set(it.seq, i));
  const rowOf = new Map<number, Row>(rows.map((r) => [r.n, r]));
  const modelU = items.map((it) => it.model.toUpperCase());

  items.forEach((it, target) => {
    const qc = rowOf.get(it.seq)?.cells.find((c) => c.col === qtyCol);
    if (!qc || !qc.formula) return;
    const own = refOf(qc, it.seq).replace(/\d+$/, '');
    const f = parseQtyFormula(qc.formula);
    let src: number[] = [];
    if (f) {
      for (const p of f.parts) {
        if (p.kind === 'range') {
          if (p.col !== own) { src = []; break; }
          for (let r = p.r1; r <= p.r2; r++) { const i = itemAt.get(r); if (i !== undefined) src.push(i); }
        } else {
          if (p.sumCol !== own) { src = []; break; }
          const crit = typeof p.crit === 'string' ? p.crit : (at(p.crit.col, p.crit.row)?.text ?? '');
          for (let r = p.r1; r <= p.r2; r++) {
            if ((at(p.keyCol, r)?.text ?? '').trim() !== crit.trim()) continue;
            const i = itemAt.get(p.s1 + (r - p.r1)); if (i !== undefined) src.push(i);
          }
        }
      }
    }
    src = Array.from(new Set(src.filter((i) => i !== target))).sort((a, b) => a - b);
    if (!f || src.length === 0) { bad.push(it.seq); return; }

    const fixes: AccessoryFix[] = [];
    let check = f.check;
    if (check && check.row !== it.seq && at(check.col, it.seq)?.rawType === 'boolean') {
      fixes.push({ code: 'CHECKBOX_OWN_ROW', detail: `${check.col}${check.row} → ${check.col}${it.seq}` });
      check = { col: check.col, row: it.seq };
    }
    const on = check ? at(check.col, check.row)?.raw === true : true;

    const self = modelU[target];
    const tokens = Array.from(new Set((it.description.toUpperCase().match(TOKEN) ?? []).filter((t) => t !== self)));
    const exact = tokens.filter((t) => modelU.some((m, i) => i !== target && m === t));
    if (exact.length) {
      const named = modelU.map((m, i) => (i !== target && exact.includes(m) ? i : -1)).filter((i) => i >= 0);
      if (!sameSet(named, src)) { fixes.push({ code: 'NAMED_MODELS', detail: exact.join(', ') }); src = named; }
    } else {
      const fams = Array.from(new Set(tokens.map(famOf).filter((x): x is string => !!x && modelU.some((m, i) => i !== target && m.startsWith(x)))));
      if (fams.length) {
        const keep = src.filter((i) => fams.some((x) => modelU[i].startsWith(x)));
        if (keep.length && keep.length < src.length) {
          const gone = Array.from(new Set(src.filter((i) => !keep.includes(i)).map((i) => famOf(modelU[i]) ?? modelU[i])));
          fixes.push({ code: 'NAMED_FAMILIES', detail: gone.join(', ') });
          src = keep;
        }
      }
    }
    accessories.push({ target, sources: src, optional: !!check, on, group: -1, fixes });
  });

  let groups = 0;
  accessories.forEach((a, i) => {
    const mate = a.optional ? accessories.slice(0, i).find((b) => b.optional && sameSet(b.sources, a.sources)) : undefined;
    a.group = mate ? mate.group : groups++;
  });
  return { accessories, bad };
}

// Lưu vào price_list_version.accessories (JSONB) theo KHOÁ model (item_key) — khoá ổn định giữa các bản, dòng báo giá mang đúng khoá này (priceKey).
export interface StoredAccessory { target: string; sources: string[]; optional: boolean; on: boolean; group: number; fixes: AccessoryFix[] }
export function storedAccessories(r: { items: readonly { key: string }[]; accessories: readonly ParsedAccessory[] }): StoredAccessory[] {
  return r.accessories.map((a) => ({ target: r.items[a.target].key, sources: a.sources.map((i) => r.items[i].key), optional: a.optional, on: a.on, group: a.group, fixes: a.fixes.map((f) => ({ ...f })) }));
}
const FIX_CODES = new Set(['CHECKBOX_OWN_ROW', 'NAMED_MODELS', 'NAMED_FAMILIES']);
const isStr = (v: unknown): v is string => typeof v === 'string';
// Đọc lại từ CSDL: phần tử sai dạng thì bỏ (không làm hỏng cả bảng giá).
export function readStoredAccessories(json: unknown): StoredAccessory[] {
  if (!Array.isArray(json)) return [];
  const out: StoredAccessory[] = [];
  for (const a of json as unknown[]) {
    if (!a || typeof a !== 'object') continue;
    const x = a as Record<string, unknown>;
    if (!isStr(x.target) || !Array.isArray(x.sources) || !x.sources.every(isStr) || typeof x.optional !== 'boolean' || typeof x.on !== 'boolean' || !Number.isInteger(x.group)) continue;
    const fixes = Array.isArray(x.fixes) ? (x.fixes as unknown[]).filter((f): f is AccessoryFix => !!f && typeof f === 'object' && FIX_CODES.has((f as AccessoryFix).code) && isStr((f as AccessoryFix).detail)) : [];
    out.push({ target: x.target, sources: x.sources as string[], optional: x.optional, on: x.on, group: x.group as number, fixes: fixes.map((f) => ({ code: f.code, detail: f.detail })) });
  }
  return out;
}
