import React from 'react';
import { Button, Select } from '../../ds/index.js';
import { ApiErrorBox } from '../customers/ApiListStatus.jsx';
import { useCustomerApiState } from '../customers/useCustomerApi.js';
import { AmountInput } from '../opportunities/AmountInput.jsx';
import { todayVN } from '../opportunities/opportunitiesModel.js';
import { ContractNoAccess } from './ContractsPage.jsx';
import { BaseFields, InstallmentsEditor, dropError, formGrid } from './ContractForm.jsx';
import { VAT_RATES, defaultSplit, manualAmounts, manualForm, money, toManualBody, validateManual } from './contractsModel.js';

// Hợp đồng đợt 1: tạo TAY cho một khách hàng khi không có báo giá trên CRM (#/contracts/manual/:customerId) — đặc tả mục 5.1.
// Nhân viên gõ giá trị trước VAT + thuế suất; VAT và sau VAT hiện ngay (máy chủ tính lại khi lưu). Không gắn cơ hội => không chốt Thắng.
export function ContractManualPage({ ui, customerId }) {
  const api = ui.customerApi; const ctl = api.contracts;
  const all = useCustomerApiState(api); const s = useCustomerApiState(ctl); const busy = !!s.busy;
  React.useEffect(() => { api.loadDetail(customerId); }, [api, customerId]);
  const [f, setF] = React.useState(() => manualForm(todayVN()));
  const [auto, setAuto] = React.useState(true); // các đợt còn tự chia 30/70 theo giá trị vừa gõ, tới khi nhân viên sửa đợt
  const [errs, setErrs] = React.useState({}); const [error, setError] = React.useState(null);
  const back = () => ui.navigate('/customers/' + customerId);
  const d = all.detail;
  if (!d || d.id !== customerId || d.status === 'idle' || d.status === 'loading') return <div className="sg-card sg-solid" role="status" style={{ padding: 20, color: 'var(--text-2)' }}>Đang tải khách hàng…</div>;
  if (d.status === 'error') return <div className="sg-card sg-solid" style={{ padding: 20 }}><ApiErrorBox error={d.error} /><div style={{ marginTop: 12 }}><Button variant="secondary" icon="arrow-left" onClick={() => ui.navigate('/customers')}>Danh sách khách hàng</Button></div></div>;
  const a = manualAmounts(f);
  const set = (k) => (v) => { const val = v && v.target ? v.target.value : v; setF((x) => ({ ...x, [k]: val })); setErrs((x) => dropError(x, k)); };
  const setValue = (k) => (v) => {
    const val = v && v.target ? v.target.value : v;
    setF((x) => { const n = { ...x, [k]: val }; const na = manualAmounts(n); return auto ? { ...n, installments: na ? defaultSplit(na.totalVnd) : [] } : n; });
    setErrs((x) => dropError(dropError(x, k), 'installments'));
  };
  const setInst = (items) => { setAuto(false); setF((x) => ({ ...x, installments: items })); setErrs((x) => dropError(x, 'installments')); };
  const resplit = () => { if (!a) return; setAuto(true); setF((x) => ({ ...x, installments: defaultSplit(a.totalVnd) })); setErrs((x) => dropError(x, 'installments')); };
  const submit = async () => {
    const e = validateManual(f, todayVN());
    setError(null);
    if (Object.keys(e).length) { setErrs(e); return; }
    const r = await ctl.create(toManualBody(f, customerId));
    if (r.duplicate) return;
    if (r.ok) { ui.toast({ tone: 'success', title: 'Đã tạo hợp đồng', message: r.data.contractNo }); ui.navigate('/contracts/' + r.data.id); return; }
    setErrs(r.fieldErrors || {}); setError(r.error);
  };
  const sec = { padding: ui.mobile ? 14 : 20, display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 };
  const cap = { color: 'var(--text-3)', font: 'var(--type-caption)' };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <section className="sg-card sg-solid" style={sec}>
        <div><Button size="sm" variant="ghost" icon="arrow-left" onClick={back} disabled={busy}>Về khách hàng</Button></div>
        <h2 style={{ margin: 0, font: 'var(--type-h2)' }}>Tạo hợp đồng (không từ báo giá)</h2>
        <div style={{ font: 'var(--type-sm)', color: 'var(--text-2)', overflowWrap: 'anywhere' }}>{'Khách hàng: ' + d.customer.name + '. Dùng khi báo giá không lập trên CRM; hợp đồng này không gắn cơ hội.'}</div>
        <div style={formGrid}>
          <AmountInput label="Giá trị trước VAT (VNĐ)" required suffix="đ" value={f.subtotalVnd} onChange={setValue('subtotalVnd')} error={errs.subtotalVnd} disabled={busy} />
          <Select label="Thuế suất VAT" required options={VAT_RATES} value={f.vatPercent} onChange={setValue('vatPercent')} error={errs.vatPercent} disabled={busy} />
        </div>
        <div aria-label="Giá trị hợp đồng" style={{ ...formGrid, padding: 12, borderRadius: 12, background: 'var(--surface-sunken)', font: 'var(--type-sm)' }}>
          <div><div style={cap}>Giá trị trước VAT</div>{a ? money(a.subtotalVnd) + ' đ' : '—'}</div>
          <div><div style={cap}>VAT</div>{a ? money(a.vatVnd) + ' đ' : '—'}</div>
          <div><div style={cap}>Giá trị hợp đồng (sau VAT)</div><strong>{a ? money(a.totalVnd) + ' đ' : '—'}</strong></div>
        </div>
        <BaseFields f={f} errs={errs} set={set} busy={busy} linkRequired={false} />
      </section>

      <section className="sg-card sg-solid" style={sec} aria-label="Các đợt thanh toán">
        <h3 style={{ margin: 0, font: 'var(--type-h3)' }}>Các đợt thanh toán</h3>
        {a ? <>
          <p style={{ margin: 0, font: 'var(--type-sm)', color: 'var(--text-2)' }}>Điền sẵn 30 % tạm ứng và 70 % trước giao hàng; sửa theo hợp đồng thật. Tổng các đợt phải bằng giá trị hợp đồng sau VAT.</p>
          <InstallmentsEditor ui={ui} items={f.installments} errs={errs} total={a.totalVnd} busy={busy} onChange={setInst}
            extra={auto ? null : <Button size="sm" variant="ghost" icon="rotate-ccw" disabled={busy} onClick={resplit}>Chia lại 30 % / 70 %</Button>} />
        </> : <p role="status" style={{ margin: 0, font: 'var(--type-sm)', color: 'var(--text-2)' }}>Nhập giá trị trước VAT ở trên, CRM sẽ chia sẵn các đợt.</p>}
      </section>

      {error ? <ApiErrorBox error={error} /> : null}
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
        <Button variant="secondary" onClick={back} disabled={busy}>Huỷ</Button>
        <Button icon="check" loading={busy} onClick={submit}>Lưu hợp đồng</Button>
      </div>
    </div>
  );
}
export function ContractManualRoute({ ui, customerId, allowed }) { return allowed ? <ContractManualPage ui={ui} customerId={customerId} /> : <ContractNoAccess ui={ui} />; }
