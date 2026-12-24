// Hợp đồng đợt 1 — controller trên API /contracts (không React / DOM / bộ nhớ trình duyệt). Mẫu của quotesUi.js.
// Mọi dữ liệu chỉ từ máy chủ; ghi thành công => trả lại chi tiết máy chủ gửi về; lỗi => báo, không thử lại ngầm. Tiền luôn là chuỗi.
const enc = encodeURIComponent;
const NOT_FOUND = { title: 'Không tìm thấy hợp đồng', message: 'Hợp đồng không tồn tại hoặc ngoài phạm vi của bạn.', hint: '' };

export function createContractsController(repo, describe) {
  let state = { busy: null, tick: 0 };
  const subs = new Set();
  const set = (patch) => { state = { ...state, ...patch }; subs.forEach((f) => f()); };
  const req = (m, p, b) => repo.contracts(m, p, b);
  const qs = (o) => (typeof repo.qs === 'function' ? repo.qs(o) : '');
  // Lỗi 400: details = [{ field, message }] — field trùng khoá của biểu mẫu (installments.0.name…). Lỗi 409 trùng số: details = { field }.
  const err = (e) => {
    const d = describe(e);
    const base = d.kind === 'not_found' ? { ...d, ...NOT_FOUND } : d;
    const fieldErrors = {};
    if (e && Array.isArray(e.details)) for (const x of e.details) if (x && typeof x.field === 'string' && typeof x.message === 'string' && !fieldErrors[x.field]) fieldErrors[x.field] = x.message;
    if (d.code === 'CONTRACT_NO_DUPLICATE') fieldErrors.contractNo = 'Số hợp đồng này đã có trong CRM';
    return { ...base, fieldErrors, stale: d.kind === 'conflict' && d.code === 'CONTRACT_VERSION_CONFLICT' };
  };
  const read = async (path) => { try { return { ok: true, data: await req('GET', path) }; } catch (e) { return { ok: false, error: err(e) }; } };
  let inflight = false;
  const write = async (busy, fn) => {
    if (inflight) return { ok: false, duplicate: true };
    inflight = true; set({ busy });
    try { const data = await fn(); set({ tick: state.tick + 1 }); return { ok: true, data }; }
    catch (e) { const error = err(e); return { ok: false, error, fieldErrors: error.fieldErrors, stale: error.stale }; }
    finally { inflight = false; set({ busy: null }); }
  };
  const one = (id) => '/contracts/' + enc(id);
  return {
    subscribe(f) { subs.add(f); return () => subs.delete(f); },
    getState() { return state; },
    list(query) { return read('/contracts' + qs(query || {})); },
    detail(id) { return read(one(id)); },
    prefill(quoteId, versionNo) { return read('/contracts/prefill' + qs({ quoteId, versionNo: String(versionNo) })); },
    create(body) { return write('create', () => req('POST', '/contracts', body)); },
    update(id, body) { return write('update', () => req('PATCH', one(id), body)); },
    cancel(id, version, reason) { return write('cancel', () => req('POST', one(id) + '/cancel', { version, reason })); },
    pay(id, body) { return write('pay', () => req('POST', one(id) + '/payments', body)); },
    voidPayment(id, paymentId, reason) { return write('void', () => req('POST', one(id) + '/payments/' + enc(paymentId) + '/void', { reason })); },
  };
}
