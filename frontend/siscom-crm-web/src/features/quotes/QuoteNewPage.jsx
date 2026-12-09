import React from 'react';
import { Button, EmptyState, Icon, Input, Radio, Select } from '../../ds/index.js';
import { ApiErrorBox } from '../customers/ApiListStatus.jsx';
import { useCustomerApiState } from '../customers/useCustomerApi.js';
import { CustomerPicker } from '../opportunities/OpportunitiesPage.jsx';
import { canCreate, todayVN, typeRequiresProject } from '../opportunities/opportunitiesModel.js';
import { scopeOfUi } from '../opportunities/OpportunityActions.jsx';
import { QuoteEditor } from './QuoteEditor.jsx';
import { quoteCan } from './QuotesTab.jsx';
import { SHEET_ROWS } from './quoteSheet.js';
import { EMPTY_QUICK, NEW_OPPORTUNITY, clientPrefill, draftFromTemplate, eligibleOpportunities, getUnfinishedSave, mergeProgress, runQuickSave, setUnfinishedSave, takeCustomerPreset } from './quoteQuickCreate.js';

// Báo giá — trang "Tạo báo giá" (#/quotes/new; docs/QUOTES_DESIGN.md mục 27): MỘT trang để lập báo giá từ đầu — chọn khách, loại báo giá, hạng mục,
// rồi nhập ngay thông tin khách, dòng hàng, điều khoản và lưu một lần. Không có hộp thoại. Báo giá vẫn luôn thuộc một cơ hội: khách đang có cơ hội mở
// mà người dùng lập báo giá được => gắn vào đó (đổi được); chưa có => cơ hội mới được tạo ngầm khi lưu (tiêu đề = hạng mục).
// Chỉ dùng API đã có; chưa lưu thì chưa có gì trên máy chủ; không lưu gì vào bộ nhớ trình duyệt.
export const mayQuickCreate = (ui) => { const s = scopeOfUi(ui)('quote.create'); return s === 'ALL' || s === 'OWN'; };
const card = (ui) => ({ padding: ui.mobile ? 14 : 20, display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 });

