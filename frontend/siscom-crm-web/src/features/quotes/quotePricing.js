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
// Số nguyên đã nhóm nghìn ĐÚNG: '1.234', '1.636.000' (nhóm đầu 1–3 chữ số, không bắt đầu bằng 0; các nhóm sau đủ 3 chữ số).
export const GROUPED_INT = /^[1-9]\d{0,2}(\.\d{3})+$/;
const intShaped = (t) => t === '' || /^\d+$/.test(t) || GROUPED_INT.test(t);
// next = prev thêm hoặc bớt ĐÚNG MỘT ký tự (người dùng đang gõ / xoá) => trả ký tự đó; ngược lại (dán, sửa nhiều ký tự) => null.
export function oneCharEdit(prev, next) {
  if (typeof prev !== 'string' || typeof next !== 'string') return null;
  const [a, b] = next.length > prev.length ? [prev, next] : [next, prev];
  if (b.length - a.length !== 1) return null;
  let i = 0; while (i < a.length && a[i] === b[i]) i++;
  return b.slice(i + 1) === a.slice(i) ? b[i] : null;
}
// Phần nguyên (chỉ chữ số và dấu chấm) có được nhóm lại không: chưa có dấu chấm, hoặc đã nhóm đúng, hoặc là MỘT ký tự (không phải dấu chấm)
// vừa gõ / xoá trên số trước đó đã nhóm đúng ('1.234' gõ 5 => '1.2345' => '12.345'; '12.345' xoá 3 => '12.45' => '1.245').
export const regroupable = (ip, prevIp, edited) => !ip.includes('.') || GROUPED_INT.test(ip) || (edited !== null && edited !== '.' && prevIp !== null && intShaped(prevIp));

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
  // Hàng điền sẵn có hệ số khối lượng (mục 32): số lượng = hệ số × tổng (chiều dài × số lượng) các dòng ống, làm tròn LÊN số nguyên; chưa có dòng ống => để trống.
  let len = { n: 0n, d: ONE };
  for (const l of out) { if (areaOf(cfg, l) === null) continue; const Ln = dec(l.extra[cfg.lengthKey]); const q = dec(l.quantity); if (Ln && q) len = add(len, mul(Ln, q)); }
  const out2 = out.map((l) => {
    const f = l.pinned && l.quantityFactor && !l.qtyManual ? dec(l.quantityFactor) : null;
    if (!f) return l;
    const q = len.n === 0n ? '' : ceilInt(mul(f, len)).toString();
    if (l.quantity === q) return l;
    changed = true;
    return { ...l, quantity: q };
  });
  return changed ? out2 : lines;
}

// Gõ vào ô số lượng. Hàng điền sẵn tự tính khối lượng (Owner 07/12/2026): gõ số => giữ số đã gõ (qtyManual, chỉ ở giao diện), không tự tính đè;
// xoá trống => bỏ dấu sửa tay để tự tính lại. Dòng khác: chỉ đổi số lượng.
export const editQty = (l, val) => (l.quantityFactor ? { ...l, quantity: val, qtyManual: String(val == null ? '' : val).trim() !== '' } : { ...l, quantity: val });

// Ba tham số sửa được, lấy từ cấu hình đi kèm phiên bản / bản nháp; không có cấu hình => null.
export function pricingOf(v) {
  const c = v && v.pricing;
  if (!usable(c)) return null;
  const o = {}; for (const k of SALE_KEYS) o[k] = c[k] == null ? '' : k === 'exchangeRate' ? liveRate(String(c[k]).replace('.', ',')) : String(c[k]);
  return o;
}
// Tỷ giá là SỐ TIỀN nên theo quy tắc ô tiền (Owner 04/12/2026): hiện dấu chấm hàng nghìn ngay khi gõ, phẩy là thập phân ('25000' => '25.000').
// prev = giá trị ngay trước của ô. PR278-R1-BIZ-01: phần nguyên có dấu chấm sai nhóm nghìn ('1.5', '12.34') => giữ nguyên để báo lỗi.
// Hiển thị số thập phân (chuỗi dạng máy chủ '18312.57') theo kiểu Việt Nam: dấu chấm hàng nghìn, dấu phẩy thập phân => '18.312,57'. Không qua Number.
export const vnDec = (s) => { const t = String(s == null ? '' : s); const m = /^(\d+)(?:\.(\d+))?$/.exec(t); return m ? group(m[1]) + (m[2] !== undefined ? ',' + m[2] : '') : t.replace('.', ','); };
export function liveRate(s, prev, typed = false) {
  const raw = String(s == null ? '' : s); const t = raw.replace(/\s+/g, ''); const m = /^([\d.]*)(,\d*)?$/.exec(t);
  if (!m || !/\d/.test(m[1])) return raw;
  const p = prev == null ? null : String(prev).replace(/\s+/g, ''); const pm = p === null ? null : /^([\d.]*)(,\d*)?$/.exec(p);
  if (!regroupable(m[1], pm ? pm[1] : null, pm && typed ? oneCharEdit(p, t) : null)) return raw;
  return group(m[1].replace(/\./g, '').replace(/^0+(?=\d)/, '')) + (m[2] || '');
}
// Tỷ giá viết đúng: chữ số trơn hoặc nhóm nghìn đúng, có thể thêm phẩy + phần thập phân.
const RATE_OK = /^(\d+|[1-9]\d{0,2}(\.\d{3})+)(,\d+)?$/;
export const rateOk = (s) => RATE_OK.test(String(s == null ? '' : s).trim());
// Chuẩn hoá để gửi máy chủ / để tính: tỷ giá viết đúng => bỏ dấu chấm hàng nghìn, phẩy thành chấm; viết sai => giữ nguyên (kiểm dữ liệu báo lỗi);
// tham số khác => phẩy thành chấm.
export const normParam = (s, k) => {
  const t = String(s == null ? '' : s).trim();
  if (k !== 'exchangeRate') return t.replace(',', '.');
  return RATE_OK.test(t) ? t.replace(/\./g, '').replace(',', '.') : t;
};
// Ba tham số đang gõ trên màn hình => dạng dùng để tính; tỷ giá viết sai => '' (không tính giá từ một số đoán).
export const calcParams = (p) => { const o = {}; for (const k of SALE_KEYS) o[k] = k === 'exchangeRate' && !rateOk((p || {})[k]) ? '' : normParam((p || {})[k], k); return o; };
export function validatePricing(p) {
  const e = {};
  if (!p) return e;
  for (const k of SALE_KEYS) if (!/^\d{1,9}(\.\d{1,4})?$/.test(normParam(p[k], k)) || /^0+(\.0+)?$/.test(normParam(p[k], k))) e['pricing.' + k] = 'Nhập số dương, tối đa 4 chữ số thập phân.';
  if (!e['pricing.exchangeRate'] && !rateOk(p.exchangeRate)) e['pricing.exchangeRate'] = 'Tỷ giá: dấu chấm tách nhóm 3 chữ số (25.000), dấu phẩy cho phần thập phân.';
  return e;
}
