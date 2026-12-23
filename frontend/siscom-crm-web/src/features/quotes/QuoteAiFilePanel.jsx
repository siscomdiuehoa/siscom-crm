import React from 'react';
import { Button, FileItem, FileUpload, Icon } from '../../ds/index.js';
import { ApiErrorBox } from '../customers/ApiListStatus.jsx';
import { aiContext, checkPickedFile, fileSummary, imageTargetSize, isImageFile, headFromContacts, issueTexts, pastedImageFile, textChoicesFromView, unknownColumnsFromView, warningTexts } from './quoteAiFill.js';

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

// Phần 2: chọn phần gửi AI theo cổng kiểm Phần C (máy chủ kiểm lại mọi lựa chọn), xem trước đúng nội dung sẽ gửi, gửi cho Agent bán hàng.
// Mặc định KHÔNG chọn đoạn chữ nào, KHÔNG chọn cột "chưa rõ" nào; phải xác nhận đây là tệp yêu cầu báo giá mới gửi được.
const box = { display: 'flex', flexDirection: 'column', gap: 6, padding: '8px 10px', borderRadius: 8, border: '1px solid var(--border-subtle)', background: 'var(--surface-sunken)' };
const check = { display: 'flex', gap: 8, alignItems: 'flex-start', font: 'var(--type-sm)', cursor: 'pointer' };
function AiSection({ ctl, ui, readId, view, texts: serverTexts, context, templateId, templates, disabled, onSuggest, onTemplate }) {
  const choices = React.useMemo(() => textChoicesFromView(view, serverTexts), [view, serverTexts]);
  const cols = React.useMemo(() => unknownColumnsFromView(view), [view]);
  const [confirm, setConfirm] = React.useState(false);
  const [texts, setTexts] = React.useState(() => new Set());
  const [extra, setExtra] = React.useState(() => new Set());
  const [pv, setPv] = React.useState({ phase: 'idle' });
  const [st, setSt] = React.useState({ phase: 'idle' });
  const alive = React.useRef(true);
  React.useEffect(() => () => { alive.current = false; }, []);
  const lastTpl = React.useRef(templateId);
  React.useEffect(() => {
    if (lastTpl.current === templateId) return;
    lastTpl.current = templateId;
    setPv({ phase: 'idle' });
    setSt((s) => (s.phase === 'done' ? { phase: 'idle', note: 'Đã đổi Loại báo giá — bấm "Gửi cho AI" để AI điền lại dòng hàng theo cột của loại mới.' } : s));
  }, [templateId]);
  const body = () => {
    const ec = {};
    for (const k of extra) { const [b, c] = k.split('|'); (ec[b] = ec[b] || []).push(Number(c)); }
    return { readId, selection: { confirmRfq: confirm, extraColumns: ec, texts: Array.from(texts) }, context };
  };
  const toggle = (set, setter, k) => { const n = new Set(set); if (n.has(k)) n.delete(k); else n.add(k); setter(n); setPv({ phase: 'idle' }); };
  const preview = async () => {
    setPv({ phase: 'loading' });
    const r = await ctl.filePreview(body());
    if (alive.current) setPv(r.ok ? { phase: 'done', data: r.data } : { phase: 'error', error: r.error });
  };
  // Câu trả lời về muộn (tới cả phút): nếu trong lúc chờ đã đổi Loại báo giá hoặc trang đã khoá (đang lưu) thì KHÔNG điền — cột riêng
  // và bảng dòng hàng đã khác lúc gửi. Đọc giá trị hiện tại qua ref vì hàm này giữ giá trị của lần vẽ lúc bấm.
  const live = React.useRef({ templateId, disabled, onSuggest }); live.current = { templateId, disabled, onSuggest };
  const send = async () => {
    if (!confirm || st.phase === 'sending' || disabled) return;
    const tpl = templateId;
    setSt({ phase: 'sending' });
    const r = await ctl.fileSuggest(body());
    if (!alive.current) return;
    if (!r.ok) { setSt({ phase: 'error', error: r.error }); return; }
    if (live.current.templateId !== tpl || live.current.disabled) {
      setSt({ phase: 'idle', note: 'Loại báo giá đã đổi hoặc báo giá đang được lưu trong lúc AI đọc — chưa điền gì. Bấm "Gửi cho AI" lại nếu cần.' });
      return;
    }
    const res = live.current.onSuggest(r.data);   // trang có thể tự chuyển Loại báo giá theo gợi ý của AI (Owner 21/12/2026)
    if (res && res.switched) lastTpl.current = res.switched.id;
    setSt({ phase: 'done', data: r.data, auto: res && res.switched ? res : null });
  };
  const p = pv.phase === 'done' ? pv.data : null;
  const s = st.phase === 'done' ? st.data : null;
  const suggested = s && s.templateId && s.templateId !== templateId ? (templates || []).find((t) => t.id === s.templateId) : null;
  const issues = s ? issueTexts(s.issues) : [];
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, paddingTop: 12, borderTop: '1px solid var(--border-subtle)' }}>
      <div style={{ font: 'var(--type-sm)', fontWeight: 600 }}>Gửi cho AI điền các ô còn lại <span style={{ ...caption, fontWeight: 400 }}>— Khách hàng, Công ty, Dự án, Địa chỉ, Hạng mục và các dòng hàng. Đơn giá luôn để trống.</span></div>
      <label style={check}><input type="checkbox" checked={confirm} disabled={disabled} onChange={(e) => setConfirm(e.target.checked)} /><span><b>Đây là tệp yêu cầu báo giá của khách</b> (không phải tài liệu nội bộ của công ty).</span></label>
      {choices.length ? (
        <div style={box}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <span style={{ font: 'var(--type-sm)', flex: 1, minWidth: 200 }}>Đoạn chữ gửi kèm — thường là tên công ty, dự án, địa chỉ. <span style={caption}>Chỉ gửi đoạn được chọn.</span></span>
            <Button size="sm" variant="ghost" disabled={disabled} onClick={() => { setTexts(new Set(choices.map((c) => c.id))); setPv({ phase: 'idle' }); }}>Chọn hết</Button>
            <Button size="sm" variant="ghost" disabled={disabled || !texts.size} onClick={() => { setTexts(new Set()); setPv({ phase: 'idle' }); }}>Bỏ chọn</Button>
          </div>
          <div style={{ maxHeight: 180, overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 4 }}>
            {choices.map((c) => (
              <label key={c.id} style={check}><input type="checkbox" checked={texts.has(c.id)} disabled={disabled} onChange={() => toggle(texts, setTexts, c.id)} /><span style={{ minWidth: 0 }}>{c.text}{c.where ? <span style={caption}>{' — ' + c.where}</span> : null}</span></label>
            ))}
          </div>
        </div>
      ) : null}
      {cols.length ? (
        <div style={box}>
          <span style={{ font: 'var(--type-sm)' }}>Cột chưa rõ nghĩa — <span style={caption}>chỉ gửi cột được chọn.</span></span>
          {cols.map((c) => { const k = c.blockId + '|' + c.col; return (
            <label key={k} style={check}><input type="checkbox" checked={extra.has(k)} disabled={disabled} onChange={() => toggle(extra, setExtra, k)} /><span>{'"' + c.header + '"'}{c.sample && c.sample.length ? <span style={caption}>{' ví dụ: ' + c.sample.join(', ')}</span> : null}{c.where ? <span style={caption}>{' — ' + c.where}</span> : null}</span></label>
          ); })}
        </div>
      ) : null}
      <div style={caption}>Không bao giờ gửi: cột giá, cột / hàng / trang tính ẩn, ô có số tiền hoặc từ như "giá vốn", "lợi nhuận", và tên tệp. Điện thoại, email được che. Tệp có chữ "nội bộ" bị giữ lại cả tệp.</div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <Button size="sm" variant="secondary" icon="eye" disabled={disabled || pv.phase === 'loading'} onClick={preview}>{pv.phase === 'loading' ? 'Đang dựng…' : 'Xem trước nội dung gửi AI'}</Button>
        <Button size="sm" variant="ai" icon="sparkles" disabled={disabled || !confirm || st.phase === 'sending'} onClick={send}>{st.phase === 'sending' ? 'AI đang đọc…' : 'Gửi cho AI'}</Button>
        {!confirm ? <span style={caption}>Đánh dấu ô xác nhận ở trên để gửi.</span> : null}
      </div>
      {pv.phase === 'error' ? <ApiErrorBox error={pv.error} /> : null}
      {p ? (
        <div style={box}>
          <div style={{ font: 'var(--type-sm)' }}>{'Sẽ gửi ' + p.counts.rows + ' hàng và ' + p.counts.texts + ' đoạn chữ, trong ' + p.messages + ' lượt hỏi AI.'}</div>
          <div style={caption}>{'Đã bỏ: ' + p.counts.droppedCells + ' ô có tiền / từ cấm, ' + p.counts.droppedTexts + ' đoạn chữ, ' + p.counts.hiddenRows + ' hàng ẩn; ' + p.counts.lockedColumns + ' cột bị khoá; ' + p.counts.skippedColumns + ' cột chưa rõ không chọn.'}{p.truncated ? ' Tệp dài: chỉ gửi phần đầu.' : ''}</div>
          <pre style={{ margin: 0, maxHeight: 240, overflow: 'auto', whiteSpace: 'pre-wrap', font: 'var(--type-caption)', fontFamily: 'var(--font-mono, monospace)' }}>{p.units.map((u) => '[' + u.no + '] ' + u.text).join('\n')}</pre>
        </div>
      ) : null}
      {st.phase === 'sending' ? <div role="status" style={{ display: 'flex', gap: 8, alignItems: 'center', font: 'var(--type-sm)' }}><Icon name="loader-circle" size={16} />AI đang đọc tệp — có thể mất tới một phút cho mỗi 25 dòng.</div> : null}
      {st.phase === 'error' ? <ApiErrorBox error={st.error} /> : null}
      {st.note ? <div role="note" style={caption}>{st.note}</div> : null}
      {s ? (
        <div role="status" style={{ ...box, background: 'transparent' }}>
          <div style={{ font: 'var(--type-sm)' }}>{'AI đã trả ' + s.lines.length + ' dòng hàng' + (s.itemName ? ' và gợi ý Hạng mục "' + s.itemName + '"' : '') + '. Chỉ chỗ còn trống được điền (viền xanh) — kiểm lại trước khi lưu.'}</div>
          {s.failedMessages ? <div style={{ ...caption, color: 'var(--warning-text, #b45309)' }}>{'Có ' + s.failedMessages + ' lượt hỏi AI không trả lời được — một số dòng có thể thiếu.'}</div> : null}
          {s.truncated ? <div style={caption}>Tệp dài: chỉ gửi phần đầu cho AI.</div> : null}
          {issues.length ? <ul style={{ margin: 0, paddingLeft: 18, ...caption }}>{issues.map((t) => <li key={t}>{t}</li>)}</ul> : null}
          {st.auto ? (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', font: 'var(--type-sm)' }}>
              <span>Đã tự chuyển Loại báo giá sang <b>{st.auto.switched.name}</b> theo nội dung tệp{st.auto.from ? ' (trước đó: ' + st.auto.from.name + ')' : ''}. Dòng nào có trong bảng giá của loại này sẽ được CRM tự điền model và đơn giá.</span>
              {st.auto.from ? <Button size="sm" variant="ghost" disabled={disabled} onClick={() => onTemplate(st.auto.from.id)}>Quay lại loại cũ</Button> : null}
            </div>
          ) : null}
          {suggested ? (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', font: 'var(--type-sm)' }}>
              <span>AI gợi ý Loại báo giá: <b>{suggested.name}</b>.</span>
              <Button size="sm" variant="secondary" disabled={disabled} onClick={() => onTemplate(suggested.id)}>Đổi sang loại này</Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

// AI đọc ẢNH yêu cầu báo giá (Owner chốt 22/12/2026). Khác tệp có chữ: máy chủ không đọc được ảnh nên KHÔNG che được điện thoại,
// email, số tiền trước khi gửi, và không đối chiếu được câu trả lời với nguồn. Vì vậy: cảnh báo rõ, bắt buộc đánh dấu xác nhận,
// và nhắc kiểm lại từng dòng. Ảnh được thu nhỏ + nén JPEG ngay tại trình duyệt (cũng bỏ thông tin vị trí chụp trong tệp gốc).
async function shrinkImage(file) {
  const bmp = await createImageBitmap(file);
  try {
    const size = imageTargetSize(bmp.width, bmp.height);
    if (!size) throw new Error('size');
    const cv = document.createElement('canvas');
    cv.width = size.width; cv.height = size.height;
    const g = cv.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, size.width, size.height);   // nền trắng cho ảnh PNG trong suốt
    g.drawImage(bmp, 0, 0, size.width, size.height);
    const blob = await new Promise((res) => cv.toBlob(res, 'image/jpeg', 0.85));
    if (!blob) throw new Error('blob');
    return { blob, ...size };
  } finally { if (bmp.close) bmp.close(); }
}
function ImageSection({ ctl, file, context, templateId, templates, disabled, onSuggest, onTemplate }) {
  const [confirm, setConfirm] = React.useState(false);
  const [st, setSt] = React.useState({ phase: 'idle' });
  const url = React.useMemo(() => URL.createObjectURL(file), [file]);
  const alive = React.useRef(true);
  React.useEffect(() => () => { alive.current = false; URL.revokeObjectURL(url); }, [url]);
  const live = React.useRef({ templateId, disabled, onSuggest }); live.current = { templateId, disabled, onSuggest };
  const send = async () => {
    if (!confirm || st.phase === 'sending' || disabled) return;
    const tpl = templateId;
    setSt({ phase: 'sending' });
    let small;
    try { small = await shrinkImage(file); } catch { if (alive.current) setSt({ phase: 'error', error: { title: 'Chưa đọc được ảnh', message: 'Trình duyệt không mở được ảnh này. Hãy thử ảnh JPG hoặc PNG khác.' } }); return; }
    const r = await ctl.fileImageSuggest(small.blob, context);
    if (!alive.current) return;
    if (!r.ok) { setSt({ phase: 'error', error: r.error }); return; }
    if (live.current.templateId !== tpl || live.current.disabled) { setSt({ phase: 'idle', note: 'Loại báo giá đã đổi hoặc báo giá đang được lưu trong lúc AI đọc — chưa điền gì. Bấm "Gửi ảnh cho AI" lại nếu cần.' }); return; }
    const res = live.current.onSuggest(r.data);
    setSt({ phase: 'done', data: r.data, auto: res && res.switched ? res : null });
  };
  const s = st.phase === 'done' ? st.data : null;
  const issues = s ? issueTexts(s.issues, { image: true }) : [];
  const suggested = s && !st.auto && s.templateId && s.templateId !== templateId ? (templates || []).find((t) => t.id === s.templateId) : null;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-start' }}>
        <img src={url} alt="Ảnh yêu cầu báo giá đã chọn" style={{ maxWidth: 260, maxHeight: 200, borderRadius: 8, border: '1px solid var(--border-subtle)', objectFit: 'contain', background: 'var(--surface-sunken)' }} />
        <div role="note" style={{ ...box, flex: 1, minWidth: 240, borderColor: 'var(--warning-text, #b45309)' }}>
          <div style={{ font: 'var(--type-sm)', fontWeight: 600 }}>Ảnh sẽ được gửi NGUYÊN VẸN cho AI</div>
          <div style={caption}>Khác với tệp Excel / Word / PDF, hệ thống không đọc được chữ trong ảnh nên KHÔNG che được số điện thoại, email và KHÔNG bỏ được số tiền trước khi gửi. Mọi thứ nhìn thấy trong ảnh đều tới nhà cung cấp AI. Đừng gửi ảnh có giá vốn, giá nhập, tài liệu nội bộ hoặc giấy tờ cá nhân. Ảnh không được lưu trên CRM.</div>
        </div>
      </div>
      <label style={check}><input type="checkbox" checked={confirm} disabled={disabled || st.phase === 'sending'} onChange={(e) => setConfirm(e.target.checked)} /><span><b>Đây là ảnh yêu cầu báo giá của khách, tôi đã xem ảnh và đồng ý gửi cho AI</b></span></label>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <Button size="sm" variant="ai" icon="sparkles" disabled={disabled || !confirm || st.phase === 'sending'} onClick={send}>{st.phase === 'sending' ? 'AI đang đọc ảnh…' : 'Gửi ảnh cho AI'}</Button>
        {!confirm ? <span style={caption}>Đánh dấu ô xác nhận ở trên để gửi.</span> : null}
      </div>
      {st.phase === 'sending' ? <div role="status" style={{ display: 'flex', gap: 8, alignItems: 'center', font: 'var(--type-sm)' }}><Icon name="loader-circle" size={16} />AI đang đọc ảnh — có thể mất tới một phút.</div> : null}
      {st.phase === 'error' ? <ApiErrorBox error={st.error} /> : null}
      {st.note ? <div role="note" style={caption}>{st.note}</div> : null}
      {s ? (
        <div role="status" style={{ ...box, background: 'transparent' }}>
          <div style={{ font: 'var(--type-sm)' }}>{'AI đã đọc từ ảnh ' + s.lines.length + ' dòng hàng' + (s.itemName ? ' và gợi ý Hạng mục "' + s.itemName + '"' : '') + '. Chỉ chỗ còn trống được điền (viền xanh).'}</div>
          <div style={{ font: 'var(--type-sm)', color: 'var(--warning-text, #b45309)' }}>Đọc từ ảnh có thể sai chữ, sai số: hãy so từng dòng (tên hàng, model, kích thước, số lượng) với ảnh gốc trước khi lưu. Đơn giá luôn để trống.</div>
          {issues.length ? <ul style={{ margin: 0, paddingLeft: 18, ...caption }}>{issues.map((t) => <li key={t}>{t}</li>)}</ul> : null}
          {st.auto ? <div style={{ font: 'var(--type-sm)' }}>Đã tự chuyển Loại báo giá sang <b>{st.auto.switched.name}</b> theo nội dung ảnh.</div> : null}
          {suggested ? (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', font: 'var(--type-sm)' }}>
              <span>AI gợi ý Loại báo giá: <b>{suggested.name}</b>.</span>
              <Button size="sm" variant="secondary" disabled={disabled} onClick={() => onTemplate(suggested.id)}>Đổi sang loại này</Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function QuoteAiFilePanel({ ui, disabled = false, onFill, onUndo, result = null, templates = [], templateId = '', columns = [], onSuggest, onAuto = null, onTemplate }) {
  const ctl = ui.customerApi.quotes;
  const [info, setInfo] = React.useState(null);
  const [auto, setAuto] = React.useState(null);   // lượt tự điền không cần AI: { phase: 'run' } | { phase: 'done', hit, plain, switched, blocked }
  const [st, setSt] = React.useState({ phase: 'idle' });
  const [show, setShow] = React.useState(false);
  const alive = React.useRef(true);
  React.useEffect(() => {
    alive.current = true;
    ctl.fileStatus().then((r) => { if (alive.current) setInfo(r && r.ok && r.data ? r.data : { enabled: false, ai: false, image: false }); });
    return () => { alive.current = false; };
  }, []);
  // Dán ảnh (Owner 23/12/2026): Ctrl+V ở bất kỳ đâu trên trang khi khung đang chờ tệp và bộ nhớ tạm có ẢNH => nhận như ảnh vừa chọn.
  // Dán chữ không bị đụng tới. Chỉ nghe khi máy chủ bật AI đọc ảnh. pickRef: luôn gọi bản pick mới nhất.
  const pickRef = React.useRef(null);
  const waiting = st.phase === 'idle' || st.phase === 'error';
  const canPaste = !!(info && info.enabled && info.image) && waiting && !disabled;
  React.useEffect(() => {
    if (!canPaste || typeof document === 'undefined') return undefined;
    const onPaste = (e) => {
      const file = pastedImageFile(e.clipboardData);
      if (!file) return;
      e.preventDefault();
      if (pickRef.current) pickRef.current([file]);
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, [canPaste]);
  if (!info || !info.enabled) { pickRef.current = null; return null; }

  const pick = async (files) => {
    const file = files && files[0];
    if (!file || disabled || st.phase === 'reading') return;
    const bad = checkPickedFile(file, { image: !!info.image });
    if (bad) { setSt({ phase: 'error', error: { title: 'Chưa đọc được tệp', message: bad } }); return; }
    setShow(false); setAuto(null);
    if (isImageFile(file)) { setSt({ phase: 'image', name: file.name, size: file.size, file }); return; }
    setSt({ phase: 'reading', name: file.name, size: file.size });
    const r = await ctl.fileRead(file);
    if (!alive.current) return;
    if (!r.ok) { setSt({ phase: 'error', error: r.error }); return; }
    setSt({ phase: 'done', name: file.name, size: file.size, data: r.data });
    onFill({ head: headFromContacts(r.data.contacts) });
    if (!onAuto) return;
    setAuto({ phase: 'run' });
    const a = await onAuto(r.data.file);
    if (alive.current) setAuto(a ? { phase: 'done', ...a } : null);
  };

  pickRef.current = pick;

  const d = st.phase === 'done' ? st.data : null;
  const warns = d ? warningTexts(d.file) : [];
  const filled = (result && result.keys ? result.keys.map((k) => HEAD_LABEL[k] || k) : []).concat(result && result.item ? ['Hạng mục'] : []);
  const lineCount = result && result.lineCount ? result.lineCount : 0;
  const anyFilled = filled.length > 0 || lineCount > 0;
  // "Đọc tệp khác" (lỗi 4, Owner chốt 11/12/2026): còn phần điền từ tệp trước thì hỏi gỡ hay giữ — không gỡ thì tệp mới chỉ điền chỗ
  // còn trống và Hạng mục / ô / dòng hàng của tệp trước vẫn còn. Đóng hộp = giữ lại.
  const another = () => {
    const reset = () => { setShow(false); setAuto(null); setSt({ phase: 'idle' }); };
    if (!anyFilled || !onUndo) { reset(); return; }
    ui.confirm({ title: 'Đọc tệp khác?', description: 'Gỡ phần đã điền từ tệp trước (viền xanh) để tệp mới điền vào? Ô bạn đã sửa tay được giữ; các dòng hàng điền từ tệp trước bị bỏ, kể cả khi bạn đã sửa trong dòng đó. Chọn "Giữ lại" nếu tệp mới chỉ bổ sung cho tệp trước — khi đó tệp mới chỉ điền vào chỗ còn trống.',
      icon: 'file-up', confirmLabel: 'Gỡ phần cũ', cancelLabel: 'Giữ lại', onConfirm: () => { onUndo(true); reset(); }, onCancel: reset });
  };
  const more = d ? [d.contacts.phones.length > 1 ? 'Số khác trong tệp: ' + d.contacts.phones.slice(1).join(', ') : '', d.contacts.emails.length > 1 ? 'Email khác: ' + d.contacts.emails.slice(1).join(', ') : ''].filter(Boolean) : [];

  return (
    <section className="sg-card sg-glass-ai" style={{ padding: ui.mobile ? 14 : 20, display: 'flex', flexDirection: 'column', gap: 12 }} aria-label="AI đọc tệp yêu cầu">
      <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
        <Icon name="sparkles" size={18} color="var(--ai, #06b6d4)" />
        <h3 style={{ margin: 0, flex: 1, font: 'var(--type-h4, var(--type-body))', fontWeight: 600 }}>AI đọc tệp yêu cầu</h3>
        <span style={caption}>Bản thử</span>
      </div>
      <div style={caption}>Chọn tệp yêu cầu báo giá của khách (Excel, Word hoặc PDF có chữ{info.image ? ', hoặc ảnh chụp' : ''}). Hệ thống đọc tệp rồi điền vào các ô còn TRỐNG; ô đã gõ được giữ nguyên. Không có gì được lưu cho tới khi bạn bấm "Lưu báo giá". Tệp gốc không được lưu.</div>

      {st.phase === 'idle' || st.phase === 'error' ? (
        <>
          <FileUpload compact multiple={false} accept={info.image ? '.xlsx,.xls,.docx,.pdf,.jpg,.jpeg,.png,.webp' : '.xlsx,.xls,.docx,.pdf'} title={info.image ? 'Kéo tệp vào đây, bấm để chọn, hoặc dán ảnh bằng Ctrl+V' : 'Kéo tệp của khách vào đây hoặc bấm để chọn'} hint={'.xlsx, .xls, .docx, .pdf có chữ · tối đa 10 MB' + (info.image ? ' · ảnh chụp JPG / PNG / WEBP (AI đọc) · sao chép ảnh ở Zalo rồi bấm Ctrl+V ngay trên trang này' : ' · chưa đọc ảnh chụp')} onFiles={pick} />
          {st.phase === 'error' ? <ApiErrorBox error={st.error} /> : null}
        </>
      ) : null}

      {st.phase === 'reading' ? (
        <div role="status" style={{ display: 'flex', gap: 8, alignItems: 'center', font: 'var(--type-sm)' }}>
          <Icon name="loader-circle" size={16} /> {'Đang đọc tệp ' + st.name + '…'}
        </div>
      ) : null}

      {st.phase === 'image' ? (
        <>
          <FileItem name={st.name} size={fmtSize(st.size)} meta="Ảnh chụp — chỉ AI đọc được" status="done" />
          {lineCount || filled.length ? <div role="status" style={{ font: 'var(--type-sm)', color: 'var(--text-2)' }}>{'Đã điền từ ảnh: ' + filled.concat(lineCount ? [lineCount + ' dòng hàng'] : []).join(', ') + ' vào chỗ còn trống (viền xanh).'}</div> : null}
          <ImageSection key={st.name + '|' + st.size} ctl={ctl} file={st.file} context={aiContext(templates, templateId, columns)} templateId={templateId} templates={templates} disabled={disabled} onSuggest={onSuggest} onTemplate={onTemplate} />
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Button size="sm" variant="ghost" icon="undo-2" disabled={disabled || !anyFilled} onClick={() => onUndo && onUndo()}>Hoàn tác</Button>
            <Button size="sm" variant="ghost" icon="file-up" disabled={disabled} onClick={another}>Đọc tệp khác</Button>
          </div>
        </>
      ) : null}

      {d ? (
        <>
          <FileItem name={st.name} size={fmtSize(st.size)} meta={fileSummary(d.file)} status="done" />
          <div role="status" style={{ font: 'var(--type-sm)', color: 'var(--text-2)' }}>
            {anyFilled ? 'Đã điền từ tệp: ' + filled.concat(lineCount ? [lineCount + ' dòng hàng'] : []).join(', ') + ' vào chỗ còn trống (viền xanh) — kiểm lại trước khi lưu.' : 'Chưa có ô nào được điền: tệp không có số điện thoại / email, hoặc các ô đó đã có sẵn.'}
          </div>
          {auto && auto.phase === 'run' ? <div role="status" style={{ display: 'flex', gap: 8, alignItems: 'center', font: 'var(--type-sm)' }}><Icon name="loader-circle" size={16} />Đang dò mã model của tệp trong các bảng giá (không dùng AI)…</div> : null}
          {auto && auto.phase === 'done' && auto.hit ? <div role="status" style={{ font: 'var(--type-sm)', padding: '6px 10px', borderRadius: 8, background: 'var(--surface-sunken)' }}>
            {'Đã tự điền KHÔNG cần AI: ' + auto.hit + ' dòng có mã model khớp bảng giá' + (auto.plain ? ', ' + auto.plain + ' dòng khác giữ nguyên chữ của tệp' : '') + '.' + (auto.switched ? ' Loại báo giá đã chuyển sang ' + auto.switched + '.' : '')
              + (info.ai ? ' Chỉ cần "Gửi cho AI" khi còn thiếu dòng hoặc muốn AI điền Khách hàng, Dự án, Hạng mục — khi đó AI đọc lại cả tệp và thay các dòng này.' : '')}</div> : null}
          {auto && auto.phase === 'done' && auto.blocked ? <div role="note" style={caption}>{'Tệp có mã model thuộc loại "' + auto.blocked + '" nhưng bảng đang có dòng gõ tay nên chưa tự điền. Đổi Loại báo giá sang loại đó rồi đọc lại tệp.'}</div> : null}
          {auto && auto.phase === 'done' && !auto.hit && !auto.blocked && info.ai ? <div role="note" style={caption}>Không thấy mã model nào của tệp khớp bảng giá — dùng "Gửi cho AI" bên dưới.</div> : null}
          {more.length ? <div style={caption}>{more.join(' · ')}</div> : null}
          {warns.length ? <ul style={{ margin: 0, paddingLeft: 18, ...caption }}>{warns.map((w) => <li key={w}>{w}</li>)}</ul> : null}
          {!info.ai ? <div role="note" style={{ ...caption, padding: '6px 10px', borderRadius: 8, background: 'var(--surface-sunken)' }}>AI chưa bật trên máy chủ này: mới tự điền điện thoại và email.</div> : null}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Button size="sm" variant="secondary" icon={show ? 'eye-off' : 'eye'} onClick={() => setShow((x) => !x)}>{show ? 'Ẩn tệp đã đọc' : 'Xem tệp đã đọc'}</Button>
            <Button size="sm" variant="ghost" icon="undo-2" disabled={disabled || !anyFilled} onClick={() => onUndo && onUndo()}>Hoàn tác</Button>
            <Button size="sm" variant="ghost" icon="file-up" disabled={disabled} onClick={another}>Đọc tệp khác</Button>
          </div>
          {show ? <ReadFileView view={d.file} /> : null}
          {info.ai ? <AiSection key={d.readId} ctl={ctl} ui={ui} readId={d.readId} view={d.file} texts={d.texts} context={aiContext(templates, templateId, columns)} templateId={templateId} templates={templates} disabled={disabled} onSuggest={onSuggest} onTemplate={onTemplate} /> : null}
        </>
      ) : null}
    </section>
  );
}
