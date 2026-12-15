// Bảng giá (docs/PRICE_LIST_DESIGN.md mục 2.4, 3) — HÀM THUẦN tính giá bán từ giá nhập và hệ số. Chỉ máy chủ gọi; giá nhập và hệ số
// không bao giờ tới AI (QĐ-11). Hệ số chỉ quote.cost; giá nhập: thêm người lập / đọc báo giá (Owner 12/12/2026, PRICE_LIST_DESIGN mục 5).
//   Giá bán = ROUNDUP(giá nhập × hệ số, -3) — giống công thức tệp Excel của Owner (làm tròn LÊN hàng nghìn). Tính bằng BigInt.
//   Hệ số: chuỗi thập phân > 0, tối đa 5 chữ số nguyên + 4 chữ số thập phân (cột numeric(9,4)).
//   Khoá hệ số: 'ALL' (chung) | 'N:<khoá dòng cha>' | 'I:<khoá model>'. Gần model nhất thắng.

export const FACTOR_PATTERN = /^\d{1,5}(\.\d{1,4})?$/;
const SCALE = 10_000n;
const THOUSAND = 1_000n;
const PRICE_MAX = 999_999_999_999n;

export const FACTOR_ALL = 'ALL';
export const factorKeyOfNode = (nodeKey: string): string => 'N:' + nodeKey;
export const factorKeyOfItem = (itemKey: string): string => 'I:' + itemKey;
export const isFactorTarget = (k: string): boolean => k === FACTOR_ALL || /^[NI]:[0-9a-f]{64}$/.test(k);

// Hệ số => số nguyên nhân 10^4; null nếu sai mẫu hoặc bằng 0.
export function parseFactor(s: string): bigint | null {
  if (typeof s !== 'string' || !FACTOR_PATTERN.test(s)) return null;
  const [i, f = ''] = s.split('.');
  const v = BigInt(i) * SCALE + BigInt((f + '0000').slice(0, 4));
  return v > 0n ? v : null;
}

// Giá bán một đơn vị; null nếu vượt trần đơn giá của dòng báo giá.
export function sellPrice(costVnd: bigint, factorScaled: bigint): bigint | null {
  const denom = SCALE * THOUSAND;
  const v = ((costVnd * factorScaled + denom - 1n) / denom) * THOUSAND;
  return v > PRICE_MAX ? null : v;
}

// ───── Hệ số lợi nhuận của báo giá (Owner 14/12/2026, PRICE_LIST_DESIGN mục 2.4) ─────
// Nhân viên nhập trên báo giá (mặc định 1,02), THAY cho hệ số Quản trị khi tính đơn giá dòng bảng giá. Không dưới 1; đúng 1 => đơn giá = giá nhập
// (để xuất ra xem tổng giá mua vào). Lưu ở quote_line.price_factor numeric(6,4). Không bao giờ gửi cho AI (QĐ-11).
export const PROFIT_FACTOR_DEFAULT = '1.02';
export const PROFIT_FACTOR_PATTERN = /^\d{1,2}(\.\d{1,4})?$/;
// Hệ số lợi nhuận => số nguyên nhân 10^4; null nếu sai mẫu hoặc dưới 1.
export function parseProfitFactor(s: unknown): bigint | null {
  if (typeof s !== 'string' || !PROFIT_FACTOR_PATTERN.test(s)) return null;
  const [i, f = ''] = s.split('.');
  const v = BigInt(i) * SCALE + BigInt((f + '0000').slice(0, 4));
  return v >= SCALE ? v : null;
}
// Đơn giá theo hệ số lợi nhuận: hệ số đúng 1 => đúng giá nhập; còn lại = làm tròn LÊN hàng nghìn (như sellPrice). null nếu vượt trần.
export function profitPrice(costVnd: bigint, factorScaled: bigint): bigint | null {
  if (factorScaled === SCALE) return costVnd > PRICE_MAX ? null : costVnd;
  return sellPrice(costVnd, factorScaled);
}

export type FactorSource = 'ITEM' | 'NODE' | 'ALL';
// nodeKeys: khoá các dòng cha của model, từ SÂU NHẤT lên gốc.
export function resolveFactor(factors: ReadonlyMap<string, string>, itemKey: string, nodeKeys: readonly string[]): { factor: string; source: FactorSource } | null {
  const own = factors.get(factorKeyOfItem(itemKey));
  if (own !== undefined) return { factor: own, source: 'ITEM' };
  for (const k of nodeKeys) {
    const f = factors.get(factorKeyOfNode(k));
    if (f !== undefined) return { factor: f, source: 'NODE' };
  }
  const all = factors.get(FACTOR_ALL);
  return all === undefined ? null : { factor: all, source: 'ALL' };
}
