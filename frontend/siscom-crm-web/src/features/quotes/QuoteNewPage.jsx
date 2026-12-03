import React from 'react';
import { Button, EmptyState, Icon, Input, Radio, Select } from '../../ds/index.js';
import { ApiErrorBox } from '../customers/ApiListStatus.jsx';
import { useCustomerApiState } from '../customers/useCustomerApi.js';
import { CustomerPicker } from '../opportunities/OpportunitiesPage.jsx';
import { canCreate, typeRequiresProject } from '../opportunities/opportunitiesModel.js';
import { scopeOfUi } from '../opportunities/OpportunityActions.jsx';
import { QuoteEditor } from './QuoteEditor.jsx';
import { quoteCan } from './QuotesTab.jsx';
import { EMPTY_QUICK, NEW_OPPORTUNITY, clientPrefill, draftFromTemplate, eligibleOpportunities, runQuickSave, takeCustomerPreset } from './quoteQuickCreate.js';

// Báo giá — trang "Tạo báo giá" (#/quotes/new; docs/QUOTES_DESIGN.md mục 27): MỘT trang để lập báo giá từ đầu — chọn khách, loại báo giá, hạng mục,
// rồi nhập ngay thông tin khách, dòng hàng, điều khoản và lưu một lần. Không có hộp thoại. Báo giá vẫn luôn thuộc một cơ hội: khách đang có cơ hội mở
// mà người dùng lập báo giá được => gắn vào đó (đổi được); chưa có => cơ hội mới được tạo ngầm khi lưu (tiêu đề = hạng mục).
// Chỉ dùng API đã có; chưa lưu thì chưa có gì trên máy chủ; không lưu gì vào bộ nhớ trình duyệt.
export const mayQuickCreate = (ui) => { const s = scopeOfUi(ui)('quote.create'); return s === 'ALL' || s === 'OWN'; };
const card = (ui) => ({ padding: ui.mobile ? 14 : 20, display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 });

