// Báo giá — trang "Tạo báo giá" (docs/QUOTES_DESIGN.md mục 27 + mục 34). Phần thuần: không React / DOM / bộ nhớ trình duyệt.
// Báo giá vẫn LUÔN thuộc một cơ hội (mục 7.1). BIZ-02 PR B: lưu bằng MỘT lệnh POST /quotes/quick (khách mới / cơ hội mới / báo giá / nội dung trong một
// giao dịch của máy chủ) — phần dưới dựng thân yêu cầu, đổi lỗi theo ô và giữ máy trạng thái lưu của trang.
import { EMPTY_CREATE, toCreateBody, validateCreate } from '../opportunities/opportunitiesModel.js';
import { toSaveBody } from './quotesModel.js';

// Giá trị của ô "Gắn vào cơ hội" khi người dùng chọn tạo cơ hội mới.
export const NEW_OPPORTUNITY = '__new__';
// newCustomer: { name, contactName, phone } khi người dùng nhập khách CHƯA có trong CRM (khi đó không có customerId; khách được tạo lúc lưu báo giá).
export const EMPTY_QUICK = { customerId: '', newCustomer: null, templateId: '', itemName: '', target: '', typeId: '', projectName: '', offerScope: '' };

const t = (v) => String(v == null ? '' : v).trim();
// Biểu mẫu tạo cơ hội ngầm: tiêu đề = hạng mục; KHÔNG điền giá trị dự kiến (báo giá gửi đi sẽ đồng bộ), nhu cầu, ngày chốt.
const oppForm = (f) => ({ ...EMPTY_CREATE, customerId: f.customerId || (f.newCustomer ? 'new' : ''), title: t(f.itemName), typeId: f.typeId, projectName: f.projectName || '', offerScope: f.offerScope || '' });

export function validateQuick(form, meta) {
  const e = {};
  if (form.newCustomer) {
    const name = t(form.newCustomer.name);
    if (!name) e.newCustomerName = 'Nhập tên công ty / khách hàng.'; else if (name.length > 200) e.newCustomerName = 'Tối đa 200 ký tự.';
  } else if (!t(form.customerId)) e.customerId = 'Chọn khách hàng.';
  if (!t(form.templateId)) e.templateId = 'Chọn loại báo giá.';
  const item = t(form.itemName);
  if (!item) e.itemName = 'Nhập hạng mục.'; else if (item.length > 120) e.itemName = 'Tối đa 120 ký tự.';
  if (!t(form.target)) e.target = 'Chọn cơ hội để gắn báo giá.';
  else if (form.target === NEW_OPPORTUNITY) {
    const o = validateCreate(oppForm(form), meta);
    for (const k of ['typeId', 'projectName', 'offerScope']) if (o[k]) e[k] = o[k];
  }
  return e;
}

// Cơ hội của khách mà báo giá mới gắn vào được: đang mở, người dùng xem đầy đủ và được lập báo giá trên đó (mayQuote = quoteCan(ui, o, 'quote.create')).
export function eligibleOpportunities(items, mayQuote) {
  return (Array.isArray(items) ? items : []).filter((o) => o && o.status === 'OPEN' && o.access === 'FULL' && mayQuote(o) === true);
}

