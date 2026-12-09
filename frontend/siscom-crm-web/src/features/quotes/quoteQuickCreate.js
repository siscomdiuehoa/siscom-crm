// Báo giá — "Tạo báo giá" một bước (docs/QUOTES_DESIGN.md mục 27). Phần thuần: không React / DOM / bộ nhớ trình duyệt.
// Báo giá vẫn LUÔN thuộc một cơ hội (mục 7.1): nút một bước chỉ gộp hai lệnh gọi đã có — POST /opportunities (khi chưa có cơ hội phù hợp)
// rồi POST /opportunities/:id/quotes. Không có API mới, không đổi quyền: máy chủ kiểm từng lệnh như khi người dùng làm hai bước.
import { EMPTY_CREATE, validateCreate } from '../opportunities/opportunitiesModel.js';
import { fromVersion, validateDraft } from './quotesModel.js';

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

// Lỗi theo trường của biểu mẫu cơ hội -> ô tương ứng của hộp thoại một bước (tiêu đề cơ hội chính là ô hạng mục).
const fromOppErrors = (fe) => { const out = {}; for (const [k, v] of Object.entries(fe || {})) out[k === 'title' ? 'itemName' : k] = v; return out; };

// ctl: { opps, quotes } — hai controller của giao diện (opportunitiesUi, quotesUi). Kết quả:
//   { ok: true, data: báo giá, createdOpportunity: cơ hội vừa tạo | null }
//   { ok: false, invalid: true, fieldErrors }                              — biểu mẫu còn lỗi, CHƯA gọi máy chủ
//   { ok: false, stage: 'opportunity' | 'quote', error, fieldErrors, createdOpportunity }
// stage 'quote' kèm createdOpportunity != null nghĩa là cơ hội ĐÃ được tạo: người gọi phải chuyển đích sang cơ hội đó trước khi thử lại
// để không sinh cơ hội thứ hai.
// Lỗi mà KHÔNG biết máy chủ đã ghi hay chưa (mất kết nối, 5xx, trả lời hỏng) — khác lỗi bị máy chủ từ chối rõ ràng (4xx). PR277-R1-BIZ-02.
export const unknownOutcome = (e) => !!e && (e.retryable === true || ['network', 'server', 'http', 'malformed'].includes(e.kind));
// Gộp tiến độ lưu một lần: tiến độ chỉ tăng — kết quả trả về chậm / trùng không bao giờ xoá khách, cơ hội, báo giá đã tạo. PR277-R1-BIZ-01.
export function mergeProgress(prev, next) {
  const out = { ...(prev || {}), ...(next || {}) };
  for (const k of ['createdCustomer', 'createdOpportunity', 'quote', 'contactWarning']) if (prev && prev[k] && !(next && next[k])) out[k] = prev[k];
  return out;
}
export async function runQuickCreate(ctl, form) {
  const meta = ctl.opps.getState().meta.data;
  const fieldErrors = validateQuick(form, meta);
  if (Object.keys(fieldErrors).length) return { ok: false, invalid: true, fieldErrors };
  let oppId = form.target; let created = null;
  if (form.target === NEW_OPPORTUNITY) {
    const o = await ctl.opps.create(oppForm(form));
    if (o.duplicate) return { ok: false, duplicate: true };
    if (!o.ok) return { ok: false, stage: 'opportunity', error: o.invalid ? null : o.error || null, fieldErrors: fromOppErrors(o.fieldErrors), createdOpportunity: null, unknown: unknownOutcome(o.error) };
    created = o.data; oppId = o.data.id;
  }
  const q = await ctl.quotes.create(oppId, { templateId: form.templateId, itemName: t(form.itemName) });
  if (q.duplicate) return created ? { ok: false, stage: 'quote', error: null, fieldErrors: {}, createdOpportunity: created } : { ok: false, duplicate: true };
  if (!q.ok) return { ok: false, stage: 'quote', error: q.invalid ? null : q.error || null, fieldErrors: q.fieldErrors || {}, createdOpportunity: created, unknown: unknownOutcome(q.error) };
  return { ok: true, data: q.data, createdOpportunity: created };
}

