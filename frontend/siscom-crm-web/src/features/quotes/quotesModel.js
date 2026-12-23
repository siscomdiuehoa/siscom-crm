// Báo giá Q7 — model THUẦN của giao diện (docs/QUOTES_DESIGN.md mục 6, 10). Không React / DOM / mạng / bộ nhớ trình duyệt.
// Tiền và số lượng luôn là CHUỖI (API trả chuỗi vì tổng có thể vượt số nguyên an toàn của JavaScript); mọi phép tính dùng BigInt, không Number.
// Tạm tính ở đây CHỈ để người soạn thấy ngay; số chính thức luôn là số máy chủ trả về sau khi lưu (máy chủ bỏ qua mọi tổng của trình duyệt).

import { faceOfExtra, FILTER_FACTOR_DEFAULT, isFilterRow, parseProfitFactor, plNumbers, profitFactorText } from './priceListModel.js';
import { SALE_KEYS, normParam, pricingOf, validatePricing, regroupable, oneCharEdit } from './quotePricing.js';

const QTY_RE = /^([0-9]{1,6})(?:\.([0-9]{1,3}))?$/;
const VND_RE = /^[0-9]{1,12}$/;
export const MAX_LINES = 300;
const MAX_SUBTOTAL = 9000000000000000n;

// Ô số lượng kiểu Việt Nam: có dấu phẩy => phẩy là thập phân, chấm là hàng nghìn; không có phẩy => chấm là thập phân. Trả chuỗi theo mẫu API.
// Có dấu phẩy => phẩy là thập phân; phần nguyên chỉ được bỏ dấu chấm khi tách ĐÚNG từng nhóm 3 chữ số ('1.234,5').
// Sai nhóm ('1.2,5', '1.2.3,5') hoặc nhiều dấu phẩy => giữ nguyên để kiểm dữ liệu báo lỗi, không âm thầm hiểu thành số khác (Q7-R1-01).
export function normQty(s) {
  const t = String(s == null ? '' : s).replace(/\s+/g, '');
  const m = /^(\d+|\d{1,3}(?:\.\d{3})+),(\d*)$/.exec(t);
  return m ? m[1].replace(/\./g, '') + '.' + m[2] : t;
}
// Ô tiền: bỏ dấu phân cách nghìn (chấm, phẩy, khoảng trắng) CHỈ khi nó tách đúng từng nhóm 3 chữ số ('1.636.000'); '1.5' giữ nguyên => báo lỗi,
// không âm thầm hiểu thành 15.
export function normVnd(s) {
  const t = String(s == null ? '' : s).trim();
  return /^[1-9]\d{0,2}([.,\s]\d{3})+$/.test(t) ? t.replace(/[.,\s]/g, '') : t;   // '0.500' không phải nhóm nghìn (PR278-R1-BIZ-01)
}

// Nhóm nghìn trên CHUỖI chữ số (không qua Number).
const group = (digits) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
// Ô tiền KHI ĐANG GÕ (Owner 04/12/2026 — quy tắc cho mọi ô tiền): '15000' => '15.000'. prev = giá trị ngay trước của ô.
// PR278-R1-BIZ-01: dấu chấm sai nhóm nghìn ('1.5', '12.34' khi dán / gõ cả chuỗi) => GIỮ NGUYÊN để bước kiểm dữ liệu báo lỗi, không âm thầm thành 15 / 1234.
export function liveVnd(s, prev, typed = false) {
  const raw = String(s == null ? '' : s); const t = raw.replace(/\s/g, '');
  if (!/^[\d.]+$/.test(t)) return raw;
  const p = prev == null ? null : String(prev).replace(/\s/g, '');
  if (!regroupable(t, p, typed ? oneCharEdit(p, t) : null)) return raw;
  const d = t.replace(/\./g, '');
  return d === '' ? raw : group(d.replace(/^0+(?=\d)/, ''));
}
export function fmtVnd(v) {
  if (v === null || v === undefined || v === '') return '—';
  const s = String(v); const neg = s.startsWith('-');
  return (neg ? '-' : '') + group(neg ? s.slice(1) : s);
}
// Số lượng chuỗi '2.5' => '2,5'; '8000' => '8.000'.
export function fmtQty(v) {
  if (v === null || v === undefined || v === '') return '—';
  const [w, f] = String(v).split('.');
  return group(w) + (f ? ',' + f : '');
}

const qtyOf = (s) => { const m = QTY_RE.exec(normQty(s)); if (!m) return null; const q = BigInt(m[1]) * 1000n + BigInt((m[2] || '').padEnd(3, '0')); return q > 0n ? q : null; };
const vndOf = (s) => { const t = normVnd(s); return VND_RE.test(t) ? BigInt(t) : null; };
const vatOf = (base, p) => (base * BigInt(p) + 50n) / 100n;

