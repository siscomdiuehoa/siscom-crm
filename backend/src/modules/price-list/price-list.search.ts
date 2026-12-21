// ───── Tìm model trong bảng giá (ô "Thêm model" / gõ mã rồi Enter) — Owner 21/12/2026 "Làm cả 2 mức" ─────
//   Mức 1: tách từng từ, bỏ dấu (đ = d), không cần thứ tự; mỗi từ phải có trong mã + tên + dòng cha (hoặc trong chuỗi bỏ dấu cách / gạch).
//          DN75 = d75 = phi 75; co = cút, tê = tee. Xếp: mã bắt đầu bằng chữ gõ liền > mã chứa chữ gõ liền > còn lại; rồi ít từ khớp
//          giữa từ hơn; rồi thứ tự trong tệp.
//   Mức 2: CHỈ khi mức 1 không ra gì. Mỗi từ (từ 3 ký tự) được sai 1 chữ (từ 7 ký tự: 2; đảo 2 chữ cạnh nhau tính 1) so với một từ
//          hay phần đầu một từ của hàng; phần số phải đúng y nguyên (D76 không gợi ý D75). Kết quả đánh dấu fuzzy => giao diện ghi
//          "gợi ý gần đúng" và không tự thay dòng gõ tay.
export const fold = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[đĐ]/g, 'd').toLowerCase();
// Cách gọi quen (thử trên bảng giá HDPE thật 21/12/2026): tệp ghi "DN75", người lập gõ "d75" / "phi 75" / "Ø75" => cùng là "d75".
const norm = (s: string): string => fold(s).replace(/(^|[^a-z0-9])(?:dn|phi|ø|φ)\s*(?=\d)/g, '$1d');
// Tên gọi khác của cùng một loại phụ kiện: "co" = "cút", "tê" = "tee".
const SYNONYMS: Readonly<Record<string, readonly string[]>> = { co: ['cut'], te: ['tee'], tee: ['te'] };   // không có cut => co: "co" trùng "cổ", "có"
const altsOf = (t: string): readonly string[] => [t, ...(SYNONYMS[t] ?? [])];
const flat = (s: string): string => s.replace(/[^a-z0-9]/g, '');
const isWordChar = (c: string | undefined): boolean => c !== undefined && /[a-z0-9]/.test(c);
// Từ gõ có đứng ở đầu một từ của hàng không ("ong" ở "ống" => có; ở "vòng" => không).
//   Số đứng sau "d" (DN110 => d110) cũng tính là đầu từ: gõ "110" là nói cỡ 110.
function atWordStart(t: string, hay: string): boolean {
  const num = /^\d/.test(t);
  for (let i = hay.indexOf(t); i >= 0; i = hay.indexOf(t, i + 1)) {
    if (!isWordChar(hay[i - 1]) || (num && hay[i - 1] === 'd' && !isWordChar(hay[i - 2]))) return true;
  }
  return false;
}
// Tên khác chỉ tính khi đứng nguyên từ ("co" không khớp "côn").
function wholeWord(t: string, hay: string): boolean {
  for (let i = hay.indexOf(t); i >= 0; i = hay.indexOf(t, i + 1)) if (!isWordChar(hay[i - 1]) && !isWordChar(hay[i + t.length])) return true;
  return false;
}
const hasAlt = (t: string, hay: string, fl: string): boolean => hay.includes(t) || fl.includes(flat(t)) || (SYNONYMS[t] ?? []).some((a) => wholeWord(a, hay));
const digits = (s: string): string => s.replace(/\D/g, '');

export function searchTokens(term: string): string[] {
  return norm(term).split(/\s+/).map((x) => x.replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '')).filter((x) => x.length > 0);
}

// Khoảng cách sửa chữ (thêm / bớt / thay / đảo 2 chữ cạnh nhau); vượt max => max + 1.
export function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev2: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      cur.push(v);
      rowMin = Math.min(rowMin, v);
    }
    if (rowMin > max) return max + 1;
    prev2 = prev; prev = cur;
  }
  return Math.min(prev[b.length], max + 1);
}

const allowed = (t: string): number => (t.length >= 7 ? 2 : t.length >= 3 ? 1 : 0);
// Độ gần của một từ gõ với một hàng: 0 = có sẵn; số lần sửa; null = không gần.
function nearness(t: string, hay: string, words: readonly string[]): number | null {
  if (hay.includes(t)) return 0;
  const max = allowed(t);
  if (max === 0) return null;
  const td = digits(t);
  let best: number | null = null;
  for (const w of words) {
    for (const cand of w.length > t.length ? [w, w.slice(0, t.length)] : [w]) {
      if (digits(cand) !== td) continue;
      const d = editDistance(t, cand, max);
      if (d <= max && (best === null || d < best)) best = d;
    }
  }
  return best;
}

export interface Matches<T> { items: T[]; fuzzy: boolean }
// hayOf = mã + tên + dòng cha (để lọc); ownOf (không bắt buộc) = mã + tên của chính hàng (để xếp: từ chỉ có ở dòng cha tính như khớp giữa từ).
export function findMatches<T>(tokens: readonly string[], items: readonly T[], hayOf: (it: T) => string, modelOf: (it: T) => string, seqOf: (it: T) => number, limit: number, ownOf?: (it: T) => string): Matches<T> {
  if (!tokens.length) return { items: [], fuzzy: false };
  const rows = items.map((it) => { const h = norm(hayOf(it)); return { it, hay: h, flat: flat(h), own: ownOf ? norm(ownOf(it)) : h, model: flat(fold(modelOf(it))) }; });
  const joined = flat(tokens.join(''));
  const exact = rows.filter((r) => tokens.every((t) => hasAlt(t, r.hay, r.flat)));
  if (exact.length) {
    const rank = (m: string) => (joined && m.startsWith(joined) ? 0 : joined && m.includes(joined) ? 1 : 2);
    const misses = (hay: string) => tokens.filter((t) => !altsOf(t).some((a) => atWordStart(a, hay))).length;   // khớp giữa từ xếp sau
    return { items: exact.map((r) => ({ r, k: rank(r.model), m: misses(r.own) })).sort((a, b) => a.k - b.k || a.m - b.m || seqOf(a.r.it) - seqOf(b.r.it)).slice(0, limit).map((x) => x.r.it), fuzzy: false };
  }
  const parts = tokens.flatMap((t) => t.split(/[^a-z0-9]+/)).filter((t) => t.length > 0);   // "tsr-15b" => "tsr", "15b"
  const near: { it: T; d: number }[] = [];
  for (const r of rows) {
    const words = r.hay.split(/[^a-z0-9]+/).filter((w) => w.length > 0);
    let sum = 0;
    for (const t of parts) { const d = nearness(t, r.hay, words); if (d === null) { sum = -1; break; } sum += d; }
    if (sum > 0) near.push({ it: r.it, d: sum });
  }
  return { items: near.sort((a, b) => a.d - b.d || seqOf(a.it) - seqOf(b.it)).slice(0, limit).map((x) => x.it), fuzzy: near.length > 0 };
}