// ───── Trang "Tạo báo giá" (#/quotes/new): soạn ngay trên một trang, lưu một lần (mục 27) ─────
// Bản nháp TẠI CHỖ dựng từ loại báo giá, cùng hình dạng một phiên bản của API để dùng lại màn hình soạn. Khách, người báo giá, ngày để trống:
// máy chủ điền khi tạo báo giá (mục 8 điểm 1); câu chào và điều khoản của loại hiện sẵn để người dùng sửa. Người lập là người tạo phiên bản
// nên thấy ô giá vốn (mục 7.3). today (YYYY-MM-DD, trang truyền ngày hôm nay theo giờ Việt Nam): ngày báo giá = hôm nay, hiệu lực đến = hôm nay +
// số ngày hiệu lực của loại (không ghi => 15) — đúng cách máy chủ điền, nhưng người dùng thấy và sửa được ngay trên trang.
export const DEFAULT_VALID_DAYS = 15;
import { starterOf } from './quoteSheet.js';
export const addDays = (ymd, n) => { const ms = Date.parse(String(ymd || '') + 'T00:00:00Z'); return Number.isFinite(ms) ? new Date(ms + n * 864e5).toISOString().slice(0, 10) : ''; };
// common (mục 37, Owner 30/12/2026): mặc định chung của công ty { intro, paymentInfo } do máy chủ trả ở GET /quotes/templates — câu chào và thông tin
// tài khoản của MỌI loại báo giá lấy từ đây; chưa đọc được thì câu chào của loại, thông tin tài khoản trống (như trước).
export function draftFromTemplate(tpl, today = null, common = null) {
  const x = tpl || {}; const c = common || {};
  const validDays = Number.isInteger(x.defaultValidDays) && x.defaultValidDays > 0 ? x.defaultValidDays : DEFAULT_VALID_DAYS;
  return { versionNo: 1, status: 'DRAFT', vatMode: x.vatMode === 'LINE' ? 'LINE' : 'QUOTE', costVisible: true, columns: Array.isArray(x.columns) ? x.columns : [], fixedLabels: x.fixedLabels || {},
    quoteDate: today || null, validUntil: today ? addDays(today, validDays) || null : null, validDays, projectName: null, client: {}, quoter: {}, intro: typeof c.intro === 'string' ? c.intro : x.intro || '', terms: x.defaultTerms || '', paymentInfo: typeof c.paymentInfo === 'string' ? c.paymentInfo : '', note: '', lines: [], pricing: x.pricing || null, starter: starterOf(x) };
}

// Các ô chữ của biểu mẫu soạn mà máy chủ có thể đã điền sẵn.
const TEXT_KEYS = ['quoteDate', 'validUntil', 'clientName', 'clientContact', 'clientCompany', 'clientPhone', 'clientEmail', 'clientAddress', 'projectName',
  'quoterName', 'quoterTitle', 'quoterPhone', 'quoterEmail', 'intro', 'terms', 'paymentInfo', 'note'];

// ───── BIZ-02 PR B: lưu MỘT lần bằng POST /quotes/quick (docs/QUOTES_DESIGN.md mục 34; kế hoạch BIZ-02 bản 3 mục 3.4) ─────
// Khoá chống ghi lặp (Q1): UUID v4 do trình duyệt sinh MỘT lần cho mỗi lần lập; máy chủ tạo báo giá với id = khoá. Chỉ dùng bộ sinh ngẫu nhiên
// mật mã (crypto.randomUUID, hoặc getRandomValues khi trang không chạy https) — không bao giờ Math.random. Khoá chỉ nằm trong bộ nhớ của trang (Q4).
export function newClientQuoteId(c = globalThis.crypto) {
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  if (!c || typeof c.getRandomValues !== 'function') throw new Error('Trình duyệt không có bộ sinh số ngẫu nhiên an toàn.');
  const b = new Uint8Array(16); c.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
}

// `content` của lệnh = thân PUT /quotes/:id/versions/:no trừ `version`. Ô đầu trang để trống thì KHÔNG gửi: máy chủ giữ giá trị tự điền lúc tạo
// (khách, người báo giá, ngày, câu chào…) — đúng như cách gộp cũ (ô trống lấy giá trị máy chủ điền sẵn).
export function quickContent(draft) {
  const b = toSaveBody(draft, 0); delete b.version;
  for (const k of TEXT_KEYS) if (t(draft[k]) === '') delete b[k];
  return b;
}

