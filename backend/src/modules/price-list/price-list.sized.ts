// Bảng giá theo KÍCH THƯỚC (cửa gió nhựa — docs/PRICE_LIST_DESIGN.md mục 8, Owner chốt 18/12/2026) — HÀM THUẦN, tính bằng BigInt.
//   Đơn giá = ROUNDUP(giá mua × hệ số riêng của mã × hệ số lợi nhuận, -3). Hệ số riêng: lưới lọc 1,3 (Q5/Q7); cửa: không có (= 1).
//   Cửa có KT mặt không có trong bảng (ví dụ 5600x150, 2400x150): lấy cửa 1000 x cao cùng họ mã, cùng dòng cha;
//     giá mua = giá cửa 1000 × dài / 1000, nhân thêm 1,07 (hao hụt) khi dài ≥ 3800 mm (Owner 18/12/2026); làm tròn LÊN tới đồng.
//     Giá bán tối thiểu tính cùng cách. KT cổ = dài + (độ lệch cổ − mặt của cửa 1000), giữ chiều cao cổ của cửa 1000.
//   Không có cửa 1000 cùng họ => không tự tính (người lập nhập giá tay). Chiều cao khác => không đổi được (chọn đúng mã).
import { familyOf, normSize, sizeOf } from './price-list.parse-sized';
import { parseFactor, parseProfitFactor, profitPrice, PROFIT_FACTOR_DEFAULT } from './price-list.price';
import { findMatches, fold, searchTokens } from './price-list.search';

export const LONG_MIN_MM = 3800;        // từ 3800 mm trở lên nhân hệ số hao hụt
export const WASTE_PERCENT = 107n;      // hệ số hao hụt 1,07
export const BASE_LEN_MM = 1000;

export interface SizedItem { itemKey: string; nodeId: string; model: string; faceSize: string; neckSize: string; costVnd: bigint; minSellVnd: bigint | null }
export type SizedOk = { ok: true; item: SizedItem; costVnd: bigint; minSellVnd: bigint | null; faceSize: string; neckSize: string; derived: boolean };
export type SizedErr = { ok: false; code: 'PRICE_SIZE_MISMATCH' | 'PRICE_SIZE_NO_BASE' };

// Giá mua cửa dài L từ giá cửa 1000: ceil(giá × L / 1000 [× 1,07 khi L ≥ 3800]).
export function lengthCost(cost1000: bigint, len: number): bigint {
  const pct = len >= LONG_MIN_MM ? WASTE_PERCENT : 100n;
  const num = cost1000 * BigInt(len) * pct; const den = BigInt(BASE_LEN_MM) * 100n;
  return (num + den - 1n) / den;
}
// KT cổ của cửa dài: giữ độ lệch dài và chiều cao cổ của cửa gốc. Cổ gốc không phải dạng D x R => để trống.
export function deriveNeck(baseFace: string, baseNeck: string, face: string): string {
  const f0 = sizeOf(baseFace); const n0 = sizeOf(baseNeck); const f = sizeOf(face);
  if (!f0 || !n0 || !f) return '';
  return (f.len + (n0.len - f0.len)) + 'x' + (n0.h + (f.h - f0.h));   // chiều cao khác (130 tính theo 125): giữ độ chênh cổ − mặt
}
const isFilter = (m: string): boolean => /^LUOI\s/i.test(m);
const sameFamily = (a: SizedItem, b: SizedItem): boolean => isFilter(a.model) === isFilter(b.model) && familyOf(a.model) === familyOf(b.model);

