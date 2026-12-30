import React from 'react';
import { EmptyState } from '../../ds/index.js';
import { ApiErrorBox } from '../customers/ApiListStatus.jsx';
import { StatusBadge } from './ContractsPage.jsx';
import { dmy, money } from './contractsModel.js';

// Hợp đồng đợt 1: danh sách hợp đồng gọn trong tab "Hợp đồng" của trang khách hàng và trang cơ hội (đặc tả mục 5.5).
// query = { customerId } hoặc { opportunityId }; máy chủ vẫn lọc theo phạm vi xem của người dùng.
export function ContractsPanel({ ui, query, emptyText, action }) {
  const ctl = ui.customerApi.contracts;
  const key = JSON.stringify(query);
  const [l, setL] = React.useState({ status: 'loading', items: [], truncated: false, error: null });
  const load = React.useCallback(() => {
    let live = true;
    setL((x) => ({ ...x, status: 'loading', error: null }));
    ctl.list(JSON.parse(key)).then((r) => { if (live) setL(r.ok ? { status: 'ready', items: r.data.items || [], truncated: !!r.data.truncated, error: null } : { status: 'error', items: [], truncated: false, error: r.error }); });
    return () => { live = false; };
  }, [ctl, key]);
  React.useEffect(() => load(), [load]);
  return (
    <section className="sg-card sg-solid" aria-label="Hợp đồng" style={{ padding: ui.mobile ? 14 : 20, display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'space-between' }}>
        <h3 style={{ margin: 0, font: 'var(--type-h4)' }}>Hợp đồng</h3>{action || null}
      </div>
      {l.status === 'loading' ? <div role="status" style={{ color: 'var(--text-2)', font: 'var(--type-sm)' }}>Đang tải hợp đồng…</div> : null}
      {l.status === 'error' ? <ApiErrorBox error={l.error} onRetry={load} /> : null}
      {l.status === 'ready' && !l.items.length ? <EmptyState compact icon="file-pen-line" title="Chưa có hợp đồng" description={emptyText} /> : null}
      {l.status === 'ready' && l.items.length ? (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column' }}>
          {l.items.map((c) => (
            <li key={c.id} style={{ padding: '10px 0', borderTop: '1px solid var(--border-subtle)', display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'baseline', minWidth: 0 }}>
              <a href={'#/contracts/' + encodeURIComponent(c.id)} onClick={(e) => { e.preventDefault(); ui.navigate('/contracts/' + c.id); }} style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{c.contractNo}</a>
              <span style={{ flex: '1 1 200px', minWidth: 0, overflowWrap: 'anywhere', font: 'var(--type-sm)' }}>{c.name}<span style={{ color: 'var(--text-3)' }}>{' · ký ' + dmy(c.signedOn)}</span></span>
              <span style={{ font: 'var(--type-sm)', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{'Đã thu ' + money(c.paidVnd) + ' / ' + money(c.totalVnd) + ' đ'}</span>
              <StatusBadge c={c} />
            </li>
          ))}
        </ul>
      ) : null}
      {l.truncated ? <div style={{ font: 'var(--type-caption)', color: 'var(--text-3)' }}>Danh sách dài, mở trang Hợp đồng để lọc.</div> : null}
    </section>
  );
}
