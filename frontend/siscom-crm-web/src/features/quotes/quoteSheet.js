// Báo giá — bảng dòng hàng kiểu bảng tính trên trang "Tạo báo giá" (docs/QUOTES_DESIGN.md mục 27 dòng 19). Phần thuần: không React / DOM.
// Trang mở sẵn SHEET_ROWS hàng trống để gõ ngay như trên Excel; hàng trống KHÔNG được gửi lên máy chủ.
import { emptyLine, fmtQty, liveVnd, MAX_LINES } from './quotesModel.js';
import { editQty } from './quotePricing.js';

export const SHEET_ROWS = 15;
// Số thứ tự hàng (0, 1, 2…) đọc từ thuộc tính data-r của ô — chỉ là chỉ số mảng, không phải tiền hay số lượng.
export const rowIndex = (s) => Number(s);

const has = (v) => String(v == null ? '' : v).trim() !== '';
// Hàng trống = dòng hàng chưa gõ gì (khoảng trắng không tính). Dòng nhóm do người dùng chủ động thêm nên không bao giờ là hàng trống.
// Hàng điền sẵn của loại báo giá (l.pinned, mục 32) mà chưa có số lượng HOẶC chưa có đơn giá cũng coi là hàng trống: không lưu, không tính tổng
// (dòng "Vận chuyển" điền sẵn SL 1 nhưng chưa ghi giá thì không lên báo giá).
export const isBlankLine = (l) => !!l && l.kind === 'ITEM' && l.pinned && (!has(l.quantity) || !has(l.unitPriceVnd)) ? true : !!l && l.kind === 'ITEM' && !has(l.description) && !has(l.unit) && !has(l.note) && !has(l.quantity) && !has(l.unitPriceVnd)
  && !has(l.costPriceVnd) && l.vatPercent == null && !Object.values(l.extra || {}).some(has);

// Hàng mặc định của loại báo giá (mục 32): { rows, lines } do máy chủ trả về trên loại báo giá; sai dạng => null (bảng mở như thường).
export function starterOf(tpl) {
  const s = tpl && tpl.starter;
  return s && Number.isInteger(s.rows) && Array.isArray(s.lines) && s.lines.length ? s : null;
}
// Các hàng điền sẵn, đánh dấu pinned (dấu này chỉ ở giao diện, không gửi máy chủ).
export const starterLines = (s) => (s ? s.lines.map((l) => ({ ...emptyLine(), description: String(l.description || ''), unit: String(l.unit || ''),
  unitPriceVnd: l.unitPriceVnd == null ? '' : liveVnd(l.unitPriceVnd), vatPercent: l.vatPercent == null ? null : l.vatPercent, pinned: true,
  ...(l.quantityFactor ? { quantityFactor: String(l.quantityFactor) } : l.quantity ? { quantity: fmtQty(l.quantity).replace(/\./g, '') } : {}) })) : []);
// Vị trí bắt đầu của khối hàng ghim ở cuối bảng (không có => cuối bảng).
const pinnedStart = (lines) => { let i = lines.length; while (i > 0 && lines[i - 1].pinned) i--; return i; };
// Thêm một hàng: chèn ngay TRÊN khối hàng ghim ở cuối (không có hàng ghim => thêm ở cuối như cũ).
export function insertAbovePinned(lines, line) { const i = pinnedStart(lines); return lines.slice(0, i).concat([line], lines.slice(i)); }

// Đệm thêm hàng trống cho đủ `min` hàng (không cắt bớt, không vượt giới hạn dòng của một phiên bản); hàng trống chèn TRÊN khối hàng ghim.
export function padLines(lines, min) {
  const out = (lines || []).slice();
  while (out.length < min && out.length < MAX_LINES) out.splice(pinnedStart(out), 0, emptyLine());
  return out;
}

// Nút "Xoá hết dòng" (Owner 22/12/2026): bảng trở về như lúc mới mở — bảng tính (minRows) có đủ hàng trống, loại báo giá có hàng
// điền sẵn (starter) thì các hàng đó trở lại nguyên bản, ghim ở cuối; biểu mẫu thường (không bảng tính) thì không còn dòng nào.
export function clearedLines(starter, minRows) {
  const pinned = starterLines(starter);
  return padLines(pinned, minRows ? (starter ? starter.rows : minRows) : pinned.length);
}
// Có gì để xoá không: một dòng nhóm, hoặc một dòng hàng đã có nội dung (hàng trống và hàng điền sẵn chưa gõ thêm thì không tính).
export const hasLineContent = (lines) => (lines || []).some((l) => !!l && !isBlankLine(l));

// Bỏ hàng trống trước khi kiểm / lưu. kept[j] = vị trí trên màn hình của dòng thứ j được gửi đi — để trả lỗi về đúng hàng đang hiện.
export function stripBlank(lines) {
  const out = []; const kept = [];
  (lines || []).forEach((l, i) => { if (!isBlankLine(l)) { out.push(l); kept.push(i); } });
  return { lines: out, kept };
}
export function remapLineErrors(fieldErrors, kept) {
  const out = {};
  for (const [k, v] of Object.entries(fieldErrors || {})) {
    const m = /^lines\[(\d+)\](.*)$/.exec(k);
    out[m && kept[Number(m[1])] !== undefined ? 'lines[' + kept[Number(m[1])] + ']' + m[2] : k] = v;
  }
  return out;
}

