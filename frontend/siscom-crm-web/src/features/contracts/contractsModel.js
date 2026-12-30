// Hợp đồng đợt 1 — quy tắc thuần của giao diện (đặc tả DAC-TA_HOP-DONG_2026-12-23). Không React / DOM. Máy chủ luôn kiểm lại mọi thứ;
// phần kiểm ở đây chỉ để báo lỗi sớm ngay tại ô nhập. Tiền luôn là chuỗi chữ số (so sánh bằng BigInt, không qua Number).
import { fmtVnd, normVnd } from '../quotes/quotesModel.js';

export const CONTRACT_STATUS = {
  ACTIVE: { label: 'Đang thực hiện', tone: 'blue' },
  PAID: { label: 'Đã thu đủ', tone: 'success' },
  CANCELLED: { label: 'Đã huỷ', tone: 'neutral' },
};
export const INSTALLMENT_STATE = {
  UNPAID: { label: 'Chưa thu', tone: 'neutral' },
  PARTIAL: { label: 'Thu một phần', tone: 'warning' },
  PAID: { label: 'Đã thu đủ', tone: 'success' },
  OVERDUE: { label: 'Quá hạn', tone: 'error' },
};
export const STATUS_FILTERS = [{ value: '', label: 'Mọi trạng thái' }].concat(Object.keys(CONTRACT_STATUS).map((k) => ({ value: k, label: CONTRACT_STATUS[k].label })));
export const MAX_INSTALLMENTS = 12;

const UUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const YMD = /^\d{4}-\d{2}-\d{2}$/;
const DIGITS = /^(0|[1-9]\d{0,14})$/;
const t = (v) => String(v == null ? '' : v).trim();
export const dmy = (s) => (s ? String(s).slice(8, 10) + '/' + String(s).slice(5, 7) + '/' + String(s).slice(0, 4) : '—');
export const money = (v) => fmtVnd(v);
const digitsOf = (v) => { const d = normVnd(t(v)); return DIGITS.test(d) ? d : null; };

// p = các phần của địa chỉ sau '#/'. #/contracts · #/contracts/:id · #/contracts/new/:quoteId/:versionNo (tạo từ báo giá).
export function parseContractsRoute(p) {
  if (!p[1]) return { page: 'contracts' };
  if (p[1] === 'new') {
    return UUID.test(p[2] || '') && /^[1-9]\d{0,2}$/.test(p[3] || '') && !p[4] ? { page: 'contracts', create: { quoteId: p[2], versionNo: Number(p[3]) } } : { page: 'contracts', invalid: true };
  }
  if (p[1] === 'manual') return UUID.test(p[2] || '') && !p[3] ? { page: 'contracts', manual: { customerId: p[2] } } : { page: 'contracts', invalid: true };
  let id = p[1]; try { id = decodeURIComponent(id); } catch (e) { /* giữ nguyên; máy chủ trả 404 */ }
  return UUID.test(id) && !p[2] ? { page: 'contracts', id } : { page: 'contracts', invalid: true };
}
// Chế độ API mà máy chủ không cấp contract.read => thanh bên không có mục "Hợp đồng". Chế độ demo: giữ như cũ.
export function contractsNav(nav, apiOn, allowed) {
  if (!apiOn || allowed || !Array.isArray(nav)) return nav;
  return nav.filter((n) => n.id !== 'contracts');
}

