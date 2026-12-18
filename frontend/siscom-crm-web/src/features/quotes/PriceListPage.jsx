import React from 'react';
import { Badge, Button, EmptyState, Input } from '../../ds/index.js';
import { ApiErrorBox } from '../customers/ApiListStatus.jsx';
import { QuotesSubnav } from './QuoteSetup.jsx';
import { fmtVnd } from './quotesModel.js';
import { accRuleText } from './priceListModel.js';

// Bảng giá (#/quotes/price-lists — CHỈ người có quote.cost; docs/PRICE_LIST_DESIGN.md mục 3). Giá nhập và hệ số là Restricted:
// trang này là nơi DUY NHẤT hiện chúng. Tải tệp Excel => bản NHÁP (bảng giá đang dùng chưa đổi) => xem chênh lệch, dòng bị bỏ qua => Áp dụng.
// Hệ số: một hệ số chung + hệ số riêng cho dòng cha / model (gần model nhất thắng). Giá bán = làm tròn lên nghìn (giá nhập × hệ số).
const card = (ui) => ({ padding: ui.mobile ? 14 : 20, display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 });
const note = { font: 'var(--type-caption)', color: 'var(--text-3)' };
const th = { padding: '6px 6px', textAlign: 'left', font: 'var(--type-caption)', color: 'var(--text-3)', fontWeight: 600, whiteSpace: 'nowrap', borderBottom: '1px solid var(--border-subtle)' };
const td = { padding: '4px 6px', verticalAlign: 'middle', borderBottom: '1px solid var(--border-subtle)', font: 'var(--type-sm)' };
const num = { ...td, textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' };
const REASON = { NO_COST: 'Có mã nhưng không có giá mua (hoa văn, màu, hàng chưa có giá)', NO_STT: 'Có chữ, không giá, không STT', NO_PARENT: 'Có giá nhưng chưa có dòng cha phía trên', BAD_COST: 'Ô giá nhập không phải số nguyên dương', BAD_FORMULA: 'Công thức cột Số lượng không đọc được — hàng đi kèm này không tự thêm' };
const SOURCE = { ITEM: 'riêng model', NODE: 'theo dòng cha', ALL: 'chung' };
const dt = (s) => (s ? new Date(s).toLocaleString('vi-VN') : '');
const normFactor = (s) => String(s || '').trim().replace(',', '.');
const FACTOR_RE = /^\d{1,5}(\.\d{1,4})?$/;

function FactorCell({ value, onSave, busy, label }) {
  const [v, setV] = React.useState(value || '');
  React.useEffect(() => { setV(value || ''); }, [value]);
  const n = normFactor(v);
  const changed = n !== (value || '');
  const bad = n !== '' && (!FACTOR_RE.test(n) || Number(n) <= 0);
  return (
    <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
      <div style={{ width: 90 }}><Input size="sm" aria-label={label} inputMode="decimal" autoComplete="off" maxLength={11} placeholder="—" value={v} onChange={(e) => setV(e.target.value)} disabled={busy} error={bad ? ' ' : undefined} /></div>
      {changed ? <Button size="sm" variant="secondary" disabled={busy || bad} onClick={() => onSave(n === '' ? null : n)}>Lưu</Button> : null}
    </div>
  );
}

function VersionView({ ui, list, versionId, onChanged }) {
  const ctl = ui.customerApi.quotes;
  const [st, setSt] = React.useState({ status: 'loading', data: null, error: null });
  const [busy, setBusy] = React.useState(false);
  const [filter, setFilter] = React.useState('');
  const load = React.useCallback(async () => {
    const r = await ctl.priceVersion(list.code, versionId);
    setSt(r.ok ? { status: 'ready', data: r.data, error: null } : { status: 'error', data: null, error: r.error });
  }, [list.code, versionId]);
  React.useEffect(() => { setSt({ status: 'loading', data: null, error: null }); load(); }, [load]);
  if (st.status === 'loading') return <div style={note}>Đang tải bảng giá…</div>;
  if (st.status === 'error') return <ApiErrorBox error={st.error} />;
  const d = st.data; const v = d.version;
  const saveFactor = async (targetKey, factor) => {
    setBusy(true);
    const r = await ctl.priceFactor(list.code, targetKey, factor);
    setBusy(false);
    if (!r.ok) { ui.toast({ tone: 'error', title: 'Chưa lưu được hệ số', message: r.error.message || r.error.title }); return; }
    ui.toast({ tone: 'success', title: factor === null ? 'Đã bỏ hệ số' : 'Đã lưu hệ số' });
    load();
  };
  const apply = () => ui.confirm({
    title: 'Áp dụng bản nháp?', confirmLabel: 'Áp dụng', cancelLabel: 'Chưa',
    description: 'Từ giờ ô "Thêm model" dùng bản này. Báo giá đã lưu giữ nguyên giá; bản nháp chưa gửi sẽ nhận giá mới khi lưu lại.',
    onConfirm: async () => {
      setBusy(true);
      const r = await ctl.priceApply(list.code, v.id);
      setBusy(false);
      if (!r.ok) { ui.toast({ tone: 'error', title: 'Chưa áp dụng được', message: r.error.message || r.error.title }); return; }
      ui.toast({ tone: 'success', title: 'Đã áp dụng bảng giá', message: list.name });
      onChanged();
    },
  });
  const nodes = d.nodes; const byKey = new Map(nodes.map((n) => [n.key, n]));
  const term = filter.trim().toLowerCase();
  const items = term.length >= 2 ? d.items.filter((it) => (it.model + ' ' + it.description).toLowerCase().includes(term)).slice(0, 100) : [];
  const noFactor = d.items.filter((it) => it.priceIssue === 'NO_FACTOR').length;
  const skipped = Array.isArray(v.skipped) ? v.skipped : [];
  const accs = Array.isArray(d.accessories) ? d.accessories : [];   // hàng đi kèm (docs/PRICE_LIST_DESIGN.md mục 2.5): xem trước khi Áp dụng
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <Badge tone={v.status === 'ACTIVE' ? 'success' : 'warning'}>{v.status === 'ACTIVE' ? 'Đang dùng' : 'Bản nháp'}</Badge>
        <span style={{ font: 'var(--type-sm)' }}>{v.itemCount + ' model · ' + v.nodeCount + ' dòng cha · tệp ' + (v.sourceName || '—') + ' · tải lúc ' + dt(v.createdAt)}</span>
        {v.status === 'DRAFT' ? <Button size="sm" icon="check" disabled={busy} onClick={apply}>Áp dụng bản nháp</Button> : null}
      </div>
      {d.diff ? <div role="note" style={{ padding: '8px 10px', borderRadius: 10, background: 'var(--surface-sunken)', font: 'var(--type-sm)', display: 'flex', flexDirection: 'column', gap: 4 }}>
        <div><b>So với bảng giá đang dùng:</b>{' ' + d.diff.added + ' model mới · ' + d.diff.removed + ' model bị bỏ · ' + d.diff.changed.length + ' model đổi giá nhập'}</div>
        {d.diff.changed.length ? <div style={{ maxHeight: 160, overflowY: 'auto' }}>{d.diff.changed.slice(0, 200).map((c) => <div key={c.key} style={{ fontVariantNumeric: 'tabular-nums' }}>{c.model + ': ' + fmtVnd(c.oldCostVnd) + ' → ' + fmtVnd(c.newCostVnd)}</div>)}</div> : null}
      </div> : null}
      {skipped.length ? <details><summary style={{ font: 'var(--type-sm)', cursor: 'pointer' }}>{skipped.length + ' dòng của tệp bị bỏ qua'}</summary>
        <div style={{ ...note, marginTop: 6, display: 'flex', flexDirection: 'column', gap: 2 }}>{skipped.map((x, i) => <div key={i}>{'Hàng ' + x.row + ' — ' + (REASON[x.reason] || x.reason) + ': ' + x.text}</div>)}</div>
      </details> : null}
      {accs.length ? <details><summary style={{ font: 'var(--type-sm)', cursor: 'pointer' }}>{accs.length + ' hàng đi kèm đọc từ công thức cột Số lượng' + (accs.some((a) => (a.fixes || []).length) ? ' (có chỗ đã chỉnh theo chữ trong ô)' : '')}</summary>
        <div style={{ ...note, marginTop: 6, display: 'flex', flexDirection: 'column', gap: 2 }}>{accs.map((a) => <div key={a.target.key}>{accRuleText(a, accs)}</div>)}</div>
      </details> : null}

      <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <h3 style={{ margin: 0, font: 'var(--type-body)', fontWeight: 600 }}>Hệ số giá</h3>
        <div style={note}>Giá bán = làm tròn lên hàng nghìn (giá nhập × hệ số). Hệ số gần model nhất được dùng: riêng model → dòng cha gần nhất → hệ số chung. Hệ số giữ nguyên khi tải bảng giá mới.</div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <span style={{ font: 'var(--type-sm)', fontWeight: 600 }}>Hệ số chung</span>
          <FactorCell value={d.factorAll} busy={busy} label="Hệ số chung" onSave={(f) => saveFactor('ALL', f)} />
          {noFactor ? <Badge tone="warning">{noFactor + ' model chưa có hệ số — chưa ra giá bán'}</Badge> : null}
        </div>
        <div style={{ overflowX: 'auto', maxHeight: 420, overflowY: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr><th style={th}>Dòng cha</th><th style={th}>Hệ số riêng</th></tr></thead>
            <tbody>{nodes.map((n) => (
              <tr key={n.key}>
                <td style={{ ...td, paddingLeft: 6 + (n.level - 1) * 18, fontWeight: n.level === 1 ? 600 : 400 }}>{n.label.replace(/\s+/g, ' ')}</td>
                <td style={td}><FactorCell value={n.factor} busy={busy} label={'Hệ số của ' + n.label} onSave={(f) => saveFactor('N:' + n.key, f)} /></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      </section>

      <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <h3 style={{ margin: 0, font: 'var(--type-body)', fontWeight: 600 }}>Model</h3>
        <div style={{ maxWidth: 360 }}><Input size="sm" label="Tìm model (từ 2 ký tự)" autoComplete="off" value={filter} onChange={(e) => setFilter(e.target.value)} /></div>
        {term.length >= 2 ? (items.length ? <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr><th style={th}>Model</th><th style={th}>Dòng cha</th><th style={th}>kW</th><th style={th}>Xuất xứ</th><th style={{ ...th, textAlign: 'right' }}>Giá nhập</th><th style={th}>Hệ số đang dùng</th><th style={{ ...th, textAlign: 'right' }}>Giá bán</th><th style={th}>Hệ số riêng</th></tr></thead>
            <tbody>{items.map((it) => (
              <tr key={it.key}>
                <td style={{ ...td, fontWeight: 600 }}>{it.model}</td>
                <td style={{ ...td, color: 'var(--text-3)' }}>{(byKey.get(it.nodeKey) || { label: '' }).label.replace(/\s+/g, ' ').slice(0, 60)}</td>
                <td style={td}>{it.capacityKw}</td><td style={td}>{it.origin}</td>
                <td style={num}>{fmtVnd(it.costVnd)}</td>
                <td style={td}>{it.factor ? it.factor.value + ' (' + SOURCE[it.factor.source] + ')' : '—'}</td>
                <td style={num}>{it.unitPriceVnd ? fmtVnd(it.unitPriceVnd) : <span style={{ color: 'var(--warning-text)' }}>{it.priceIssue === 'NO_FACTOR' ? 'chưa đặt hệ số' : 'vượt giới hạn'}</span>}</td>
                <td style={td}><FactorCell value={it.ownFactor} busy={busy} label={'Hệ số riêng của ' + it.model} onSave={(f) => saveFactor('I:' + it.key, f)} /></td>
              </tr>
            ))}</tbody>
          </table>
        </div> : <div style={note}>Không thấy model nào khớp.</div>) : <div style={note}>{'Gõ mã để xem giá nhập, hệ số và giá bán của model (tối đa 100 dòng).'}</div>}
      </section>
    </div>
  );
}

function PriceListCard({ ui, list, onChanged }) {
  const ctl = ui.customerApi.quotes;
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState(null);
  const [show, setShow] = React.useState(list.draft ? 'draft' : 'active');
  const fileRef = React.useRef(null);
  const upload = async (file) => {
    if (!file) return;
    if (!/\.xlsx$/i.test(file.name)) { setError({ title: 'Chỉ nhận tệp Excel .xlsx', message: '' }); return; }
    setBusy(true); setError(null);
    const r = await ctl.priceUpload(list.code, file);
    setBusy(false);
    if (fileRef.current) fileRef.current.value = '';
    if (!r.ok) { setError(r.error); return; }
    ui.toast({ tone: 'success', title: 'Đã đọc tệp — bản nháp mới', message: r.data.version.itemCount + ' model. Xem lại rồi bấm Áp dụng.' });
    setShow('draft'); onChanged();
  };
  const vid = show === 'draft' && list.draft ? list.draft.id : list.active ? list.active.id : list.draft ? list.draft.id : null;
  return (
    <section className="sg-card sg-solid" style={card(ui)}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <h2 style={{ margin: 0, font: 'var(--type-h3)', flex: 1, minWidth: 0 }}>{list.name}</h2>
        <span style={note}>{list.template ? 'Loại báo giá: ' + list.template.name : 'Chưa gắn loại báo giá'}</span>
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <input ref={fileRef} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" style={{ display: 'none' }} onChange={(e) => upload(e.target.files && e.target.files[0])} />
        <Button size="sm" icon="upload" loading={busy} disabled={busy || !list.readerEnabled} onClick={() => fileRef.current && fileRef.current.click()}>Tải tệp Excel giá nhập</Button>
        {!list.readerEnabled ? <span style={note}>Bộ đọc tệp đang tắt trên máy chủ này.</span> : <span style={note}>Tệp gốc không được lưu; CRM chỉ giữ Chi tiết, kW, Nước sản xuất và giá nhập.</span>}
        {list.active && list.draft ? <div style={{ marginLeft: 'auto', display: 'flex', gap: 4 }}>
          <Button size="sm" variant={show === 'active' ? 'secondary' : 'ghost'} onClick={() => setShow('active')}>Đang dùng</Button>
          <Button size="sm" variant={show === 'draft' ? 'secondary' : 'ghost'} onClick={() => setShow('draft')}>Bản nháp</Button>
        </div> : null}
      </div>
      {error ? <ApiErrorBox error={error} /> : null}
      {vid ? <VersionView key={vid} ui={ui} list={list} versionId={vid} onChanged={onChanged} /> : <div style={note}>Chưa có bảng giá — tải tệp Excel để bắt đầu.</div>}
    </section>
  );
}

function PriceListsPage({ ui }) {
  const ctl = ui.customerApi.quotes;
  const [st, setSt] = React.useState({ status: 'loading', items: [], error: null });
  const load = React.useCallback(async () => {
    const r = await ctl.priceLists();
    setSt(r.ok ? { status: 'ready', items: r.data || [], error: null } : { status: 'error', items: [], error: r.error });
  }, []);
  React.useEffect(() => { load(); }, [load]);
  if (st.status === 'loading') return <div style={note}>Đang tải…</div>;
  if (st.status === 'error') return <ApiErrorBox error={st.error} />;
  if (!st.items.length) return <div className="sg-card sg-solid"><EmptyState icon="table" title="Chưa có bảng giá" description="Bảng giá được tạo cùng loại báo giá tương ứng." /></div>;
  return <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>{st.items.map((l) => <PriceListCard key={l.code + (l.active ? l.active.id : '') + (l.draft ? l.draft.id : '')} ui={ui} list={l} onChanged={load} />)}</div>;
}

export function PriceListsRoute({ ui, allowed }) {
  if (!allowed) return <div className="sg-card sg-solid"><EmptyState icon="lock" title="Không có quyền xem bảng giá" description="Chỉ Quản trị CRM (quyền xem giá vốn) được xem giá nhập và đặt hệ số." action={<Button onClick={() => ui.navigate('/quotes')}>Về danh sách báo giá</Button>} /></div>;
  return <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}><QuotesSubnav ui={ui} current="price-lists" /><PriceListsPage ui={ui} /></div>;
}