const NOTE_KEYS = ['intro', 'terms', 'paymentInfo', 'note'];
const trimmed = (x) => String(x == null ? '' : x).trim();
export function QuoteNewPage({ ui }) {
  const opps = ui.customerApi.opportunities; const quotes = ui.customerApi.quotes;
  const os = useCustomerApiState(opps);
  const meta = os.meta.data;
  const mayNewOpp = canCreate(scopeOfUi(ui));
  const mayNewCust = typeof ui.can === 'function' && ui.can('customer.create') === true;
  // Khách CHƯA có trong CRM: { name: tên vừa gõ ở ô tìm }; thông tin nhập ngay ở các ô của khối "Khách hàng" và được lưu vào Quản lý khách hàng khi lưu báo giá (mục 27).
  const [newCust, setNewCust] = React.useState(null);
  const [cust, setCust] = React.useState(() => takeCustomerPreset());   // khách chọn sẵn khi mở từ chi tiết khách hàng (đổi được)
  const [f, setF] = React.useState(EMPTY_QUICK);
  const [tpl, setTpl] = React.useState({ status: 'loading', items: [], error: null });
  const [mine, setMine] = React.useState({ status: 'idle', items: [], error: null });   // cơ hội đang mở của khách mà mình lập báo giá được
  // PR277-R2-BIZ-02: lần lưu chưa xong ở lần mở trang TRƯỚC (đã rời trang rồi quay lại): bước chưa rõ kết quả vẫn chặn lưu; mã đã tạo được nhắc lại.
  const [carried, setCarried] = React.useState(() => getUnfinishedSave());
  const [progress, setProgress] = React.useState(() => (carried && carried.stage ? { uncertain: carried.stage } : {}));   // việc đã xong trên máy chủ ở lần lưu trước (cơ hội / báo giá)
  const finished = React.useRef(false);
  const [errs, setErrs] = React.useState({});
  const [running, setRunning] = React.useState(false);
  const started = !!(progress.createdCustomer || progress.createdOpportunity || progress.quote);                     // đã có thứ được tạo => khoá khách / cơ hội / loại

  // Ghi lại dấu vết lần lưu chưa xong (chỉ bước + mã) để lần mở trang sau còn thấy; lưu thành công hoặc người dùng xác nhận thì xoá.
  const code = (o) => (o && o.code) || null;
  const trace = { stage: progress.uncertain || null, customer: code(progress.createdCustomer) || (carried && carried.customer) || null, opportunity: code(progress.createdOpportunity) || (carried && carried.opportunity) || null, quote: code(progress.quote) || (carried && carried.quote) || null };
  const traceKey = [trace.stage, trace.customer, trace.opportunity, trace.quote].join('|');
  React.useEffect(() => { if (!finished.current) setUnfinishedSave(trace); }, [traceKey]);
  // Tải lại / đóng trang khi đang lưu, khi chưa rõ kết quả, hoặc khi mới tạo được một phần => trình duyệt hỏi lại (dấu vết trong bộ nhớ sẽ mất nếu tải lại).
  const guard = running || started || !!progress.uncertain;
  React.useEffect(() => {
    if (!guard || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return undefined;
    const h = (e) => { e.preventDefault(); e.returnValue = ''; return ''; };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [guard]);
  React.useEffect(() => { if (mayNewOpp) opps.loadMeta(); }, [opps, mayNewOpp]);
  React.useEffect(() => { let live = true; quotes.templates().then((r) => {
    if (!live) return;
    const items = r.ok ? r.data.items || [] : [];
    setTpl(r.ok ? { status: 'ready', items, error: null } : { status: 'error', items: [], error: r.error });
    // Mở trang là thấy ngay bảng nhập: chọn sẵn loại đầu tiên (thứ tự của máy chủ); người dùng đổi được.
    if (items.length) setF((x) => (x.templateId ? x : { ...x, templateId: items[0].id }));
  }); return () => { live = false; }; }, [quotes]);
  // Đổi khách => đọc cơ hội của khách đó; mặc định gắn vào cơ hội mở mới cập nhật nhất, không có thì tạo mới (khi được phép).
  const custId = cust ? cust.id : '';
  React.useEffect(() => {
    if (!custId) { setMine({ status: 'idle', items: [], error: null }); setF((x) => ({ ...x, target: newCust && mayNewOpp ? NEW_OPPORTUNITY : '' })); return undefined; }   // khách mới => luôn là cơ hội mới
    let live = true; setMine({ status: 'loading', items: [], error: null });
    opps.byCustomer(custId, 1).then((r) => {
      if (!live) return;
      if (!r.ok) { setMine({ status: 'error', items: [], error: r.error }); setF((x) => ({ ...x, target: '' })); return; }
      const items = eligibleOpportunities(r.data.items, (o) => quoteCan(ui, o, 'quote.create'));
      setMine({ status: 'ready', items, error: null });
      setF((x) => ({ ...x, target: items.length ? items[0].id : mayNewOpp ? NEW_OPPORTUNITY : '' }));
    });
    return () => { live = false; };
  }, [opps, custId, mayNewOpp, ui, !!newCust]);

  // Chọn khách => đọc hồ sơ khách + người liên hệ chính để điền ngay khối "Khách hàng" in trên báo giá (không bắt gõ hai nơi). Đọc lỗi => để trống,
  // máy chủ vẫn tự điền khi lưu. Bỏ chọn khách => xoá phần đã tự điền.
  // Người báo giá: họ tên của tài khoản đang đăng nhập + mặc định cá nhân đã lưu (chức vụ, điện thoại, email). Không đọc được => để trống, máy chủ tự điền khi lưu.
  const [mine0, setMine0] = React.useState(null);
  React.useEffect(() => { let live = true; if (typeof quotes.myDefaults === 'function') quotes.myDefaults().then((r) => { if (live && r.ok && r.data) setMine0(r.data); }); return () => { live = false; }; }, [quotes]);
  const quoterFill = React.useMemo(() => {
    const o = {}; const name = ui.me && typeof ui.me.fullName === 'string' ? ui.me.fullName.trim() : '';
    if (name) o.quoterName = name;
    if (mine0) { o.quoterTitle = mine0.quoterTitle || ''; o.quoterPhone = mine0.quoterPhone || ''; o.quoterEmail = mine0.quoterEmail || ''; }
    return Object.keys(o).length ? o : null;
  }, [ui.me, mine0]);
  const [prefill, setPrefill] = React.useState(null);
  // Mục 29 (Owner 04/12/2026): câu chào, điều khoản, thông tin tài khoản, ghi chú nội bộ được ghi nhớ theo TỪNG loại báo giá của chính người dùng.
  // Chọn loại => tải mặc định đã ghi nhớ (nếu có) và điền vào các ô còn nguyên; chưa có thì giữ câu chào / điều khoản của loại.
  const [tdef, setTdef] = React.useState(null);
  React.useEffect(() => {
    let live = true; setTdef(null);
    if (f.templateId && typeof quotes.myTemplateDefaults === 'function') quotes.myTemplateDefaults(f.templateId).then((r) => { if (live && r.ok && r.data && r.data.saved) setTdef({ id: f.templateId, data: r.data }); });
    return () => { live = false; };
  }, [quotes, f.templateId]);
  const noteFill = React.useMemo(() => (tdef && tdef.id === f.templateId ? Object.fromEntries(NOTE_KEYS.map((k) => [k, tdef.data[k] || ''])) : null), [tdef, f.templateId]);
  React.useEffect(() => {
    if (newCust) { setPrefill(clientPrefill({ name: newCust.name }, null)); return undefined; }   // khách mới: tên vừa gõ ở ô tìm được mang sang ô Công ty
    if (!custId) { setPrefill((p) => (p ? clientPrefill(null, null) : p)); return undefined; }
    let live = true; const api = ui.customerApi;
    Promise.all([api.loadDetail(custId), api.loadContact(custId)]).then(() => {
      if (!live) return;
      const st = api.getState(); const d = st.detail || {}; const ct = st.contact || {};
      if (d.status !== 'ready' || d.id !== custId) return;
      setPrefill(clientPrefill(d.customer, ct.status === 'ready' && ct.id === custId ? ct.item : null));
    }).catch(() => {});
    return () => { live = false; };
  }, [ui.customerApi, custId, newCust]);

  const clear = (k) => setErrs((x) => { if (!x[k]) return x; const n = { ...x }; delete n[k]; return n; });
  const set = (k) => (v) => { setF((x) => ({ ...x, [k]: v && v.target ? v.target.value : v })); clear(k); };
  const isNew = f.target === NEW_OPPORTUNITY && !progress.createdOpportunity;
  const needProject = isNew && typeRequiresProject(meta, f.typeId);
  const made = progress.createdOpportunity || null;
  const targets = (made ? [made] : mine.items).map((o) => ({ value: o.id, label: o.code + ' · ' + o.title }));
  const targetOptions = made ? targets : targets.concat(mayNewOpp ? [{ value: NEW_OPPORTUNITY, label: 'Tạo cơ hội mới' }] : []);
  const blocked = (!!cust && mine.status === 'ready' && !mine.items.length && !mayNewOpp && !made) || (!!newCust && !mayNewOpp && !made);
  // Lưu khách mới bằng đúng đường của màn hình Quản lý khách hàng (POST /customers, rồi người liên hệ chính nếu có tên).
  const customers = { create: async (nc) => {
    const r = await ui.customerApi.submit({ name: nc.name, phone: nc.phone, email: nc.email, address: nc.address }, nc.contactName);
    if (r.duplicate) return r;
    if (!r.ok) return { ok: false, error: r.error, fieldErrors: r.error && r.error.field ? { [r.error.field]: r.error.message } : {} };
    return { ok: true, customer: { id: r.customer.id, code: r.customer.code, name: r.customer.name }, contactError: r.contactError || null };
  } };
  const template = tpl.items.find((x) => x.id === f.templateId) || null;
  // Bản nháp tại chỗ theo loại đang chọn (đổi loại => dựng lại vì cột riêng và cách tính VAT khác nhau).
  // Ngày báo giá mặc định = hôm nay (giờ Việt Nam), hiệu lực đến = hôm nay + số ngày hiệu lực của loại; cả hai sửa được.
  const today = React.useMemo(() => todayVN(), []);
  const draft = React.useMemo(() => (template ? draftFromTemplate(template, today) : null), [template, today]);

  const submit = async (form) => {
    setRunning(true);
    let r;
    // Khách mới: thông tin lấy từ CHÍNH các ô của khối "Khách hàng" (Công ty = tên khách, Khách hàng / Client = người liên hệ chính).
    const nc = newCust ? { name: form.clientCompany, contactName: form.clientName, phone: form.clientPhone, email: form.clientEmail, address: form.clientAddress } : null;
    try { r = await runQuickSave({ opps, quotes, customers }, { ...f, customerId: custId, newCustomer: nc }, form, progress); } finally { setRunning(false); }
    // PR277-R1-BIZ-01: kể cả khi nhận "đang lưu dở" (duplicate) vẫn phải giữ khách / cơ hội / báo giá đã tạo; tiến độ chỉ tăng.
    setProgress((p) => mergeProgress(p, r.progress));
    if (r.duplicate) return r;
    // PR277-R1-BIZ-02: lần lưu trước không rõ kết quả => không gọi máy chủ; người dùng kiểm tra rồi xác nhận ở khung "Tình trạng lưu".
    if (r.uncertain) return { ...r, error: { title: 'Chưa rõ kết quả lần lưu trước', message: 'Hệ thống không tự lưu lại để tránh tạo trùng. Kiểm tra rồi bấm "Tôi đã kiểm tra, cho phép lưu lại" ở khung Tình trạng lưu.' } };
    if (r.progress && r.progress.contactWarning && !progress.contactWarning) ui.toast({ tone: 'warning', title: 'Đã lưu khách hàng, chưa lưu người liên hệ', message: r.progress.contactWarning });
    if (r.ok) {
      // Người dùng sửa chức vụ / điện thoại / email người báo giá => ghi lại làm mặc định cá nhân cho các báo giá sau (ô để trống = giữ mặc định cũ).
      // Ghi không được thì báo giá vẫn đã lưu xong: chỉ nhắc, không chặn.
      if (mine0 && typeof quotes.saveMyDefaults === 'function') {
        const pick = (k) => { const x = String(form[k] == null ? '' : form[k]).trim(); return x || mine0[k] || null; };
        const next = { quoterTitle: pick('quoterTitle'), quoterPhone: pick('quoterPhone'), quoterEmail: pick('quoterEmail'), paymentInfo: mine0.paymentInfo || '' };
        if (['quoterTitle', 'quoterPhone', 'quoterEmail'].some((k) => next[k] !== (mine0[k] || null))) {
          const d = await quotes.saveMyDefaults(next);
          if (!d.ok) ui.toast({ tone: 'warning', title: 'Chưa ghi nhớ được thông tin người báo giá', message: 'Báo giá đã lưu. Lần sau các ô người báo giá vẫn hiện giá trị cũ.' });
        }
      }
      // Mục 29: người dùng đã sửa câu chào / điều khoản / thông tin tài khoản / ghi chú nội bộ => ghi nhớ bốn giá trị của báo giá VỪA LƯU cho đúng loại này.
      const base = noteFill || { intro: draft ? draft.intro : '', terms: draft ? draft.terms : '', paymentInfo: '', note: '' };
      const v1 = (r.data.versions || [])[0];
      if (v1 && f.templateId && typeof quotes.saveMyTemplateDefaults === 'function' && NOTE_KEYS.some((k) => trimmed(form[k]) !== trimmed(base[k]))) {
        const d = await quotes.saveMyTemplateDefaults(f.templateId, Object.fromEntries(NOTE_KEYS.map((k) => [k, v1[k] || ''])));
        if (!d.ok) ui.toast({ tone: 'warning', title: 'Chưa ghi nhớ được điều khoản cho loại báo giá này', message: 'Báo giá đã lưu. Lần sau các ô này vẫn hiện giá trị cũ.' });
      }
      ui.toast({ tone: 'success', title: 'Đã tạo báo giá', message: r.data.code + (r.progress && r.progress.createdOpportunity ? ' · cơ hội ' + r.progress.createdOpportunity.code : '') + (r.progress && r.progress.createdCustomer ? ' · khách hàng mới ' + r.progress.createdCustomer.code : '') });
      finished.current = true; setUnfinishedSave(null);   // PR277-R2-BIZ-02: xong hẳn => không để lại dấu vết cho lần mở trang sau
      ui.navigate('/quotes/' + r.data.id);
      return r;
    }
    // Lỗi của khách mới hiện ngay tại ô tương ứng của khối "Khách hàng" (tên khách = ô Công ty).
    const fe = { ...(r.fieldErrors || {}) };
    if (fe.newCustomerName) fe.clientCompany = fe.newCustomerName;
    if (fe.newCustomerPhone) fe.clientPhone = fe.newCustomerPhone;
    setErrs(fe);
    if (r.invalid && Object.keys(fe).some((k) => !k.startsWith('lines') && k !== 'vatPercent')) return { ...r, fieldErrors: fe, error: { title: 'Còn ô chưa điền', message: 'Điền các ô được đánh dấu rồi lưu lại.' }, invalid: false };
    return { ...r, fieldErrors: fe };
  };

  const allFill = React.useMemo(() => (quoterFill || prefill || noteFill ? { ...(quoterFill || {}), ...(prefill || {}), ...(noteFill || {}) } : null), [quoterFill, prefill, noteFill]);
  // Khách mới không cần qua ô tìm (Owner 04/12/2026): chưa chọn khách mà gõ thẳng vào ô Công ty => coi là khách mới (cần quyền thêm khách).
  // Người dùng vẫn quay lại ô tìm được bằng nút "Chọn khách có sẵn".
  const onHead = (k, val) => { if (k === 'clientCompany' && !cust && !newCust && mayNewCust && !started && String(val || '').trim()) { setNewCust({ name: String(val) }); clear('customerId'); } };
  const carriedCodes = carried ? [carried.customer && 'khách hàng ' + carried.customer, carried.opportunity && 'cơ hội ' + carried.opportunity, carried.quote && 'báo giá ' + carried.quote].filter(Boolean).join(', ') : '';
  const head = (
    <>
      <div><Button variant="ghost" size="sm" icon="arrow-left" onClick={() => ui.navigate('/quotes')}>Danh sách báo giá</Button></div>
      {progress.quote || made || progress.createdCustomer || progress.uncertain || carriedCodes || tpl.status === 'error' ? (
      <section className="sg-card sg-glass" style={card(ui)} aria-label="Tình trạng lưu">
        {progress.uncertain ? (
          <div role="alert" style={{ font: 'var(--type-sm)', color: 'var(--warning-text)', display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <span style={{ flex: 1, minWidth: 0 }}>{(carried && carried.stage ? 'Bạn đã rời trang khi lần lưu trước chưa rõ kết quả; nội dung đang nhập lúc đó không được giữ lại. ' : '') + 'Chưa rõ máy chủ đã lưu ' + (progress.uncertain === 'customer' ? 'khách hàng' : progress.uncertain === 'opportunity' ? 'cơ hội' : 'báo giá') + ' hay chưa (mất kết nối). Hệ thống không tự lưu lại để tránh tạo trùng. Hãy mở danh sách để kiểm tra; nếu chưa có thì bấm "Tôi đã kiểm tra, cho phép lưu lại" rồi bấm "Lưu báo giá".'}</span>
            <a href={progress.uncertain === 'customer' ? '#/customers' : progress.uncertain === 'opportunity' ? '#/pipeline' : '#/quotes'} target="_blank" rel="noopener noreferrer" style={{ font: 'var(--type-sm)' }}>Mở danh sách (tab mới)</a>
            <Button size="sm" variant="ghost" onClick={() => { setProgress((p) => ({ ...p, uncertain: null })); setCarried((c) => (c ? { ...c, stage: null } : c)); }}>Tôi đã kiểm tra, cho phép lưu lại</Button>
          </div>
        ) : null}
        {carriedCodes ? (
          <div role="alert" style={{ font: 'var(--type-sm)', color: 'var(--warning-text)', display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <span style={{ flex: 1, minWidth: 0 }}>{'Ở lần lưu trước, máy chủ đã tạo: ' + carriedCodes + '. Hãy dùng lại (chọn khách có sẵn, mở báo giá đã tạo) thay vì tạo mới để không bị trùng.'}</span>
            <Button size="sm" variant="ghost" onClick={() => setCarried((c) => (c && c.stage ? { stage: c.stage, customer: null, opportunity: null, quote: null } : null))}>Đã hiểu</Button>
          </div>
        ) : null}
        {progress.contactWarning ? (
          <div role="alert" style={{ font: 'var(--type-sm)', color: 'var(--warning-text)' }}>{'Khách hàng ' + (progress.createdCustomer ? progress.createdCustomer.code + ' ' : '') + 'đã lưu nhưng chưa lưu được người liên hệ: ' + progress.contactWarning + ' Báo giá vẫn lưu được; thêm người liên hệ sau ở Quản lý khách hàng — không cần tạo lại khách.'}</div>
        ) : null}
        {progress.quote ? (
          <div role="alert" style={{ font: 'var(--type-sm)', color: 'var(--warning-text)', display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <span style={{ flex: 1, minWidth: 0 }}>{'Đã tạo báo giá ' + progress.quote.code + ' nhưng chưa lưu được nội dung. Sửa ô được đánh dấu rồi bấm "Lưu báo giá" lần nữa — hệ thống không tạo thêm báo giá.'}</span>
            <Button size="sm" variant="ghost" onClick={() => ui.navigate('/quotes/' + progress.quote.id)}>Mở báo giá</Button>
          </div>
        ) : made ? (
          <div role="alert" style={{ font: 'var(--type-sm)', color: 'var(--warning-text)', display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <span style={{ flex: 1, minWidth: 0 }}>{'Đã tạo cơ hội ' + made.code + ' nhưng chưa lập được báo giá. Bấm "Lưu báo giá" để thử lại trên cơ hội này — hệ thống không tạo thêm cơ hội.'}</span>
            <Button size="sm" variant="ghost" onClick={() => ui.navigate('/pipeline/view/' + encodeURIComponent(made.id))}>Mở cơ hội</Button>
          </div>
        ) : progress.createdCustomer ? (
          <div role="alert" style={{ font: 'var(--type-sm)', color: 'var(--warning-text)' }}>{'Đã lưu khách hàng ' + progress.createdCustomer.code + ' vào Quản lý khách hàng nhưng chưa lập được báo giá. Bấm "Lưu báo giá" để thử lại — hệ thống không tạo thêm khách hàng.'}</div>
        ) : null}
        {tpl.status === 'error' ? <ApiErrorBox error={tpl.error} /> : null}
      </section>
      ) : null}
    </>
  );
  // Khách chưa có cơ hội phù hợp => cơ hội mới được tạo khi lưu: chọn loại cơ hội (và dự án / phạm vi khi loại có thi công).
  const oppBlock = isNew ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, paddingTop: 4, borderTop: '1px solid var(--border-subtle)' }}>
            <div role="note" style={{ font: 'var(--type-sm)', color: 'var(--text-2)', display: 'flex', gap: 6, alignItems: 'flex-start' }}><Icon name="info" size={14} />Cơ hội mới sẽ được tạo cho khách này khi lưu, tiêu đề lấy theo hạng mục; giá trị cơ hội tự cập nhật khi báo giá được gửi.</div>
            <div className="sg-field" role="radiogroup" aria-label="Loại cơ hội">
              <span className="sg-label">Loại cơ hội<span className="sg-label__req">*</span></span>
              {os.meta.status === 'error' ? <ApiErrorBox error={os.meta.error} onRetry={() => opps.loadMeta(true)} />
                : !meta ? <div role="status" style={{ color: 'var(--text-2)', font: 'var(--type-sm)' }}>Đang tải danh mục…</div>
                : <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>{(meta.types || []).map((x) => <Radio key={x.id} name="quick-opp-type" value={x.id} label={x.label} checked={f.typeId === x.id} onChange={set('typeId')} disabled={running} />)}</div>}
              <span className="sg-hint">Phần SISCOM chào bán: chỉ bán thiết bị vật tư, chỉ thi công, hay cả hai.</span>
              {errs.typeId ? <span className="sg-hint sg-hint--error"><Icon name="circle-alert" size={13} />{errs.typeId}</span> : null}
            </div>
            {needProject ? (
              <div style={{ display: 'grid', gridTemplateColumns: ui.mobile ? '1fr' : 'repeat(auto-fit, minmax(280px, 1fr))', gap: 12 }}>
                <Input label="Tên dự án/công trình" required maxLength={200} value={f.projectName} onChange={set('projectName')} error={errs.projectName} disabled={running} hint="Loại có thi công luôn gắn với dự án/công trình." />
                <Input label="Phạm vi SISCOM đang chào" required multiline rows={2} value={f.offerScope} onChange={set('offerScope')} error={errs.offerScope} disabled={running} />
              </div>
            ) : null}
          </div>
  ) : null;
  // Đầu khối "Khách hàng": tìm khách đã có HOẶC báo đang nhập khách mới (thông tin gõ ngay ở các ô của khối), rồi cơ hội để gắn báo giá.
  const clientTop = (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
      {newCust ? (
        <>
          <div role="note" style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', padding: '8px 12px', borderRadius: 10, border: '1px solid var(--border-subtle)', background: 'var(--surface-sunken)', font: 'var(--type-sm)' }}>
            <Icon name="info" size={14} color="var(--text-3)" />
            <span style={{ flex: 1, minWidth: 0 }}><b>Khách hàng mới.</b> Nhập thông tin ở các ô bên dưới — ô "Công ty" là tên khách hàng (bắt buộc). Khách này sẽ được lưu vào Quản lý khách hàng khi bạn lưu báo giá, do bạn phụ trách.</span>
            <Button size="sm" variant="ghost" disabled={running || started} onClick={() => setNewCust(null)}>Chọn khách có sẵn</Button>
          </div>
          {!mayNewOpp ? <div role="alert" style={{ font: 'var(--type-sm)', color: 'var(--error-text)' }}>Tài khoản của bạn không có quyền tạo cơ hội nên chưa lập được báo giá cho khách mới.</div> : null}
        </>
      ) : (
        <CustomerPicker ui={ui} value={cust} onPick={(c) => { setCust(c); clear('customerId'); }} error={errs.customerId} disabled={running || started}
          onNew={mayNewCust ? (term) => { setCust(null); setNewCust({ name: term }); clear('customerId'); } : null} />
      )}
      {!cust && !newCust && mayNewCust ? <div role="note" style={{ font: 'var(--type-caption)', color: 'var(--text-3)' }}>Khách mới chưa có trong CRM: không cần tìm — gõ thẳng tên vào ô "Công ty" bên dưới, khách sẽ được lưu vào Quản lý khách hàng khi lưu báo giá.</div> : null}
      {cust && mine.status === 'loading' ? <div role="status" style={{ font: 'var(--type-sm)', color: 'var(--text-3)' }}>Đang xem cơ hội của khách…</div> : null}
      {cust && mine.status === 'error' ? <ApiErrorBox error={mine.error} /> : null}
      {blocked ? <div role="alert" style={{ font: 'var(--type-sm)', color: 'var(--error-text)' }}>Khách này chưa có cơ hội đang mở nào do bạn phụ trách, và tài khoản của bạn không có quyền tạo cơ hội. Hãy nhờ người phụ trách tạo cơ hội trước.</div> : null}
      {cust && mine.status === 'ready' && targetOptions.length > 1 ? (
        <Select label="Gắn vào cơ hội" required value={f.target} onChange={set('target')} error={errs.target} disabled={running || started} options={targetOptions}
          hint="Khách đang có cơ hội mở. Báo giá cho cùng một việc nên gắn vào cơ hội đó; việc khác thì tạo cơ hội mới." />
      ) : null}
      {cust && mine.status === 'ready' && targetOptions.length === 1 && !isNew ? <div role="note" style={{ font: 'var(--type-sm)', color: 'var(--text-2)' }}>{'Báo giá sẽ gắn vào cơ hội ' + targetOptions[0].label + '.'}</div> : null}
      {oppBlock}
    </div>
  );
  // Đầu khối dòng hàng: loại báo giá (quyết định cột riêng của bảng) và hạng mục (tên việc báo giá) nằm ngay trên bảng nhập.
  const linesTop = (
    <div style={{ display: 'grid', gridTemplateColumns: ui.mobile ? '1fr' : 'repeat(auto-fit, minmax(280px, 1fr))', gap: 14, alignItems: 'start', paddingBottom: 12, borderBottom: '1px solid var(--border-subtle)' }}>
      <Select label="Loại báo giá" required value={f.templateId} onChange={set('templateId')} error={errs.templateId} disabled={running || !!progress.quote || tpl.status !== 'ready'}
        hint="Quyết định các cột riêng của bảng dòng hàng. Đổi loại sẽ xoá các dòng đã nhập." options={tpl.items.map((x) => ({ value: x.id, label: x.name }))} />
      <Input label="Hạng mục" required maxLength={120} placeholder="Ví dụ: Ống gió vải tầng 3" value={f.itemName} onChange={set('itemName')} error={errs.itemName} disabled={running || !!progress.quote} hint="Tên việc báo giá; dùng trong tên tệp và làm tiêu đề cơ hội mới." />
    </div>
  );
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {head}
      {draft ? (
        <QuoteEditor ui={ui} q={null} v={draft} submit={submit} busy={running} saveDisabled={blocked || (!!cust && mine.status === 'loading') || (isNew && !meta)} saveLabel="Lưu báo giá" prefill={allFill} clientTop={clientTop} linesTop={linesTop}
          minRows={ui.mobile ? 0 : SHEET_ROWS} onHead={onHead}
          notesNote="Bốn ô trên được ghi nhớ riêng cho loại báo giá đang chọn: bạn sửa rồi lưu báo giá thì lần sau lập báo giá cùng loại sẽ tự điền lại như vậy."
          quoterNote="Tự điền theo tài khoản đang đăng nhập, sửa được. Chức vụ, điện thoại, email bạn sửa ở đây sẽ được ghi nhớ làm mặc định cho các báo giá sau."
          autoFillNote="Các ô dưới đây IN TRÊN tờ báo giá. Chọn khách có sẵn thì các ô tự điền — sửa được khi tờ báo giá cần ghi khác hồ sơ. Ngày báo giá mặc định là hôm nay, hiệu lực tự cộng theo loại báo giá — đều sửa được. Ô để trống ở khối người báo giá (cuối trang) sẽ được điền từ hồ sơ của bạn khi lưu." />
      ) : (
        <section className="sg-card sg-solid"><EmptyState compact icon="file-text" title={tpl.status === 'loading' ? 'Đang tải loại báo giá…' : 'Chưa có loại báo giá nào đang dùng'} description="Biểu mẫu nhập báo giá hiện ra khi có ít nhất một loại báo giá đang dùng." /></section>
      )}
    </div>
  );
}

// Cổng của route #/quotes/new: không có quote.create (gõ thẳng địa chỉ) => trang "không có quyền", KHÔNG gọi máy chủ.
export function QuoteNewRoute({ ui, allowed }) {
  if (!allowed || !mayQuickCreate(ui)) return <div className="sg-card sg-solid"><EmptyState icon="lock" title="Không có quyền lập báo giá" description="Tài khoản của bạn không được lập báo giá." action={<Button onClick={() => ui.navigate('/quotes')}>Về danh sách báo giá</Button>} /></div>;
  return <QuoteNewPage ui={ui} />;
}