// Owner 18/12/2026 (C1=A): chiều cao không có trong bảng => lấy chiều cao nhỏ hơn gần nhất của cùng họ (130 → 125, 200 → 150);
// thấp hơn mọi chiều cao => null (người lập nhập giá tay).
function priceHeight(h: number, fam: readonly SizedItem[]): number | null {
  const hs = fam.map((s) => sizeOf(s.faceSize)?.h).filter((x): x is number => typeof x === 'number');
  if (hs.includes(h)) return h;
  const lower = hs.filter((x) => x < h);
  return lower.length ? Math.max(...lower) : null;
}
// Mã đã chọn + KT mặt người lập gõ => mã dùng để tính giá. siblings: các mã cùng dòng cha (cùng bản bảng giá), gồm cả mã đã chọn.
export function resolveSized(item: SizedItem, siblings: readonly SizedItem[], faceTyped: string | null | undefined): SizedOk | SizedErr {
  const face = normSize(faceTyped ?? '');
  const same: SizedOk = { ok: true, item, costVnd: item.costVnd, minSellVnd: item.minSellVnd, faceSize: item.faceSize, neckSize: item.neckSize, derived: false };
  if (!item.faceSize || !face || face === item.faceSize) return same;
  const want = sizeOf(face); const own = sizeOf(item.faceSize);
  if (!want || !own) return { ok: false, code: 'PRICE_SIZE_MISMATCH' };
  const fam = siblings.filter((s) => sameFamily(s, item));
  if (!fam.some((s) => s.itemKey === item.itemKey)) fam.push(item);
  const h = priceHeight(want.h, fam);
  if (h === null) return { ok: false, code: 'PRICE_SIZE_MISMATCH' };
  const exact = fam.find((s) => s.faceSize === want.len + 'x' + h);
  if (exact && h === want.h) return { ok: true, item: exact, costVnd: exact.costVnd, minSellVnd: exact.minSellVnd, faceSize: exact.faceSize, neckSize: exact.neckSize, derived: false };
  if (exact) {   // cùng dài, chiều cao lẻ (1000x130 => giá 1000x125)
    return { ok: true, item: exact, costVnd: exact.costVnd, minSellVnd: exact.minSellVnd, faceSize: face, neckSize: isFilter(exact.model) ? '' : deriveNeck(exact.faceSize, exact.neckSize, face), derived: true };
  }
  const base = fam.find((s) => s.faceSize === BASE_LEN_MM + 'x' + h);
  if (!base) return { ok: false, code: 'PRICE_SIZE_NO_BASE' };
  return {
    ok: true, item: base, costVnd: lengthCost(base.costVnd, want.len), minSellVnd: base.minSellVnd === null ? null : lengthCost(base.minSellVnd, want.len),
    faceSize: face, neckSize: isFilter(base.model) ? '' : deriveNeck(base.faceSize, base.neckSize, face), derived: true,
  };
}

// Đơn giá có hệ số riêng của mã: ROUNDUP(giá mua × hệ số riêng × hệ số lợi nhuận, -3). markup null => như profitPrice.
const SCALE = 10_000n;
const PRICE_MAX = 999_999_999_999n;
export function markedPrice(costVnd: bigint, markup: string | null, profitScaled: bigint): bigint | null {
  if (!markup) return profitPrice(costVnd, profitScaled);
  const mk = parseFactor(markup);
  if (mk === null) return null;
  const den = SCALE * SCALE * 1000n;
  const v = ((costVnd * mk * profitScaled + den - 1n) / den) * 1000n;
  return v > PRICE_MAX ? null : v;
}

// Owner 18/12/2026: đơn giá cửa = "Giá tối thiểu bán ra cho khách hàng trực tiếp" (theo KT, cửa dài đã nhân chiều dài và 1,07) × hệ số lợi nhuận,
// làm tròn lên nghìn. Mã không có giá tối thiểu (lưới) => giá mua × hệ số riêng × hệ số lợi nhuận (Q7).
export function sizedSellPrice(costVnd: bigint, minSellVnd: bigint | null, markup: string | null, profitScaled: bigint): bigint | null {
  if (minSellVnd === null) return markedPrice(costVnd, markup, profitScaled);
  const den = SCALE * 1000n;   // luôn làm tròn lên nghìn (cửa dài: giá tối thiểu sau nhân chiều dài không tròn)
  const v = ((minSellVnd * profitScaled + den - 1n) / den) * 1000n;
  return v > PRICE_MAX ? null : v;
}