// Tạm tính (cùng công thức với máy chủ, mục 6). vatMode QUOTE: mọi dòng hàng dùng topVat. Dòng sai số lượng / đơn giá => thành tiền null, không tính, ok=false.
// Chưa chọn VAT (Owner 07/12/2026): thành tiền = SL × đơn giá VẪN hiện và vào tổng trước VAT, chỉ không có tiền thuế; ok=false.
export function previewTotals(lines, vatMode, topVat) {
  let base8 = 0n; let base10 = 0n; let baseNoVat = 0n; let ok = true;
  const amounts = (lines || []).map((l) => {
    if (l.kind !== 'ITEM') return null;
    const q = qtyOf(l.quantity); const p = vndOf(l.unitPriceVnd);
    const vat = vatMode === 'QUOTE' ? topVat : l.vatPercent;
    if (q === null || p === null) { ok = false; return null; }
    const a = (q * p + 500n) / 1000n;
    if (vat === 8) base8 += a; else if (vat === 10) base10 += a; else { baseNoVat += a; ok = false; }
    return a.toString();
  });
  const subtotal = base8 + base10 + baseNoVat;
  if (subtotal > MAX_SUBTOTAL) ok = false;
  const vat8 = vatOf(base8, 8); const vat10 = vatOf(base10, 10);
  return { ok, base8: base8.toString(), base10: base10.toString(), vat8: vat8.toString(), vat10: vat10.toString(), subtotal: subtotal.toString(), total: (subtotal + vat8 + vat10).toString(), amounts };
}

// Lãi gộp tạm tính (mục 6, QB23): chỉ trên dòng hàng ĐÃ NHẬP giá vốn; cùng làm tròn với thành tiền. amounts = kết quả previewTotals.
export function previewMargin(lines, amounts) {
  let itemLines = 0; let costedLines = 0; let costed = 0n; let cost = 0n;
  (lines || []).forEach((l, i) => {
    if (l.kind !== 'ITEM') return;
    itemLines++;
    const c = String(l.costPriceVnd || '').trim() === '' ? null : vndOf(l.costPriceVnd); const q = qtyOf(l.quantity); const a = amounts[i];
    if (c === null || q === null || a === null || a === undefined) return;
    costedLines++; costed += BigInt(a); cost += (q * c + 500n) / 1000n;
  });
  return { itemLines, costedLines, costedAmountVnd: costed.toString(), costVnd: cost.toString(), grossProfitVnd: (costed - cost).toString() };
}

// Kiểm tại chỗ (máy chủ vẫn kiểm lại đầy đủ). Khoá lỗi trùng khoá của máy chủ (lines[i].field) để một chỗ hiển thị cho cả hai. Không lặp lại giá trị.
export function validateDraft(f) {
  const e = { ...validatePricing(f.pricing) };   // tham số tính giá (mục 28) — chỉ có ở loại báo giá có cấu hình
  const lines = f.lines || [];
  if (lines.length > MAX_LINES) { e.lines = 'Tối đa ' + MAX_LINES + ' dòng mỗi phiên bản.'; return e; }
  if (f.vatMode === 'QUOTE' && f.vatPercent !== 8 && f.vatPercent !== 10 && lines.some((l) => l.kind === 'ITEM')) e.vatPercent = 'Chọn mức VAT cho cả báo giá.';
  if (f.filterFactor !== undefined && parseProfitFactor(f.filterFactor) === null) e.filterFactor = 'Hệ số lưới từ 1 trở lên, tối đa 4 chữ số thập phân (ví dụ 1,2).';
  if (f.profitFactor !== undefined && parseProfitFactor(f.profitFactor) === null) e.profitFactor = 'Hệ số lợi nhuận từ 1 trở lên, tối đa 4 chữ số thập phân (ví dụ 1,02).';
  lines.forEach((l, i) => {
    const k = 'lines[' + i + '].';
    if (!String(l.description || '').trim()) e[k + 'description'] = 'Nhập nội dung dòng.';
    if (l.kind !== 'ITEM') return;
    if (qtyOf(l.quantity) === null) e[k + 'quantity'] = 'Số lượng > 0, tối đa 3 chữ số thập phân.';
    if (!l.priceKey && vndOf(l.unitPriceVnd) === null) e[k + 'unitPriceVnd'] = 'Đơn giá là số nguyên đồng, tối đa 12 chữ số.';   // dòng bảng giá: máy chủ tính
    else if (l.priceKey && l.plTier && !String(l.minSellVnd || '').trim() && vndOf(l.unitPriceVnd) === null) e[k + 'unitPriceVnd'] = 'Mức giá đang chọn chưa có giá cho model này — nhập đơn giá.';
    if (String(l.costPriceVnd || '').trim() !== '' && vndOf(l.costPriceVnd) === null) e[k + 'costPriceVnd'] = 'Giá vốn là số nguyên đồng, tối đa 12 chữ số.';
    if (f.vatMode === 'LINE' && l.vatPercent !== 8 && l.vatPercent !== 10) e[k + 'vatPercent'] = 'Chọn VAT của dòng.';
  });
  return e;
}

