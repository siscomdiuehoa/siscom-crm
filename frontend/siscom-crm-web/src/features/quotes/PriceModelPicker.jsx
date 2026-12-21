import React from 'react';
import { Input } from '../../ds/index.js';
import { fmtVnd } from './quotesModel.js';
import { itemUnitPrice } from './priceListModel.js';

// Bảng giá (docs/PRICE_LIST_DESIGN.md mục 4): ô "Thêm model" của màn hình soạn báo giá. Gõ từ 2 ký tự => tối đa 20 gợi ý từ bảng giá đang dùng
// (mã, dòng cha gần nhất, kW, GIÁ BÁN = giá nhập × hệ số lợi nhuận của báo giá — Owner 14/12/2026). Chọn => onPick(item); màn hình soạn tự chèn dòng cha và đưa con trỏ vào ô SL.
const MIN = 2;
const box = { display: 'flex', flexDirection: 'column', gap: 6, padding: '10px 12px', borderRadius: 10, background: 'var(--surface-sunken)' };
const list = { listStyle: 'none', margin: 0, padding: 0, maxHeight: 320, overflowY: 'auto', border: '1px solid var(--border-subtle)', borderRadius: 8, background: 'var(--surface-1, var(--surface))' };
const opt = (active) => ({ display: 'flex', gap: 10, alignItems: 'baseline', width: '100%', textAlign: 'left', padding: '6px 10px', border: 0, cursor: 'pointer', background: active ? 'var(--surface-sunken)' : 'transparent', color: 'inherit', font: 'var(--type-sm)' });
const parentOf = (it) => { const p = it.path || []; return p.length ? p[p.length - 1].label.replace(/\s+/g, ' ') : ''; };

// Giá hiện trong danh sách gợi ý: nhiều mức => mức thiếu giá thì trống.
export const suggestPrice = (it, profitFactor, filterFactor, tier) => { const p = itemUnitPrice(it, profitFactor, filterFactor, tier); return p || (it.tierPrices ? '' : it.unitPriceVnd ? fmtVnd(it.unitPriceVnd) : ''); };
const codeOf = (it) => (it.derivedFrom && it.faceSize ? String(it.model).replace(it.derivedFrom, it.faceSize) : it.model);

