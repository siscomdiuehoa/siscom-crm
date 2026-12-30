import React from 'react';
import { Button, Input } from '../../ds/index.js';
import { AmountInput } from '../opportunities/AmountInput.jsx';
import { MAX_INSTALLMENTS, emptyInstallment, installmentsSum, money } from './contractsModel.js';

// Hợp đồng đợt 1: hai khối dùng chung cho tạo từ báo giá, tạo tay và sửa — thông tin hợp đồng + các đợt thanh toán.
export const formGrid = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 };
// Bỏ lỗi của một ô vừa sửa; sửa đợt thì bỏ mọi lỗi về đợt (tổng các đợt phụ thuộc mọi dòng).
export const dropError = (errs, key) => { const n = {}; for (const k of Object.keys(errs)) if (k !== key && !(key === 'installments' && k.startsWith('installments'))) n[k] = errs[k]; return n; };

export function BaseFields({ f, errs, set, busy, linkRequired }) {
  return (
    <>
      <div style={formGrid}>
        <Input label="Số hợp đồng" required placeholder="Theo cách đánh số của công ty" maxLength={100} value={f.contractNo} onChange={set('contractNo')} error={errs.contractNo} disabled={busy} />
        <Input label="Ngày ký" required type="date" value={f.signedOn} onChange={set('signedOn')} error={errs.signedOn} disabled={busy} />
      </div>
      <Input label="Tên hợp đồng" required maxLength={200} value={f.name} onChange={set('name')} error={errs.name} disabled={busy} />
      <Input label={'Đường dẫn tệp hợp đồng đã ký (https)' + (linkRequired ? '' : ' — tuỳ chọn')} required={!!linkRequired} placeholder="https://drive.google.com/…" maxLength={1000} value={f.signedUrl} onChange={set('signedUrl')} error={errs.signedUrl} disabled={busy} />
      <Input label="Ghi chú (tuỳ chọn)" multiline rows={2} maxLength={2000} value={f.note} onChange={set('note')} error={errs.note} disabled={busy} />
    </>
  );
}

// total = giá trị hợp đồng sau VAT (chuỗi số) hoặc null khi chưa biết (tạo tay chưa nhập giá trị).
export function InstallmentsEditor({ ui, items, errs, total, busy, onChange, extra }) {
  const setInst = (i, k) => (v) => { const val = v && v.target ? v.target.value : v; onChange(items.map((r, j) => (j === i ? { ...r, [k]: val } : r))); };
  const sum = installmentsSum(items); const diff = total === null ? null : BigInt(total) - BigInt(sum);
  return (
    <>
      {items.map((r, i) => (
        <div key={i} role="group" aria-label={'Đợt ' + (i + 1)} style={{ display: 'grid', gridTemplateColumns: ui.mobile ? '1fr' : 'minmax(160px, 2fr) minmax(140px, 1fr) minmax(140px, 1fr) auto', gap: 10, alignItems: 'end' }}>
          <Input label={'Đợt ' + (i + 1) + ' — nội dung'} required maxLength={120} value={r.name} onChange={setInst(i, 'name')} error={errs['installments.' + i + '.name']} disabled={busy} />
          <AmountInput label="Số tiền (VNĐ)" required suffix="đ" value={r.amountVnd} onChange={setInst(i, 'amountVnd')} error={errs['installments.' + i + '.amountVnd']} disabled={busy} />
          <Input label="Hạn (tuỳ chọn)" type="date" value={r.dueDate} onChange={setInst(i, 'dueDate')} error={errs['installments.' + i + '.dueDate']} disabled={busy} />
          <Button variant="ghost" icon="trash-2" aria-label={'Bỏ đợt ' + (i + 1)} disabled={busy || items.length <= 1} onClick={() => onChange(items.filter((_, j) => j !== i))}>Bỏ</Button>
        </div>
      ))}
      <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        <Button size="sm" variant="secondary" icon="plus" disabled={busy || items.length >= MAX_INSTALLMENTS} onClick={() => onChange(items.concat([emptyInstallment()]))}>Thêm đợt</Button>
        {extra || null}
        {diff === null ? null : (
          <span role="status" style={{ font: 'var(--type-sm)', fontVariantNumeric: 'tabular-nums', color: diff === 0n ? 'var(--success-text)' : 'var(--warning-text)' }}>
            {'Tổng các đợt: ' + money(sum) + ' đ' + (diff === 0n ? ' — khớp giá trị hợp đồng' : diff > 0n ? ' — còn thiếu ' + money(String(diff)) + ' đ' : ' — vượt ' + money(String(-diff)) + ' đ')}
          </span>
        )}
      </div>
      {errs.installments ? <div role="alert" style={{ font: 'var(--type-sm)', color: 'var(--error-text)' }}>{errs.installments}</div> : null}
    </>
  );
}