const txt = (v) => { const t = String(v == null ? '' : v).trim(); return t === '' ? null : t; };
const HEAD = ['clientName', 'clientContact', 'clientCompany', 'clientPhone', 'clientEmail', 'clientAddress', 'projectName', 'quoterTitle', 'quoterPhone', 'quoterEmail', 'note'];

// Biểu mẫu => thân PUT /quotes/:id/versions/:no. version = version của BÁO GIÁ đã tải (khoá lạc quan). Không bao giờ có trường tổng.
export function toSaveBody(f, version) {
  const b = { version };
  if (f.vatMode === 'QUOTE') b.vatPercent = f.vatPercent;
  b.quoteDate = txt(f.quoteDate); b.validUntil = txt(f.validUntil);
  for (const k of HEAD) b[k] = txt(f[k]);
  if (f.quoterName !== undefined) b.quoterName = String(f.quoterName).trim();
  for (const k of ['intro', 'terms', 'paymentInfo']) if (f[k] !== undefined) b[k] = String(f[k] == null ? '' : f[k]);
  // Bảng giá nhiều mức (mục 9): mức giá của báo giá + ô "Kèm hình ảnh minh hoạ".
  if (f.priceTier) b.priceTier = f.priceTier;
  if (f.showImages !== undefined) b.showImages = !!f.showImages;
  b.lines = (f.lines || []).map((l) => {
    // Bảng giá: dòng tiêu đề / model lấy từ bảng giá mang priceKey (+ cấp tiêu đề); dòng model KHÔNG gửi đơn giá / giá vốn — máy chủ tính khi lưu.
    const pl = l.priceKey ? { priceKey: l.priceKey } : {};
    if (l.kind !== 'ITEM') return { kind: 'SECTION', description: String(l.description || '').trim(), ...(txt(l.note) ? { note: txt(l.note) } : {}), ...pl, ...(l.sectionLevel ? { sectionLevel: l.sectionLevel } : {}) };
    const o = { kind: 'ITEM', description: String(l.description || '').trim(), unit: String(l.unit || '').trim(), quantity: normQty(l.quantity), ...(l.priceKey ? pl : { unitPriceVnd: normVnd(l.unitPriceVnd) }) };
    if (f.vatMode === 'LINE') o.vatPercent = l.vatPercent;
    if (l.priceKey && l.plTier && !String(l.minSellVnd || '').trim()) o.unitPriceVnd = normVnd(l.unitPriceVnd);   // mức thiếu giá: giá gõ tay
    if (l.priceKey && isFilterRow(l)) {   // lưới (Owner 18/12/2026): gửi hệ số lưới
      const ff = parseProfitFactor(f.filterFactor === undefined ? FILTER_FACTOR_DEFAULT : f.filterFactor);
      if (ff !== null) o.priceFactor = ff;
    } else if (l.priceKey && f.profitFactor !== undefined && parseProfitFactor(f.profitFactor) !== null) o.priceFactor = parseProfitFactor(f.profitFactor);   // Owner 14/12/2026
    if (f.costVisible && !l.priceKey) o.costPriceVnd = String(l.costPriceVnd || '').trim() === '' ? null : normVnd(l.costPriceVnd);
    if (txt(l.note)) o.note = txt(l.note);
    const extra = Object.fromEntries(Object.entries(l.extra || {}).filter(([, v]) => String(v == null ? '' : v).trim() !== '').map(([k, v]) => [k, String(v).trim()]));
    if (Object.keys(extra).length) o.extra = extra;
    return o;
  });
  // Tham số tính giá người lập đã sửa (mục 28): chỉ gửi ba ô sửa được; máy chủ gộp vào bản chép cấu hình của phiên bản.
  if (f.pricing) { b.pricing = {}; for (const k of SALE_KEYS) b.pricing[k] = normParam(f.pricing[k], k); }
  return b;
}

export const emptyLine = (kind = 'ITEM') => ({ kind, description: '', unit: '', note: '', extra: {}, quantity: '', unitPriceVnd: '', vatPercent: null, costPriceVnd: '' });
export const moveLine = (arr, i, d) => { const j = i + d; if (j < 0 || j >= arr.length) return arr; const n = arr.slice(); [n[i], n[j]] = [n[j], n[i]]; return n; };