// Danh sách gợi ý model — dùng chung cho ô "Thêm model" và ô Nội dung của bảng (Owner 21/12/2026). Gợi ý gần đúng (fuzzy) có dòng nhắc kiểm lại.
// Bấm chuột không làm ô đang gõ mất con trỏ (onMouseDown chặn) để chọn xong vẫn đi tiếp được bằng bàn phím.
export function ModelSuggestList({ items, active, term, disabled, priceOf, onHover, onPick, style }) {
  return (
    <div style={style}>
      {items[0] && items[0].fuzzy ? <div style={{ font: 'var(--type-caption)', color: 'var(--warning-text, var(--text-2))', padding: style ? '4px 8px' : 0 }}>Không thấy đúng "{term}" — gợi ý gần đúng, kiểm lại trước khi chọn:</div> : null}
      <ul role="listbox" aria-label="Gợi ý model" style={list}>
        {items.map((it, i) => (
          <li key={it.key} role="option" aria-selected={i === active}>
            <button type="button" tabIndex={-1} style={opt(i === active)} onMouseDown={(e) => e.preventDefault()} onMouseEnter={() => onHover(i)} onClick={() => onPick(it)} disabled={disabled}>
              <b style={{ minWidth: 120 }}>{codeOf(it)}</b>
              <span style={{ flex: 1, minWidth: 0, color: 'var(--text-3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{parentOf(it)}</span>
              <span style={{ whiteSpace: 'nowrap', color: 'var(--text-3)' }}>{it.faceSize ? it.faceSize + (it.derivedFrom ? ' (tính từ ' + it.derivedFrom + ')' : '') : it.capacityKw ? it.capacityKw + ' kW' : ''}</span>
              <span style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums', minWidth: 110, textAlign: 'right' }}>{priceOf(it)}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function PriceModelPicker({ ui, templateId, disabled, onPick, priceListName, profitFactor, filterFactor, sized, tier }) {
  const ctl = ui.customerApi.quotes;
  const [q, setQ] = React.useState('');
  const [st, setSt] = React.useState({ items: [], loading: false, error: null, term: '' });
  const [active, setActive] = React.useState(0);
  const seq = React.useRef(0);
  React.useEffect(() => {
    const term = q.trim();
    if (term.length < MIN) { setSt({ items: [], loading: false, error: null, term: '' }); return undefined; }
    const my = ++seq.current;
    setSt((x) => ({ ...x, loading: true }));
    const t = setTimeout(async () => {
      const r = await ctl.priceSearch(templateId, term);
      if (my !== seq.current) return;
      setActive(0);
      setSt(r.ok ? { items: r.data.items || [], loading: false, error: null, term } : { items: [], loading: false, error: r.error, term });
    }, 250);
    return () => clearTimeout(t);
  }, [q, templateId]);
  const pick = (it) => { if (!it || disabled) return; onPick(it); setQ(''); };
  const onKey = (e) => {
    if (!st.items.length) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, st.items.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    else if (e.key === 'Enter') { e.preventDefault(); pick(st.items[active]); }
    else if (e.key === 'Escape') setQ('');
  };
  // Owner 14/12/2026: giá gợi ý = giá nhập × hệ số lợi nhuận đang nhập trên báo giá (không còn hệ số Quản trị).
  // Cửa gió (mục 8): giá lưới = giá mua × hệ số lưới (itemUnitPrice); cửa dài ngoài bảng: máy chủ đã tính sẵn giá mua theo KT đã gõ.
  const priceOf = (it) => suggestPrice(it, profitFactor, filterFactor, tier);
  const term = q.trim();
  return (
    <div style={box} aria-label="Thêm model từ bảng giá">
      <div style={{ maxWidth: 420 }} onKeyDown={onKey}>
        <Input label={'Thêm model' + (priceListName ? ' — ' + priceListName : '')} size="sm" autoComplete="off" maxLength={100} placeholder={sized ? 'Gõ mã hoặc tên + KT mặt, ví dụ khung viền 15mm 5600x150' : 'Gõ mã hoặc tên gần đúng, ví dụ RXMQ5, ong d75'} value={q} onChange={(e) => setQ(e.target.value)} disabled={disabled} />
      </div>
      {term.length >= MIN ? (
        st.error ? <div role="alert" style={{ font: 'var(--type-caption)', color: 'var(--error-text)' }}>{st.error.title + (st.error.message ? ' — ' + st.error.message : '')}</div>
          : st.loading && !st.items.length ? <div style={{ font: 'var(--type-caption)', color: 'var(--text-3)' }}>Đang tìm…</div>
          : !st.items.length ? <div style={{ font: 'var(--type-caption)', color: 'var(--text-3)' }}>Không thấy model nào khớp.</div>
          : <ModelSuggestList items={st.items} active={active} term={st.term} disabled={disabled} priceOf={priceOf} onHover={setActive} onPick={pick} />
      ) : <div style={{ font: 'var(--type-caption)', color: 'var(--text-3)' }}>{sized ? 'Gõ mã hoặc tên cửa kèm KT mặt (ví dụ 3000x150) rồi chọn: cửa dài ngoài bảng tính từ cửa dài 1000 cùng loại (từ 3800 mm nhân thêm hao hụt 1,07). Sửa KT mặt ngay trong bảng thì CRM tra lại giá; máy chủ tính lại khi lưu.' : 'Chọn model, hoặc gõ mã model ngay trong ô Nội dung của bảng rồi bấm Enter => CRM tự thêm dòng cha, kW, xuất xứ, đơn giá, VAT và đưa con trỏ vào ô số lượng. Đơn giá và VAT theo bảng giá, máy chủ tính lại khi lưu.'}</div>}
    </div>
  );
}