export const emptyInstallment = () => ({ name: '', amountVnd: '', dueDate: '' });
export function createFormFromPrefill(pf, today) {
  return { contractNo: '', name: '', signedOn: today, signedUrl: '', note: '', handoverToId: '', handoverDueDate: '',
    installments: (pf.installments || []).map((i) => ({ name: i.name || '', amountVnd: fmtVnd(i.amountVnd), dueDate: i.dueDate || '' })) };
}
// Tổng các đợt (chuỗi chữ số); đợt nhập sai định dạng tính là 0 — lỗi của ô đó do validate báo.
export function installmentsSum(items) {
  let n = 0n;
  for (const i of items || []) { const d = digitsOf(i.amountVnd); if (d) n += BigInt(d); }
  return String(n);
}
function installmentErrors(items, totalVnd, e) {
  if (!items.length) { e.installments = 'Hợp đồng phải có ít nhất một đợt thanh toán.'; return; }
  if (items.length > MAX_INSTALLMENTS) { e.installments = 'Tối đa ' + MAX_INSTALLMENTS + ' đợt thanh toán.'; return; }
  let bad = false;
  items.forEach((i, k) => {
    if (!t(i.name)) { e['installments.' + k + '.name'] = 'Nhập tên đợt'; bad = true; }
    const d = digitsOf(i.amountVnd);
    if (!d || BigInt(d) <= 0n) { e['installments.' + k + '.amountVnd'] = 'Số tiền phải lớn hơn 0'; bad = true; }
    if (t(i.dueDate) && !YMD.test(t(i.dueDate))) { e['installments.' + k + '.dueDate'] = 'Ngày không hợp lệ'; bad = true; }
  });
  if (!bad && installmentsSum(items) !== String(totalVnd)) e.installments = 'Tổng các đợt (' + fmtVnd(installmentsSum(items)) + ' đ) phải bằng giá trị hợp đồng sau VAT (' + fmtVnd(totalVnd) + ' đ).';
}
// Phần chung của mọi biểu mẫu hợp đồng: số, tên, ngày ký, đường dẫn (https).
function baseErrors(f, today, e) {
  if (!t(f.contractNo)) e.contractNo = 'Nhập số hợp đồng'; else if (t(f.contractNo).length > 100) e.contractNo = 'Tối đa 100 ký tự';
  if (!t(f.name)) e.name = 'Nhập tên hợp đồng'; else if (t(f.name).length > 200) e.name = 'Tối đa 200 ký tự';
  if (!YMD.test(t(f.signedOn))) e.signedOn = 'Chọn ngày ký'; else if (t(f.signedOn) > today) e.signedOn = 'Ngày ký không được ở tương lai';
  const url = t(f.signedUrl);
  if (url && !/^https:\/\/\S+$/.test(url)) e.signedUrl = 'Đường dẫn phải bắt đầu bằng https://';
}
const toInstallments = (items) => items.map((i) => ({ name: t(i.name), amountVnd: digitsOf(i.amountVnd), dueDate: t(i.dueDate) || null }));
export function validateCreate(f, pf, today) {
  const e = {};
  baseErrors(f, today, e);
  if (!e.signedUrl && !t(f.signedUrl) && pf.needsHandover) e.signedUrl = 'Cần đường dẫn tệp hợp đồng đã ký để chốt Thắng cơ hội';
  if (pf.needsHandover && !t(f.handoverToId)) e.handoverToId = 'Chọn người nhận bàn giao';
  if (t(f.handoverDueDate) && !YMD.test(t(f.handoverDueDate))) e.handoverDueDate = 'Ngày không hợp lệ';
  installmentErrors(f.installments || [], pf.totalVnd, e);
  return e;
}
export function toCreateBody(f, pf) {
  const b = { contractNo: t(f.contractNo), name: t(f.name), signedOn: t(f.signedOn), quoteId: pf.quote.id, versionNo: pf.quote.versionNo };
  if (t(f.signedUrl)) b.signedUrl = t(f.signedUrl);
  if (t(f.note)) b.note = t(f.note);
  if (pf.needsHandover) { b.handoverToId = f.handoverToId; if (YMD.test(t(f.handoverDueDate))) b.handoverDueDate = t(f.handoverDueDate); }
  b.installments = toInstallments(f.installments);
  return b;
}

