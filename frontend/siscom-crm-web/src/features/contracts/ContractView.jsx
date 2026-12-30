import React from 'react';
import { Badge, Button, EmptyState, Input, Modal, Select } from '../../ds/index.js';
import { ApiErrorBox } from '../customers/ApiListStatus.jsx';
import { useCustomerApiState } from '../customers/useCustomerApi.js';
import { AmountInput } from '../opportunities/AmountInput.jsx';
import { todayVN } from '../opportunities/opportunitiesModel.js';
import { ContractNoAccess, StatusBadge } from './ContractsPage.jsx';
import { BaseFields, InstallmentsEditor, dropError } from './ContractForm.jsx';
import { INSTALLMENT_STATE, dmy, editForm, money, toPaymentBody, toUpdateBody, validateEdit, validatePayment } from './contractsModel.js';

// Hợp đồng đợt 1: chi tiết một hợp đồng (#/contracts/:id) — thông tin, các đợt, các lần khách trả, lịch sử (đặc tả mục 5.3, 5.4).
// Nút chỉ là tiện ích theo quyền máy chủ trả trong `can`; máy chủ luôn kiểm lại. Ghi sai lần thu => HUỶ kèm lý do rồi ghi lại (không sửa đè).
const cell = { padding: '10px 8px', borderBottom: '1px solid var(--border-subtle)', verticalAlign: 'top', font: 'var(--type-sm)' };
const num = { ...cell, textAlign: 'right', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' };
const card = (ui) => ({ padding: ui.mobile ? 14 : 20, display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 });
const when = (iso) => { const d = new Date(new Date(iso).getTime() + 7 * 3600e3).toISOString(); return dmy(d.slice(0, 10)) + ' ' + d.slice(11, 16); };

function Fact({ label, children }) {
  return <div style={{ minWidth: 0 }}><div style={{ font: 'var(--type-caption)', color: 'var(--text-3)' }}>{label}</div><div style={{ font: 'var(--type-sm)', overflowWrap: 'anywhere' }}>{children}</div></div>;
}

function PayDialog({ ui, ctl, c, first, onClose, onDone }) {
  const open = c.installments.filter((i) => i.state !== 'PAID');
  const start = first || open[0] || c.installments[0];
  const left = (i) => { const n = BigInt(i.amountVnd) - BigInt(i.paidVnd); return n > 0n ? String(n) : ''; };
  const [f, setF] = React.useState({ installmentId: start.id, paidOn: todayVN(), amountVnd: money(left(start)) === '—' ? '' : money(left(start)), note: '' });
  const [errs, setErrs] = React.useState({}); const [error, setError] = React.useState(null);
  const s = useCustomerApiState(ctl); const busy = !!s.busy;
  const set = (k) => (v) => { const val = v && v.target ? v.target.value : v; setF((x) => ({ ...x, [k]: val })); setErrs((x) => ({ ...x, [k]: undefined })); };
  const submit = async () => {
    const e = validatePayment(f, c, todayVN());
    if (Object.keys(e).length) { setErrs(e); return; }
    const r = await ctl.pay(c.id, toPaymentBody(f));
    if (r.duplicate) return;
    if (r.ok) { ui.toast({ tone: 'success', title: 'Đã ghi nhận thanh toán', message: c.contractNo }); onDone(r.data); return; }
    setErrs(r.fieldErrors || {}); setError(r.error);
  };
  return (
    <Modal open onClose={busy ? undefined : onClose} size="sm" icon="banknote" title="Ghi nhận thanh toán" description={c.contractNo + ' · còn phải thu ' + money(c.remainingVnd) + ' đ'}
      footer={<><Button variant="secondary" onClick={onClose} disabled={busy}>Huỷ</Button><Button loading={busy} onClick={submit}>Ghi nhận</Button></>}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <Select label="Đợt thanh toán" required value={f.installmentId} onChange={set('installmentId')} error={errs.installmentId} disabled={busy}
          options={c.installments.map((i) => ({ value: i.id, label: 'Đợt ' + i.seq + ' · ' + i.name + ' · ' + money(i.amountVnd) + ' đ' }))} />
        <Input label="Ngày khách trả" required type="date" value={f.paidOn} onChange={set('paidOn')} error={errs.paidOn} disabled={busy} />
        <AmountInput label="Số tiền khách trả (VNĐ)" required suffix="đ" value={f.amountVnd} onChange={set('amountVnd')} error={errs.amountVnd} disabled={busy} />
        <Input label="Ghi chú (tuỳ chọn)" placeholder="Ví dụ: chuyển khoản, số chứng từ" value={f.note} maxLength={500} onChange={set('note')} error={errs.note} disabled={busy} />
        {error ? <ApiErrorBox error={error} /> : null}
      </div>
    </Modal>
  );
}

// Sửa hợp đồng (quy tắc 6.8): thông tin sửa được khi hợp đồng chưa huỷ; các đợt chỉ khi máy chủ cho (chưa có lần thu, hoặc Quản trị).
function EditDialog({ ui, ctl, c, onClose, onDone, onStale }) {
  const [f, setF] = React.useState(() => editForm(c));
  const [errs, setErrs] = React.useState({}); const [error, setError] = React.useState(null);
  const s = useCustomerApiState(ctl); const busy = !!s.busy;
  const inst = !!(c.can && c.can.editInstallments);
  const set = (k) => (v) => { const val = v && v.target ? v.target.value : v; setF((x) => ({ ...x, [k]: val })); setErrs((x) => dropError(x, k)); };
  const setInst = (items) => { setF((x) => ({ ...x, installments: items })); setErrs((x) => dropError(x, 'installments')); };
  const submit = async () => {
    const e = validateEdit(f, c, todayVN());
    setError(null);
    if (Object.keys(e).length) { setErrs(e); return; }
    const body = toUpdateBody(f, c);
    if (!body) { ui.toast({ tone: 'info', title: 'Không có gì thay đổi' }); onClose(); return; }
    const r = await ctl.update(c.id, body);
    if (r.duplicate) return;
    if (r.ok) { ui.toast({ tone: 'success', title: 'Đã lưu hợp đồng', message: r.data.contractNo }); onDone(r.data); return; }
    setErrs(r.fieldErrors || {}); setError(r.error);
    if (r.stale) onStale();
  };
  return (
    <Modal open onClose={busy ? undefined : onClose} size="lg" icon="pencil" title="Sửa hợp đồng" description={c.contractNo}
      footer={<><Button variant="secondary" onClick={onClose} disabled={busy}>Huỷ</Button><Button loading={busy} onClick={submit}>Lưu thay đổi</Button></>}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <BaseFields f={f} errs={errs} set={set} busy={busy} linkRequired={false} />
        <h4 style={{ margin: '4px 0 0', font: 'var(--type-h4)' }}>Các đợt thanh toán</h4>
        {inst ? <InstallmentsEditor ui={ui} items={f.installments} errs={errs} total={c.totalVnd} busy={busy} onChange={setInst} />
          : <p role="note" style={{ margin: 0, font: 'var(--type-sm)', color: 'var(--text-2)' }}>Hợp đồng đã có lần thu nên các đợt không sửa ở đây được nữa. Cần đổi thì nhờ Quản trị.</p>}
        {error ? <ApiErrorBox error={error} /> : null}
      </div>
    </Modal>
  );
}

function ReasonDialog({ ui, ctl, title, icon, intro, label, action, done, run, onClose, onDone }) {
  const [reason, setReason] = React.useState(''); const [err, setErr] = React.useState(''); const [error, setError] = React.useState(null);
  const s = useCustomerApiState(ctl); const busy = !!s.busy;
  const submit = async () => {
    if (!reason.trim()) { setErr('Nhập lý do'); return; }
    const r = await run(reason.trim());
    if (r.duplicate) return;
    if (r.ok) { ui.toast({ tone: 'success', title: done }); onDone(r.data); return; }
    setErr((r.fieldErrors && r.fieldErrors.reason) || ''); setError(r.error);
  };
  return (
    <Modal open onClose={busy ? undefined : onClose} size="sm" icon={icon} tone="error" title={title}
      footer={<><Button variant="secondary" onClick={onClose} disabled={busy}>Đóng</Button><Button variant="danger" loading={busy} onClick={submit}>{action}</Button></>}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <p style={{ margin: 0, font: 'var(--type-sm)', color: 'var(--text-2)' }}>{intro}</p>
        <Input label={label} required multiline rows={3} maxLength={500} value={reason} onChange={(e) => { setReason(e.target.value); setErr(''); }} error={err} disabled={busy} />
        {error ? <ApiErrorBox error={error} /> : null}
      </div>
    </Modal>
  );
}

export function ContractView({ ui, id }) {
  const ctl = ui.customerApi.contracts;
  const [st, setSt] = React.useState({ status: 'loading', c: null, error: null });
  const [dlg, setDlg] = React.useState(null);
  const seq = React.useRef(0);
  const load = React.useCallback(() => {
    const my = ++seq.current;
    setSt((x) => ({ ...x, status: x.c ? 'ready' : 'loading', error: null }));
    ctl.detail(id).then((r) => { if (my === seq.current) setSt(r.ok ? { status: 'ready', c: r.data, error: null } : { status: 'error', c: null, error: r.error }); });
  }, [ctl, id]);
  React.useEffect(() => { load(); }, [load]);
  if (st.status === 'loading') return <div className="sg-card sg-solid" role="status" style={{ padding: 20, color: 'var(--text-2)' }}>Đang tải hợp đồng…</div>;
  if (st.status === 'error') return <div className="sg-card sg-solid" style={{ padding: 20 }}><ApiErrorBox error={st.error} onRetry={load} /><div style={{ marginTop: 12 }}><Button variant="secondary" icon="arrow-left" onClick={() => ui.navigate('/contracts')}>Về danh sách hợp đồng</Button></div></div>;
  const c = st.c; const can = c.can || {};
  const done = (data) => { setDlg(null); setSt({ status: 'ready', c: data, error: null }); };
  const instName = (pid) => { const i = c.installments.find((x) => x.id === pid); return i ? 'Đợt ' + i.seq + ' · ' + i.name : '—'; };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <section className="sg-card sg-solid" style={card(ui)}>
        <div><Button size="sm" variant="ghost" icon="arrow-left" onClick={() => ui.navigate('/contracts')}>Danh sách hợp đồng</Button></div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <span style={{ font: 'var(--type-mono)', fontWeight: 600, overflowWrap: 'anywhere' }}>{c.contractNo}</span><StatusBadge c={c} />
        </div>
        <h2 style={{ margin: 0, font: 'var(--type-h2)', overflowWrap: 'anywhere' }}>{c.name}</h2>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 12 }}>
          <Fact label="Khách hàng"><a href={'#/customers/' + encodeURIComponent(c.customer.id)}>{c.customer.name}</a></Fact>
          <Fact label="Ngày ký">{dmy(c.signedOn)}</Fact>
          <Fact label="Người phụ trách">{c.owner ? c.owner.fullName : '—'}</Fact>
          <Fact label="Báo giá">{c.quote ? <a href={'#/quotes/' + encodeURIComponent(c.quote.id)}>{c.quote.code + (c.quote.versionNo ? ' v' + c.quote.versionNo : '')}</a> : 'Tạo tay, không từ báo giá'}</Fact>
          <Fact label="Cơ hội">{c.opportunity ? <a href={'#/pipeline/view/' + encodeURIComponent(c.opportunity.id)}>{c.opportunity.code + ' · ' + c.opportunity.title}</a> : '—'}</Fact>
          <Fact label="Tệp hợp đồng đã ký">{c.signedUrl ? <a href={c.signedUrl} target="_blank" rel="noopener noreferrer">Mở tệp</a> : 'Chưa có đường dẫn'}</Fact>
        </div>
        {c.note ? <Fact label="Ghi chú"><span style={{ whiteSpace: 'pre-wrap' }}>{c.note}</span></Fact> : null}
        {c.status === 'CANCELLED' ? <div role="note" style={{ font: 'var(--type-sm)', color: 'var(--error-text)' }}>{'Đã huỷ' + (c.cancelledAt ? ' ngày ' + when(c.cancelledAt) : '') + '. Lý do: ' + (c.cancelReason || '—')}</div> : null}
        <div aria-label="Tổng hợp thanh toán" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12, padding: 12, borderRadius: 12, background: 'var(--surface-sunken)' }}>
          <Fact label="Giá trị trước VAT">{money(c.subtotalVnd) + ' đ'}</Fact>
          <Fact label={'VAT' + (c.vatPercent !== null && c.vatPercent !== undefined ? ' ' + c.vatPercent + ' %' : '')}>{money(c.vatVnd) + ' đ'}</Fact>
          <Fact label="Giá trị hợp đồng (sau VAT)"><strong>{money(c.totalVnd) + ' đ'}</strong></Fact>
          <Fact label="Đã thu"><strong style={{ color: 'var(--success-text)' }}>{money(c.paidVnd) + ' đ'}</strong></Fact>
          <Fact label="Còn phải thu"><strong>{money(c.remainingVnd) + ' đ'}</strong></Fact>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {can.pay ? <Button size="sm" icon="banknote" onClick={() => setDlg({ kind: 'pay' })}>Ghi nhận thanh toán</Button> : null}
          {can.update ? <Button size="sm" variant="secondary" icon="pencil" onClick={() => setDlg({ kind: 'edit' })}>Sửa hợp đồng</Button> : null}
          {can.manage ? <Button size="sm" variant="ghost" icon="ban" onClick={() => setDlg({ kind: 'cancel' })}>Huỷ hợp đồng</Button> : null}
        </div>
      </section>

      <section className="sg-card sg-solid" style={card(ui)} aria-label="Các đợt thanh toán">
        <h3 style={{ margin: 0, font: 'var(--type-h3)' }}>Các đợt thanh toán</h3>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr style={{ textAlign: 'left', color: 'var(--text-3)', font: 'var(--type-caption)' }}>{['Đợt', 'Nội dung', 'Hạn', 'Phải thu', 'Đã thu', 'Trạng thái', ''].map((h, i) => <th key={i} scope="col" style={{ ...cell, fontWeight: 600, textAlign: i === 3 || i === 4 ? 'right' : 'left' }}>{h}</th>)}</tr></thead>
            <tbody>{c.installments.map((i) => { const m = INSTALLMENT_STATE[i.state] || { label: i.state, tone: 'neutral' }; return (
              <tr key={i.id}>
                <td style={cell}>{i.seq}</td>
                <td style={{ ...cell, overflowWrap: 'anywhere' }}>{i.name}</td>
                <td style={{ ...cell, whiteSpace: 'nowrap' }}>{i.dueDate ? dmy(i.dueDate) : 'Chưa hẹn ngày'}</td>
                <td style={num}>{money(i.amountVnd)}</td>
                <td style={num}>{money(i.paidVnd)}</td>
                <td style={cell}><Badge size="sm" dot tone={c.status === 'CANCELLED' ? 'neutral' : m.tone}>{m.label}</Badge></td>
                <td style={{ ...cell, whiteSpace: 'nowrap' }}>{can.pay && i.state !== 'PAID' ? <Button size="sm" variant="ghost" icon="banknote" aria-label={'Ghi nhận thanh toán đợt ' + i.seq} onClick={() => setDlg({ kind: 'pay', first: i })}>Ghi thu</Button> : null}</td>
              </tr>
            ); })}</tbody>
          </table>
        </div>
      </section>

      <section className="sg-card sg-solid" style={card(ui)} aria-label="Các lần khách trả">
        <h3 style={{ margin: 0, font: 'var(--type-h3)' }}>Các lần khách trả</h3>
        {!c.payments.length ? <EmptyState compact icon="banknote" title="Chưa có lần thu nào" description="Khi khách trả tiền, bấm &quot;Ghi nhận thanh toán&quot;." /> : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr style={{ textAlign: 'left', color: 'var(--text-3)', font: 'var(--type-caption)' }}>{['Ngày trả', 'Đợt', 'Số tiền', 'Ghi chú', 'Người ghi', ''].map((h, i) => <th key={i} scope="col" style={{ ...cell, fontWeight: 600, textAlign: i === 2 ? 'right' : 'left' }}>{h}</th>)}</tr></thead>
              <tbody>{c.payments.map((p) => (
                <tr key={p.id} style={p.voided ? { color: 'var(--text-3)' } : undefined}>
                  <td style={{ ...cell, whiteSpace: 'nowrap' }}>{dmy(p.paidOn)}</td>
                  <td style={cell}>{instName(p.installmentId)}</td>
                  <td style={{ ...num, textDecoration: p.voided ? 'line-through' : 'none' }}>{money(p.amountVnd)}</td>
                  <td style={{ ...cell, overflowWrap: 'anywhere', maxWidth: 260 }}>{p.note || ''}{p.voided ? <div style={{ font: 'var(--type-caption)', color: 'var(--error-text)' }}>{'Đã huỷ' + (p.voidedBy ? ' bởi ' + p.voidedBy.fullName : '') + ': ' + (p.voidReason || '')}</div> : null}</td>
                  <td style={cell}>{p.createdBy ? p.createdBy.fullName : '—'}<div style={{ font: 'var(--type-caption)', color: 'var(--text-3)' }}>{when(p.createdAt)}</div></td>
                  <td style={{ ...cell, whiteSpace: 'nowrap' }}>{can.voidPayment && !p.voided ? <Button size="sm" variant="ghost" icon="undo-2" aria-label={'Huỷ lần thu ngày ' + dmy(p.paidOn)} onClick={() => setDlg({ kind: 'void', p })}>Huỷ lần thu</Button> : null}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </section>

      <section className="sg-card sg-solid" style={card(ui)} aria-label="Lịch sử">
        <h3 style={{ margin: 0, font: 'var(--type-h3)' }}>Lịch sử</h3>
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
          {(c.changes || []).map((h) => <li key={h.id} style={{ font: 'var(--type-sm)' }}><span style={{ color: 'var(--text-3)' }}>{when(h.changedAt) + ' · ' + (h.changedBy ? h.changedBy.fullName : '—') + ' · '}</span>{h.summary}</li>)}
        </ul>
      </section>

      {dlg && dlg.kind === 'edit' ? <EditDialog ui={ui} ctl={ctl} c={c} onClose={() => setDlg(null)} onDone={done} onStale={load} /> : null}
      {dlg && dlg.kind === 'pay' ? <PayDialog ui={ui} ctl={ctl} c={c} first={dlg.first} onClose={() => setDlg(null)} onDone={done} /> : null}
      {dlg && dlg.kind === 'void' ? <ReasonDialog ui={ui} ctl={ctl} title="Huỷ lần thu" icon="undo-2" label="Lý do huỷ" action="Huỷ lần thu" done="Đã huỷ lần thu"
        intro={'Lần thu ngày ' + dmy(dlg.p.paidOn) + ' (' + money(dlg.p.amountVnd) + ' đ) sẽ không còn được tính vào số đã thu. Dòng vẫn được giữ lại, gạch ngang, kèm lý do.'}
        run={(reason) => ctl.voidPayment(c.id, dlg.p.id, reason)} onClose={() => setDlg(null)} onDone={done} /> : null}
      {dlg && dlg.kind === 'cancel' ? <ReasonDialog ui={ui} ctl={ctl} title="Huỷ hợp đồng" icon="ban" label="Lý do huỷ" action="Huỷ hợp đồng" done="Đã huỷ hợp đồng"
        intro={'Hợp đồng ' + c.contractNo + ' chuyển sang "Đã huỷ" và không ghi thu được nữa. Dữ liệu vẫn được giữ. Cơ hội không tự mở lại.'}
        run={(reason) => ctl.cancel(c.id, c.version, reason)} onClose={() => setDlg(null)} onDone={done} /> : null}
    </div>
  );
}
export function ContractRoute({ ui, id, allowed }) { return allowed ? <ContractView ui={ui} id={id} /> : <ContractNoAccess ui={ui} />; }