const nonBlank = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== ''));
// Thân POST /quotes/quick. quick: phần chọn cơ hội / loại / hạng mục của trang; customerId: khách có sẵn; newCustomer: { name, contactName, phone,
// email, address } lấy từ các ô của khối "Khách hàng" (khách chưa có trong CRM) hoặc null; draft: biểu mẫu soạn (dòng trống đã bỏ).
export function buildQuickBody({ key, quick, customerId, newCustomer, draft, meta }) {
  const nc = newCustomer;
  const customer = nc ? { new: nonBlank({ name: t(nc.name), phone: t(nc.phone), email: t(nc.email), address: t(nc.address), contactName: t(nc.contactName) }) } : { id: t(customerId) };
  let opportunity;
  if (quick.target === NEW_OPPORTUNITY) {
    const { customerId: _ignored, ...o } = toCreateBody(oppForm({ ...quick, customerId: t(customerId) || 'new' }), meta);   // khách lấy từ `customer` ở trên
    opportunity = { new: o };
  } else opportunity = { id: t(quick.target) };
  return { clientQuoteId: key, customer, opportunity, quote: { templateId: quick.templateId, itemName: t(quick.itemName) }, content: quickContent(draft) };
}

// Lỗi 400 của lệnh có tiền tố tên ô (customer.new.*, opportunity.new.*, quote.*, content.*) => ô tương ứng của trang. Ô trang không có (ví dụ mã
// số thuế của khách mới) => null: quickFieldErrors.unplaced trả các thông điệp đó để hiện thành thông báo chung, không làm mất lỗi.
const NEW_CUSTOMER_FIELD = { name: 'clientCompany', phone: 'clientPhone', email: 'clientEmail', address: 'clientAddress', contactName: 'clientName' };
function placeOf(k) {
  if (k.startsWith('content.')) return k.slice(8);
  if (k.startsWith('customer.new.')) return NEW_CUSTOMER_FIELD[k.slice(13)] || null;
  if (k === 'customer' || k === 'customer.id') return 'customerId';
  if (k === 'opportunity.new.title') return 'itemName';
  if (k.startsWith('opportunity.new.')) return k.slice(16);
  if (k === 'opportunity' || k === 'opportunity.id') return 'target';
  if (k.startsWith('quote.')) return k.slice(6);
  return k;
}
export function quickFieldErrors(fe) {
  const out = {};
  for (const [k, v] of Object.entries(fe || {})) { const p = placeOf(k); if (p && !(p in out)) out[p] = v; }
  return out;
}
quickFieldErrors.unplaced = (fe) => Object.entries(fe || {}).filter(([k]) => !placeOf(k)).map(([, v]) => v);

// Kết quả một lần gửi: 'saved' (201 hoặc 200 replayed) · 'rejected' (400 / 403 / 404 / 409 — máy chủ đã trả lời rõ ràng) · 'auth' (401 hết phiên) ·
// 'unknown' (mất kết nối, 5xx gồm 503 QUICK_OUTCOME_UNKNOWN / QUICK_RETRY_LATER, phản hồi hỏng, lỗi khác): KHÔNG biết máy chủ đã lưu hay chưa.
export function quickOutcome(r) {
  if (r && r.ok === true) return 'saved';
  const e = (r && r.error) || {};
  if (e.status === 401) return 'auth';
  if ([400, 403, 404, 409].includes(e.status) || e.kind === 'config') return 'rejected';   // config: lệnh chưa được gửi đi (không có API báo giá)
  return 'unknown';
}

