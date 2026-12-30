import React from 'react';
import { Button, EmptyState, Input, Select } from '../../ds/index.js';
import { ApiErrorBox } from '../customers/ApiListStatus.jsx';
import { useCustomerApiState } from '../customers/useCustomerApi.js';
import { todayVN } from '../opportunities/opportunitiesModel.js';
import { ContractNoAccess } from './ContractsPage.jsx';
import { BaseFields, InstallmentsEditor, dropError, formGrid as grid } from './ContractForm.jsx';
import { createFormFromPrefill, money, toCreateBody, validateCreate } from './contractsModel.js';

// Hợp đồng đợt 1: "Tạo hợp đồng" từ một phiên bản báo giá đã gửi (#/contracts/new/:quoteId/:versionNo) — đặc tả mục 5.1, 7.
// Khách, cơ hội, giá trị lấy từ báo giá (máy chủ tính, ở đây chỉ hiển thị). Cơ hội còn mở => lưu xong CRM tự chốt Thắng, nên phải có
// đường dẫn tệp đã ký và người nhận bàn giao (Owner chốt 23/12/2026).
const personLabel = (x) => x.fullName + ' (' + x.code + ')' + (x.departmentCode ? ' · ' + x.departmentCode : '');

export function ContractNewPage({ ui, quoteId, versionNo }) {
  const ctl = ui.customerApi.contracts; const opps = ui.customerApi.opportunities;
  const [st, setSt] = React.useState({ status: 'loading', pf: null, error: null });
  const [f, setF] = React.useState(null);
  const [errs, setErrs] = React.useState({}); const [error, setError] = React.useState(null);
  const [people, setPeople] = React.useState({ status: 'none', items: [], error: null });
  const s = useCustomerApiState(ctl); const busy = !!s.busy;
  React.useEffect(() => {
    let live = true;
    ctl.prefill(quoteId, versionNo).then((r) => {
      if (!live) return;
      if (!r.ok) { setSt({ status: 'error', pf: null, error: r.error }); return; }
      setSt({ status: 'ready', pf: r.data, error: null }); setF(createFormFromPrefill(r.data, todayVN()));
      if (r.data.needsHandover && opps) {
        setPeople({ status: 'loading', items: [], error: null });
        opps.candidates('win', r.data.opportunity.id).then((p) => { if (live) setPeople(p.ok ? { status: 'ready', items: p.items, error: null } : { status: 'error', items: [], error: p.error }); });
      }
    });
    return () => { live = false; };
  }, [ctl, opps, quoteId, versionNo]);
  const back = () => ui.navigate('/quotes/' + quoteId);
  if (st.status === 'loading' || (st.status === 'ready' && !f)) return <div className="sg-card sg-solid" role="status" style={{ padding: 20, color: 'var(--text-2)' }}>Đang lấy số liệu từ báo giá…</div>;
  if (st.status === 'error') return <div className="sg-card sg-solid" style={{ padding: 20 }}><ApiErrorBox error={st.error} /><div style={{ marginTop: 12 }}><Button variant="secondary" icon="arrow-left" onClick={back}>Về báo giá</Button></div></div>;
  const pf = st.pf;
  if (pf.existingContract) return <div className="sg-card sg-solid"><EmptyState icon="file-pen-line" title="Báo giá này đã có hợp đồng" description={'Hợp đồng số ' + pf.existingContract.contractNo + '. Mỗi báo giá chỉ gắn với một hợp đồng.'} action={<Button onClick={() => ui.navigate('/contracts/' + pf.existingContract.id)}>Mở hợp đồng</Button>} /></div>;
  const set = (k) => (v) => { const val = v && v.target ? v.target.value : v; setF((x) => ({ ...x, [k]: val })); setErrs((x) => dropError(x, k)); };
  const setInst = (items) => { setF((x) => ({ ...x, installments: items })); setErrs((x) => dropError(x, 'installments')); };
  const submit = async () => {
    const e = validateCreate(f, pf, todayVN());
    setError(null);
    if (Object.keys(e).length) { setErrs(e); return; }
    const r = await ctl.create(toCreateBody(f, pf));
    if (r.duplicate) return;
    if (r.ok) { ui.toast({ tone: 'success', title: 'Đã tạo hợp đồng', message: r.data.contractNo + (pf.needsHandover ? ' · cơ hội đã chuyển Thắng' : '') }); ui.navigate('/contracts/' + r.data.id); return; }
    setErrs(r.fieldErrors || {}); setError(r.error);
  };
  const sec = { padding: ui.mobile ? 14 : 20, display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <section className="sg-card sg-solid" style={sec}>
        <div><Button size="sm" variant="ghost" icon="arrow-left" onClick={back} disabled={busy}>Về báo giá</Button></div>
        <h2 style={{ margin: 0, font: 'var(--type-h2)' }}>Tạo hợp đồng</h2>
        <div style={{ font: 'var(--type-sm)', color: 'var(--text-2)', overflowWrap: 'anywhere' }}>{'Từ báo giá ' + pf.quote.code + ' v' + pf.quote.versionNo + ' · ' + pf.customer.name + ' · ' + pf.opportunity.code + ' ' + pf.opportunity.title}</div>
        <div aria-label="Giá trị hợp đồng" style={{ ...grid, padding: 12, borderRadius: 12, background: 'var(--surface-sunken)', font: 'var(--type-sm)' }}>
          <div><div style={{ color: 'var(--text-3)', font: 'var(--type-caption)' }}>Giá trị trước VAT</div>{money(pf.subtotalVnd) + ' đ'}</div>
          <div><div style={{ color: 'var(--text-3)', font: 'var(--type-caption)' }}>VAT</div>{money(pf.vatVnd) + ' đ'}</div>
          <div><div style={{ color: 'var(--text-3)', font: 'var(--type-caption)' }}>Giá trị hợp đồng (sau VAT)</div><strong>{money(pf.totalVnd) + ' đ'}</strong></div>
        </div>
        <BaseFields f={f} errs={errs} set={set} busy={busy} linkRequired={pf.needsHandover} />
      </section>

      <section className="sg-card sg-solid" style={sec} aria-label="Các đợt thanh toán">
        <h3 style={{ margin: 0, font: 'var(--type-h3)' }}>Các đợt thanh toán</h3>
        <p style={{ margin: 0, font: 'var(--type-sm)', color: 'var(--text-2)' }}>Điền sẵn 30 % tạm ứng và 70 % trước giao hàng; sửa theo hợp đồng thật. Tổng các đợt phải bằng giá trị hợp đồng sau VAT.</p>
        <InstallmentsEditor ui={ui} items={f.installments} errs={errs} total={pf.totalVnd} busy={busy} onChange={setInst} />
      </section>

      {pf.needsHandover ? (
        <section className="sg-card sg-solid" style={sec} aria-label="Chốt Thắng cơ hội">
          <h3 style={{ margin: 0, font: 'var(--type-h3)' }}>Chốt Thắng cơ hội</h3>
          <p style={{ margin: 0, font: 'var(--type-sm)', color: 'var(--text-2)' }}>{'Lưu hợp đồng xong, CRM tự chuyển cơ hội ' + pf.opportunity.code + ' sang "Thắng", ghi báo giá là "Được chấp nhận" và tạo việc "Bàn giao thực hiện" cho người nhận dưới đây.'}</p>
          {people.status === 'error' ? <ApiErrorBox error={people.error} />
            : people.status === 'loading' ? <div role="status" style={{ color: 'var(--text-2)', font: 'var(--type-sm)' }}>Đang tải danh sách người nhận…</div>
            : people.items.length ? <div style={grid}>
              <Select label="Người nhận bàn giao" required placeholder="Chọn người nhận…" options={people.items.map((x) => ({ value: x.id, label: personLabel(x) }))} value={f.handoverToId} onChange={set('handoverToId')} error={errs.handoverToId} disabled={busy} />
              <Input label="Hạn bàn giao (tuỳ chọn, mặc định 7 ngày)" type="date" value={f.handoverDueDate} onChange={set('handoverDueDate')} error={errs.handoverDueDate} disabled={busy} />
            </div>
            : <div role="status" style={{ color: 'var(--warning-text)', font: 'var(--type-sm)' }}>Không có người nào đủ điều kiện nhận bàn giao.</div>}
        </section>
      ) : null}

      {error ? <ApiErrorBox error={error} /> : null}
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
        <Button variant="secondary" onClick={back} disabled={busy}>Huỷ</Button>
        <Button icon="check" loading={busy} onClick={submit}>Lưu hợp đồng</Button>
      </div>
    </div>
  );
}
export function ContractNewRoute({ ui, quoteId, versionNo, allowed }) { return allowed ? <ContractNewPage ui={ui} quoteId={quoteId} versionNo={versionNo} /> : <ContractNoAccess ui={ui} />; }