// Phiên bản của API => biểu mẫu soạn. Loại "một mức VAT": mức chung = mức của dòng hàng đầu (bản chép trong phiên bản);
// chưa có dòng hàng => MẶC ĐỊNH 10 % (DEFAULT_VAT, Owner chốt 07/12/2026, thay quy tắc "để trống" Q7-R1-03 của 26/11); người soạn sửa được. Không lấy VAT của loại hiện tại vì loại có thể đã sửa / ngừng dùng.
export const DEFAULT_VAT = 10;
const rawFilter = (l) => l.kind === 'ITEM' && !!l.priceKey && !!l.priceMarkup && l.minPriceVnd == null;   // dòng lưới đã lưu
export function fromVersion(v) {
  const items = (v.lines || []).filter((l) => l.kind === 'ITEM');
  const c = v.client || {}; const q = v.quoter || {};
  return {
    vatMode: v.vatMode, costVisible: !!v.costVisible, vatPercent: v.vatMode === 'QUOTE' ? (items[0] ? items[0].vatPercent : DEFAULT_VAT) : null,
    quoteDate: v.quoteDate || '', validUntil: v.validUntil || '',
    clientName: c.name || '', clientContact: c.contact || '', clientCompany: c.company || '', clientPhone: c.phone || '', clientEmail: c.email || '', clientAddress: c.address || '',
    projectName: v.projectName || '', quoterName: q.name || '', quoterTitle: q.title || '', quoterPhone: q.phone || '', quoterEmail: q.email || '',
    intro: v.intro || '', terms: v.terms || '', paymentInfo: v.paymentInfo || '', note: v.note || '',
    pricing: pricingOf(v),
    priceTier: v.priceTier || null, showImages: !!v.showImages,
    // Hệ số lợi nhuận của báo giá bảng giá (Owner 14/12/2026): lấy từ dòng model bảng giá đầu tiên; chưa có => 1,02.
    profitFactor: profitFactorText(((v.lines || []).find((l) => l.kind === 'ITEM' && l.priceKey && l.priceFactor && !rawFilter(l)) || {}).priceFactor),
    // Hệ số lưới (Owner 18/12/2026): hệ số máy chủ đã dùng cho dòng lưới đầu tiên; chưa có => 1,2.
    filterFactor: (((v.lines || []).find(rawFilter) || {}).priceMarkup || FILTER_FACTOR_DEFAULT).replace('.', ','),
    lines: (v.lines || []).map((l) => ({
      kind: l.kind, description: l.description || '', unit: l.unit || '', note: l.note || '', extra: { ...(l.extra || {}) },
      quantity: l.quantity == null ? '' : fmtQty(l.quantity).replace(/\./g, ''), unitPriceVnd: l.unitPriceVnd == null ? '' : liveVnd(l.unitPriceVnd),
      vatPercent: l.vatPercent == null ? null : l.vatPercent, costPriceVnd: l.costPriceVnd == null ? '' : liveVnd(l.costPriceVnd),
      priceKey: l.priceKey || null, sectionLevel: l.sectionLevel || null,
      // Bảng giá theo kích thước (mục 8): KT đã tính giá, giá bán tối thiểu, hệ số riêng (lưới) — chỉ ở giao diện, không gửi lại.
      // Bảng giá nhiều mức: giá của mức đã lưu (min); không có => dòng gõ tay.
      ...(v.priceTier && l.priceKey && l.kind === 'ITEM' ? { plTier: true, minSellVnd: l.minPriceVnd == null ? '' : liveVnd(l.minPriceVnd) } : {}),
      ...(l.priceKey && l.kind === 'ITEM' && faceOfExtra(l.extra, v.columns) ? { plFace: faceOfExtra(l.extra, v.columns), minSellVnd: l.minPriceVnd == null ? '' : liveVnd(l.minPriceVnd), markup: l.priceMarkup || null } : {}),
    })),
  };
}

// Nhãn trạng thái của phiên bản (state do máy chủ tính, gồm EXPIRED = đã gửi nhưng quá hạn).
export const STATE_META = {
  DRAFT: { label: 'Nháp', tone: 'neutral' },
  SENT: { label: 'Đã gửi', tone: 'blue' },
  EXPIRED: { label: 'Hết hiệu lực', tone: 'warning' },
  ACCEPTED: { label: 'Được chấp nhận', tone: 'success' },
  REJECTED: { label: 'Bị từ chối', tone: 'error' },
};

