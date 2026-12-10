import React from 'react';
import { Button, FileItem, FileUpload, Icon } from '../../ds/index.js';
import { ApiErrorBox } from '../customers/ApiListStatus.jsx';
import { checkPickedFile, fileSummary, headFromContacts, warningTexts } from './quoteAiFill.js';

// Khung "AI đọc tệp yêu cầu" ở đầu trang "Tạo báo giá" (Owner chốt "Theo đề xuất" 10/12/2026; chỉ bản thử).
// Phần 1: nhân viên chọn tệp Excel / Word / PDF có chữ của khách → máy chủ CRM đọc trong tiến trình cô lập (tệp gốc không được lưu)
// → tự điền Điện thoại / Email vào ô còn trống (tìm ở máy chủ, KHÔNG qua AI) → xem tệp đã đọc → Hoàn tác được. Không tự lưu.
// Khung chỉ hiện khi máy chủ báo công tắc đọc tệp đang bật và tài khoản có quyền lập báo giá.
const HEAD_LABEL = { clientName: 'Khách hàng', clientCompany: 'Công ty', projectName: 'Dự án', clientAddress: 'Địa chỉ', clientPhone: 'Điện thoại', clientEmail: 'Email' };
const ROLE_LABEL = { ordinal: 'STT', description: 'Tên hàng', specification: 'Thông số', model: 'Model', brand: 'Hãng', origin: 'Xuất xứ', unit: 'ĐVT', quantity: 'Số lượng', dimension: 'Kích thước', note: 'Ghi chú' };
const VIEW_ROWS = 100;
const fmtSize = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1).replace('.', ',') + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
const caption = { font: 'var(--type-caption)', color: 'var(--text-3)' };

function colTag(c) {
  if (c.hidden) return 'cột ẩn — không dùng';
  if (c.cls === 'money') return 'giá — chỉ xem';
  if (c.cls === 'restricted') return 'nhạy cảm — không gửi AI';
  if (c.cls === 'unknown') return 'chưa rõ cột';
  return c.role ? ROLE_LABEL[c.role] || '' : '';
}

function TableView({ b }) {
  const cols = Array.from({ length: b.columnCount }, (_, i) => i);   // số cột trong khối tính từ 0 (file-reader/types.ts)
  const info = new Map((b.columns || []).map((c) => [c.col, c]));
  const head = new Set(b.headerRows || []);
  const rows = b.rows.slice(0, VIEW_ROWS);
  return (
    <div style={{ overflow: 'auto', maxHeight: 360, border: '1px solid var(--border-subtle)', borderRadius: 8 }}>
      <table style={{ borderCollapse: 'collapse', font: 'var(--type-caption)', width: '100%' }}>
        <thead>
          <tr>
            <th style={th}>#</th>
            {cols.map((c) => {
              const ci = info.get(c);
              const title = ci ? ci.header || ci.letter || String(c + 1) : String(c + 1);
              const tag = ci ? colTag(ci) : '';
              return <th key={c} style={th}>{title}{tag && tag.toLowerCase() !== title.trim().toLowerCase() ? <div style={{ fontWeight: 400, color: ci.cls === 'allowed' ? 'var(--text-3)' : 'var(--warning-text, #b45309)' }}>{tag}</div> : null}</th>;
            })}
          </tr>
        </thead>
        <tbody>
          {rows.filter((r) => !head.has(r.n)).map((r) => {
            const byCol = new Map(r.cells.map((x) => [x.col, x]));
            return (
              <tr key={r.n} style={r.hidden ? { opacity: 0.45 } : undefined} title={r.hidden ? 'Hàng ẩn — không dùng' : undefined}>
                <td style={{ ...td, color: 'var(--text-3)' }}>{r.n}{r.hidden ? ' (ẩn)' : ''}</td>
                {cols.map((c) => { const x = byCol.get(c); return <td key={c} style={{ ...td, ...(x && x.currency ? { color: 'var(--text-3)' } : {}) }}>{x ? x.text : ''}</td>; })}
              </tr>
            );
          })}
        </tbody>
      </table>
      {b.rowCount > VIEW_ROWS ? <div style={{ ...caption, padding: 6 }}>{'… còn ' + (b.rowCount - VIEW_ROWS) + ' dòng không hiện ở đây.'}</div> : null}
    </div>
  );
}
const th = { position: 'sticky', top: 0, background: 'var(--surface-sunken)', padding: '4px 6px', textAlign: 'left', verticalAlign: 'top', borderBottom: '1px solid var(--border-subtle)', whiteSpace: 'nowrap' };
const td = { padding: '3px 6px', borderBottom: '1px solid var(--border-subtle)', verticalAlign: 'top' };

