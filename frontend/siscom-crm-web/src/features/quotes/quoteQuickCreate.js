// Báo giá — "Tạo báo giá" một bước (docs/QUOTES_DESIGN.md mục 27). Phần thuần: không React / DOM / bộ nhớ trình duyệt.
// Báo giá vẫn LUÔN thuộc một cơ hội (mục 7.1): nút một bước chỉ gộp hai lệnh gọi đã có — POST /opportunities (khi chưa có cơ hội phù hợp)
// rồi POST /opportunities/:id/quotes. Không có API mới, không đổi quyền: máy chủ kiểm từng lệnh như khi người dùng làm hai bước.
import { EMPTY_CREATE, validateCreate } from '../opportunities/opportunitiesModel.js';

// Giá trị của ô "Gắn vào cơ hội" khi người dùng chọn tạo cơ hội mới.
export const NEW_OPPORTUNITY = '__new__';
export const EMPTY_QUICK = { customerId: '', templateId: '', itemName: '', target: '', typeId: '', projectName: '', offerScope: '' };

const t = (v) => String(v == null ? '' : v).trim();
// Biểu mẫu tạo cơ hội ngầm: tiêu đề = hạng mục; KHÔNG điền giá trị dự kiến (báo giá gửi đi sẽ đồng bộ), nhu cầu, ngày chốt.
const oppForm = (f) => ({ ...EMPTY_CREATE, customerId: f.customerId, title: t(f.itemName), typeId: f.typeId, projectName: f.projectName || '', offerScope: f.offerScope || '' });

export function validateQuick(form, meta) {
  const e = {};
  if (!t(form.customerId)) e.customerId = 'Chọn khách hàng.';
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
export async function runQuickCreate(ctl, form) {
  const meta = ctl.opps.getState().meta.data;
  const fieldErrors = validateQuick(form, meta);
  if (Object.keys(fieldErrors).length) return { ok: false, invalid: true, fieldErrors };
  let oppId = form.target; let created = null;
  if (form.target === NEW_OPPORTUNITY) {
    const o = await ctl.opps.create(oppForm(form));
    if (o.duplicate) return { ok: false, duplicate: true };
    if (!o.ok) return { ok: false, stage: 'opportunity', error: o.invalid ? null : o.error || null, fieldErrors: fromOppErrors(o.fieldErrors), createdOpportunity: null };
    created = o.data; oppId = o.data.id;
  }
  const q = await ctl.quotes.create(oppId, { templateId: form.templateId, itemName: t(form.itemName) });
  if (q.duplicate) return created ? { ok: false, stage: 'quote', error: null, fieldErrors: {}, createdOpportunity: created } : { ok: false, duplicate: true };
  if (!q.ok) return { ok: false, stage: 'quote', error: q.invalid ? null : q.error || null, fieldErrors: q.fieldErrors || {}, createdOpportunity: created };
  return { ok: true, data: q.data, createdOpportunity: created };
}