// ───── Q8a: trang danh sách (#/quotes) và bản in (#/quotes/:id/print/:no) — mục 4.2, 4.4, 9, 10 ─────
// Trạng thái lọc = trạng thái của phiên bản MỚI NHẤT (máy chủ tính; EXPIRING = còn hiệu lực, hết hạn trong 7 ngày).
export const LIST_STATE_FILTERS = [
  { value: '', label: 'Mọi trạng thái' }, { value: 'DRAFT', label: 'Nháp' }, { value: 'SENT', label: 'Đã gửi, còn hiệu lực' },
  { value: 'EXPIRING', label: 'Sắp hết hạn (trong 7 ngày)' }, { value: 'EXPIRED', label: 'Hết hiệu lực' },
  { value: 'ACCEPTED', label: 'Được chấp nhận' }, { value: 'REJECTED', label: 'Bị từ chối' },
];
export const LIST_SORTS = [{ value: 'updatedAt:desc', label: 'Mới cập nhật' }, { value: 'createdAt:desc', label: 'Mới tạo' }, { value: 'code:asc', label: 'Theo mã' }];
export const LIST_PAGE_SIZE = 20;
// Kiểu xem Kanban của trang danh sách (Owner 04/12/2026): mỗi trạng thái một cột, thứ tự cố định; trong cột giữ thứ tự máy chủ trả (mới nhất trước).
// Báo giá chưa có phiên bản (hoặc trạng thái lạ) nằm ở cột Nháp. Chỉ để XEM — đổi trạng thái vẫn làm trong trang báo giá (gửi / chốt có kiểm riêng).
export const KANBAN_STATES = ['DRAFT', 'SENT', 'EXPIRED', 'ACCEPTED', 'REJECTED'];
export function groupQuotesByState(items) {
  const cols = KANBAN_STATES.map((state) => ({ state, ...STATE_META[state], items: [] }));
  for (const q of items || []) { const i = KANBAN_STATES.indexOf(q && q.latest ? q.latest.state : 'DRAFT'); cols[i < 0 ? 0 : i].items.push(q); }
  return cols;
}
// Chỉ gửi tham số máy chủ nhận (tham số lạ => 400). Từ khoá dưới 2 ký tự không gửi. Không có lọc / sắp xếp theo giá vốn (mục 7.2).
export function buildQuoteListQuery(f = {}) {
  const q = {};
  if (LIST_STATE_FILTERS.some((x) => x.value && x.value === f.state)) q.state = f.state;
  if (f.templateId) q.templateId = f.templateId;
  const term = String(f.q == null ? '' : f.q).trim();
  if (term.length >= 2) q.q = term.slice(0, 100);
  const sort = LIST_SORTS.some((x) => x.value === f.sort) ? f.sort : LIST_SORTS[0].value;
  const [sortBy, sortOrder] = sort.split(':');
  return { ...q, page: f.page || 1, pageSize: LIST_PAGE_SIZE, sortBy, sortOrder };
}
// Nhãn ở cột hạn hiệu lực. daysLeft do máy chủ tính (chỉ có ở bản đã gửi).
export function validityLabel(latest) {
  if (!latest) return null;
  if (latest.state === 'EXPIRED') return { text: 'Hết hiệu lực', tone: 'error' };
  if (latest.state !== 'SENT' || latest.daysLeft === null || latest.daysLeft === undefined) return null;
  if (latest.daysLeft === 0) return { text: 'Hết hạn hôm nay', tone: 'warning' };
  return { text: 'Còn ' + latest.daysLeft + ' ngày', tone: latest.daysLeft <= 7 ? 'warning' : 'neutral' };
}
// Thanh bên: chế độ API mà không có quote.read => bỏ mục "Báo giá" (mục 10). Chế độ minh hoạ giữ nguyên.
export function quotesNav(nav, apiOn, allowed) {
  if (!apiOn || allowed || !Array.isArray(nav)) return nav;
  return nav.filter((n) => n.id !== 'quotes');
}
// p = các phần của địa chỉ sau '#/'. Bản in: KHÔNG ghi số phiên bản (hoặc ghi rõ 'latest') => 'latest'; ghi số hợp lệ => đúng số đó;
// ghi mà sai => 'invalid' — trang in báo lỗi, KHÔNG tự lấy bản mới nhất (PR275-R1-BIZ-01: tránh in nhầm phiên bản).
export function parseQuotesRoute(p) {
  if (!p[1]) return { page: 'quotes' };
  if (QUOTE_SUBPAGES.includes(p[1])) return { page: 'quotes', sub: p[1] }; // Q8b: trang con (id báo giá là UUID nên không trùng)
  if (p[1] === 'new' && !p[2]) return { page: 'quotes', create: true };   // trang "Tạo báo giá" (mục 27)
  let id = p[1]; try { id = decodeURIComponent(id); } catch (e) { /* giữ nguyên; máy chủ trả 404 */ }
  if (p[2] !== 'print') return { page: 'quotes', id };
  const no = p[3];
  if (no === undefined || no === '' || no === 'latest') return { page: 'quotes', id, print: 'latest' };
  return { page: 'quotes', id, print: /^[1-9][0-9]{0,5}$/.test(no) ? no : 'invalid' };
}
// Khối "Ghi chú" của bản in siscom-v3 / siscom-pl3 (Owner 22/12/2026) — CÙNG quy tắc với tệp xuất của máy chủ (quote-export.layout.ts termLines):
// bỏ dòng trống và khoảng trắng thừa; marker = dòng mở đầu bằng số thứ tự ("1.", "2)") hoặc gạch đầu dòng.
const TERM_MARKER = /^(\d{1,2}[.)]|[-–—•+*])\s+\S/;
export function termLines(terms) {
  return String(terms == null ? '' : terms).split('\n').map((l) => l.replace(/\s+$/, '')).filter((l) => l.trim() !== '')
    .map((l) => { const text = l.replace(/^\s+/, ''); return { text, marker: TERM_MARKER.test(text) }; });
}
const nonZero = (s) => s !== null && s !== undefined && String(s) !== '0';
// Bố cục bản in của MỘT phiên bản (mọi thứ đọc từ chính phiên bản — mục 4.3). quoteCode chỉ dùng khi phiên bản chưa có mã chép.
export function printLayout(v, quoteCode = '') {
  const columns = Array.isArray(v.columns) ? v.columns : [];
  const vatRows = [];
  if (nonZero(v.base8Vnd)) vatRows.push({ percent: 8, value: v.vat8Vnd });
  if (nonZero(v.base10Vnd)) vatRows.push({ percent: 10, value: v.vat10Vnd });
  let n = 0;
  // Bảng giá: báo giá có dòng tiêu đề lấy từ bảng giá => đánh số kiểu Excel ("-" / I. / 1 / model không số); loại khác giữ cách cũ.
  const pl = plNumbers(v.lines || []);
  const rows = (v.lines || []).map((line, i) => ({ line, no: pl ? (pl[i] || null) : line.kind === 'ITEM' ? ++n : null }));
  return {
    columns, landscape: columns.length > 3, vatColumn: v.vatMode === 'LINE' && vatRows.length === 2, vatRows, draft: v.status === 'DRAFT', rows,
    codeLabel: (v.codeSnapshot || quoteCode) + (v.versionNo > 1 ? ' (v' + v.versionNo + ')' : ''),
    labels: headerLabels(v),   // tên 8 cột cố định của phiên bản (mục 36)
  };
}