export function QuoteNewPage({ ui }) {
  const opps = ui.customerApi.opportunities; const quotes = ui.customerApi.quotes;
  const os = useCustomerApiState(opps);
  const meta = os.meta.data;
  const mayNewOpp = canCreate(scopeOfUi(ui));
  const mayNewCust = typeof ui.can === 'function' && ui.can('customer.create') === true;
  // Khách CHƯA có trong CRM: nhập tại chỗ { name, contactName, phone }; được lưu vào Quản lý khách hàng khi lưu báo giá (mục 27).
  const [newCust, setNewCust] = React.useState(null);
  const [cust, setCust] = React.useState(() => takeCustomerPreset());   // khách chọn sẵn khi mở từ chi tiết khách hàng (đổi được)
  const [f, setF] = React.useState(EMPTY_QUICK);
  const [tpl, setTpl] = React.useState({ status: 'loading', items: [], error: null });
  const [mine, setMine] = React.useState({ status: 'idle', items: [], error: null });   // cơ hội đang mở của khách mà mình lập báo giá được
  const [progress, setProgress] = React.useState({});                                   // việc đã xong trên máy chủ ở lần lưu trước (cơ hội / báo giá)
  const [errs, setErrs] = React.useState({});
  const [running, setRunning] = React.useState(false);
  const started = !!(progress.createdCustomer || progress.createdOpportunity || progress.quote);                     // đã có thứ được tạo => khoá khách / cơ hội / loại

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
  const [prefill, setPrefill] = React.useState(null);
  React.useEffect(() => {
    if (newCust) { setPrefill(clientPrefill({ name: newCust.name, phone: newCust.phone }, { fullName: newCust.contactName })); return undefined; }   // khách mới: điền theo chính các ô đang gõ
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
  const setNC = (k) => (e) => { const val = e && e.target ? e.target.value : e; setNewCust((x) => ({ ...x, [k]: val })); clear(k === 'name' ? 'newCustomerName' : 'newCustomerPhone'); };
  // Lưu khách mới bằng đúng đường của màn hình Quản lý khách hàng (POST /customers, rồi người liên hệ chính nếu có tên).
  const customers = { create: async (nc) => {
    const r = await ui.customerApi.submit({ name: nc.name, phone: nc.phone }, nc.contactName);
    if (r.duplicate) return r;
    if (!r.ok) return { ok: false, error: r.error, fieldErrors: r.error && r.error.field ? { [r.error.field]: r.error.message } : {} };
    return { ok: true, customer: { id: r.customer.id, code: r.customer.code, name: r.customer.name } };
  } };
  const template = tpl.items.find((x) => x.id === f.templateId) || null;
  // Bản nháp tại chỗ theo loại đang chọn (đổi loại => dựng lại vì cột riêng và cách tính VAT khác nhau).
  const draft = React.useMemo(() => (template ? draftFromTemplate(template) : null), [template]);

  const submit = async (form) => {
    setRunning(true);
    let r;
    try { r = await runQuickSave({ opps, quotes, customers }, { ...f, customerId: custId, newCustomer: newCust }, form, progress); } finally { setRunning(false); }
    if (r.duplicate) return r;
    setProgress(r.progress || {});
    if (r.ok) {
      ui.toast({ tone: 'success', title: 'Đã tạo báo giá', message: r.data.code + (r.progress && r.progress.createdOpportunity ? ' · cơ hội ' + r.progress.createdOpportunity.code : '') + (r.progress && r.progress.createdCustomer ? ' · khách hàng mới ' + r.progress.createdCustomer.code : '') });
      ui.navigate('/quotes/' + r.data.id);
      return r;
    }
    const fe = r.fieldErrors || {};
    setErrs(fe);
    if (r.invalid && Object.keys(fe).some((k) => !k.startsWith('lines') && k !== 'vatPercent')) return { ...r, error: { title: 'Còn ô chưa điền', message: 'Điền các ô được đánh dấu ở phần "Khách hàng và loại báo giá" rồi lưu lại.' }, invalid: false };
    return r;
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div><Button variant="ghost" size="sm" icon="arrow-left" onClick={() => ui.navigate('/quotes')}>Danh sách báo giá</Button></div>
      <section className="sg-card sg-glass" style={card(ui)} aria-label="Khách hàng và loại báo giá">
        <h2 style={{ margin: 0, font: 'var(--type-h2)' }}>Tạo báo giá</h2>
        <p style={{ margin: 0, font: 'var(--type-sm)', color: 'var(--text-2)' }}>Chọn khách và loại báo giá, nhập dòng hàng ngay bên dưới rồi bấm "Lưu báo giá". Chưa lưu thì chưa có gì được tạo.</p>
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
        <div style={{ display: 'grid', gridTemplateColumns: ui.mobile ? '1fr' : 'repeat(auto-fit, minmax(280px, 1fr))', gap: 14, alignItems: 'start' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
            {newCust ? (
              <div className="sg-field" style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: 12, borderRadius: 10, border: '1px solid var(--border-subtle)', background: 'var(--surface-sunken)' }}>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <span style={{ flex: 1, minWidth: 0, fontWeight: 600 }}>Khách hàng mới</span>
                  <Button size="sm" variant="ghost" disabled={running || started} onClick={() => { setNewCust(null); clear('newCustomerName'); }}>Chọn khách có sẵn</Button>
                </div>
                <Input label="Tên công ty / khách hàng" required maxLength={200} autoComplete="off" value={newCust.name} onChange={setNC('name')} error={errs.newCustomerName} disabled={running || started} />
                <div style={{ display: 'grid', gridTemplateColumns: ui.mobile ? '1fr' : '1fr 1fr', gap: 10 }}>
                  <Input label="Người liên hệ" maxLength={200} autoComplete="off" value={newCust.contactName} onChange={setNC('contactName')} disabled={running || started} />
                  <Input label="Điện thoại" maxLength={30} autoComplete="off" value={newCust.phone} onChange={setNC('phone')} error={errs.newCustomerPhone} disabled={running || started} />
                </div>
                <div role="note" style={{ font: 'var(--type-caption)', color: 'var(--text-2)', display: 'flex', gap: 6, alignItems: 'flex-start' }}><Icon name="info" size={13} />Khách này sẽ được lưu vào Quản lý khách hàng khi bạn lưu báo giá, do bạn phụ trách. Mã số thuế, địa chỉ… bổ sung sau ở hồ sơ khách.</div>
                {!mayNewOpp ? <div role="alert" style={{ font: 'var(--type-sm)', color: 'var(--error-text)' }}>Tài khoản của bạn không có quyền tạo cơ hội nên chưa lập được báo giá cho khách mới.</div> : null}
              </div>
            ) : (
              <CustomerPicker ui={ui} value={cust} onPick={(c) => { setCust(c); clear('customerId'); }} error={errs.customerId} disabled={running || started}
                onNew={mayNewCust ? (term) => { setCust(null); setNewCust({ name: term, contactName: '', phone: '' }); clear('customerId'); } : null} />
            )}
            {cust && mine.status === 'loading' ? <div role="status" style={{ font: 'var(--type-sm)', color: 'var(--text-3)' }}>Đang xem cơ hội của khách…</div> : null}
            {cust && mine.status === 'error' ? <ApiErrorBox error={mine.error} /> : null}
            {blocked ? <div role="alert" style={{ font: 'var(--type-sm)', color: 'var(--error-text)' }}>Khách này chưa có cơ hội đang mở nào do bạn phụ trách, và tài khoản của bạn không có quyền tạo cơ hội. Hãy nhờ người phụ trách tạo cơ hội trước.</div> : null}
            {cust && mine.status === 'ready' && targetOptions.length > 1 ? (
              <Select label="Gắn vào cơ hội" required value={f.target} onChange={set('target')} error={errs.target} disabled={running || started} options={targetOptions}
                hint="Khách đang có cơ hội mở. Báo giá cho cùng một việc nên gắn vào cơ hội đó; việc khác thì tạo cơ hội mới." />
            ) : null}
            {cust && mine.status === 'ready' && targetOptions.length === 1 && !isNew ? <div role="note" style={{ font: 'var(--type-sm)', color: 'var(--text-2)' }}>{'Báo giá sẽ gắn vào cơ hội ' + targetOptions[0].label + '.'}</div> : null}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
            <Select label="Loại báo giá" required value={f.templateId} onChange={set('templateId')} error={errs.templateId} disabled={running || !!progress.quote || tpl.status !== 'ready'}
              hint={tpl.status === 'loading' ? 'Đang tải…' : 'Quyết định các cột riêng của bảng dòng hàng. Đổi loại sẽ xoá các dòng đã nhập.'} options={[{ value: '', label: '— Chọn loại —' }].concat(tpl.items.map((x) => ({ value: x.id, label: x.name })))} />
            <Input label="Hạng mục" required maxLength={120} placeholder="Ví dụ: Ống gió vải tầng 3" value={f.itemName} onChange={set('itemName')} error={errs.itemName} disabled={running || !!progress.quote} hint="Tên việc báo giá; dùng trong tên tệp và làm tiêu đề cơ hội mới." />
          </div>
        </div>
        {isNew ? (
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
        ) : null}
      </section>
      {draft ? (
        <QuoteEditor key={template.id} ui={ui} q={null} v={draft} submit={submit} busy={running} saveDisabled={blocked || (!!cust && mine.status === 'loading') || (isNew && !meta)} saveLabel="Lưu báo giá" prefill={prefill}
          autoFillNote="Đây là thông tin IN TRÊN tờ báo giá. Chọn khách ở trên là các ô khách hàng tự điền — chỉ sửa khi tờ báo giá cần ghi khác hồ sơ. Ô người báo giá và ngày để trống sẽ được điền từ hồ sơ của bạn khi lưu." />
      ) : (
        <section className="sg-card sg-solid"><EmptyState compact icon="file-text" title="Chọn loại báo giá để bắt đầu nhập" description="Bảng dòng hàng, thông tin khách và điều khoản hiện ra ngay sau khi chọn loại báo giá ở trên." /></section>
      )}
    </div>
  );
}

// Cổng của route #/quotes/new: không có quote.create (gõ thẳng địa chỉ) => trang "không có quyền", KHÔNG gọi máy chủ.
export function QuoteNewRoute({ ui, allowed }) {
  if (!allowed || !mayQuickCreate(ui)) return <div className="sg-card sg-solid"><EmptyState icon="lock" title="Không có quyền lập báo giá" description="Tài khoản của bạn không được lập báo giá." action={<Button onClick={() => ui.navigate('/quotes')}>Về danh sách báo giá</Button>} /></div>;
  return <QuoteNewPage ui={ui} />;
}