// ───── Tạo tay (không có báo giá) — đặc tả mục 5.1: nhân viên gõ giá trị trước VAT + thuế suất; CRM tính VAT và sau VAT (máy chủ tính lại). ─────
export const VAT_RATES = [{ value: '10', label: '10 %' }, { value: '8', label: '8 %' }, { value: '0', label: '0 %' }];
export const manualForm = (today) => ({ contractNo: '', name: '', signedOn: today, signedUrl: '', note: '', subtotalVnd: '', vatPercent: '10', installments: [] });
// VAT làm tròn nửa lên tới đồng — CÙNG công thức với máy chủ (contracts.rules.ts contractAmounts).
export function manualAmounts(f) {
  const d = digitsOf(f.subtotalVnd); const p = t(f.vatPercent);
  if (!d || !/^(\d{1,2}|100)$/.test(p)) return null;
  const sub = BigInt(d); const vat = (sub * BigInt(p) + 50n) / 100n;
  return { subtotalVnd: String(sub), vatVnd: String(vat), totalVnd: String(sub + vat) };
}
export function defaultSplit(totalVnd) {
  const total = BigInt(totalVnd); const first = (total * 30n) / 100n;
  return [{ name: 'Tạm ứng', amountVnd: fmtVnd(String(first)), dueDate: '' }, { name: 'Trước giao hàng', amountVnd: fmtVnd(String(total - first)), dueDate: '' }];
}
export function validateManual(f, today) {
  const e = {};
  baseErrors(f, today, e);
  const d = digitsOf(f.subtotalVnd);
  if (!d || BigInt(d) <= 0n) e.subtotalVnd = 'Giá trị trước VAT phải lớn hơn 0';
  if (!/^(\d{1,2}|100)$/.test(t(f.vatPercent))) e.vatPercent = 'Thuế suất từ 0 đến 100';
  const a = manualAmounts(f);
  if (a && !e.subtotalVnd) installmentErrors(f.installments || [], a.totalVnd, e);
  return e;
}
export function toManualBody(f, customerId) {
  const b = { contractNo: t(f.contractNo), name: t(f.name), signedOn: t(f.signedOn), customerId, subtotalVnd: digitsOf(f.subtotalVnd), vatPercent: Number(t(f.vatPercent)) };
  if (t(f.signedUrl)) b.signedUrl = t(f.signedUrl);
  if (t(f.note)) b.note = t(f.note);
  b.installments = toInstallments(f.installments);
  return b;
}

// ───── Sửa hợp đồng — quy tắc 6.8: thông tin sửa lúc nào cũng được; các đợt chỉ khi máy chủ cho (can.editInstallments). ─────
export function editForm(c) {
  return { contractNo: c.contractNo, name: c.name, signedOn: c.signedOn, signedUrl: c.signedUrl || '', note: c.note || '',
    installments: (c.installments || []).map((i) => ({ name: i.name, amountVnd: fmtVnd(i.amountVnd), dueDate: i.dueDate || '' })) };
}
export function validateEdit(f, c, today) {
  const e = {};
  baseErrors(f, today, e);
  if (c.can && c.can.editInstallments) installmentErrors(f.installments || [], c.totalVnd, e);
  return e;
}
// Chỉ gửi trường ĐÃ ĐỔI. Không đổi gì => null (không gọi máy chủ).
export function toUpdateBody(f, c) {
  const b = {};
  if (t(f.contractNo) !== c.contractNo) b.contractNo = t(f.contractNo);
  if (t(f.name) !== c.name) b.name = t(f.name);
  if (t(f.signedOn) !== c.signedOn) b.signedOn = t(f.signedOn);
  if (t(f.signedUrl) !== (c.signedUrl || '')) b.signedUrl = t(f.signedUrl) || null;
  if (t(f.note) !== (c.note || '')) b.note = t(f.note) || null;
  if (c.can && c.can.editInstallments) {
    const next = toInstallments(f.installments);
    const cur = (c.installments || []).map((i) => ({ name: i.name, amountVnd: String(i.amountVnd), dueDate: i.dueDate || null }));
    if (JSON.stringify(next) !== JSON.stringify(cur)) b.installments = next;
  }
  return Object.keys(b).length ? { version: c.version, ...b } : null;
}

export function validatePayment(f, c, today) {
  const e = {};
  if (!t(f.installmentId)) e.installmentId = 'Chọn đợt thanh toán';
  if (!YMD.test(t(f.paidOn))) e.paidOn = 'Chọn ngày khách trả'; else if (t(f.paidOn) > today) e.paidOn = 'Ngày khách trả không được ở tương lai';
  const d = digitsOf(f.amountVnd);
  if (!d || BigInt(d) <= 0n) e.amountVnd = 'Số tiền phải lớn hơn 0';
  else if (BigInt(d) > BigInt(c.remainingVnd)) e.amountVnd = 'Vượt số còn phải thu của hợp đồng (' + fmtVnd(c.remainingVnd) + ' đ)';
  return e;
}
export function toPaymentBody(f) {
  const b = { installmentId: f.installmentId, paidOn: t(f.paidOn), amountVnd: digitsOf(f.amountVnd) };
  if (t(f.note)) b.note = t(f.note);
  return b;
}
export function buildListQuery(f = {}) {
  const q = {};
  if (f.status) q.status = f.status;
  if (f.overdue) q.overdue = 'true';
  if (t(f.q)) q.q = t(f.q);
  return q;
}