// ───── Q9 / Q10: tải PDF / Excel của một phiên bản đã lưu (docs/QUOTES_DESIGN.md mục 35) ─────
// Máy chủ dựng tệp (không giá vốn), ghi nhật ký, đặt tên tệp theo mẫu đã chốt. Giao diện chỉ nhận tệp và lưu xuống máy.
export const EXPORT_FORMATS = [
  { format: 'pdf', label: 'Xuất PDF', icon: 'file-text' },
  { format: 'xlsx', label: 'Xuất Excel', icon: 'file-spreadsheet' },
];
// Tên tệp từ Content-Disposition của máy chủ; chỉ nhận tên an toàn (A–Z a–z 0–9 _ - . và đuôi .pdf / .xlsx), không thì dùng tên dự phòng.
export function exportFileName(disposition, fallback) {
  const m = /filename="([A-Za-z0-9_.-]{1,140})"/.exec(String(disposition || ''));
  const n = m ? m[1] : '';
  return n && !n.includes('..') && /\.(pdf|xlsx)$/.test(n) ? n : fallback;
}

// ───── Q8b: "Loại báo giá" (#/quotes/templates) và "Mặc định của tôi" (#/quotes/my-defaults) — mục 4.1, 9, 10, 23 ─────
export const QUOTE_SUBPAGES = ['templates', 'my-defaults', 'price-lists'];
export const MAX_TEMPLATE_COLUMNS = 10;
export const TEMPLATE_VAT_MODES = [{ value: 'QUOTE', label: 'Một mức cho cả báo giá' }, { value: 'LINE', label: 'Theo từng dòng' }];
export const TEMPLATE_VAT_RATES = [{ value: 10, label: '10 %' }, { value: 8, label: '8 %' }];
// Thanh trang con của mục "Báo giá". can = hàm kiểm quyền của phiên. Chỉ còn "Danh sách" => không cần thanh.
export function quotesSubnav(can) {
  const tabs = [{ id: 'list', label: 'Danh sách', path: '/quotes' }];
  if (can('quote.template')) tabs.push({ id: 'templates', label: 'Loại báo giá', path: '/quotes/templates' });
  if (can('quote.create')) tabs.push({ id: 'my-defaults', label: 'Mặc định của tôi', path: '/quotes/my-defaults' });
  if (can('quote.cost')) tabs.push({ id: 'price-lists', label: 'Bảng giá', path: '/quotes/price-lists' });   // Bảng giá: giá nhập chỉ quote.cost
  return tabs.length > 1 ? tabs : [];
}
// ───── Tên cột cố định theo loại báo giá (mục 36, Owner 15/12/2026) ─────
// Cùng quy tắc với máy chủ backend/src/modules/quotes/quotes.labels.ts. Lưu { khoá: tên } chỉ gồm cột đã đổi; khoá vắng = tên mặc định.
export const FIXED_LABEL_KEYS = ['tt', 'description', 'unit', 'quantity', 'unit_price', 'vat', 'amount', 'note'];
export const DEFAULT_FIXED_LABELS = { tt: 'TT', description: 'Nội dung công việc', unit: 'ĐVT', quantity: 'SL', unit_price: 'Đơn giá', vat: 'VAT %', amount: 'Thành tiền', note: 'Ghi chú' };
export const FIXED_LABEL_MAX = 40;
const oneLineText = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
// Tên hiển thị của 8 cột cố định cho một loại báo giá / phiên bản (src.fixedLabels) hoặc một đối tượng tên trực tiếp.
// src = phiên bản / loại báo giá (đọc DUY NHẤT src.fixedLabels — phiên bản có ô `note` là ghi chú nội bộ, không bao giờ là tên cột).
export function headerLabels(src) {
  const raw = src && typeof src === 'object' ? src.fixedLabels : null;
  const out = { ...DEFAULT_FIXED_LABELS };
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) for (const k of FIXED_LABEL_KEYS) { const v = oneLineText(raw[k]); if (v) out[k] = v; }
  return out;
}

