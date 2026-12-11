// Bảng giá (docs/PRICE_LIST_DESIGN.md mục 4, 6) — model THUẦN cho ô "Thêm model" của màn hình soạn và số thứ tự tờ in.
// Không React / DOM / mạng. Giá bán trên dòng chỉ để xem: máy chủ tính lại khi lưu (dòng có priceKey không gửi đơn giá).
//   insertModel: thêm dòng model + những dòng cha (hệ thống / nhóm / loại) còn thiếu, xếp theo thứ tự trong bảng giá (seq = số hàng của tệp Excel);
//                dòng gõ tay luôn ở sau phần bảng giá. Model đã có => không thêm, trả chỉ số dòng đó.
//   removeLineAt: xoá một dòng; nếu là model của bảng giá thì bỏ luôn dòng cha không còn hàng nào bên dưới.
//   plNumbers:   số thứ tự kiểu Excel: hệ thống "-", nhóm I. II. (đếm lại theo hệ thống), loại 1 2 (đếm lại theo nhóm), model không số.
import { liveVnd } from './quotesModel.js';

const oneLine = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[đĐ]/g, 'd').toLowerCase();
const isPl = (l) => !!(l && l.priceKey);

export function roman(n) {
  const t = [[10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
  let s = ''; let x = n;
  for (const [v, r] of t) while (x >= v) { s += r; x -= v; }
  return s;
}

// Cột riêng của loại báo giá nhận kW / xuất xứ (tìm theo tên cột, không phân biệt dấu).
export function plExtra(cols, item) {
  const out = {};
  for (const c of Array.isArray(cols) ? cols : []) {
    const n = fold(c.label) + ' ' + fold(c.key);
    if (/kw|cong suat/.test(n) && item.capacityKw) out[c.key] = item.capacityKw;
    else if (/xuat xu|nuoc san xuat|origin/.test(n) && item.origin) out[c.key] = item.origin;
  }
  return out;
}

const sectionLine = (node) => ({ kind: 'SECTION', description: oneLine(node.label), unit: '', note: '', extra: {}, quantity: '', unitPriceVnd: '', vatPercent: null, costPriceVnd: '', priceKey: node.key, sectionLevel: node.level });
const modelLine = (item, cols) => ({
  kind: 'ITEM', description: oneLine(item.description || item.model), unit: item.unit || 'Bộ', note: '', extra: plExtra(cols, item),
  quantity: '', unitPriceVnd: item.unitPriceVnd ? liveVnd(item.unitPriceVnd) : '', vatPercent: null, costPriceVnd: '', priceKey: item.key, sectionLevel: null,
});

// Khoá bảng giá đang có trong bảng mà chưa biết vị trí (để hỏi máy chủ trước khi chèn).
export function needsPositions(lines, pos) {
  const p = pos || {};
  return Array.from(new Set((lines || []).filter((l) => isPl(l) && p[l.priceKey] === undefined).map((l) => l.priceKey)));
}

// Vị trí chèn cho dòng có số hàng s: ngay sau dòng bảng giá cuối cùng có số hàng < s; chưa có => trước dòng bảng giá đầu tiên,
// hoặc trước dòng gõ tay đầu tiên khi bảng chưa có dòng bảng giá nào (dòng gõ tay ở cuối).
function slot(lines, s, p) {
  let after = -1; let firstPl = -1;
  lines.forEach((l, i) => {
    if (!isPl(l)) return;
    if (firstPl < 0) firstPl = i;
    const q = p[l.priceKey];
    if (q !== undefined && q < s) after = i;
  });
  if (after >= 0) return after + 1;
  return firstPl >= 0 ? firstPl : 0;
}

// lines: dòng của biểu mẫu soạn; item: một gợi ý của GET /price-lists/search; pos: { khoá: số hàng } của các dòng đang có.
export function insertModel(lines, item, cols, pos) {
  const cur = lines || [];
  const at = cur.findIndex((l) => l.kind === 'ITEM' && l.priceKey === item.key);
  if (at >= 0) return { lines: cur, index: at, added: false };
  const p = { ...(pos || {}) };
  for (const n of item.path || []) p[n.key] = n.seq;
  p[item.key] = item.seq;
  let out = cur.slice();
  for (const n of item.path || []) {
    if (out.some((l) => l.kind === 'SECTION' && l.priceKey === n.key)) continue;
    out.splice(slot(out, n.seq, p), 0, sectionLine(n));
  }
  const i = slot(out, item.seq, p);
  out.splice(i, 0, modelLine(item, cols));
  return { lines: out, index: i, added: true };
}

// Dòng tiêu đề của bảng giá không còn dòng hàng nào bên dưới (tới dòng tiêu đề cùng cấp hoặc cấp trên kế tiếp) => bỏ.
function prune(lines) {
  let out = lines;
  for (;;) {
    const drop = out.findIndex((l, i) => {
      if (l.kind !== 'SECTION' || !isPl(l) || !l.sectionLevel) return false;
      for (let j = i + 1; j < out.length; j++) {
        const m = out[j];
        if (m.kind === 'SECTION' && m.sectionLevel && m.sectionLevel <= l.sectionLevel) return true;
        if (m.kind === 'ITEM' && isPl(m)) return false;   // dòng gõ tay không giữ dòng tiêu đề của bảng giá (nó là "loại" ngang hàng — plNumbers)
      }
      return true;
    });
    if (drop < 0) return out;
    out = out.filter((_, j) => j !== drop);
  }
}
export function removeLineAt(lines, i) {
  const gone = lines[i];
  const out = lines.filter((_, j) => j !== i);
  return gone && gone.kind === 'ITEM' && isPl(gone) ? prune(out) : out;
}

// Số thứ tự kiểu Excel cho báo giá có dòng tiêu đề của bảng giá; không có => null (giữ cách đánh số hiện nay).
// Dòng gõ tay đếm tiếp như một "loại" trong nhóm đang mở; dòng tiêu đề gõ tay không có số.
export function plNumbers(lines) {
  if (!(lines || []).some((l) => l.kind === 'SECTION' && l.sectionLevel)) return null;
  let g = 0; let t = 0;
  return lines.map((l) => {
    if (l.kind === 'SECTION') {
      if (l.sectionLevel === 1) { g = 0; t = 0; return '-'; }
      if (l.sectionLevel === 2) { g += 1; t = 0; return roman(g) + '.'; }
      if (l.sectionLevel === 3) { t += 1; return String(t); }
      return '';
    }
    if (isPl(l)) return '';
    t += 1;
    return String(t);
  });
}
