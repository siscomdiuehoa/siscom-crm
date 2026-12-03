import React from 'react';
import { Button, Icon, Input, Modal, Radio, Select } from '../../ds/index.js';
import { ApiErrorBox } from '../customers/ApiListStatus.jsx';
import { useCustomerApiState } from '../customers/useCustomerApi.js';
import { CustomerPicker } from '../opportunities/OpportunitiesPage.jsx';
import { canCreate, typeRequiresProject } from '../opportunities/opportunitiesModel.js';
import { scopeOfUi } from '../opportunities/OpportunityActions.jsx';
import { quoteCan } from './QuotesTab.jsx';
import { EMPTY_QUICK, NEW_OPPORTUNITY, eligibleOpportunities, runQuickCreate } from './quoteQuickCreate.js';

// Báo giá — "Tạo báo giá" một bước (docs/QUOTES_DESIGN.md mục 27): chọn khách, loại báo giá, hạng mục rồi vào thẳng màn hình soạn.
// Báo giá vẫn luôn thuộc một cơ hội: khách đang có cơ hội mở mà người dùng lập báo giá được => gắn vào đó (đổi được); chưa có => tạo cơ hội mới
// ngầm (tiêu đề = hạng mục, giá trị để trống). Chỉ dùng API đã có; quyền do máy chủ kiểm ở từng lệnh. customer: khách chọn sẵn và khoá.
const canQuoteHere = (ui) => { const s = scopeOfUi(ui)('quote.create'); return s === 'ALL' || s === 'OWN'; };
export const mayQuickCreate = (ui) => canQuoteHere(ui);