// Máy trạng thái lưu (kế hoạch 3.4): editing · sending · uncertain · unverified · saved. Mọi thứ chỉ nằm trong bộ nhớ của trang (Q4).
// snapshot = chuỗi JSON của thân lần gửi ĐẦU TIÊN của khoá: lần tự gửi lại và mỗi lần "Thử lại" gửi đúng chuỗi đó (B3), không dựng lại từ biểu mẫu.
export const QUICK_GUARDED = new Set(['sending', 'uncertain', 'unverified']);
export const initialQuickState = (key) => ({ phase: 'editing', key, snapshot: null, everUncertain: false, authExpired: false, replayed: false });
export const startQuickSend = (s, body) => ({ ...s, phase: 'sending', authExpired: false, snapshot: s.snapshot || JSON.stringify(body) });
// freshKey: khoá mới, chỉ dùng khi máy chủ báo khoá trùng ngẫu nhiên ở một khoá CHƯA từng ở trạng thái chưa rõ.
export function afterQuickSend(s, r, freshKey) {
  const o = quickOutcome(r);
  if (o === 'saved') return { ...s, phase: 'saved', replayed: !!(r && r.replayed) };
  if (o === 'unknown') return { ...s, phase: 'uncertain', everUncertain: true };
  // Khoá đã từng chưa rõ kết quả: chỉ 201 / 200 replayed mới kết thúc. 400 / 403 / 404 / 409 KHÔNG chứng minh là chưa lưu => unverified (giữ khoá,
  // giữ khoá biểu mẫu). 401 => vẫn chưa rõ, đăng nhập lại rồi "Thử lại" với đúng bản chụp.
  if (s.everUncertain) return o === 'auth' ? { ...s, phase: 'uncertain', authExpired: true } : { ...s, phase: 'unverified' };
  // Khoá chưa từng chưa rõ: máy chủ chắc chắn chưa ghi gì với khoá này => sửa rồi lưu lại với CÙNG khoá; riêng khoá trùng ngẫu nhiên thì đổi khoá.
  const keyConflict = o === 'rejected' && r.error.status === 409 && r.error.code === 'QUICK_KEY_CONFLICT';
  return { ...s, phase: 'editing', snapshot: null, key: keyConflict ? freshKey : s.key };
}
// Thoát unverified CHỈ khi người dùng bấm "Tôi đã kiểm tra, lập báo giá khác" và xác nhận: khoá mới, mở lại biểu mẫu (nội dung đang có giữ nguyên).
export const abandonUnverified = (s, freshKey) => (s.phase === 'unverified' ? initialQuickState(freshKey) : s);

// Khách chọn sẵn khi mở trang "Tạo báo giá" từ chi tiết khách hàng: giữ TRONG BỘ NHỚ, đọc một lần rồi xoá (tải lại trang => chọn lại khách).
let customerPreset = null;
export const setCustomerPreset = (c) => { customerPreset = c && c.id ? { id: c.id, code: c.code || '', name: c.name || '' } : null; };
export const takeCustomerPreset = () => { const c = customerPreset; customerPreset = null; return c; };

// Khối "Khách hàng" IN TRÊN báo giá, điền ngay khi chọn khách ở đầu trang (người dùng không phải gõ hai nơi). Cùng quy tắc với máy chủ (mục 4.3):
// tên / điện thoại / email của người liên hệ chính, thiếu thì điện thoại / email của khách; "Công ty" = tên khách; địa chỉ của khách.
// customer: bản ghi khách đã đổi sang dạng giao diện (name, phone, email, address); contact: người liên hệ chính hoặc null.
export function clientPrefill(customer, contact) {
  const c = customer || {}; const p = contact || {};
  return { clientName: t(p.fullName), clientCompany: t(c.name), clientPhone: t(p.phone) || t(c.phone), clientEmail: t(p.email) || t(c.email), clientAddress: t(c.address) };
}

// Loại báo giá chọn sẵn khi mở trang "Tạo báo giá" (Owner 15/12/2026): "Báo giá chung" (mã `chung`); không có (đã ngừng dùng / chưa nạp) thì loại đầu tiên theo thứ tự của máy chủ.
export const DEFAULT_TEMPLATE_CODE = 'chung';
export function defaultTemplateId(items) {
  const list = Array.isArray(items) ? items : [];
  const general = list.find((x) => x && x.code === DEFAULT_TEMPLATE_CODE);
  return general ? general.id : list.length ? list[0].id : '';
}