// Đơn giá một dòng bảng giá theo kích thước khi lưu. Cửa: sizedSellPrice với hệ số lợi nhuận (không gửi => 1,02).
// Lưới (Owner 18/12/2026 C3/C4): giá mua × hệ số lưới người lập gửi (ô "Hệ số lưới"), KHÔNG nhân hệ số lợi nhuận; không gửi => hệ số riêng của mã.
// null => hệ số sai (dưới 1 / sai mẫu). markup trả về = hệ số đã dùng cho lưới (lưu vào quote_line.price_markup).
export function sizedLinePrice(model: string, costVnd: bigint, minSellVnd: bigint | null, markup: string | null, priceFactor: string | null | undefined, factorSent: boolean): { sell: bigint | null; markup: string | null } | null {
  if (isFilter(model)) {
    const f = factorSent && priceFactor ? priceFactor : markup ?? '1';
    const sc = parseProfitFactor(f);
    return sc === null ? null : { sell: profitPrice(costVnd, sc), markup: f };
  }
  const pf = parseProfitFactor(priceFactor ?? PROFIT_FACTOR_DEFAULT);
  return pf === null ? null : { sell: sizedSellPrice(costVnd, minSellVnd, markup, pf), markup };
}

// ───── Tìm mã trong bảng giá theo kích thước (ô "Thêm model" / gõ mã rồi Enter) ─────
//   Khớp từng từ (bỏ dấu) trong mã + tên + dòng cha. Lưới chỉ hiện khi có chữ "lưới". Có KT D x R trong chữ gõ: chỉ mã đúng KT mặt;
//   không có mã đúng KT => cửa 1000 x R cùng loại, tính sẵn cho KT đã gõ (resolveSized) — người lập chọn là được dòng cửa dài.
export interface SearchableSized extends SizedItem { description: string; seq: number }
// fuzzy: chỉ có khi là gợi ý gần đúng (gõ sai chữ — price-list.search.ts mức 2).
export interface SizedHit<T extends SearchableSized> { item: T; costVnd: bigint; minSellVnd: bigint | null; faceSize: string; neckSize: string; derived: boolean; fuzzy?: true }
const SIZE_IN_TEXT = /(\d{2,5})\s*[x×*]\s*(\d{2,4})/i;
export function searchSized<T extends SearchableSized>(term: string, items: readonly T[], labelsOf: (nodeId: string) => string, limit: number): SizedHit<T>[] {
  let t = fold(term);
  const m = SIZE_IN_TEXT.exec(t);
  const size = m ? m[1] + 'x' + m[2] : '';
  if (m) t = t.replace(m[0], ' ');
  const tokens = searchTokens(t);
  const wantFilter = tokens.some((x) => x === 'luoi' || x === 'loc');
  const words = tokens.filter((x) => x !== 'luoi' && x !== 'loc');
  const pool = items.filter((it) => isFilter(it.model) === wantFilter);
  const found = words.length ? findMatches(words, pool, (it) => it.model + ' ' + it.description + ' ' + labelsOf(it.nodeId), (it) => it.model, (it) => it.seq, pool.length, (it) => it.model + ' ' + it.description) : { items: [...pool], fuzzy: false };
  const matched = found.items.slice().sort((a, b) => a.seq - b.seq);
  const fz = found.fuzzy ? { fuzzy: true as const } : {};
  const plain = (it: T): SizedHit<T> => ({ item: it, costVnd: it.costVnd, minSellVnd: it.minSellVnd, faceSize: it.faceSize, neckSize: it.neckSize, derived: false, ...fz });
  if (!size) return matched.slice(0, limit).map(plain);
  const exact = matched.filter((it) => it.faceSize === size);
  if (exact.length) return exact.slice(0, limit).map(plain);
  const want = sizeOf(size);
  if (!want) return [];
  const out: SizedHit<T>[] = [];
  const fams = new Map<string, T[]>();   // mỗi họ mã một kết quả: cửa dài / chiều cao lẻ tính từ mã gốc của họ
  for (const it of matched) { const k = (isFilter(it.model) ? 'L|' : 'C|') + familyOf(it.model); const a = fams.get(k) ?? []; a.push(it); fams.set(k, a); }
  for (const group of fams.values()) {
    const r = resolveSized(group[0], group, size);
    if (r.ok) out.push({ item: r.item as T, costVnd: r.costVnd, minSellVnd: r.minSellVnd, faceSize: r.faceSize, neckSize: r.neckSize, derived: true, ...fz });
    if (out.length >= limit) break;
  }
  return out;
}