export function QuickCreateDialog({ ui, onClose, customer = null }) {
  const opps = ui.customerApi.opportunities; const quotes = ui.customerApi.quotes;
  const os = useCustomerApiState(opps); const qs = useCustomerApiState(quotes);
  const meta = os.meta.data;
  const mayNewOpp = canCreate(scopeOfUi(ui));
  const [cust, setCust] = React.useState(customer);
  const [f, setF] = React.useState(EMPTY_QUICK);
  const [tpl, setTpl] = React.useState({ status: 'loading', items: [], error: null });
  const [mine, setMine] = React.useState({ status: 'idle', items: [], error: null });   // cơ hội đang mở của khách mà mình lập báo giá được
  const [created, setCreated] = React.useState(null);                                    // cơ hội vừa tạo ngầm nhưng chưa lập xong báo giá
  const [errs, setErrs] = React.useState({}); const [error, setError] = React.useState(null);
  const [running, setRunning] = React.useState(false);
  const busy = running || !!os.busy || !!qs.busy;

  React.useEffect(() => { if (mayNewOpp) opps.loadMeta(); }, [opps, mayNewOpp]);
  React.useEffect(() => { let live = true; quotes.templates().then((r) => { if (live) setTpl(r.ok ? { status: 'ready', items: r.data.items || [], error: null } : { status: 'error', items: [], error: r.error }); }); return () => { live = false; }; }, [quotes]);
  // Đổi khách => đọc cơ hội của khách đó; mặc định gắn vào cơ hội mở gần nhất, không có thì tạo mới (khi được phép).
  const custId = cust ? cust.id : '';
  React.useEffect(() => {
    setCreated(null); setError(null);
    if (!custId) { setMine({ status: 'idle', items: [], error: null }); setF((x) => ({ ...x, target: '' })); return undefined; }
    let live = true; setMine({ status: 'loading', items: [], error: null });
    opps.byCustomer(custId, 1).then((r) => {
      if (!live) return;
      if (!r.ok) { setMine({ status: 'error', items: [], error: r.error }); setF((x) => ({ ...x, target: '' })); return; }
      const items = eligibleOpportunities(r.data.items, (o) => quoteCan(ui, o, 'quote.create'));
      setMine({ status: 'ready', items, error: null });
      setF((x) => ({ ...x, target: items.length ? items[0].id : mayNewOpp ? NEW_OPPORTUNITY : '' }));
    });
    return () => { live = false; };
  }, [opps, custId, mayNewOpp, ui]);

  const clear = (k) => setErrs((x) => { if (!x[k]) return x; const n = { ...x }; delete n[k]; return n; });
  const set = (k) => (v) => { setF((x) => ({ ...x, [k]: v && v.target ? v.target.value : v })); clear(k); };
  const isNew = f.target === NEW_OPPORTUNITY;
  const needProject = isNew && typeRequiresProject(meta, f.typeId);
  const targets = (created ? [created] : mine.items).map((o) => ({ value: o.id, label: o.code + ' · ' + o.title }));
  const targetOptions = created ? targets : targets.concat(mayNewOpp ? [{ value: NEW_OPPORTUNITY, label: 'Tạo cơ hội mới' }] : []);
  const blocked = !!cust && mine.status === 'ready' && !mine.items.length && !mayNewOpp && !created;
  const waiting = tpl.status !== 'ready' || (!!cust && mine.status === 'loading') || (isNew && !meta);

  const submit = async () => {
    setRunning(true);
    let r;
    try { r = await runQuickCreate({ opps, quotes }, { ...f, customerId: custId }); } finally { setRunning(false); }
    if (r.duplicate) return;
    if (r.ok) {
      ui.toast({ tone: 'success', title: 'Đã tạo báo giá', message: r.data.code + (r.createdOpportunity ? ' · cơ hội ' + r.createdOpportunity.code : '') });
      onClose(); ui.navigate('/quotes/' + r.data.id); return;
    }
    // Cơ hội đã được tạo nhưng báo giá chưa: khoá đích vào cơ hội đó để lần bấm sau không tạo cơ hội thứ hai.
    if (r.createdOpportunity) { setCreated(r.createdOpportunity); setF((x) => ({ ...x, target: r.createdOpportunity.id })); }
    setErrs(r.fieldErrors || {}); setError(r.invalid ? null : r.error || null);
  };

  return (
    <Modal open onClose={busy ? undefined : onClose} size="lg" icon="file-plus" title="Tạo báo giá" description="Chọn khách, loại báo giá và hạng mục — bạn vào thẳng màn hình soạn để nhập dòng hàng."
      footer={<><Button variant="secondary" onClick={onClose} disabled={busy}>Huỷ</Button><Button loading={busy} disabled={blocked || waiting} onClick={submit}>Tạo báo giá</Button></>}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {created ? (
          <div role="alert" style={{ font: 'var(--type-sm)', color: 'var(--warning-text)', display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <span style={{ flex: 1, minWidth: 0 }}>{'Đã tạo cơ hội ' + created.code + ' nhưng chưa lập được báo giá. Bấm "Tạo báo giá" để thử lại trên cơ hội này — hệ thống không tạo thêm cơ hội.'}</span>
            <Button size="sm" variant="ghost" onClick={() => { onClose(); ui.navigate('/pipeline/view/' + encodeURIComponent(created.id)); }} disabled={busy}>Mở cơ hội</Button>
          </div>
        ) : null}
        {error ? <ApiErrorBox error={error} /> : null}
        {tpl.status === 'error' ? <ApiErrorBox error={tpl.error} /> : null}
        <CustomerPicker ui={ui} value={cust} onPick={(c) => { setCust(c); clear('customerId'); }} error={errs.customerId} disabled={busy || !!customer || !!created} />
        {cust && mine.status === 'loading' ? <div role="status" style={{ font: 'var(--type-sm)', color: 'var(--text-3)' }}>Đang xem cơ hội của khách…</div> : null}
        {cust && mine.status === 'error' ? <ApiErrorBox error={mine.error} /> : null}
        {blocked ? <div role="alert" style={{ font: 'var(--type-sm)', color: 'var(--error-text)' }}>Khách này chưa có cơ hội đang mở nào do bạn phụ trách, và tài khoản của bạn không có quyền tạo cơ hội. Hãy nhờ người phụ trách tạo cơ hội trước.</div> : null}
        {cust && mine.status === 'ready' && targetOptions.length > 1 ? (
          <Select label="Gắn vào cơ hội" required value={f.target} onChange={set('target')} error={errs.target} disabled={busy || !!created} options={targetOptions}
            hint="Khách đang có cơ hội mở. Báo giá cho cùng một việc nên gắn vào cơ hội đó; việc khác thì tạo cơ hội mới." />
        ) : null}
        {cust && mine.status === 'ready' && targetOptions.length === 1 && !isNew ? <div role="note" style={{ font: 'var(--type-sm)', color: 'var(--text-2)' }}>{'Báo giá sẽ gắn vào cơ hội ' + targetOptions[0].label + '.'}</div> : null}
        {isNew ? (
          <>
            <div role="note" style={{ font: 'var(--type-sm)', color: 'var(--text-2)', display: 'flex', gap: 6, alignItems: 'flex-start' }}><Icon name="info" size={14} />Cơ hội mới sẽ được tạo cho khách này, tiêu đề lấy theo hạng mục; giá trị cơ hội tự cập nhật khi báo giá được gửi.</div>
            <div className="sg-field" role="radiogroup" aria-label="Loại cơ hội">
              <span className="sg-label">Loại cơ hội<span className="sg-label__req">*</span></span>
              {os.meta.status === 'error' ? <ApiErrorBox error={os.meta.error} onRetry={() => opps.loadMeta(true)} />
                : !meta ? <div role="status" style={{ color: 'var(--text-2)', font: 'var(--type-sm)' }}>Đang tải danh mục…</div>
                : <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>{(meta.types || []).map((x) => <Radio key={x.id} name="quick-opp-type" value={x.id} label={x.label} checked={f.typeId === x.id} onChange={set('typeId')} disabled={busy} />)}</div>}
              <span className="sg-hint">Phần SISCOM chào bán: chỉ bán thiết bị vật tư, chỉ thi công, hay cả hai.</span>
              {errs.typeId ? <span className="sg-hint sg-hint--error"><Icon name="circle-alert" size={13} />{errs.typeId}</span> : null}
            </div>
            {needProject ? (
              <>
                <Input label="Tên dự án/công trình" required maxLength={200} value={f.projectName} onChange={set('projectName')} error={errs.projectName} disabled={busy} hint="Loại có thi công luôn gắn với dự án/công trình." />
                <Input label="Phạm vi SISCOM đang chào" required multiline rows={2} value={f.offerScope} onChange={set('offerScope')} error={errs.offerScope} disabled={busy} />
              </>
            ) : null}
          </>
        ) : null}
        <Select label="Loại báo giá" required value={f.templateId} onChange={set('templateId')} error={errs.templateId} disabled={busy || tpl.status !== 'ready'}
          hint={tpl.status === 'loading' ? 'Đang tải…' : undefined} options={[{ value: '', label: '— Chọn loại —' }].concat(tpl.items.map((t) => ({ value: t.id, label: t.name })))} />
        <Input label="Hạng mục" required maxLength={120} placeholder="Ví dụ: Ống gió vải tầng 3" value={f.itemName} onChange={set('itemName')} error={errs.itemName} disabled={busy} hint="Dùng trong tên tệp báo giá." />
      </div>
    </Modal>
  );
}
