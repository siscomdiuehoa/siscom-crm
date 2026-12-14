import React from 'react';
import { Button } from '../../ds/index.js';
import { EXPORT_FORMATS } from './quotesModel.js';

// Q9 / Q10 (docs/QUOTES_DESIGN.md mục 35): hai nút "Xuất PDF" / "Xuất Excel" của MỘT phiên bản ĐÃ LƯU. Máy chủ dựng tệp (không giá vốn), kiểm quyền
// quote.export, ghi nhật ký và đặt tên tệp; ở đây chỉ nhận tệp rồi lưu xuống máy. Không có quyền tải => không hiện nút. Đang tải thì khoá cả hai nút.
export function QuoteExportButtons({ ui, ctl, q, no, unsavedNote = false }) {
  const [busy, setBusy] = React.useState(null);
  if (!q || !q.can || !q.can.export || !ctl || typeof ctl.exportFile !== 'function') return null;
  const run = async (format) => {
    if (busy) return;
    setBusy(format);
    try {
      const r = await ctl.exportFile(q, no, format);
      if (!r.ok) { ui.toast({ tone: 'error', title: r.error.title || 'Không tải được tệp', message: r.error.message || '' }); return; }
      const url = URL.createObjectURL(r.blob);
      const a = document.createElement('a'); a.href = url; a.download = r.fileName; document.body.appendChild(a); a.click(); document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      ui.toast({ tone: 'success', title: 'Đã tải ' + (format === 'pdf' ? 'PDF' : 'Excel'), message: r.fileName });
    } finally { setBusy(null); }
  };
  return (
    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
      {EXPORT_FORMATS.map((f) => (
        <Button key={f.format} size="sm" variant="secondary" icon={f.icon} loading={busy === f.format} disabled={!!busy && busy !== f.format} onClick={() => run(f.format)}>{f.label}</Button>
      ))}
      {unsavedNote ? <span style={{ font: 'var(--type-caption)', color: 'var(--text-3)' }}>Tệp lấy theo bản đã lưu — có sửa thì bấm "Lưu nháp" trước khi xuất.</span> : null}
    </div>
  );
}