// Biểu mẫu sửa loại báo giá (t = loại máy chủ trả; null = loại mới). Số ngày giữ dạng chữ trong ô nhập.
// fixedLabels: một ô chữ cho mỗi cột cố định; ô rỗng = tên mặc định.
const emptyLabels = () => Object.fromEntries(FIXED_LABEL_KEYS.map((k) => [k, '']));
export function templateForm(t) {
  if (!t) return { code: '', name: '', title: '', intro: '', defaultTerms: '', defaultValidDays: '15', defaultVat: 10, vatMode: 'QUOTE', columns: [], isActive: true, fixedLabels: emptyLabels() };
  const fl = t.fixedLabels && typeof t.fixedLabels === 'object' ? t.fixedLabels : {};
  return {
    code: t.code, name: t.name, title: t.title, intro: t.intro || '', defaultTerms: t.defaultTerms || '', defaultValidDays: String(t.defaultValidDays), defaultVat: t.defaultVat, vatMode: t.vatMode,
    columns: (Array.isArray(t.columns) ? t.columns : []).map((c) => ({ key: c.key, label: c.label, unit: c.unit || '' })), isActive: !!t.isActive,
    fixedLabels: Object.fromEntries(FIXED_LABEL_KEYS.map((k) => [k, typeof fl[k] === 'string' ? fl[k] : ''])),
  };
}
// Thân yêu cầu của tên cột cố định: chỉ cột có tên khác rỗng và khác tên mặc định.
export function fixedLabelsBody(fl) {
  const out = {};
  for (const k of FIXED_LABEL_KEYS) { const v = oneLineText(fl && fl[k]); if (v && v !== DEFAULT_FIXED_LABELS[k]) out[k] = v; }
  return out;
}
// key của cột riêng (máy chủ: ^[a-z][a-z0-9_]{0,19}$, không trùng) tự sinh từ tên cột — người dùng không phải gõ. Cột đã có giữ nguyên key.
export function columnKey(label, taken = []) {
  let base = String(label == null ? '' : label).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[đĐ]/g, 'd').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  if (!base) base = 'cot';
  if (!/^[a-z]/.test(base)) base = 'c_' + base;
  const cut = (s, n) => s.slice(0, n).replace(/_+$/, '');
  let key = cut(base, 20);
  for (let i = 2; taken.includes(key); i++) key = cut(base, 20 - ('_' + i).length) + '_' + i;
  return key;
}
// Đổi chỗ phần tử i với phần tử i + d; ra ngoài biên => trả lại chính mảng cũ.
export function moveItem(list, i, d) {
  const j = i + d;
  if (i < 0 || j < 0 || i >= list.length || j >= list.length) return list;
  const next = list.slice(); const x = next[i]; next[i] = next[j]; next[j] = x;
  return next;
}
const TEMPLATE_CODE_RE = /^[a-z0-9][a-z0-9-]{0,29}$/;
const DAYS_RE = /^[1-9][0-9]{0,2}$/;
const tooLong = (v, n) => String(v == null ? '' : v).length > n;
// Kiểm tại chỗ đúng giới hạn của máy chủ (CreateTemplateDto / UpdateTemplateDto); khoá lỗi trùng tên trường máy chủ trả (columns[i].label…).
export function validateTemplateForm(f, isNew = false) {
  const e = {};
  if (isNew && !TEMPLATE_CODE_RE.test(String(f.code || '').trim())) e.code = 'Mã loại: chữ thường không dấu, số, gạch nối; tối đa 30 ký tự (ví dụ: ong-gio).';
  const name = String(f.name || '').trim(); const title = String(f.title || '').trim();
  if (!name) e.name = 'Nhập tên loại báo giá.'; else if (name.length > 120) e.name = 'Tối đa 120 ký tự.';
  if (!title) e.title = 'Nhập dòng tiêu đề in.'; else if (title.length > 200) e.title = 'Tối đa 200 ký tự.';
  if (tooLong(f.intro, 300)) e.intro = 'Tối đa 300 ký tự.';
  if (tooLong(f.defaultTerms, 4000)) e.defaultTerms = 'Tối đa 4000 ký tự.';
  const days = String(f.defaultValidDays == null ? '' : f.defaultValidDays).trim();
  if (!DAYS_RE.test(days) || days * 1 > 365) e.defaultValidDays = 'Số ngày hiệu lực: số nguyên từ 1 đến 365.';
  if (f.defaultVat !== 8 && f.defaultVat !== 10) e.defaultVat = 'VAT mặc định chỉ nhận 8 % hoặc 10 %.';
  if (!TEMPLATE_VAT_MODES.some((x) => x.value === f.vatMode)) e.vatMode = 'Chọn cách tính VAT.';
  const cols = f.columns || [];
  if (cols.length > MAX_TEMPLATE_COLUMNS) { e.columns = 'Tối đa ' + MAX_TEMPLATE_COLUMNS + ' cột riêng.'; return e; }
  const seen = new Set();
  cols.forEach((c, i) => {
    const label = String(c.label || '').trim(); const low = label.toLowerCase();
    if (!label) e['columns[' + i + '].label'] = 'Nhập tên cột.';
    else if (label.length > 40) e['columns[' + i + '].label'] = 'Tối đa 40 ký tự.';
    else if (seen.has(low)) e['columns[' + i + '].label'] = 'Tên cột trùng với cột phía trên.';
    seen.add(low);
    if (String(c.unit || '').trim().length > 20) e['columns[' + i + '].unit'] = 'Tối đa 20 ký tự.';
  });
  for (const k of FIXED_LABEL_KEYS) if ([...oneLineText(f.fixedLabels && f.fixedLabels[k])].length > FIXED_LABEL_MAX) e['fixedLabels.' + k] = 'Tối đa ' + FIXED_LABEL_MAX + ' ký tự.';
  return e;
}
// Thân yêu cầu: version = null => POST (có code); có version => PATCH (không có code — mã không đổi được). Không gửi sortOrder (màn hình chưa cho sửa).
// Quy tắc key cột (PR276-R1-BIZ-01): cột đã có giữ nguyên key; cột mới nhận key chưa từng dùng trong lần sửa này — reserved = key của mọi cột lúc mở biểu mẫu,
// nên cột vừa xoá không trao key cho cột mới (kể cả cùng tên). Báo giá đã lập không phụ thuộc key này: mỗi phiên bản giữ bản chép cột + giá trị (mục 4.3).
export function toTemplateBody(f, version, reserved = []) {
  const taken = [...new Set([...(reserved || []), ...(f.columns || []).map((c) => c.key)].filter(Boolean))];
  const columns = (f.columns || []).map((c) => {
    const label = String(c.label || '').trim();
    let key = c.key;
    if (!key) { key = columnKey(label, taken); taken.push(key); }
    return { key, label, unit: String(c.unit || '').trim() };
  });
  const body = {
    name: String(f.name || '').trim(), title: String(f.title || '').trim(), intro: f.intro || '', defaultTerms: f.defaultTerms || '', defaultValidDays: String(f.defaultValidDays).trim() * 1,
    defaultVat: f.defaultVat, vatMode: f.vatMode, isActive: !!f.isActive, columns, fixedLabels: fixedLabelsBody(f.fixedLabels),
  };
  return version === null || version === undefined ? { code: String(f.code || '').trim(), ...body } : { version, ...body };
}
// Hàng tiêu đề của bảng hàng để xem trước (mục 4.2): cột riêng nằm giữa "Nội dung công việc" và "ĐVT".
export function previewHeaders(f) {
  const own = (f.columns || []).map((c) => { const l = String(c.label || '').trim(); const u = String(c.unit || '').trim(); return l ? l + (u ? ' (' + u + ')' : '') : '(chưa đặt tên)'; });
  const H = headerLabels(f);
  return [H.tt, H.description, ...own, H.unit, H.quantity, H.unit_price, ...(f.vatMode === 'LINE' ? [H.vat] : []), H.amount, H.note];
}
// Mặc định của tôi [QB15]: chức vụ, điện thoại, email, thông tin tài khoản — luôn là của chính người đang đăng nhập.
export function myDefaultsForm(d) {
  const x = d || {};
  return { quoterTitle: x.quoterTitle || '', quoterPhone: x.quoterPhone || '', quoterEmail: x.quoterEmail || '', paymentInfo: x.paymentInfo || '' };
}
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export function validateMyDefaults(f) {
  const e = {};
  const email = String(f.quoterEmail || '').trim();
  if (String(f.quoterTitle || '').trim().length > 120) e.quoterTitle = 'Tối đa 120 ký tự.';
  if (String(f.quoterPhone || '').trim().length > 30) e.quoterPhone = 'Tối đa 30 ký tự.';
  if (email && (!EMAIL_RE.test(email) || email.length > 254)) e.quoterEmail = 'Email không hợp lệ.';
  if (tooLong(f.paymentInfo, 2000)) e.paymentInfo = 'Tối đa 2000 ký tự.';
  return e;
}
// PUT thay toàn bộ: ô trống không gửi (máy chủ để trống); không bao giờ có employeeId.
export function toMyDefaultsBody(f) {
  const b = {};
  for (const k of ['quoterTitle', 'quoterPhone', 'quoterEmail']) { const v = String(f[k] || '').trim(); if (v) b[k] = v; }
  b.paymentInfo = f.paymentInfo || '';
  return b;
}
// Sự kiện nhập là GÕ / XOÁ từng ký tự (không phải dán, kéo thả, sửa nhiều ký tự)? Dựa vào inputType thật của trình duyệt (PR278-R1-BIZ-01, R2).
export const isTypedInput = (e) => {
  const t = e && e.nativeEvent ? e.nativeEvent.inputType : undefined;
  return t === 'insertText' || t === 'deleteContentBackward' || t === 'deleteContentForward';
};
