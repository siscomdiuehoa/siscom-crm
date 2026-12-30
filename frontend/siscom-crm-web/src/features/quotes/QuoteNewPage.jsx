import React from 'react';
import { Button, EmptyState, Icon, Input, Radio, Select } from '../../ds/index.js';
import { setLeaveGuard } from '../../app/leaveGuard.js';
import { ApiErrorBox } from '../customers/ApiListStatus.jsx';
import { useCustomerApiState } from '../customers/useCustomerApi.js';
import { CustomerPicker } from '../opportunities/OpportunitiesPage.jsx';
import { canCreate, todayVN, typeRequiresProject } from '../opportunities/opportunitiesModel.js';
import { scopeOfUi } from '../opportunities/OpportunityActions.jsx';
import { QuoteEditor } from './QuoteEditor.jsx';
import { QuoteAiFilePanel } from './QuoteAiFilePanel.jsx';
import { autoTemplate, fillForTemplate, fileRows, planAutoFill } from './quoteAiFill.js';
import { codeTokens, pickTyped } from './priceListModel.js';
import { quoteCan } from './QuotesTab.jsx';
import { SHEET_ROWS } from './quoteSheet.js';
import { validateDraft } from './quotesModel.js';
import { EMPTY_QUICK, NEW_OPPORTUNITY, QUICK_GUARDED, abandonUnverified, afterQuickSend, buildQuickBody, clientPrefill, draftFromTemplate, eligibleOpportunities,
  defaultTemplateId, initialQuickState, newClientQuoteId, quickFieldErrors, startQuickSend, takeCustomerPreset, validateQuick } from './quoteQuickCreate.js';

