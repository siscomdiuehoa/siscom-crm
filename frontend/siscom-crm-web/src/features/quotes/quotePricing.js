// Báo giá — tự tính đơn giá theo cấu hình của loại báo giá (docs/QUOTES_DESIGN.md mục 28). Phần thuần: không React / DOM.
// Kiểu DUCT_AREA (ống gió vải): diện tích một ống S = pi × D(mm)/1000 × (L(m) + phần cộng thêm);
//   đơn giá = S × giá tính (USD/m²) × tỷ giá × hệ số, làm tròn LÊN nghìn đồng;  giá vốn = S × giá mua (USD/m²) × tỷ giá, làm tròn đồng.
// Mọi phép tính dùng PHÂN SỐ số nguyên (BigInt) — không dùng số thực, theo quy tắc tiền của dự án. Giá trị cấu hình do máy chủ trả về;
// tệp này không chứa con số nào của doanh nghiệp.

// Ba tham số người lập báo giá sửa được trên từng báo giá; phần còn lại của cấu hình chỉ xem.
export const SALE_KEYS = ['factor', 'exchangeRate', 'calcUsdPerM2'];
export const SALE_LABELS = { factor: 'Hệ số', exchangeRate: 'Tỷ giá (đ / USD)', calcUsdPerM2: 'Giá tính (USD / m²)' };

const ONE = 1n;
// Chuỗi số thập phân không âm ("5.4", "5,4", "470") => phân số { n, d }; sai dạng => null. Dấu phẩy được hiểu là dấu thập phân.
function dec(v) {
  const t = String(v == null ? '' : v).trim().replace(',', '.');
  const m = /^(\d{1,12})(?:\.(\d{1,6}))?$/.exec(t);
  if (!m) return null;
  const frac = m[2] || '';
  return { n: BigInt(m[1] + frac), d: 10n ** BigInt(frac.length) };
}
const mul = (a, b) => ({ n: a.n * b.n, d: a.d * b.d });
const add = (a, b) => ({ n: a.n * b.d + b.n * a.d, d: a.d * b.d });
const gt = (a, b) => a.n * b.d > b.n * a.d;
const roundInt = (a) => (2n * a.n + a.d) / (2n * a.d);            // làm tròn tới đơn vị (nửa lên)
const ceilInt = (a) => (a.n + a.d - ONE) / a.d;                    // làm tròn lên
const fixed2 = (a) => { const c = roundInt({ n: a.n * 100n, d: a.d }).toString().padStart(3, '0'); return c.slice(0, -2) + '.' + c.slice(-2); };
const group = (digits) => digits.replace(/\B(?=(\d{3})+$)/g, '.');

const usable = (cfg) => !!cfg && cfg.kind === 'DUCT_AREA' && typeof cfg.diameterKey === 'string' && typeof cfg.lengthKey === 'string';
// Diện tích một ống (m²) của dòng; null khi dòng không phải dòng hàng hoặc thiếu / sai đường kính, chiều dài.
function areaOf(cfg, line) {
  if (!usable(cfg) || !line || line.kind !== 'ITEM') return null;
  const x = line.extra || {};
  const D = dec(x[cfg.diameterKey]); const Ln = dec(x[cfg.lengthKey]); const pi = dec(cfg.pi); const ex = dec(cfg.extraLengthM);
  if (!D || !Ln || !pi || !ex || D.n === 0n || Ln.n === 0n) return null;
  return mul(mul(pi, { n: D.n, d: D.d * 1000n }), add(Ln, ex));
}

// Dòng này có được tự tính giá không (đủ đường kính + chiều dài hợp lệ).
export const isPriced = (cfg, line) => areaOf(cfg, line) !== null;

// Đơn giá và giá vốn của MỘT ống, dạng chuỗi chữ số. bulk = đơn hàng vượt ngưỡng đơn lớn. null khi dòng không tự tính;
// tham số còn thiếu / sai (đang gõ dở) => chuỗi rỗng ở giá trị phụ thuộc tham số đó.
export function priceLine(cfg, line, bulk) {
  const S = areaOf(cfg, line);
  if (S === null) return null;
  const rate = dec(cfg.exchangeRate); const calc = dec(cfg.calcUsdPerM2); const factor = dec(cfg.factor); const cost = dec(bulk ? cfg.bulkCostUsdPerM2 : cfg.costUsdPerM2);
  const pos = (f) => !!f && f.n > 0n;
  const price = pos(rate) && pos(calc) && pos(factor) ? mul(mul(mul(S, calc), rate), factor) : null;
  return {
    unitPriceVnd: price ? (ceilInt({ n: price.n, d: price.d * 1000n }) * 1000n).toString() : '',
    costPriceVnd: pos(rate) && pos(cost) ? roundInt(mul(mul(S, cost), rate)).toString() : '',
  };
}

// Tổng diện tích và tổng tiền mua vào (theo giá mua thường) của các dòng ống => có vượt ngưỡng đơn lớn không.
function totals(cfg, lines) {
  let area = { n: 0n, d: ONE };
  for (const l of lines || []) {
    const S = areaOf(cfg, l); const q = S ? dec(l.quantity) : null;
    if (S && q) area = add(area, mul(S, q));
  }
  const cost = usable(cfg) ? dec(cfg.costUsdPerM2) : null; const limit = usable(cfg) ? dec(cfg.bulkThresholdUsd) : null;
  const purchase = cost ? mul(area, cost) : { n: 0n, d: ONE };
  return { area, purchase, bulk: !!(cost && limit && gt(purchase, limit)) };
}
export function pricingInfo(cfg, lines) {
  const t = totals(cfg, lines);
  return { bulk: t.bulk, areaM2: fixed2(t.area), purchaseUsd: fixed2(t.purchase) };
}

// Tính lại đơn giá / giá vốn cho mọi dòng tự tính (withCost = false: người không được xem giá vốn => không đụng ô giá vốn). Không có cấu hình hoặc không dòng nào đổi => trả ĐÚNG mảng cũ (để giao diện không lặp vô hạn).
export function reprice(cfg, lines, withCost = true) {
  if (!usable(cfg) || !Array.isArray(lines)) return lines;
  const bulk = totals(cfg, lines).bulk;
  let changed = false;
  const out = lines.map((l) => {
    const p = priceLine(cfg, l, bulk);
    if (!p) return l;
    const unit = group(p.unitPriceVnd); const cost = withCost ? group(p.costPriceVnd) : l.costPriceVnd;
    if (l.unitPriceVnd === unit && l.costPriceVnd === cost) return l;
    changed = true;
    return { ...l, unitPriceVnd: unit, costPriceVnd: cost };
  });
  return changed ? out : lines;
}

// Ba tham số sửa được, lấy từ cấu hình đi kèm phiên bản / bản nháp; không có cấu hình => null.
export function pricingOf(v) {
  const c = v && v.pricing;
  if (!usable(c)) return null;
  const o = {}; for (const k of SALE_KEYS) o[k] = c[k] == null ? '' : String(c[k]);
  return o;
}
// Chuẩn hoá để gửi máy chủ: dấu phẩy => dấu chấm, bỏ khoảng trắng.
export const normParam = (s) => String(s == null ? '' : s).trim().replace(',', '.');
export function validatePricing(p) {
  const e = {};
  if (!p) return e;
  for (const k of SALE_KEYS) if (!/^\d{1,9}(\.\d{1,4})?$/.test(normParam(p[k])) || /^0+(\.0+)?$/.test(normParam(p[k]))) e['pricing.' + k] = 'Nhập số dương, tối đa 4 chữ số thập phân.';
  return e;
}