// Chữ trong bộ nhớ tạm khi chép từ Excel (PR277-R1-FE-01): các ô cách nhau bằng tab, các hàng bằng xuống dòng; ô chứa tab, xuống dòng hoặc dấu "
// được Excel bọc trong "…" và nhân đôi dấu " bên trong. Chỉ MỘT ô thường (không bọc ngoặc kép) => null (để trình duyệt dán như thường).
export function parseGrid(text) {
  const s = String(text == null ? '' : text);
  if (s === '') return null;
  const rows = []; let row = []; let i = 0; let anyQuoted = false;
  const n = s.length;
  const endOfCell = (j) => j >= n || s[j] === '\t' || s[j] === '\n' || (s[j] === '\r' && s[j + 1] === '\n');
  while (i < n) {
    let cell = '';
    if (s[i] === '"') {
      // ô bọc ngoặc kép: đọc tới dấu " không nhân đôi; sau dấu đóng phải là tab / xuống dòng / hết chuỗi, nếu không thì coi dấu " là chữ thường
      let j = i + 1; let buf = ''; let closed = false;
      while (j < n) {
        if (s[j] === '"') { if (s[j + 1] === '"') { buf += '"'; j += 2; continue; } closed = true; j += 1; break; }
        buf += s[j]; j += 1;
      }
      if (closed && endOfCell(j)) { cell = buf; i = j; anyQuoted = true; } else { let k = i; while (!endOfCell(k)) k += 1; cell = s.slice(i, k); i = k; }
    } else {
      let k = i; while (!endOfCell(k)) k += 1; cell = s.slice(i, k); i = k;
    }
    row.push(cell);
    if (i >= n) { rows.push(row); row = null; break; }
    if (s[i] === '\t') { i += 1; if (i >= n) { row.push(''); rows.push(row); row = null; break; } continue; }
    i += s[i] === '\r' ? 2 : 1; rows.push(row); row = [];
  }
  if (row && row.length) rows.push(row);
  while (rows.length && rows[rows.length - 1].length === 1 && rows[rows.length - 1][0] === '') rows.pop();
  if (!rows.length) return null;
  if (rows.length === 1 && rows[0].length === 1 && !anyQuoted) return null;
  return rows;
}

// Dán lưới vào bảng từ hàng `row`; keys = khoá các cột tính từ cột đang đứng sang phải (null = cột không nhập được, bỏ qua giá trị).
// Thiếu hàng thì thêm hàng mới; dòng nhóm chỉ nhận ô "Nội dung". Trả mảng mới, không sửa mảng gốc.
export function pasteGrid(lines, row, keys, grid) {
  const out = (lines || []).slice();
  grid.forEach((cells, a) => {
    const i = row + a;
    while (out.length <= i && out.length < MAX_LINES) out.push(emptyLine());
    if (i >= out.length) return;
    let l = { ...out[i], extra: { ...(out[i].extra || {}) } };
    cells.forEach((raw, c) => {
      const k = keys[c]; if (!k) return;
      if (l.kind !== 'ITEM' && k !== 'description') return;
      const val = String(raw == null ? '' : raw).trim();
      if (k.startsWith('extra.')) l.extra[k.slice(6)] = val; else if (k === 'quantity') l = { ...editQty(l, val), extra: l.extra }; else l = { ...l, [k]: val };
    });
    out[i] = l;
  });
  return out;
}

// Độ rộng tối thiểu của một cột bảng dòng hàng (đơn vị ký tự) = ô dài nhất của cột, kẹp trong [min, max] — để chữ / số trong ô không bị che
// (Owner 11/12/2026). Bảng rộng hơn khung thì cuộn ngang.
export function colMinCh(values, min, max) {
  let n = 0;
  for (const v of values || []) { const t = v == null ? '' : String(v); if (t.length > n) n = t.length; }
  return Math.min(max, Math.max(min, n));
}

// Mũi tên trái / phải trong bảng dòng hàng (Owner 15/12/2026): trả -1 (sang ô trái), 1 (sang ô phải) hoặc 0 (để mũi tên di chuyển con trỏ trong ô).
// Chuyển ô khi cả chữ đang được chọn (vừa vào ô), khi ô trống, hoặc khi con trỏ đã ở mép theo hướng bấm — như Excel; còn lại giữ cách sửa chữ thường.
export function sideStep(key, value, selStart, selEnd) {
  const d = key === 'ArrowRight' ? 1 : key === 'ArrowLeft' ? -1 : 0;
  if (!d) return 0;
  const n = String(value == null ? '' : value).length;
  if (selStart == null || selEnd == null || n === 0) return d;
  if (selStart === 0 && selEnd === n) return d;
  if (selStart !== selEnd) return 0;
  return (d > 0 ? selEnd === n : selStart === 0) ? d : 0;
}