function where(b) {
  const s = b.source || {};
  if (s.sheet) return 'Trang tính "' + s.sheet + '"';
  if (s.page) return 'Trang ' + s.page;
  if (s.part && s.part !== 'body') return { header: 'Đầu trang', footer: 'Chân trang', footnote: 'Chú thích', endnote: 'Chú thích cuối', textbox: 'Hộp chữ' }[s.part] || '';
  return '';
}

function ReadFileView({ view }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {view.blocks.map((b) => (b.type === 'table' ? (
        <div key={b.id} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <div style={{ font: 'var(--type-sm)', fontWeight: 600 }}>{where(b) || 'Bảng'}{b.hidden ? <span style={{ ...caption, fontWeight: 400 }}> — trang tính ẩn, không dùng</span> : null}{b.bestEffort ? <span style={{ ...caption, fontWeight: 400 }}> — bảng dựng lại từ PDF, cần kiểm</span> : null}</div>
          <div style={b.hidden ? { opacity: 0.5 } : undefined}><TableView b={b} /></div>
        </div>
      ) : (
        <div key={b.id} style={{ font: b.type === 'heading' ? 'var(--type-sm)' : 'var(--type-caption)', fontWeight: b.type === 'heading' ? 600 : 400, whiteSpace: 'pre-wrap' }}>
          {where(b) ? <span style={caption}>{where(b) + ': '}</span> : null}{b.list ? '• ' : ''}{b.text}
        </div>
      )))}
    </div>
  );
}

