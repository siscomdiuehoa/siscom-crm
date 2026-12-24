// AI đọc tệp trong trang "Tạo báo giá" (Owner chốt "Theo đề xuất" 10/12/2026). Phần thuần: không React / DOM.
// Quy tắc Owner duyệt: chỉ điền ô đang TRỐNG (ô đã gõ thì giữ); dòng hàng thêm vào thay các hàng trống, nằm trên khối hàng ghim;
// AI không bao giờ điền Đơn giá hay Giá vốn (giá trong tệp chỉ để xem); không tự lưu — nhân viên kiểm rồi bấm "Lưu báo giá".
import { emptyLine, MAX_LINES } from './quotesModel.js';
import { isBlankLine, padLines } from './quoteSheet.js';

// Ô đầu trang AI / máy chủ được phép điền, kèm độ dài tối đa của ô (khớp maxLength của biểu mẫu).
const HEAD_MAX = { clientName: 200, clientCompany: 200, projectName: 200, clientAddress: 500, clientPhone: 30, clientEmail: 254 };
export const AI_HEAD_KEYS = Object.keys(HEAD_MAX);

const str = (v, max) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim().slice(0, max) : '');

// Điện thoại / email do máy chủ CRM tự tìm trong tệp (không qua AI): lấy cái đầu tiên.
export function headFromContacts(c) {
  const o = {};
  if (c && Array.isArray(c.phones) && c.phones[0]) o.clientPhone = c.phones[0];
  if (c && Array.isArray(c.emails) && c.emails[0]) o.clientEmail = c.emails[0];
  return o;
}

function toLine(x) {
  if (!x || typeof x !== 'object') return null;
  const description = str(x.description, 2000);
  if (!description) return null;
  const kind = x.kind === 'SECTION' ? 'SECTION' : 'ITEM';
  const l = { ...emptyLine(kind), description, ai: true };
  if (kind === 'SECTION') return l;
  l.unit = str(x.unit, 20);
  l.quantity = str(x.quantity, 20);
  l.note = str(x.note, 500);
  const extra = {};
  if (x.extra && typeof x.extra === 'object') for (const [k, v] of Object.entries(x.extra)) { const s = str(v, 200); if (s) extra[k] = s; }
  l.extra = extra;
  return l;   // unitPriceVnd / costPriceVnd giữ rỗng của emptyLine: không nhận giá từ AI
}

// fill = { head?: { khoá ô: giá trị }, lines?: [{ kind, description, unit, quantity, note, extra }] }.
// Trả { form (bản mới, không sửa bản gốc), keys (ô đầu trang đã điền), lineCount (số dòng đã thêm) }.
export function applyAiFill(form, fill) {
  const n = { ...form };
  const keys = [];
  const head = (fill && fill.head) || {};
  for (const k of AI_HEAD_KEYS) {
    const val = str(head[k], HEAD_MAX[k]);
    if (!val || String(form[k] == null ? '' : form[k]).trim() !== '') continue;
    n[k] = val;
    keys.push(k);
  }
  let lineCount = 0;
  const incoming = (fill && Array.isArray(fill.lines) ? fill.lines : []).map(toLine).filter(Boolean);
  if (incoming.length) {
    const orig = form.lines || [];
    // replaceAi: AI đọc lại sau lượt tự điền không cần AI => bỏ các dòng điền từ tệp lần trước, không sinh dòng trùng.
    const kept = (fill.replaceAi ? orig.filter((l) => !(l && l.ai)) : orig).filter((l) => l.pinned || !isBlankLine(l));
    const pin = kept.findIndex((l) => l.pinned);
    const at = pin < 0 ? kept.length : pin;
    const add = incoming.slice(0, Math.max(0, MAX_LINES - kept.length));
    n.lines = padLines(kept.slice(0, at).concat(add, kept.slice(at)), orig.length);
    lineCount = add.length;
  }
  return { form: n, keys, lineCount };
}

// Hoàn tác (sau lượt duyệt cuối 10/12/2026): CHỈ gỡ phần điền từ tệp — ô đầu trang trong `keys` (ô người dùng đã sửa tay không còn
// trong danh sách) trở về giá trị trước lần điền đầu (`before`), các dòng mang dấu AI bị bỏ rồi chèn lại hàng trống cho đủ số hàng.
// Mọi thứ khác người dùng gõ sau đó (ngày, ghi chú, dòng gõ tay…) được giữ. Trả bản mới, không sửa bản gốc.
export function undoAiFill(form, before, keys) {
  const n = { ...form };
  for (const k of keys || []) if (AI_HEAD_KEYS.includes(k)) n[k] = before && before[k] != null ? before[k] : '';
  const lines = form.lines || [];
  if (lines.some((l) => l && l.ai)) n.lines = padLines(lines.filter((l) => !(l && l.ai)), lines.length);
  return n;
}