// ───── Trang "Tạo báo giá" (#/quotes/new): soạn ngay trên một trang, lưu một lần (mục 27) ─────
// Bản nháp TẠI CHỖ dựng từ loại báo giá, cùng hình dạng một phiên bản của API để dùng lại màn hình soạn. Khách, người báo giá, ngày để trống:
// máy chủ điền khi tạo báo giá (mục 8 điểm 1); câu chào và điều khoản của loại hiện sẵn để người dùng sửa. Người lập là người tạo phiên bản
// nên thấy ô giá vốn (mục 7.3). today (YYYY-MM-DD, trang truyền ngày hôm nay theo giờ Việt Nam): ngày báo giá = hôm nay, hiệu lực đến = hôm nay +
// số ngày hiệu lực của loại (không ghi => 15) — đúng cách máy chủ điền, nhưng người dùng thấy và sửa được ngay trên trang.
export const DEFAULT_VALID_DAYS = 15;
import { starterOf } from './quoteSheet.js';
export const addDays = (ymd, n) => { const ms = Date.parse(String(ymd || '') + 'T00:00:00Z'); return Number.isFinite(ms) ? new Date(ms + n * 864e5).toISOString().slice(0, 10) : ''; };
export function draftFromTemplate(tpl, today = null) {
  const x = tpl || {};
  const validDays = Number.isInteger(x.defaultValidDays) && x.defaultValidDays > 0 ? x.defaultValidDays : DEFAULT_VALID_DAYS;
  return { versionNo: 1, status: 'DRAFT', vatMode: x.vatMode === 'LINE' ? 'LINE' : 'QUOTE', costVisible: true, columns: Array.isArray(x.columns) ? x.columns : [],
    quoteDate: today || null, validUntil: today ? addDays(today, validDays) || null : null, validDays, projectName: null, client: {}, quoter: {}, intro: x.intro || '', terms: x.defaultTerms || '', paymentInfo: '', note: '', lines: [], pricing: x.pricing || null, starter: starterOf(x) };
}

// Các ô chữ của biểu mẫu soạn mà máy chủ có thể đã điền sẵn.
const TEXT_KEYS = ['quoteDate', 'validUntil', 'clientName', 'clientContact', 'clientCompany', 'clientPhone', 'clientEmail', 'clientAddress', 'projectName',
  'quoterName', 'quoterTitle', 'quoterPhone', 'quoterEmail', 'intro', 'terms', 'paymentInfo', 'note'];