// Báo giá — trang "Tạo báo giá" (#/quotes/new; docs/QUOTES_DESIGN.md mục 27 + mục 34): MỘT trang để lập báo giá từ đầu — chọn khách, loại báo giá,
// hạng mục, rồi nhập ngay thông tin khách, dòng hàng, điều khoản. Báo giá vẫn luôn thuộc một cơ hội: khách đang có cơ hội mở mà người dùng lập báo
// giá được => gắn vào đó (đổi được); chưa có => cơ hội mới (tiêu đề = hạng mục).
// BIZ-02 PR B: bấm "Lưu báo giá" = MỘT lệnh POST /quotes/quick (khách mới + người liên hệ chính + cơ hội mới + báo giá + nội dung trong một giao dịch
// của máy chủ). Khoá chống ghi lặp (clientQuoteId) do trang sinh và chỉ nằm trong bộ nhớ của trang (Q4) — không ghi bộ nhớ trình duyệt, nên tải
// lại trang là mất khoá (giới hạn đã ghi ở mục 34). Mất phản hồi => tự gửi lại MỘT lần đúng bản chụp (Q3), sau đó nút "Thử lại".
export const mayQuickCreate = (ui) => { const s = scopeOfUi(ui)('quote.create'); return s === 'ALL' || s === 'OWN'; };
// Q3: chờ chừng này rồi mới tự gửi lại (cùng bản chụp, cùng khoá) — một lần duy nhất cho mỗi khoá.
export const QUICK_AUTO_RETRY_MS = 1000;
const card = (ui) => ({ padding: ui.mobile ? 14 : 20, display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 });
// Mục 37 (Owner 30/12/2026): chỉ điều khoản + ghi chú nội bộ được ghi nhớ theo loại báo giá của từng tài khoản; câu chào + thông tin tài khoản là mặc định chung.
const NOTE_KEYS = ['terms', 'note'];
const trimmed = (x) => String(x == null ? '' : x).trim();
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const warnRow = { font: 'var(--type-sm)', color: 'var(--warning-text)', display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' };
// Hộp hỏi khi rời trang lúc lần lưu đang gửi / chưa rõ / chưa xác minh (chốt ở App: cả ui.navigate lẫn đổi địa chỉ — nút Back, gõ địa chỉ).
const LEAVE = { title: 'Rời trang khi báo giá chưa lưu xong?', description: 'Báo giá đang được gửi hoặc chưa rõ đã lưu hay chưa. Rời trang thì trang này mất dấu lần lưu — lập lại có thể tạo báo giá thứ hai. Nên ở lại tới khi có kết quả.',
  icon: 'triangle-alert', tone: 'error', confirmLabel: 'Vẫn rời trang', cancelLabel: 'Ở lại trang' };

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
  const [tpl, setTpl] = React.useState({ status: 'loading', items: [], error: null, common: null });
  const [mine, setMine] = React.useState({ status: 'idle', items: [], error: null });   // cơ hội đang mở của khách mà mình lập báo giá được
  const [errs, setErrs] = React.useState({});
  // AI đọc tệp (Owner chốt 10/12/2026): mỗi lần điền là một đối tượng mới; aiUndo tăng = Hoàn tác; aiResult = ô / dòng vừa điền (để khung báo lại).
  const [aiFill, setAiFill] = React.useState(null);
  const [aiUndo, setAiUndo] = React.useState(0);
  const [aiResult, setAiResult] = React.useState(null);
  const [pendingFill, setPendingFill] = React.useState(null);
  const linesRef = React.useRef([]);
  const tplRef = React.useRef('');
  const autoDone = React.useRef(false);   // tệp đang đọc đã được tự điền dòng hàng không cần AI
  const [aiItem, setAiItem] = React.useState(null);        // Hạng mục AI vừa điền (để tô viền / Hoàn tác)
  const [aiNewCust, setAiNewCust] = React.useState(false); // chế độ khách mới do ô Công ty AI điền bật lên

  // ───── Trạng thái lưu (kế hoạch BIZ-02 mục 3.4): editing · sending · uncertain · unverified · saved ─────
  const [qs, setQs] = React.useState(() => initialQuickState(newClientQuoteId()));
  const qsRef = React.useRef(qs);   // đọc đồng bộ (chốt rời trang, lần gửi lại) — luôn cập nhật cùng lúc với state
  const putQs = (n) => { qsRef.current = n; setQs(n); };
  const [autoWait, setAutoWait] = React.useState(false);   // đang chờ / đang chạy lần tự gửi lại (Q3)
  const autoUsedFor = React.useRef(null);                   // khoá đã dùng lần tự gửi lại
  const lastForm = React.useRef(null);                      // biểu mẫu của lần bấm "Lưu báo giá" (ghi nhớ mặc định sau khi lưu xong)
  const [savedQuote, setSavedQuote] = React.useState(null);   // báo giá vừa lưu { id, code } — nút mở lại ở khung "Tình trạng lưu"
  const alive = React.useRef(true);
  React.useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const guarded = QUICK_GUARDED.has(qs.phase);
  const locked = guarded || qs.phase === 'saved';           // B2: khoá MỌI ô — nội dung đã gửi là bản chụp, sửa trên trang không có tác dụng
  // Chốt rời trang trong ứng dụng (ui.navigate + đổi địa chỉ): hỏi khi đang gửi / chưa rõ / chưa xác minh. Rời trang => gỡ chốt.
  React.useEffect(() => setLeaveGuard(() => (QUICK_GUARDED.has(qsRef.current.phase) ? LEAVE : null)), []);
  // Tải lại / đóng tab khi đang gửi / chưa rõ / chưa xác minh => trình duyệt hỏi lại (khoá chỉ nằm trong trang, tải lại là mất — E1).
  React.useEffect(() => {
    if (!guarded || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return undefined;
    const h = (e) => { e.preventDefault(); e.returnValue = ''; return ''; };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [guarded]);

  React.useEffect(() => { if (mayNewOpp) opps.loadMeta(); }, [opps, mayNewOpp]);
  React.useEffect(() => { let live = true; quotes.templates().then((r) => {
    if (!live) return;
    const items = r.ok ? r.data.items || [] : [];
    setTpl(r.ok ? { status: 'ready', items, error: null, common: r.data.commonDefaults || null } : { status: 'error', items: [], error: r.error, common: null });
    // Mở trang là thấy ngay bảng nhập: chọn sẵn "Báo giá chung" (không có thì loại đầu tiên của máy chủ); người dùng đổi được.
    if (items.length) setF((x) => (x.templateId ? x : { ...x, templateId: defaultTemplateId(items) }));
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
  // Mục 37 (Owner 30/12/2026, thay mục 29): điều khoản và ghi chú nội bộ được ghi nhớ theo TỪNG loại báo giá của chính người dùng (báo giá gần nhất).
  // Câu chào và thông tin tài khoản KHÔNG ghi nhớ: luôn là mặc định chung của công ty, sửa trên báo giá nào chỉ áp dụng cho báo giá đó.
  // Chọn loại => tải phần đã ghi nhớ (nếu có) và điền vào các ô còn nguyên; chưa có thì giữ điều khoản của loại.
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
  const isNew = f.target === NEW_OPPORTUNITY;
  const needProject = isNew && typeRequiresProject(meta, f.typeId);
  const targets = mine.items.map((o) => ({ value: o.id, label: o.code + ' · ' + o.title }));
  const targetOptions = targets.concat(mayNewOpp ? [{ value: NEW_OPPORTUNITY, label: 'Tạo cơ hội mới' }] : []);
  const blocked = (!!cust && mine.status === 'ready' && !mine.items.length && !mayNewOpp) || (!!newCust && !mayNewOpp);
  const template = tpl.items.find((x) => x.id === f.templateId) || null;
  tplRef.current = f.templateId || '';
  // Bản nháp tại chỗ theo loại đang chọn (đổi loại => dựng lại vì cột riêng và cách tính VAT khác nhau).
  // Ngày báo giá mặc định = hôm nay (giờ Việt Nam), hiệu lực đến = hôm nay + số ngày hiệu lực của loại; cả hai sửa được.
  const today = React.useMemo(() => todayVN(), []);
  const draft = React.useMemo(() => (template ? draftFromTemplate(template, today, tpl.common) : null), [template, today, tpl.common]);

  // Lưu xong (201, hoặc 200 replayed của lần gửi lại): báo và MỞ báo giá ngay; ghi nhớ mặc định chạy sau, không chờ (PR289-R1-STATE-01):
  // thao tác phụ lỗi / treo không chặn việc mở báo giá, không đổi trạng thái lưu nên không thể gửi lại hay tạo báo giá thứ hai.
  const onSaved = (r) => {
    const data = r.data; const form = lastForm.current || {};
    let sent = {}; try { sent = JSON.parse(qsRef.current.snapshot || '{}'); } catch (e) { sent = {}; }
    setSavedQuote({ id: data.id, code: data.code });   // khung "Tình trạng lưu" luôn có nút mở báo giá đã lưu
    if (r.replayed) ui.toast({ tone: 'warning', title: 'Báo giá ' + data.code + ' đã được lưu trước đó', message: 'Nội dung lần gửi lại không được áp dụng. Kiểm tra và sửa trên báo giá nếu cần.' });
    else ui.toast({ tone: 'success', title: 'Đã tạo báo giá', message: data.code + (sent.opportunity && sent.opportunity.new && data.opportunity ? ' · cơ hội ' + data.opportunity.code : '') + (sent.customer && sent.customer.new && data.customer ? ' · khách hàng mới ' + data.customer.code : '') });
    ui.navigate('/quotes/' + data.id);
    try { rememberDefaults(data, form, sent); } catch (e) { /* thao tác phụ: báo giá đã lưu và đã mở */ }
  };
  // Chạy một thao tác ghi nhớ ở nền: lỗi (kể cả ném ngay / Promise reject) hoặc { ok: false } => chỉ nhắc; treo => không ảnh hưởng gì.
  const inBackground = (run, warn) => {
    let p; try { p = Promise.resolve(run()); } catch (e) { p = Promise.reject(e); }
    p.then((d) => { if (!d || !d.ok) ui.toast(warn); }, () => ui.toast(warn));
  };
  const rememberDefaults = (data, form, sent) => {
    // Người dùng sửa chức vụ / điện thoại / email người báo giá => ghi lại làm mặc định cá nhân cho các báo giá sau (ô để trống = giữ mặc định cũ).
    if (mine0 && typeof quotes.saveMyDefaults === 'function') {
      const pick = (k) => { const x = trimmed(form[k]); return x || mine0[k] || null; };
      const next = { quoterTitle: pick('quoterTitle'), quoterPhone: pick('quoterPhone'), quoterEmail: pick('quoterEmail'), paymentInfo: mine0.paymentInfo || '' };
      if (['quoterTitle', 'quoterPhone', 'quoterEmail'].some((k) => next[k] !== (mine0[k] || null))) {
        inBackground(() => quotes.saveMyDefaults(next), { tone: 'warning', title: 'Chưa ghi nhớ được thông tin người báo giá', message: 'Báo giá đã lưu. Lần sau các ô người báo giá vẫn hiện giá trị cũ.' });
      }
    }
    // Mục 37: điều khoản / ghi chú nội bộ của báo giá VỪA LƯU khác với phần đang ghi nhớ => ghi nhớ lại cho đúng loại này (báo giá cuối của tài khoản).
    const base = noteFill || { terms: draft ? draft.terms : '', note: '' };
    const v1 = (data.versions || [])[0];
    const tid = sent.quote && sent.quote.templateId;
    if (v1 && tid && typeof quotes.saveMyTemplateDefaults === 'function' && NOTE_KEYS.some((k) => trimmed(form[k]) !== trimmed(base[k]))) {
      inBackground(() => quotes.saveMyTemplateDefaults(tid, Object.fromEntries(NOTE_KEYS.map((k) => [k, v1[k] || '']))), { tone: 'warning', title: 'Chưa ghi nhớ được điều khoản cho loại báo giá này', message: 'Báo giá đã lưu. Lần sau các ô này vẫn hiện giá trị cũ.' });
    }
  };

  // Gửi ĐÚNG bản chụp của khoá hiện tại (B3) rồi chuyển trạng thái theo kết quả.
  const sendSnapshot = async () => {
    const r = await quotes.quick(JSON.parse(qsRef.current.snapshot));
    if (!alive.current) return null;
    const n = afterQuickSend(qsRef.current, r, newClientQuoteId());
    putQs(n);
    return { r, n };
  };
  // Q3: chưa rõ kết quả (không phải hết phiên) và khoá này chưa dùng lần tự gửi lại => chờ chút rồi gửi lại đúng bản chụp, MỘT lần.
  const autoRetry = async (res) => {
    if (!res || res.n.phase !== 'uncertain' || res.n.authExpired || autoUsedFor.current === res.n.key) return res;
    autoUsedFor.current = res.n.key; setAutoWait(true);
    await sleep(QUICK_AUTO_RETRY_MS);
    if (!alive.current || qsRef.current.phase !== 'uncertain') return null;
    putQs(startQuickSend(qsRef.current, null));
    const next = await sendSnapshot();
    if (alive.current) setAutoWait(false);
    return next;
  };
  // Kết quả cuối của một lượt gửi => thứ QuoteEditor cần (lỗi tại ô / thông báo) hoặc { handled } khi khung "Tình trạng lưu" của trang tự báo.
  const finish = async (res) => {
    if (!res) return { handled: true };
    const { r, n } = res;
    if (n.phase === 'saved') { onSaved(r); return { ok: true, data: r.data }; }
    if (n.phase !== 'editing') { setErrs({}); return { handled: true }; }
    // Máy chủ từ chối rõ ràng ở khoá CHƯA từng chưa rõ: chắc chắn chưa lưu gì => sửa rồi lưu lại (cùng khoá; khoá trùng ngẫu nhiên thì đã đổi khoá).
    const e = (r && r.error) || {};
    const raw = (r && r.fieldErrors) || e.fieldErrors || {};
    const fe = quickFieldErrors(raw); const extra = quickFieldErrors.unplaced(raw);
    setErrs(fe);
    const keyConflict = e.status === 409 && e.code === 'QUICK_KEY_CONFLICT';
    const error = keyConflict ? { title: 'Chưa lưu được báo giá', message: 'Chưa có gì được lưu (mã chống lưu trùng bị trùng ngẫu nhiên, đã đổi mã). Kiểm tra rồi bấm "Lưu báo giá" lần nữa.' }
      : { title: e.title || 'Chưa lưu được báo giá', message: extra.length ? extra.join(' ') : e.message || '' };
    return { ok: false, error, fieldErrors: fe };
  };

  const submit = async (form) => {
    if (qsRef.current.phase !== 'editing') return { handled: true };
    // Khách mới: thông tin lấy từ CHÍNH các ô của khối "Khách hàng" (Công ty = tên khách, Khách hàng / Client = người liên hệ chính).
    const nc = newCust ? { name: form.clientCompany, contactName: form.clientName, phone: form.clientPhone, email: form.clientEmail, address: form.clientAddress } : null;
    const fe = { ...validateQuick({ ...f, customerId: custId, newCustomer: nc }, meta), ...validateDraft(form) };
    if (fe.newCustomerName) fe.clientCompany = fe.newCustomerName;
    if (fe.newCustomerPhone) fe.clientPhone = fe.newCustomerPhone;
    if (Object.keys(fe).length) {
      setErrs(fe);
      if (Object.keys(fe).some((k) => !k.startsWith('lines') && k !== 'vatPercent')) return { ok: false, invalid: false, fieldErrors: fe, error: { title: 'Còn ô chưa điền', message: 'Điền các ô được đánh dấu rồi lưu lại.' } };
      return { ok: false, invalid: true, fieldErrors: fe };
    }
    setErrs({});
    lastForm.current = form;
    putQs(startQuickSend(qsRef.current, buildQuickBody({ key: qsRef.current.key, quick: f, customerId: custId, newCustomer: nc, draft: form, meta })));
    return finish(await autoRetry(await sendSnapshot()));
  };
  // "Thử lại" (sau lần tự gửi lại): gửi lại đúng bản chụp với cùng khoá.
  const retry = async () => {
    if (qsRef.current.phase !== 'uncertain' || autoWait) return;
    putQs(startQuickSend(qsRef.current, null));
    await finish(await sendSnapshot());
  };
  // Thoát "chưa xác minh được" CHỈ bằng nút này + xác nhận (B9): khoá mới, mở lại biểu mẫu (nội dung đang có giữ nguyên).
  const abandon = () => {
    if (typeof ui.confirm !== 'function') return;
    ui.confirm({ title: 'Lập báo giá khác?', description: 'Chỉ bấm tiếp khi đã mở danh sách báo giá và KHÔNG thấy báo giá vừa lưu. Nếu lần trước đã lưu, bấm tiếp có thể tạo báo giá thứ hai.',
      icon: 'triangle-alert', tone: 'error', confirmLabel: 'Lập báo giá khác', cancelLabel: 'Quay lại kiểm tra',
      onConfirm: () => { putQs(abandonUnverified(qsRef.current, newClientQuoteId())); setAutoWait(false); } });
  };

  const allFill = React.useMemo(() => (quoterFill || prefill || noteFill ? { ...(quoterFill || {}), ...(prefill || {}), ...(noteFill || {}) } : null), [quoterFill, prefill, noteFill]);
  // Khách mới không cần qua ô tìm (Owner 04/12/2026): chưa chọn khách mà gõ thẳng vào ô Công ty => coi là khách mới (cần quyền thêm khách).
  // Người dùng vẫn quay lại ô tìm được bằng nút "Chọn khách có sẵn".
  // AI đọc tệp (Owner chốt 10/12/2026): gợi ý của AI -> chỉ điền chỗ còn trống. Hạng mục là ô của trang; ô Công ty AI điền vào khi chưa
  // chọn khách thì coi như khách mới (giống gõ tay). Đổi loại báo giá luôn hỏi trước (dựng lại bảng dòng hàng). Không tự lưu.
  // Tự chuyển Loại báo giá theo gợi ý của AI (Owner 21/12/2026). Đổi loại và đưa phần điền KHÔNG được trong cùng một lần vẽ (biểu mẫu
  // dựng lại theo loại mới trước): phần điền chờ ở pendingFill, hiệu ứng bên dưới đưa vào khi loại mới đã thành loại đang chọn.
  const applySuggestion = (d) => {
    const curT = tpl.items.find((x) => x.id === tplRef.current) || null;   // đọc qua ref: hàm này cũng được gọi sau khi chờ dò bảng giá
    const auto = autoTemplate(d, tplRef.current, tpl.items, linesRef.current);
    const from = auto && curT ? { id: curT.id, name: curT.name } : null;
    const replaceAi = !!(d && d.replaceAi);
    if (auto) {
      setPendingFill({ id: auto.id, fill: fillForTemplate(d) });
      setF((x) => ({ ...x, templateId: auto.id })); clear('templateId'); setAiResult((prev) => (prev ? { ...prev, lineCount: 0 } : prev));
    } else setAiFill({ head: (d && d.head) || {}, lines: (d && d.lines) || [], replaceAi });
    const item = d && typeof d.itemName === 'string' ? d.itemName.trim().slice(0, 120) : '';
    if (item && !String(f.itemName || '').trim()) {
      setF((x) => ({ ...x, itemName: item })); setAiItem(item); clear('itemName');
      setAiResult((prev) => ({ keys: [], lineCount: 0, ...(prev || {}), item: true }));   // khung báo "đã điền Hạng mục" và biết còn phần điền từ tệp
    }
    return auto ? { switched: auto, from } : null;
  };
  // AI trả lời sau lượt tự điền không cần AI: AI đã đọc lại cả tệp => thay các dòng đã tự điền (không sinh dòng trùng).
  const applyAiSuggestion = (d) => { const r = applySuggestion({ ...d, replaceAi: autoDone.current }); autoDone.current = false; return r; };
  // Tự điền từ tệp KHÔNG cần AI (Owner 21/12/2026): dò các mã model của tệp trong mọi bảng giá đang dùng; loại khớp nhiều dòng nhất
  // thành Loại báo giá, dòng khớp được điền (biểu mẫu tự lấy tên, đơn giá từ bảng giá). Không dòng nào khớp => không làm gì.
  const autoFromFile = async (view) => {
    autoDone.current = false;
    const rows = fileRows(view);
    if (!rows.length || typeof quotes.priceTemplates !== 'function') return null;
    const pr = await quotes.priceTemplates();
    const pls = pr.ok ? (pr.data || []).filter((x) => x.hasActive && tpl.items.some((t) => t.id === x.templateId)) : [];
    if (!pls.length) return null;
    const hits = {}; for (const p of pls) hits[p.templateId] = rows.map(() => null);
    for (let i = 0; i < rows.length; i++) {
      for (const code of codeTokens(rows[i].text).slice(0, 2)) {
        const rs = await Promise.all(pls.map((p) => (hits[p.templateId][i] ? null : quotes.priceSearch(p.templateId, code))));
        rs.forEach((r, k) => { if (r && r.ok && pickTyped((r.data && r.data.items) || [], code, [])) hits[pls[k].templateId][i] = code; });
      }
    }
    const plan = planAutoFill(rows, hits);
    if (!plan) return { hit: 0 };
    const target = tpl.items.find((t) => t.id === plan.templateId);
    const d = { templateId: plan.templateId, head: {}, lines: plan.lines };
    if (plan.templateId !== tplRef.current && !autoTemplate(d, tplRef.current, tpl.items, linesRef.current)) return { hit: 0, blocked: target ? target.name : '' };
    const res = applySuggestion(d);
    autoDone.current = true;
    return { hit: plan.hit, plain: plan.plain, switched: res && res.switched ? res.switched.name : '' };
  };
  React.useEffect(() => {
    if (pendingFill && template && template.id === pendingFill.id) { setAiFill(pendingFill.fill); setPendingFill(null); }
  }, [pendingFill, template]);
  const onAiFilled = (r) => {
    setAiResult((prev) => ({ ...(prev || {}), keys: Array.from(new Set(((prev && prev.keys) || []).concat(r.keys))), lineCount: ((prev && prev.lineCount) || 0) + r.lineCount }));
    const co = aiFill && aiFill.head ? String(aiFill.head.clientCompany || '').trim() : '';
    if (r.keys.includes('clientCompany') && co && !cust && !newCust && mayNewCust && !locked) { setNewCust({ name: co }); setAiNewCust(true); clear('customerId'); }
  };
  // Hoàn tác phần điền từ tệp. undoAi(true): gỡ ngay, không hỏi — khung đọc tệp đã hỏi khi bấm "Đọc tệp khác" (lỗi 4, Owner chốt 11/12/2026).
  const undoAiNow = () => {
    setAiUndo((n) => n + 1); setAiResult(null);
    if (aiItem) setF((x) => (x.itemName === aiItem ? { ...x, itemName: '' } : x));
    setAiItem(null);
  };
  const undoAi = (now) => (now === true ? undoAiNow() : ui.confirm({ title: 'Hoàn tác phần điền từ tệp?', description: 'Các ô điền từ tệp trở về trống và các dòng hàng điền từ tệp bị bỏ (kể cả khi bạn đã sửa trong dòng đó). Ô bạn đã sửa tay và những gì bạn gõ ở chỗ khác được giữ.',
    icon: 'undo-2', confirmLabel: 'Hoàn tác', cancelLabel: 'Giữ nguyên', onConfirm: undoAiNow }));
  // Biểu mẫu báo lại các ô đầu trang đã gỡ: ô Công ty do AI điền được gỡ thì tắt luôn chế độ khách mới mà nó đã bật.
  const onAiUndone = (keys) => { if (aiNewCust && keys.includes('clientCompany')) setNewCust(null); setAiNewCust(false); };
  const switchTemplate = (id) => ui.confirm({ title: 'Đổi Loại báo giá?', description: 'Bảng dòng hàng sẽ được dựng lại theo cột của loại mới — các dòng đã nhập hoặc AI đã điền sẽ mất. Sau đó bấm "Gửi cho AI" để AI điền lại.',
    icon: 'triangle-alert', confirmLabel: 'Đổi loại', cancelLabel: 'Giữ loại hiện tại', onConfirm: () => { setF((x) => ({ ...x, templateId: id })); clear('templateId'); setAiResult((prev) => (prev ? { ...prev, lineCount: 0 } : prev)); } });
  const onHead = (k, val) => { if (k === 'clientCompany' && !cust && !newCust && mayNewCust && !locked && String(val || '').trim()) { setNewCust({ name: String(val) }); clear('customerId'); } };
  const saveState = (autoWait && (qs.phase === 'uncertain' || qs.phase === 'sending')) ? (
    <div role="status" style={warnRow}><Icon name="refresh-cw" size={14} />Chưa nhận được phản hồi của máy chủ — đang gửi lại đúng nội dung vừa rồi (cùng mã, không tạo trùng)…</div>
  ) : qs.phase === 'uncertain' ? (
    <div role="alert" style={warnRow}>
      <span style={{ flex: 1, minWidth: 0 }}>{qs.authExpired
        ? 'Phiên đăng nhập đã hết hạn nên chưa rõ báo giá đã được lưu hay chưa. Đăng nhập lại rồi bấm "Thử lại" — hệ thống gửi lại đúng nội dung vừa rồi, không tạo trùng.'
        : 'Chưa rõ báo giá đã được lưu hay chưa (mất kết nối hoặc máy chủ chưa trả lời). Bấm "Thử lại" để gửi lại đúng nội dung vừa rồi — hệ thống không tạo trùng. Các ô bị khoá tới khi có kết quả.'}</span>
      <Button size="sm" variant="secondary" icon="refresh-cw" onClick={retry}>Thử lại</Button>
    </div>
  ) : qs.phase === 'unverified' ? (
    <div role="alert" style={warnRow}>
      <span style={{ flex: 1, minWidth: 0 }}>Không xác minh được lần lưu trước, có thể báo giá đã được lưu. Hãy mở danh sách báo giá để kiểm tra: nếu đã có thì mở báo giá đó để làm tiếp; chỉ khi chắc chắn chưa có mới lập báo giá khác.</span>
      <a href="#/quotes" target="_blank" rel="noopener noreferrer" style={{ font: 'var(--type-sm)' }}>Mở danh sách báo giá (tab mới)</a>
      <Button size="sm" variant="ghost" onClick={abandon}>Tôi đã kiểm tra, lập báo giá khác</Button>
    </div>
  ) : qs.phase === 'saved' && savedQuote ? (
    <div role="status" style={{ font: 'var(--type-sm)', color: 'var(--text-2)', display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
      <span style={{ flex: 1, minWidth: 0 }}>Đã lưu báo giá {savedQuote.code}.</span>
      <Button size="sm" variant="secondary" icon="file-text" onClick={() => ui.navigate('/quotes/' + savedQuote.id)}>{'Mở báo giá ' + savedQuote.code}</Button>
    </div>
  ) : qs.phase === 'sending' ? (
    <div role="status" style={{ font: 'var(--type-sm)', color: 'var(--text-2)' }}>Đang lưu báo giá…</div>
  ) : null;
  const head = (
    <>
      <div><Button variant="ghost" size="sm" icon="arrow-left" onClick={() => ui.navigate('/quotes')}>Danh sách báo giá</Button></div>
      {saveState || tpl.status === 'error' ? (
      <section className="sg-card sg-glass" style={card(ui)} aria-label="Tình trạng lưu">
        {saveState}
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
                : <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>{(meta.types || []).map((x) => <Radio key={x.id} name="quick-opp-type" value={x.id} label={x.label} checked={f.typeId === x.id} onChange={set('typeId')} disabled={locked} />)}</div>}
              <span className="sg-hint">Phần SISCOM chào bán: chỉ bán thiết bị vật tư, chỉ thi công, hay cả hai.</span>
              {errs.typeId ? <span className="sg-hint sg-hint--error"><Icon name="circle-alert" size={13} />{errs.typeId}</span> : null}
            </div>
            {needProject ? (
              <div style={{ display: 'grid', gridTemplateColumns: ui.mobile ? '1fr' : 'repeat(auto-fit, minmax(280px, 1fr))', gap: 12 }}>
                <Input label="Tên dự án/công trình" required maxLength={200} value={f.projectName} onChange={set('projectName')} error={errs.projectName} disabled={locked} hint="Loại có thi công luôn gắn với dự án/công trình." />
                <Input label="Phạm vi SISCOM đang chào" required multiline rows={2} value={f.offerScope} onChange={set('offerScope')} error={errs.offerScope} disabled={locked} />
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
            <Button size="sm" variant="ghost" disabled={locked} onClick={() => setNewCust(null)}>Chọn khách có sẵn</Button>
          </div>
          {!mayNewOpp ? <div role="alert" style={{ font: 'var(--type-sm)', color: 'var(--error-text)' }}>Tài khoản của bạn không có quyền tạo cơ hội nên chưa lập được báo giá cho khách mới.</div> : null}
        </>
      ) : (
        <CustomerPicker ui={ui} value={cust} onPick={(c) => { setCust(c); clear('customerId'); }} error={errs.customerId} disabled={locked}
          onNew={mayNewCust ? (term) => { setCust(null); setNewCust({ name: term }); clear('customerId'); } : null} />
      )}
      {!cust && !newCust && mayNewCust ? <div role="note" style={{ font: 'var(--type-caption)', color: 'var(--text-3)' }}>Khách mới chưa có trong CRM: không cần tìm — gõ thẳng tên vào ô "Công ty" bên dưới, khách sẽ được lưu vào Quản lý khách hàng khi lưu báo giá.</div> : null}
      {cust && mine.status === 'loading' ? <div role="status" style={{ font: 'var(--type-sm)', color: 'var(--text-3)' }}>Đang xem cơ hội của khách…</div> : null}
      {cust && mine.status === 'error' ? <ApiErrorBox error={mine.error} /> : null}
      {blocked ? <div role="alert" style={{ font: 'var(--type-sm)', color: 'var(--error-text)' }}>Khách này chưa có cơ hội đang mở nào do bạn phụ trách, và tài khoản của bạn không có quyền tạo cơ hội. Hãy nhờ người phụ trách tạo cơ hội trước.</div> : null}
      {cust && mine.status === 'ready' && targetOptions.length > 1 ? (
        <Select label="Gắn vào cơ hội" required value={f.target} onChange={set('target')} error={errs.target} disabled={locked} options={targetOptions}
          hint="Khách đang có cơ hội mở. Báo giá cho cùng một việc nên gắn vào cơ hội đó; việc khác thì tạo cơ hội mới." />
      ) : null}
      {cust && mine.status === 'ready' && targetOptions.length === 1 && !isNew ? <div role="note" style={{ font: 'var(--type-sm)', color: 'var(--text-2)' }}>{'Báo giá sẽ gắn vào cơ hội ' + targetOptions[0].label + '.'}</div> : null}
      {oppBlock}
    </div>
  );
  // Owner 17/12/2026: Loại báo giá (quyết định cột riêng của bảng) và Hạng mục (tên việc báo giá) nằm trong khối Khách hàng, hàng dưới, bên trái;
  // Điện thoại / Email khách sang bên phải.
  const headFields = (
    <>
      <Select label="Loại báo giá" required value={f.templateId} onChange={set('templateId')} error={errs.templateId} disabled={locked || tpl.status !== 'ready'}
        hint="Quyết định các cột riêng của bảng dòng hàng. Đổi loại sẽ xoá các dòng đã nhập." options={tpl.items.map((x) => ({ value: x.id, label: x.name }))} />
      <Input label="Hạng mục" required maxLength={120} placeholder="Ví dụ: Ống gió vải tầng 3" value={f.itemName} onChange={set('itemName')} error={errs.itemName} disabled={locked} className={aiItem && f.itemName === aiItem ? 'sg-control--ai' : undefined} hint={aiItem && f.itemName === aiItem ? 'Điền từ tệp của khách — kiểm lại' : 'Tên việc báo giá; dùng trong tên tệp và làm tiêu đề cơ hội mới.'} />
    </>
  );
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {head}
      {draft ? <QuoteAiFilePanel ui={ui} disabled={locked} result={aiResult} onFill={(fill) => setAiFill({ ...fill })} onUndo={undoAi}
        templates={tpl.items} templateId={f.templateId} columns={template ? template.columns : []} onSuggest={applyAiSuggestion} onAuto={autoFromFile} onTemplate={switchTemplate} /> : null}
      {draft ? (
        <QuoteEditor ui={ui} q={null} v={draft} priceTemplateId={f.templateId || null} linesRef={linesRef} submit={submit} busy={qs.phase === 'sending'} locked={locked} saveDisabled={blocked || (!!cust && mine.status === 'loading') || (isNew && !meta)} saveLabel="Lưu báo giá" prefill={allFill} clientTop={clientTop} headFields={headFields}
          minRows={ui.mobile ? 0 : SHEET_ROWS} onHead={onHead} aiFill={aiFill} aiUndo={aiUndo} onAiFilled={onAiFilled} onAiUndone={onAiUndone}
          notesNote="Điều khoản và Ghi chú nội bộ được ghi nhớ riêng cho tài khoản của bạn theo từng loại báo giá: lần sau lập báo giá cùng loại sẽ tự điền như báo giá gần nhất. Thông tin tài khoản và Câu chào là mặc định chung cho mọi loại báo giá; sửa ở đây chỉ áp dụng cho báo giá này."
          quoterNote="Tự điền theo tài khoản đang đăng nhập, sửa được. Chức vụ, điện thoại, email bạn sửa ở đây sẽ được ghi nhớ làm mặc định cho các báo giá sau."
          autoFillNote="Các ô dưới đây IN TRÊN tờ báo giá. Chọn khách có sẵn thì các ô tự điền — sửa được khi tờ báo giá cần ghi khác hồ sơ. Ngày báo giá (dưới bảng dòng hàng) mặc định là hôm nay, hiệu lực tự cộng theo loại báo giá — đều sửa được. Ô để trống ở khối người báo giá (cuối trang) sẽ được điền từ hồ sơ của bạn khi lưu." />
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