const KIND = { xlsx: 'Excel', xls: 'Excel (.xls)', docx: 'Word', pdf: 'PDF' };
const sum = (a) => a.reduce((s, x) => s + x, 0);
export function fileSummary(view) {
  if (!view) return '';
  const blocks = Array.isArray(view.blocks) ? view.blocks : [];
  const tables = blocks.filter((b) => b.type === 'table');
  const rows = sum(tables.map((b) => b.rowCount || 0));
  const paras = blocks.filter((b) => b.type !== 'table').length;
  const parts = [KIND[view.kind] || 'Tệp'];
  if (view.kind === 'xlsx' || view.kind === 'xls') {
    parts.push((view.sheetCount || tables.length) + ' trang tính', rows + ' dòng');
    return parts.join(' · ');
  }
  if (view.kind === 'pdf' && view.pageCount) parts.push(view.pageCount + ' trang');
  if (paras) parts.push(paras + ' đoạn văn');
  if (tables.length) parts.push(tables.length + ' bảng (' + rows + ' dòng)');
  return parts.join(' · ');
}

const W = {
  HIDDEN_SHEET: (w) => 'Có trang tính ẩn' + at(w) + ' — không dùng.',
  VERY_HIDDEN_SHEET: (w) => 'Có trang tính ẩn' + at(w) + ' — không dùng.',
  HIDDEN_ROWS: (w) => 'Có ' + (w.count ? w.count + ' ' : '') + 'hàng bị ẩn' + at(w) + ' — không dùng.',
  FILTERED_ROWS: (w) => 'Có ' + (w.count ? w.count + ' ' : '') + 'hàng bị lọc ẩn' + at(w) + ' — không dùng.',
  HIDDEN_COLUMNS: (w) => 'Có cột bị ẩn' + at(w) + ' — không dùng.',
  SHEETS_TRUNCATED: () => 'Tệp có quá nhiều trang tính — chỉ đọc 20 trang tính đầu.',
  ROWS_TRUNCATED: (w) => 'Trang tính' + at(w, '') + ' quá dài — chỉ đọc 5.000 hàng đầu.',
  COLUMNS_TRUNCATED: (w) => 'Trang tính' + at(w, '') + ' quá rộng — chỉ đọc 100 cột đầu.',
  CELLS_TRUNCATED: () => 'Tệp có quá nhiều ô — phần cuối không được đọc.',
  FORMULA_WITHOUT_VALUE: (w) => 'Có ô công thức chưa có kết quả' + at(w) + ' — mở tệp bằng Excel, lưu lại rồi chọn lại.',
  UNSUPPORTED_NUMBER_FORMAT: (w) => 'Có ô định dạng số lạ' + at(w) + ' — ô đó để trống, cần kiểm.',
  SCANNED_PAGE: () => 'Có trang là ảnh chụp (bản đầu chưa đọc ảnh) — không dùng.',
  SPARSE_TEXT_PAGE: () => 'Có trang rất ít chữ — có thể là ảnh chụp, cần kiểm.',
  PAGES_TRUNCATED: () => 'PDF quá dài — chỉ đọc 60 trang đầu.',
  TEXT_TRUNCATED: () => 'Có đoạn chữ quá dài — đã cắt bớt.',
  HAS_MACRO: () => 'Tệp có macro — macro không được chạy.',
  HAS_EXTERNAL_LINKS: () => 'Tệp có liên kết ra ngoài — không được mở.',
  TRACKED_DELETIONS_SKIPPED: () => 'Bỏ qua phần đã xoá khi theo dõi thay đổi.',
};
function at(w, prefix = ' ở') {
  return w && w.where && !/^page /.test(w.where) ? prefix + ' "' + w.where + '"' : '';
}
export function warningTexts(view) {
  const out = [];
  for (const w of (view && view.warnings) || []) {
    const f = W[w.code];
    const t = f ? f(w) : null;
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
// Ảnh chụp yêu cầu báo giá (Owner chốt 22/12/2026: "Phần ảnh thì viết cho AI đọc"): chỉ AI đọc được, và chỉ khi máy chủ bật
// công tắc AI đọc ảnh. Trình duyệt thu ảnh về cạnh dài MAX_IMAGE_SIDE và nén JPEG trước khi gửi (nhẹ, rẻ, bỏ luôn thông tin
// vị trí chụp trong tệp ảnh gốc).
const IMAGE = /\.(jpe?g|png|heic|heif|webp|gif|bmp|tiff?)$/i;
const IMAGE_OK = /\.(jpe?g|png|webp)$/i;
export const MAX_IMAGE_PICK_BYTES = 20 * 1024 * 1024;
export const MAX_IMAGE_SIDE = 1568;
export const isImageFile = (file) => IMAGE_OK.test(String((file && file.name) || ''));
export function imageTargetSize(width, height, max = MAX_IMAGE_SIDE) {
  if (!(width > 0) || !(height > 0)) return null;
  const k = Math.min(1, max / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
}
// Dán ảnh (Owner 23/12/2026): sao chép ảnh ở Zalo / chụp màn hình rồi Ctrl+V vào trang, không phải tải về rồi chọn tệp.
// clipboardData của sự kiện paste => tệp ảnh đầu tiên, đặt lại tên theo giờ dán (ảnh dán thường tên "image.png" hoặc không tên);
// không có ảnh => null (trình duyệt dán chữ như thường). Ảnh loại không đọc được giữ đuôi gốc để checkPickedFile báo đúng lỗi.
const PASTE_EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
export function pastedImageFile(clipboardData, now = new Date()) {
  const items = clipboardData && clipboardData.items ? Array.from(clipboardData.items) : [];
  const it = items.find((x) => x && x.kind === 'file' && /^image\//.test(String(x.type || '')));
  const raw = it ? it.getAsFile() : null;
  if (!raw) return null;
  const p2 = (n) => String(n).padStart(2, '0');
  const ext = PASTE_EXT[raw.type] || String(raw.type).slice(6).replace(/[^a-z0-9]/gi, '').toLowerCase() || 'png';
  return new File([raw], 'anh-dan-' + p2(now.getHours()) + p2(now.getMinutes()) + p2(now.getSeconds()) + '.' + ext, { type: raw.type });
}
export function checkPickedFile(file, opts = {}) {
  const name = String((file && file.name) || '');
  const size = Number(file && file.size);
  if (/\.doc$/i.test(name)) return 'Tệp Word .doc đời cũ: mở bằng Word, lưu thành .docx rồi chọn lại.';
  if (IMAGE.test(name)) {
    if (!IMAGE_OK.test(name)) return 'Chỉ đọc được ảnh JPG, PNG hoặc WEBP. Ảnh loại khác (HEIC của iPhone…): chụp lại màn hình hoặc đổi sang JPG rồi chọn lại.';
    if (!opts.image) return 'AI đọc ảnh chưa bật trên máy chủ này. Hãy gửi tệp Excel, Word hoặc PDF có chữ.';
    if (!(size > 0)) return 'Tệp rỗng.';
    if (size > MAX_IMAGE_PICK_BYTES) return 'Ảnh lớn hơn 20 MB.';
    return null;
  }
  if (!/\.(xlsx|xls|docx|pdf)$/i.test(name)) return 'Chỉ đọc được tệp .xlsx, .xls, .docx hoặc .pdf.';
  if (!(size > 0)) return 'Tệp rỗng.';
  if (size > MAX_FILE_BYTES) return 'Tệp lớn hơn 10 MB.';
  return null;
}

// ───── Phần 2: chọn phần gửi AI và đọc kết quả. Máy chủ (cổng kiểm Phần C) kiểm lại mọi lựa chọn; ở đây chỉ dựng danh sách để chọn. ─────
const whereOf = (b) => (b.source && b.source.sheet ? 'Trang tính "' + b.source.sheet + '"' : b.source && b.source.page ? 'Trang ' + b.source.page : '');
const topHeader = (b) => (Array.isArray(b.headerRows) && b.headerRows.length ? Math.min(...b.headerRows) : 0);
// Đoạn chữ chọn gửi được (mặc định KHÔNG chọn): đoạn văn / tiêu đề, và hàng nằm trên dòng tiêu đề của bảng không ẩn. Mã khớp máy chủ.
// `texts` = danh sách máy chủ dựng khi đọc tệp (đã bỏ phần bên báo giá, chữ chép của ô gộp): có thì dùng đúng danh sách đó;
// bản máy chủ cũ không gửi thì tự dựng từ bản xem như trước.
export function textChoicesFromView(view, texts) {
  if (Array.isArray(texts)) {
    const at = new Map(((view && view.blocks) || []).map((b) => [b.id, b]));
    return texts
      .filter((t) => t && typeof t.id === 'string' && typeof t.text === 'string')
      .map((t) => { const b = at.get(t.id.split('#')[0]); return { id: t.id, text: t.text, where: b ? whereOf(b) : '' }; });
  }
  const out = [];
  for (const b of (view && view.blocks) || []) {
    if (b.type !== 'table') { if (String(b.text || '').trim()) out.push({ id: b.id, text: b.text, where: whereOf(b) }); continue; }
    if (b.hidden) continue;
    const hiddenCols = new Set((b.columns || []).filter((c) => c.hidden).map((c) => c.col));
    const top = topHeader(b);
    for (const r of b.rows || []) {
      if (r.hidden || r.n >= top) continue;
      const t = (r.cells || []).filter((c) => !hiddenCols.has(c.col) && String(c.text || '').trim()).map((c) => c.text.trim()).join(' ');
      if (t) out.push({ id: b.id + '#' + r.n, text: t, where: whereOf(b) });
    }
  }
  return out;
}
// Cột "chưa rõ" (không ẩn, ở bảng không ẩn): chỉ gửi khi người dùng chọn. Cột giá / nhạy cảm / ẩn không có trong danh sách.
// Kèm tối đa 3 giá trị mẫu (hàng không ẩn, dưới dòng tiêu đề) để người dùng biết cột chứa gì — chỉ hiện trên máy, không gửi.
export function unknownColumnsFromView(view) {
  const out = [];
  for (const b of (view && view.blocks) || []) {
    if (b.type !== 'table' || b.hidden) continue;
    const below = Array.isArray(b.headerRows) && b.headerRows.length ? Math.max(...b.headerRows) : 0;
    for (const c of b.columns || []) {
      if (c.cls !== 'unknown' || c.hidden) continue;
      const sample = [];
      for (const r of b.rows || []) {
        if (sample.length >= 3) break;
        if (r.hidden || r.n <= below) continue;
        const cell = (r.cells || []).find((x) => x.col === c.col);
        const t = cell ? String(cell.text || '').trim() : '';
        if (t) sample.push(t.length > 30 ? t.slice(0, 30) + '…' : t);
      }
      out.push({ blockId: b.id, col: c.col, header: String(c.header || '').trim() || 'Cột ' + (c.col + 1), where: whereOf(b), sample });
    }
  }
  return out;
}
const ISSUE = {
  QTY_MISMATCH: (n) => 'Dòng nguồn [' + n + ']: số lượng AI đọc không khớp với tệp — để trống, cần nhập tay.',
  NO_SOURCE: (n) => 'AI đưa ra dòng không có trong tệp (nguồn [' + n + ']) — đã bỏ.',
  NOT_IN_SOURCE: (n) => 'AI đưa ra dòng không có trong tệp (nguồn [' + n + ']) — đã bỏ.',
  FIELD_NOT_IN_SOURCE: (n) => 'Dòng nguồn [' + n + ']: AI thêm chữ không có trong tệp — đã bỏ phần đó.',
  MONEY_REMOVED: (n) => 'Dòng nguồn [' + n + ']: có số tiền — đã bỏ phần đó (Đơn giá luôn để trống).',
};
// opts.image: gợi ý đọc từ ảnh — không có dòng nguồn đánh số, số là thứ tự dòng AI trả.
const IMAGE_ISSUE = {
  MONEY_REMOVED: (n) => 'Dòng thứ ' + n + ' AI đọc từ ảnh: có số tiền — đã bỏ phần đó (Đơn giá luôn để trống).',
};
export function issueTexts(issues, opts = {}) {
  const out = [];
  const table = opts.image ? IMAGE_ISSUE : ISSUE;
  for (const x of issues || []) { const f = x && table[x.code]; const t = f ? f(x.source) : null; if (t && !out.includes(t)) out.push(t); }
  return out;
}
// Loại báo giá + cột riêng của loại đang chọn gửi kèm để AI chọn loại và điền cột riêng (chỉ mã và tên — cấu hình CRM).
export function aiContext(templates, templateId, columns) {
  return {
    templates: (templates || []).map((t) => ({ id: t.id, name: t.name })),
    templateId: templateId || null,
    columns: (columns || []).map((c) => ({ key: c.key, label: c.label })),
  };
}

// Tự chuyển Loại báo giá theo gợi ý của AI (Owner 21/12/2026: tệp có cửa nhựa => báo giá Cửa gió nhựa, tệp có VRV => báo giá VRV).
// Chỉ chuyển khi AI gợi ý một loại KHÁC đang có trong danh sách và bảng chưa có dòng người lập gõ tay (đổi loại dựng lại bảng dòng
// hàng — không tự làm mất dòng gõ tay; khi đó vẫn còn nút "Đổi sang loại này"). Trả { id, name } hoặc null.
export function autoTemplate(d, templateId, templates, lines) {
  const id = d && typeof d.templateId === 'string' ? d.templateId : '';
  if (!id || id === templateId) return null;
  const t = (templates || []).find((x) => x && x.id === id);
  if (!t) return null;
  if ((lines || []).some((l) => l && !l.ai && !isBlankLine(l))) return null;
  return { id, name: t.name };
}
// Phần điền mang sang loại mới: cột riêng (extra) thuộc loại cũ nên bỏ; bảng giá của loại mới điền lại khi khớp model.
export function fillForTemplate(d) {
  return { head: (d && d.head) || {}, lines: ((d && d.lines) || []).map((l) => ({ ...l, extra: {} })) };
}

// ── Tự điền từ tệp KHÔNG cần AI (Owner 21/12/2026: việc đơn giản không tốn token) ──
// Bộ đọc tệp đã cho biết cột nào là số lượng / đơn vị / số thứ tự. fileRows gom mỗi hàng hàng hoá của các bảng đang hiện thành
// { text, quantity, unit }: bỏ cột tiền, cột ẩn, hàng ẩn, dòng tiêu đề trở lên. Số lượng lấy số gốc của ô; không phải số thì để trống.
const MAX_FILE_ROWS = 200;
const qtyOf = (c) => {
  if (!c) return '';
  if (c.rawType === 'number' && typeof c.raw === 'number' && Number.isFinite(c.raw) && c.raw > 0) return String(c.raw).replace('.', ',');
  const t = String(c.text || '').trim();
  return /^\d{1,7}$/.test(t) && Number(t) > 0 ? t : '';
};
export function fileRows(view) {
  const out = [];
  for (const b of (view && view.blocks) || []) {
    if (!b || b.type !== 'table' || b.hidden) continue;
    const cols = (b.columns || []).filter((c) => !c.hidden && (c.cls === 'allowed' || c.cls === 'unknown'));
    const qty = cols.filter((c) => c.role === 'quantity');
    const qtyCol = qty.length === 1 ? qty[0].col : -1;
    const unit = cols.find((c) => c.role === 'unit');
    const textCols = new Set(cols.filter((c) => !['ordinal', 'quantity', 'unit'].includes(c.role)).map((c) => c.col));
    const below = Array.isArray(b.headerRows) && b.headerRows.length ? Math.max(...b.headerRows) : 0;
    for (const r of b.rows || []) {
      if (out.length >= MAX_FILE_ROWS) return out;
      if (!r || r.hidden || r.n <= below) continue;
      const cells = r.cells || [];
      const text = cells.filter((c) => textCols.has(c.col)).map((c) => String(c.text || '').trim()).filter(Boolean).join(' ').slice(0, 300);
      if (!text) continue;
      const u = unit ? cells.find((c) => c.col === unit.col) : null;
      out.push({ text, quantity: qtyOf(cells.find((c) => c.col === qtyCol)), unit: u ? String(u.text || '').trim().slice(0, 20) : '' });
    }
  }
  return out;
}
// hits = { mã loại báo giá: [model khớp chắc chắn của từng hàng | null] }. Chọn loại khớp nhiều hàng nhất; không hàng nào khớp => null.
// Hàng khớp: ghi đúng mã model (biểu mẫu sẽ tự lấy tên, đơn giá từ bảng giá). Hàng không khớp nhưng có số lượng: giữ chữ của tệp
// để người lập xử lý. Hàng không khớp và không có số lượng (tiêu đề, ghi chú): bỏ.
export function planAutoFill(rows, hits) {
  let best = null; let top = 0;
  for (const [id, list] of Object.entries(hits || {})) { const n = (list || []).filter(Boolean).length; if (n > top) { top = n; best = id; } }
  if (!best) return null;
  // Cùng một model lặp lại trong tệp (ví dụ theo từng khu vực): lần sau giữ chữ của tệp, người lập quyết gộp hay tách.
  const lines = []; let plain = 0; let hit = 0; const seen = new Set();
  (rows || []).forEach((r, i) => {
    const code = hits[best][i]; const key = code ? String(code).toUpperCase() : '';
    const m = code && !seen.has(key) ? code : null;
    if (!code && !r.quantity) return;
    if (m) { seen.add(key); hit++; } else plain++;
    lines.push({ kind: 'ITEM', description: m || r.text, unit: r.unit, quantity: r.quantity, note: '', extra: {} });
  });
  return { templateId: best, lines, hit, plain };
}