// Gộp biểu mẫu người dùng soạn tại chỗ vào bản nháp máy chủ vừa tạo: ô người dùng để trống => giữ giá trị máy chủ điền sẵn;
// ô đã gõ, mức VAT và mọi dòng hàng => của người dùng. Quyền xem giá vốn theo máy chủ.
export function mergeDraft(server, user) {
  const out = { ...server, vatPercent: user.vatPercent, lines: user.lines || [] };
  for (const k of TEXT_KEYS) if (t(user[k]) !== '') out[k] = user[k];
  if (user.pricing) out.pricing = user.pricing;   // tham số tính giá người dùng đã sửa trên trang (mục 28)
  return out;
}
const sameForm = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Lưu một lần từ trang "Tạo báo giá". quick: phần chọn khách / cơ hội / loại / hạng mục; draft: biểu mẫu soạn; progress: việc ĐÃ xong ở lần bấm trước
// ({ createdOpportunity?, quote? }) để lần bấm lại không tạo trùng. Thứ tự: kiểm tại chỗ (cả hai biểu mẫu) => tạo cơ hội (nếu cần) => tạo báo giá
// => lưu nội dung vào bản nháp v1. Kết quả lỗi luôn kèm progress mới nhất.
export async function runQuickSave(ctl, quick, draft, progress = {}) {
  const meta = ctl.opps.getState().meta.data;
  let prog = { ...progress };
  // Bước tạo trước đó không rõ kết quả: KHÔNG tự thử lại (có thể đã tạo trùng); chờ người dùng kiểm tra và xác nhận (trang xoá cờ uncertain). PR277-R1-BIZ-02.
  if (prog.uncertain) return { ok: false, uncertain: prog.uncertain, progress: prog };
  if (!prog.quote) {
    const target = prog.createdOpportunity ? prog.createdOpportunity.id : quick.target;
    const fieldErrors = { ...validateQuick({ ...quick, target }, meta), ...validateDraft(draft) };
    if (Object.keys(fieldErrors).length) return { ok: false, invalid: true, fieldErrors, progress: prog };
    // Khách mới: lưu vào Quản lý khách hàng TRƯỚC (cơ hội và báo giá cần khách đã có). Chỉ sau khi mọi ô đã hợp lệ; đã tạo rồi thì không tạo lại.
    if (quick.newCustomer && !prog.createdCustomer) {
      const nc = quick.newCustomer;
      const c = await ctl.customers.create({ name: t(nc.name), contactName: t(nc.contactName), phone: t(nc.phone), email: t(nc.email), address: t(nc.address) });
      if (c.duplicate) return { ok: false, duplicate: true, progress: prog };
      if (!c.ok && unknownOutcome(c.error)) return { ok: false, stage: 'customer', unknown: true, error: c.error || null, fieldErrors: {}, progress: { ...prog, uncertain: 'customer' } };
      if (!c.ok) { const fe = {}; for (const [k, v] of Object.entries(c.fieldErrors || {})) fe[k === 'name' ? 'newCustomerName' : k === 'phone' ? 'newCustomerPhone' : k] = v; return { ok: false, stage: 'customer', error: c.error || null, fieldErrors: fe, progress: prog }; }
      prog = { ...prog, createdCustomer: c.customer };
      if (c.contactError) prog = { ...prog, contactWarning: (c.contactError && c.contactError.message) || 'Chưa lưu được người liên hệ.' };   // PR277-R1-BIZ-03: khách đã lưu, người liên hệ chưa
    }
    const customerId = prog.createdCustomer ? prog.createdCustomer.id : quick.customerId;
    const r = await runQuickCreate(ctl, { ...quick, newCustomer: null, customerId, target });
    if (r.duplicate) return { ok: false, duplicate: true, progress: prog };
    if (r.createdOpportunity) prog = { ...prog, createdOpportunity: r.createdOpportunity };
    if (!r.ok) return { ok: false, stage: r.stage, error: r.error, fieldErrors: r.fieldErrors || {}, unknown: r.unknown || undefined, progress: r.unknown ? { ...prog, uncertain: r.stage } : prog };
    prog = { ...prog, quote: r.data };
  } else {
    const fieldErrors = validateDraft(draft);
    if (Object.keys(fieldErrors).length) return { ok: false, invalid: true, fieldErrors, progress: prog };
  }
  const q = prog.quote;
  const v1 = (q.versions || [])[0];
  if (!v1) return { ok: true, data: q, progress: prog };
  const server = fromVersion(v1);
  const merged = mergeDraft(server, draft);
  if (sameForm(merged, server)) return { ok: true, data: q, progress: prog };   // người dùng chưa gõ gì thêm: bản nháp máy chủ tạo đã đủ
  const s = await ctl.quotes.save(q, v1.versionNo, merged);
  if (s.duplicate) return { ok: false, duplicate: true, progress: prog };
  if (!s.ok) return { ok: false, stage: 'save', invalid: !!s.invalid, error: s.invalid ? null : s.error || null, fieldErrors: s.fieldErrors || {}, progress: prog };
  return { ok: true, data: s.data, progress: prog };
}

// PR277-R2-BIZ-02: dấu vết của lần lưu CHƯA XONG (chưa rõ kết quả, hoặc mới tạo được một phần) — giữ TRONG BỘ NHỚ của ứng dụng để còn đó khi người
// dùng rời trang "Tạo báo giá" rồi quay lại. Chỉ gồm bước chưa rõ (stage) và MÃ của thứ máy chủ đã tạo (KH-…, CH-…, BG-…); không có tên khách, số điện
// thoại, dòng hàng hay giá. KHÔNG ghi vào bộ nhớ trình duyệt, nên tải lại trang / mở tab khác thì mất (giới hạn đã ghi ở docs/QUOTES_DESIGN.md mục 27).
let unfinishedSave = null;
export const setUnfinishedSave = (m) => { unfinishedSave = m && (m.stage || m.customer || m.opportunity || m.quote) ? { stage: m.stage || null, customer: m.customer || null, opportunity: m.opportunity || null, quote: m.quote || null } : null; };
export const getUnfinishedSave = () => unfinishedSave;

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
