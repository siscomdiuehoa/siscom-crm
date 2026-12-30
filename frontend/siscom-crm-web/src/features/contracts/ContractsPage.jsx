import React from 'react';
import { Badge, Button, EmptyState, Input, Select } from '../../ds/index.js';
import { ApiErrorBox } from '../customers/ApiListStatus.jsx';
import { CONTRACT_STATUS, STATUS_FILTERS, buildListQuery, dmy, money } from './contractsModel.js';

// Hợp đồng đợt 1: trang "Hợp đồng" (#/contracts) — mọi hợp đồng trong phạm vi xem của người dùng (đặc tả mục 5.2). Dữ liệu CHỈ từ GET /contracts;
// máy chủ lọc và tính đã thu / còn lại / đợt kế / quá hạn. Không lưu gì vào bộ nhớ trình duyệt.
const cell = { padding: '10px 8px', borderBottom: '1px solid var(--border-subtle)', verticalAlign: 'top', font: 'var(--type-sm)' };
const num = { ...cell, textAlign: 'right', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' };
const dash = <span style={{ color: 'var(--text-3)' }}>—</span>;

export function StatusBadge({ c }) {
  const m = CONTRACT_STATUS[c.status] || { label: c.status, tone: 'neutral' };
  return <span style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap' }}><Badge size="sm" dot tone={m.tone}>{m.label}</Badge>{c.hasOverdue ? <Badge size="sm" tone="error" icon="alarm-clock">Quá hạn thu</Badge> : null}</span>;
}
const nextOf = (c) => (c.next ? c.next.name + (c.next.dueDate ? ' · hạn ' + dmy(c.next.dueDate) : '') : null);

export function ContractsPage({ ui }) {
  const ctl = ui.customerApi.contracts;
  const [f, setF] = React.useState({ status: '', overdue: false, q: '' });
  const [term, setTerm] = React.useState('');
  const [l, setL] = React.useState({ status: 'loading', items: [], truncated: false, error: null });
  const seq = React.useRef(0);
  const load = React.useCallback(() => {
    const my = ++seq.current;
    setL((x) => ({ ...x, status: 'loading', error: null }));
    ctl.list(buildListQuery(f)).then((r) => {
      if (my !== seq.current) return;
      setL(r.ok ? { status: 'ready', items: r.data.items || [], truncated: !!r.data.truncated, error: null } : { status: 'error', items: [], truncated: false, error: r.error });
    });
  }, [ctl, f]);
  React.useEffect(() => { load(); }, [load]);
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const search = () => set('q')(term.trim());
  const filtered = !!(f.status || f.overdue || f.q);
  const open = (c) => ui.navigate('/contracts/' + c.id);
  const no = (c) => <a href={'#/contracts/' + encodeURIComponent(c.id)} onClick={(e) => { e.preventDefault(); open(c); }} style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{c.contractNo}</a>;
  return (
    <section className="sg-card sg-solid" style={{ padding: ui.mobile ? 14 : 20, display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <div style={{ flex: '1 1 260px', minWidth: 0 }}>
          <Input label="Tìm hợp đồng" icon="search" size="sm" placeholder="Số hợp đồng, tên hợp đồng hoặc tên khách" value={term} maxLength={100} onChange={(e) => setTerm(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') search(); }} />
        </div>
        <Button size="sm" variant="secondary" disabled={l.status === 'loading'} onClick={search}>Tìm</Button>
        {f.q ? <Button size="sm" variant="ghost" icon="x" onClick={() => { setTerm(''); set('q')(''); }}>Bỏ tìm</Button> : null}
        <div style={{ minWidth: 180 }}><Select size="sm" ariaLabel="Trạng thái" value={f.status} onChange={set('status')} options={STATUS_FILTERS} /></div>
        <button type="button" className="sg-chip" aria-pressed={f.overdue} onClick={() => set('overdue')(!f.overdue)} style={f.overdue ? { background: 'var(--primary-soft)', borderColor: 'transparent', color: 'var(--primary-text)' } : undefined}>Chỉ hợp đồng quá hạn thu</button>
      </div>
      {l.status === 'loading' ? <div role="status" style={{ color: 'var(--text-2)', padding: '12px 0' }}>Đang tải hợp đồng…</div> : null}
      {l.status === 'error' ? <ApiErrorBox error={l.error} onRetry={load} /> : null}
      {l.status === 'ready' && !l.items.length ? (
        <EmptyState compact kind={filtered ? 'search' : 'empty'} icon={filtered ? undefined : 'file-pen-line'} title={filtered ? 'Không có hợp đồng khớp bộ lọc' : 'Chưa có hợp đồng nào'}
          description={filtered ? 'Thử bỏ bớt điều kiện lọc hoặc đổi từ khoá.' : 'Hợp đồng được tạo từ một báo giá đã gửi: mở báo giá rồi bấm "Tạo hợp đồng".'}
          action={filtered ? undefined : <Button onClick={() => ui.navigate('/quotes')}>Mở Báo giá</Button>} />
      ) : null}
      {l.status === 'ready' && l.items.length ? (
        <>
          <div style={{ font: 'var(--type-sm)', color: 'var(--text-3)' }}>{l.items.length + ' hợp đồng' + (l.truncated ? ' (danh sách dài, hãy lọc bớt)' : '') + ' · số tiền đã gồm VAT'}</div>
          {ui.mobile ? (
            <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 10 }}>
              {l.items.map((c) => (
                <li key={c.id} className="sg-card sg-solid" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>{no(c)}<StatusBadge c={c} /></div>
                  <div style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{c.name}</div>
                  <div style={{ font: 'var(--type-sm)', color: 'var(--text-2)', overflowWrap: 'anywhere' }}>{c.customer.name + ' · ký ' + dmy(c.signedOn)}</div>
                  <div style={{ font: 'var(--type-sm)', fontVariantNumeric: 'tabular-nums' }}>{'Đã thu ' + money(c.paidVnd) + ' / ' + money(c.totalVnd) + ' đ'}</div>
                  {nextOf(c) ? <div style={{ font: 'var(--type-caption)', color: 'var(--text-2)' }}>{'Đợt kế: ' + nextOf(c)}</div> : null}
                </li>
              ))}
            </ul>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead><tr style={{ textAlign: 'left', color: 'var(--text-3)', font: 'var(--type-caption)' }}>{['Số hợp đồng', 'Tên hợp đồng', 'Khách hàng', 'Ngày ký', 'Giá trị', 'Đã thu', 'Còn lại', 'Đợt kế tiếp', 'Trạng thái'].map((h, i) => <th key={i} scope="col" style={{ ...cell, fontWeight: 600, textAlign: i >= 4 && i <= 6 ? 'right' : 'left' }}>{h}</th>)}</tr></thead>
                <tbody>{l.items.map((c) => (
                  <tr key={c.id}>
                    <td style={{ ...cell, maxWidth: 180 }}>{no(c)}</td>
                    <td style={{ ...cell, maxWidth: 260 }}><div style={{ fontWeight: 500, overflowWrap: 'anywhere' }}>{c.name}</div>{c.quote ? <div style={{ color: 'var(--text-3)', font: 'var(--type-caption)' }}>{'Từ ' + c.quote.code}</div> : null}</td>
                    <td style={{ ...cell, maxWidth: 220, overflowWrap: 'anywhere' }}>{c.customer.name}<div style={{ color: 'var(--text-3)', font: 'var(--type-caption)' }}>{c.owner ? c.owner.fullName : ''}</div></td>
                    <td style={{ ...cell, whiteSpace: 'nowrap' }}>{dmy(c.signedOn)}</td>
                    <td style={num}>{money(c.totalVnd)}</td>
                    <td style={num}>{money(c.paidVnd)}</td>
                    <td style={num}>{c.status === 'CANCELLED' ? dash : money(c.remainingVnd)}</td>
                    <td style={{ ...cell, maxWidth: 200 }}>{nextOf(c) || dash}</td>
                    <td style={cell}><StatusBadge c={c} /></td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </>
      ) : null}
    </section>
  );
}

// Trang "không có quyền": KHÔNG gọi máy chủ.
export function ContractNoAccess({ ui }) {
  return <div className="sg-card sg-solid"><EmptyState icon="lock" title="Không có quyền xem hợp đồng" description="Tài khoản của bạn không được xem hợp đồng." action={<Button onClick={() => ui.navigate('/customers')}>Về danh sách khách hàng</Button>} /></div>;
}
export function ContractsListRoute({ ui, allowed }) { return allowed ? <ContractsPage ui={ui} /> : <ContractNoAccess ui={ui} />; }