export function QuoteAiFilePanel({ ui, disabled = false, onFill, onUndo, result = null }) {
  const ctl = ui.customerApi.quotes;
  const [info, setInfo] = React.useState(null);
  const [st, setSt] = React.useState({ phase: 'idle' });
  const [show, setShow] = React.useState(false);
  const alive = React.useRef(true);
  React.useEffect(() => {
    alive.current = true;
    ctl.fileStatus().then((r) => { if (alive.current) setInfo(r && r.ok && r.data ? r.data : { enabled: false, ai: false }); });
    return () => { alive.current = false; };
  }, []);
  if (!info || !info.enabled) return null;

  const pick = async (files) => {
    const file = files && files[0];
    if (!file || disabled || st.phase === 'reading') return;
    const bad = checkPickedFile(file);
    if (bad) { setSt({ phase: 'error', error: { title: 'Chưa đọc được tệp', message: bad } }); return; }
    setShow(false);
    setSt({ phase: 'reading', name: file.name, size: file.size });
    const r = await ctl.fileRead(file);
    if (!alive.current) return;
    if (!r.ok) { setSt({ phase: 'error', error: r.error }); return; }
    setSt({ phase: 'done', name: file.name, size: file.size, data: r.data });
    onFill({ head: headFromContacts(r.data.contacts) });
  };

  const d = st.phase === 'done' ? st.data : null;
  const warns = d ? warningTexts(d.file) : [];
  const filled = result && result.keys ? result.keys.map((k) => HEAD_LABEL[k] || k) : [];
  const more = d ? [d.contacts.phones.length > 1 ? 'Số khác trong tệp: ' + d.contacts.phones.slice(1).join(', ') : '', d.contacts.emails.length > 1 ? 'Email khác: ' + d.contacts.emails.slice(1).join(', ') : ''].filter(Boolean) : [];

  return (
    <section className="sg-card sg-glass-ai" style={{ padding: ui.mobile ? 14 : 20, display: 'flex', flexDirection: 'column', gap: 12 }} aria-label="AI đọc tệp yêu cầu">
      <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
        <Icon name="sparkles" size={18} color="var(--ai, #06b6d4)" />
        <h3 style={{ margin: 0, flex: 1, font: 'var(--type-h4, var(--type-body))', fontWeight: 600 }}>AI đọc tệp yêu cầu</h3>
        <span style={caption}>Bản thử</span>
      </div>
      <div style={caption}>Chọn tệp yêu cầu báo giá của khách (Excel, Word hoặc PDF có chữ). Hệ thống đọc tệp rồi điền vào các ô còn TRỐNG; ô đã gõ được giữ nguyên. Không có gì được lưu cho tới khi bạn bấm "Lưu báo giá". Tệp gốc không được lưu.</div>

      {st.phase === 'idle' || st.phase === 'error' ? (
        <>
          <FileUpload compact multiple={false} accept=".xlsx,.docx,.pdf" title="Kéo tệp của khách vào đây hoặc bấm để chọn" hint=".xlsx, .docx, .pdf có chữ · tối đa 10 MB · bản đầu chưa đọc ảnh chụp" onFiles={pick} />
          {st.phase === 'error' ? <ApiErrorBox error={st.error} /> : null}
        </>
      ) : null}

      {st.phase === 'reading' ? (
        <div role="status" style={{ display: 'flex', gap: 8, alignItems: 'center', font: 'var(--type-sm)' }}>
          <Icon name="loader-circle" size={16} /> {'Đang đọc tệp ' + st.name + '…'}
        </div>
      ) : null}

      {d ? (
        <>
          <FileItem name={st.name} size={fmtSize(st.size)} meta={fileSummary(d.file)} status="done" />
          <div role="status" style={{ font: 'var(--type-sm)', color: 'var(--text-2)' }}>
            {filled.length ? 'Đã điền ' + filled.join(', ') + ' vào ô còn trống (viền xanh) — kiểm lại trước khi lưu.' : 'Không có ô nào được điền: tệp không có số điện thoại / email, hoặc các ô đó đã có sẵn.'}
          </div>
          {more.length ? <div style={caption}>{more.join(' · ')}</div> : null}
          {warns.length ? <ul style={{ margin: 0, paddingLeft: 18, ...caption }}>{warns.map((w) => <li key={w}>{w}</li>)}</ul> : null}
          <div role="note" style={{ ...caption, padding: '6px 10px', borderRadius: 8, background: 'var(--surface-sunken)' }}>
            {info.ai ? 'Bước tiếp theo đang làm: AI điền tên khách, công ty, dự án, địa chỉ, hạng mục và các dòng hàng (Đơn giá để trống).' : 'AI chưa bật trên máy chủ này: mới tự điền điện thoại và email.'}
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Button size="sm" variant="secondary" icon={show ? 'eye-off' : 'eye'} onClick={() => setShow((x) => !x)}>{show ? 'Ẩn tệp đã đọc' : 'Xem tệp đã đọc'}</Button>
            <Button size="sm" variant="ghost" icon="undo-2" disabled={disabled || !filled.length} onClick={() => onUndo && onUndo()}>Hoàn tác</Button>
            <Button size="sm" variant="ghost" icon="file-up" disabled={disabled} onClick={() => { setShow(false); setSt({ phase: 'idle' }); }}>Đọc tệp khác</Button>
          </div>
          {show ? <ReadFileView view={d.file} /> : null}
        </>
      ) : null}
    </section>
  );
}
