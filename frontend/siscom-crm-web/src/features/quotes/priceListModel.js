// Bảng giá (docs/PRICE_LIST_DESIGN.md mục 4, 6) — model THUẦN cho ô "Thêm model" của màn hình soạn và số thứ tự tờ in.
// Không React / DOM / mạng. Giá bán trên dòng chỉ để xem: máy chủ tính lại khi lưu (dòng có priceKey không gửi đơn giá).
//   insertModel: thêm dòng model + những dòng cha (hệ thống / nhóm / loại) còn thiếu, xếp theo thứ tự trong bảng giá (seq = số hàng của tệp Excel);
//                dòng gõ tay luôn ở sau phần bảng giá. Model đã có => không thêm, trả chỉ số dòng đó.
//   removeLineAt: xoá một dòng; nếu là model của bảng giá thì bỏ luôn dòng cha không còn hàng nào bên dưới.
//   plNumbers:   số thứ tự kiểu Excel: hệ thống "-", nhóm I. II. (đếm lại theo hệ thống), loại 1 2 (đếm lại theo nhóm), model không số.
//   pickTyped / replaceTyped: gõ mã model trong ô Nội dung rồi Enter (Owner 11/12/2026) => chọn model khớp, thay hàng đã gõ bằng model + dòng cha.
import { liveVnd } from './quotesModel.js';

const oneLine = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[đĐ]/g, 'd').toLowerCase();
const isPl = (l) => !!(l && l.priceKey);
const isPlx = (l) => isPl(l) || !!(l && l.plFamily);   // dòng bảng giá, kể cả dòng cửa gió chờ KT mặt
const FACE_COL = /kt mat|kt_mat|kich thuoc mat|face/;
const NECK_COL = /kt co|kt_co|kich thuoc co|neck/;

export function roman(n) {
  const t = [[10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
  let s = ''; let x = n;
  for (const [v, r] of t) while (x >= v) { s += r; x -= v; }
  return s;
}

// ───── Hệ số lợi nhuận (Owner 14/12/2026): nhân viên nhập trên báo giá, mặc định 1,02, không dưới 1; =1 để xem tổng giá mua vào. ─────
// Đơn giá dòng bảng giá = giá nhập × hệ số, làm tròn LÊN nghìn (hệ số đúng 1 => đúng giá nhập) — giống máy chủ (price-list.price.ts profitPrice).
// Ô hiện dấu phẩy thập phân; gửi máy chủ dạng chấm. Máy chủ tính lại khi lưu.
export const PROFIT_FACTOR_DEFAULT = '1,02';
// Hệ số lưới lọc bụi (Owner 18/12/2026 C3): một ô cho cả báo giá, mặc định 1,2; đơn giá lưới = giá mua × hệ số lưới.
export const FILTER_FACTOR_DEFAULT = '1,2';
const PF_SCALE = 10000n;
// Chữ trong ô => chuỗi gửi máy chủ ('1.05'); null nếu sai mẫu hoặc dưới 1.
export function parseProfitFactor(s) {
  const t = String(s == null ? '' : s).trim().replace(',', '.');
  if (!/^\d{1,2}(\.\d{1,4})?$/.test(t)) return null;
  const [i, f = ''] = t.split('.');
  return BigInt(i) * PF_SCALE + BigInt((f + '0000').slice(0, 4)) >= PF_SCALE ? t : null;
}
export const profitFactorText = (s) => (s == null || s === '' ? PROFIT_FACTOR_DEFAULT : String(s).replace('.', ','));
const groupVnd = (n) => n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');

// ───── Bảng giá nhiều mức (ống gió nhựa HDPE, PRICE_LIST_DESIGN mục 9, Owner 19/12/2026 Q1=A, Q5=B) ─────
// Báo giá chọn MỘT mức (mặc định bán lẻ). Đơn giá = giá của mức × hệ số (hệ số 1 => đúng giá; khác 1 => làm tròn lên nghìn) — giống máy chủ
// tierLinePrice (price-list.parse-tiered.ts). Mức không có giá cho model => ô đơn giá trống, nhân viên gõ tay; máy chủ dùng giá gõ đó.
export const TIER_OPTIONS = [
  { value: 'SC_VAP', label: 'Giá SC-VAP' }, { value: 'DAI_LY', label: 'Giá đại lý' }, { value: 'THO', label: 'Giá thợ' }, { value: 'BAN_LE', label: 'Giá bán lẻ' },
];
export const TIER_DEFAULT = 'BAN_LE';
export function tierUnitPrice(tier, factor) {
  const c = String(tier == null ? '' : tier).replace(/\D/g, '');
  const pf = parseProfitFactor(factor);
  if (!c || pf === null) return '';
  const [i, f = ''] = pf.split('.');
  if (BigInt(i) * PF_SCALE + BigInt((f + '0000').slice(0, 4)) === PF_SCALE) return groupVnd(BigInt(c));
  return minUnitPrice(c, factor);
}
const tierOf = (tp, tier) => (tp && tp[tier || TIER_DEFAULT] ? liveVnd(tp[tier || TIER_DEFAULT]) : '');
// Đổi mức của báo giá: dòng model còn nhớ giá các mức (thêm trong lần soạn này) nhận giá mức mới; mức thiếu giá => xoá đơn giá để gõ tay.
// Dòng mở lại từ bản đã lưu không có giá các mức: giữ nguyên, máy chủ tính lại theo mức khi lưu.
export function applyTier(lines, tier) {
  let changed = false;
  const out = (lines || []).map((l) => {
    if (!l || l.kind !== 'ITEM' || !l.priceKey || !l.tierPrices) return l;
    const want = tierOf(l.tierPrices, tier);
    if (want === (l.minSellVnd || '')) return l;
    changed = true;
    return { ...l, minSellVnd: want, ...(want ? {} : { unitPriceVnd: '' }) };
  });
  return changed ? out : lines;
}
// Giá nhập (chuỗi có dấu chấm) × hệ số (dạng chấm) => đơn giá đã nhóm nghìn; '' nếu chưa có giá nhập.
export function profitUnitPrice(cost, factor) {
  const c = String(cost == null ? '' : cost).replace(/\D/g, '');
  const pf = parseProfitFactor(factor);
  if (!c || pf === null) return '';
  const [i, f = ''] = pf.split('.');
  const scaled = BigInt(i) * PF_SCALE + BigInt((f + '0000').slice(0, 4));
  if (scaled === PF_SCALE) return groupVnd(BigInt(c));
  const denom = PF_SCALE * 1000n;
  return groupVnd(((BigInt(c) * scaled + denom - 1n) / denom) * 1000n);
}
// Tính lại đơn giá các dòng model bảng giá theo hệ số; hệ số sai hoặc không có gì đổi => trả đúng mảng cũ.
export function applyProfitFactor(lines, factorText, filterText = FILTER_FACTOR_DEFAULT) {
  const pf = parseProfitFactor(factorText);
  if (pf === null) return lines;
  const ff = parseProfitFactor(filterText);
  let changed = false;
  const out = (lines || []).map((l) => {
    if (!l || l.kind !== 'ITEM' || !l.priceKey) return l;
    if (l.plTier) {   // bảng giá nhiều mức: theo giá của mức; mức thiếu giá => giá gõ tay, không đụng tới
      const p = String(l.minSellVnd || '').trim() ? tierUnitPrice(l.minSellVnd, factorText) : '';
      if (!p || p === l.unitPriceVnd) return l;
      changed = true; return { ...l, unitPriceVnd: p };
    }
    if (isFilterRow(l)) {   // lưới (Owner 18/12/2026 C3/C4): giá mua × hệ số lưới, không nhân hệ số lợi nhuận
      const p = ff === null || !String(l.costPriceVnd || '').trim() ? '' : profitUnitPrice(l.costPriceVnd, ff);
      if (!p || p === l.unitPriceVnd) return l;
      changed = true; return { ...l, unitPriceVnd: p };
    }
    const hasMin = !!String(l.minSellVnd || '').trim();   // cửa gió (Owner 18/12/2026): đơn giá theo giá tối thiểu bán cho khách trực tiếp
    if (!hasMin && !String(l.costPriceVnd || '').trim()) return l;
    const p = hasMin ? minUnitPrice(l.minSellVnd, pf) : l.markup ? markedUnitPrice(l.costPriceVnd, l.markup, pf) : profitUnitPrice(l.costPriceVnd, pf);
    if (!p || p === l.unitPriceVnd) return l;
    changed = true; return { ...l, unitPriceVnd: p };
  });
  return changed ? out : lines;
}

// Cột riêng của loại báo giá nhận kW / xuất xứ (tìm theo tên cột, không phân biệt dấu).
export function plExtra(cols, item) {
  const out = {};
  for (const c of Array.isArray(cols) ? cols : []) {
    const n = fold(c.label) + ' ' + fold(c.key);
    if (/kw|cong suat/.test(n) && item.capacityKw) out[c.key] = item.capacityKw;
    else if (/xuat xu|nuoc san xuat|origin/.test(n) && item.origin) out[c.key] = item.origin;
    else if (FACE_COL.test(n) && item.faceSize) out[c.key] = item.faceSize;
    else if (NECK_COL.test(n) && item.neckSize) out[c.key] = item.neckSize;
  }
  return out;
}

const sectionLine = (node) => ({ kind: 'SECTION', description: oneLine(node.label), unit: '', note: '', extra: {}, quantity: '', unitPriceVnd: '', vatPercent: null, costPriceVnd: '', priceKey: node.key, sectionLevel: node.level });
const modelLine = (item, cols) => ({
  kind: 'ITEM', description: oneLine(item.description || item.model), unit: item.unit || 'Bộ', note: '', extra: plExtra(cols, item),
  quantity: '', unitPriceVnd: item.unitPriceVnd ? liveVnd(item.unitPriceVnd) : '', vatPercent: item.vatPercent === 8 || item.vatPercent === 10 ? item.vatPercent : null,
  costPriceVnd: item.costVnd ? liveVnd(item.costVnd) : '', priceKey: item.key, sectionLevel: null, model: shownModel(item),   // giá vốn chỉ để xem; máy chủ lấy lại khi lưu
  ...(isSized(item) ? { plFace: item.faceSize, minSellVnd: item.minSellVnd ? liveVnd(item.minSellVnd) : '', markup: item.markup || null } : {}),
  // Bảng giá nhiều mức: nhớ giá các mức để đổi mức không cần tra lại; đơn giá theo mức (applyTier + applyProfitFactor).
  ...(item.tierPrices ? { plTier: true, tierPrices: item.tierPrices, minSellVnd: tierOf(item.tierPrices, TIER_DEFAULT), unitPriceVnd: '' } : {}),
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
  if (isSized(item)) return insertFlat(cur, item, cols, pos);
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

// Chữ người lập gõ trong ô Nội dung => model của kết quả tìm: trùng đúng mã (bỏ khoảng trắng, không phân biệt hoa thường) trước;
// chỉ một kết quả => chính nó; nhiều kết quả mà không trùng mã nào => null (người lập chọn trong ô "Thêm model").
const codeOf = (s) => String(s == null ? '' : s).replace(/\s+/g, '').toUpperCase();
// Mã có ở nhiều hệ (dàn lạnh VRV-S / VRV) => bản hệ VRV (pickVariant, Owner 14/12/2026; `lines` giữ để tương thích).
export function pickTyped(items, text, lines = []) {
  const t = codeOf(text); const list = Array.isArray(items) ? items : [];
  if (!t) return null;
  const same = list.filter((it) => codeOf(shownModel(it)) === t);
  if (same.length > 1) return pickVariant(same, lines);
  return same[0] || (list.length === 1 && !list[0].fuzzy ? list[0] : null);   // gợi ý gần đúng (fuzzy) không tự chọn
}
export const sameCode = (a, b) => !!codeOf(a) && codeOf(a) === codeOf(b);

// ───── Dàn lạnh trùng mã ở hai hệ ─────
// Tệp có hệ "mini VRV-S" và hệ "VRV" cùng nhiều mã dàn lạnh nhưng giá khác nhau. Owner 14/12/2026: "Đơn giá dàn lạnh em lấy theo VRV
// không cần theo dàn nóng VRV S" => LUÔN lấy bản hệ VRV (thay quy tắc theo dàn nóng của 12/12). Dàn nóng = model dưới dòng cha cấp 2 "Dàn nóng".
const isOutdoorLabel = (s) => /^dan nong\b/.test(fold(oneLine(s)));
export const isOutdoorItem = (item) => (item && item.path || []).some((n) => n.level === 2 && isOutdoorLabel(n.label));
// Mỗi dòng: { sys: khoá dòng cha cấp 1, outdoor } với dòng model của bảng giá; null với dòng khác.
function places(lines) {
  let sys = null; let od = false;
  return (lines || []).map((l) => {
    if (l.kind === 'SECTION' && isPl(l)) { if (l.sectionLevel === 1) { sys = l.priceKey; od = false; } else if (l.sectionLevel === 2) od = isOutdoorLabel(l.description); return null; }
    return l.kind === 'ITEM' && isPl(l) ? { sys, outdoor: od } : null;
  });
}
export function outdoorSystems(lines) {
  const out = new Set();
  for (const p of places(lines)) if (p && p.outdoor && p.sys) out.add(p.sys);
  return out;
}
// Hệ "mini VRV-S" nhận ra theo nhãn dòng cha cấp 1 ("mini" hoặc "VRV-S").
const isMiniSystem = (it) => /\bmini\b|\bvrv ?-? ?s\b/.test(fold(oneLine(((it && it.path || [])[0] || {}).label || '')));
// cands: các model cùng mã (kết quả tìm) => bản không thuộc hệ mini VRV-S; còn nhiều (hoặc không nhận ra) => bản đứng sau cùng trong tệp (hệ VRV).
export function pickVariant(cands) {
  const list = Array.isArray(cands) ? cands : [];
  if (list.length <= 1) return list[0] || null;
  const big = list.filter((it) => !isMiniSystem(it));
  return (big.length ? big : list).reduce((a, b) => (b.seq > a.seq ? b : a));
}
// Chỉ số mọi dòng dàn lạnh của bảng giá (không dưới "Dàn nóng") — cần xem có bản hệ VRV khác bản đang dùng không.
export function variantCandidates(lines) {
  const out = [];
  places(lines).forEach((p, i) => { if (p && !p.outdoor) out.push(i); });
  return out;
}
// Đổi dòng i sang bản `item` (chèn đúng chỗ của bản mới), giữ SL / ghi chú / SL gõ tay; bản mới đã có trên báo giá => cộng SL vào dòng đó.
export function swapLine(lines, i, item, cols, pos) {
  const old = (lines || [])[i];
  if (!old) return lines;
  const r = insertModel(removeLineAt(lines, i), item, cols, pos);
  return r.lines.map((l, j) => {
    if (j !== r.index) return l;
    if (!r.added) return { ...l, quantity: qtyText(qtyNum(l.quantity) + qtyNum(old.quantity)) };
    return { ...l, quantity: old.quantity, note: old.note || '', ...(old.qtyManual ? { qtyManual: true } : {}) };
  });
}
// Mã model của một dòng bảng giá: trường model (dòng thêm trong phiên này), chữ sau "Model:", hoặc cả ô nếu chỉ là một từ.
export function lineModel(l) {
  if (l && l.model) return l.model;
  const d = oneLine(l && l.description);
  const m = /Model:\s*(\S+)/i.exec(d);
  if (m) return m[1];
  return d && !/\s/.test(d) ? d : null;
}
// Hàng i (dòng gõ tay vừa gõ mã) => bỏ hàng đó rồi chèn model + dòng cha như insertModel; SL đã gõ ở hàng đó được giữ.
export function replaceTyped(lines, i, item, cols, pos) {
  const typed = (lines || [])[i];
  if (isSized(item)) {   // cửa gió: hàng đã gõ thành dòng model kèm dòng cha (Owner 18/12/2026), giữ SL đã gõ
    const qty = typed && String(typed.quantity || '').trim();
    const r = insertFlat((lines || []).filter((_, j) => j !== i), item, cols, pos);
    if (!r.added || !qty) return r;
    return { ...r, lines: r.lines.map((l, j) => (j === r.index ? { ...l, quantity: typed.quantity } : l)) };
  }
  const r = insertModel((lines || []).filter((_, j) => j !== i), item, cols, pos);
  const qty = typed && String(typed.quantity || '').trim();
  if (!r.added || !qty) return r;
  return { ...r, lines: r.lines.map((l, j) => (j === r.index ? { ...l, quantity: typed.quantity } : l)) };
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
    if (!oneLine(l.description) && !String(l.quantity || '').trim() && !String(l.unitPriceVnd || '').trim()) return '';   // hàng trống của bảng tính
    t += 1;
    return String(t);
  });
}

// ───── Hàng đi kèm (docs/PRICE_LIST_DESIGN.md mục 2.5; Owner chốt 6 câu 11/12/2026) ─────
// rules: GET /price-lists/accessories => [{ group, optional, on, sources: [khoá model], target: model như kết quả tìm }].
// sel: { khoá hàng đi kèm: bật/tắt }. Quy tắc cùng `group` là các lựa chọn thay nhau (chọn một, hoặc không chọn).
// Dòng đi kèm: SL = tổng SL các dòng model nguồn; cờ acc / qtyManual chỉ ở giao diện (toSaveBody không gửi).
const qtyNum = (q) => {
  let t = String(q == null ? '' : q).replace(/\s+/g, '');
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  const n = Number(t);
  return t && Number.isFinite(n) && n > 0 ? n : 0;
};
const qtyText = (n) => String(Math.round(n * 1000) / 1000).replace('.', ',');
const plItemAt = (lines, key) => lines.findIndex((l) => l.kind === 'ITEM' && l.priceKey === key);

export function accDefaults(rules) {
  const sel = {};
  for (const r of rules || []) sel[r.target.key] = !r.optional || !!r.on;
  return sel;
}
// Bật một lựa chọn => tắt các lựa chọn khác cùng nhóm; tắt => chỉ tắt nó.
export function accChoose(rules, sel, key, on) {
  const me = (rules || []).find((r) => r.target.key === key);
  const out = { ...sel, [key]: !!on };
  if (me && on) for (const r of rules) if (r.group === me.group && r.target.key !== key) out[r.target.key] = false;
  return out;
}
const sumOf = (lines, keys) => { const set = new Set(keys); let n = 0; for (const l of lines) if (l.kind === 'ITEM' && l.priceKey && set.has(l.priceKey)) n += qtyNum(l.quantity); return n; };

// Đưa bảng về đúng quy tắc: thêm / sửa SL / bỏ dòng đi kèm. Không có gì đổi => trả đúng mảng `lines` cũ.
// SL gõ tay (qtyManual) được giữ; gõ 0 => bỏ dòng và tắt quy tắc; người lập tắt hẳn quy tắc => bỏ dòng dù SL gõ tay. Quy tắc tắt hoặc tổng nguồn = 0 => bỏ dòng đi kèm (dòng người lập tự thêm
// bằng ô "Thêm model" mà quy tắc vẫn bật thì giữ).
export function syncAccessories(lines, rules, sel, cols, pos) {
  let out = lines || []; let s = sel || {}; const p = { ...(pos || {}) };
  for (const r of rules || []) {
    const key = r.target.key; const at = plItemAt(out, key); const want = !!s[key];
    if (at >= 0 && out[at].qtyManual && want) {
      if (String(out[at].quantity || '').trim() !== '' && qtyNum(out[at].quantity) === 0) { out = removeLineAt(out, at); s = { ...s, [key]: false }; }
      continue;
    }
    const n = want ? sumOf(out, r.sources) : 0;
    if (n > 0) {
      const text = qtyText(n);
      if (at >= 0) { if (out[at].quantity !== text) out = out.map((l, j) => (j === at ? { ...l, quantity: text } : l)); continue; }
      const ins = insertModel(out, r.target, cols, p);
      out = ins.lines.map((l, j) => (j === ins.index ? { ...l, quantity: text, acc: true } : l));
      for (const x of r.target.path || []) p[x.key] = x.seq;
      p[key] = r.target.seq;
    } else if (at >= 0 && (out[at].acc || !want)) out = removeLineAt(out, at);
  }
  return { lines: out, sel: s, pos: p };
}

// Mở lại bản nháp đã có hàng đi kèm: dòng có sẵn => bật quy tắc đó (tắt các lựa chọn khác cùng nhóm); nguồn có SL mà không có dòng => coi như
// người lập đã tắt. SL khác số tự tính => coi là gõ tay (giữ).
export function accFromLines(rules, lines) {
  let sel = accDefaults(rules); const cur = lines || [];
  for (const r of rules || []) {
    if (plItemAt(cur, r.target.key) >= 0) sel = accChoose(rules, sel, r.target.key, true);
  }
  for (const r of rules || []) {
    const key = r.target.key;
    if (plItemAt(cur, key) < 0 && sumOf(cur, r.sources) > 0 && !(rules.some((o) => o.group === r.group && o.target.key !== key && plItemAt(cur, o.target.key) >= 0))) sel = { ...sel, [key]: false };
  }
  const out = cur.map((l) => {
    const r = l.kind === 'ITEM' && l.priceKey ? (rules || []).find((x) => x.target.key === l.priceKey) : null;
    if (!r) return l;
    return qtyText(sumOf(cur, r.sources)) === String(l.quantity || '').trim() ? { ...l, acc: true } : { ...l, qtyManual: true };
  });
  return { sel, lines: out };
}

// Ô chọn hiện dưới "Thêm model": quy tắc CÓ ô chọn trong tệp mà báo giá đang có model nguồn (hoặc đã có dòng đi kèm), gom theo nhóm (thứ tự tệp).
// Quy tắc không ô chọn (luôn kèm) không cần ô chọn — dòng tự hiện / tự bỏ theo SL nguồn.
export function accChoices(rules, lines) {
  const cur = lines || []; const groups = new Map();
  for (const r of rules || []) {
    if (!r.optional) continue;
    if (!groups.has(r.group)) groups.set(r.group, []);
    groups.get(r.group).push(r);
  }
  return Array.from(groups.values()).filter((g) => g.some((r) => sumOf(cur, r.sources) > 0 || plItemAt(cur, r.target.key) >= 0));
}

// Trang Bảng giá (Quản trị): một dòng mô tả quy tắc của bản nháp / bản đang dùng (GET /price-lists/:code/versions/:id => accessories).
// Họ model = phần chữ đầu của mã (FXSQ80PAVE9 => FXSQ) để danh sách vài trăm model vẫn đọc được.
const FIX_TEXT = { CHECKBOX_OWN_ROW: 'ô chọn của chính hàng', NAMED_MODELS: 'chỉ các model ghi trong ô', NAMED_FAMILIES: 'bỏ họ model không ghi trong ô' };
export function accRuleText(a, all) {
  const fam = Array.from(new Set((a.sourceModels || []).map((m) => (/^[A-Za-z]+/.exec(m) || [m])[0].toUpperCase())));
  const mates = (all || []).filter((b) => b !== a && b.optional && b.group === a.group).map((b) => b.target.model);
  const parts = ['Hàng ' + a.target.seq, a.target.model, a.optional ? 'có ô chọn, mặc định ' + (a.on ? 'bật' : 'tắt') : 'luôn kèm'];
  if (mates.length) parts.push('chọn một với ' + mates.join(', '));
  parts.push('SL = tổng ' + (a.sourceModels || []).length + ' model: ' + fam.join(', '));
  if ((a.fixes || []).length) parts.push('đã chỉnh theo chữ trong ô: ' + a.fixes.map((f) => (FIX_TEXT[f.code] || f.code) + ' (' + f.detail + ')').join('; '));
  return parts.join(' · ');
}

// ───── Bảng giá theo kích thước (cửa gió nhựa — docs/PRICE_LIST_DESIGN.md mục 8, Owner chốt 18/12/2026) ─────
// Mã có KT mặt (faceSize): chèn PHẲNG (không dòng cha), điền KT mặt / KT cổ; cửa dài ngoài bảng do máy chủ tính sẵn (derivedFrom = KT của cửa 1000 gốc,
// priceKey vẫn là khoá cửa 1000) => cùng khoá khác KT là hai dòng khác nhau. Đơn giá = ROUNDUP(giá mua × hệ số lưới (mặc định 1,2), -3);
// máy chủ tính lại khi lưu (price-list.sized.ts). Dòng giữ plFace (KT đã tính giá), minSellVnd, markup, filterFor — chỉ ở giao diện, không gửi lên.
export const isSized = (it) => !!(it && it.faceSize);
export const sizeText = (s) => String(s == null ? '' : s).trim().replace(/\s*[x×X*]\s*/g, 'x').replace(/\s+/g, '');
export const familyOf = (m) => oneLine(String(m || '').replace(/-?\d{2,5}\s*[x×]\s*\d{2,4}/i, '')).toUpperCase();
const isFilterModel = (m) => /^LUOI\s/i.test(String(m || ''));
// Dòng lưới của báo giá: mã LUOI…, hoặc (mở lại từ máy chủ, không có mã) có hệ số riêng mà không có giá tối thiểu — chỉ lưới có hệ số riêng.
export const isFilterRow = (l) => !!(l && l.kind === 'ITEM' && l.priceKey && (isFilterModel(l.model) || (l.markup && !String(l.minSellVnd || '').trim())));
// Owner 18/12/2026: SL lưới = nửa SL cửa, lẻ thì giảm 1 (3 → 1, 5 → 2); ít nhất 1 vì SL phải > 0. Người lập sửa tay được.
export function filterQty(q) {
  const t = String(q == null ? '' : q).trim().replace(/\./g, '').replace(',', '.');
  const n = Number(t);
  if (!t || !Number.isFinite(n) || n <= 0) return '';
  return String(Math.max(1, Math.floor(n / 2)));
}
const shownModel = (it) => (it && it.derivedFrom && it.faceSize ? String(it.model).replace(it.derivedFrom, it.faceSize) : it && it.model);
// Cột KT mặt / KT cổ của loại báo giá (theo tên cột, không phân biệt dấu).
export function sizeCols(cols) {
  const out = { face: null, neck: null };
  for (const c of Array.isArray(cols) ? cols : []) {
    const n = fold(c.label) + ' ' + fold(c.key);
    if (!out.face && FACE_COL.test(n)) out.face = c.key; else if (!out.neck && NECK_COL.test(n)) out.neck = c.key;
  }
  return out;
}
// KT mặt của dòng theo cột riêng (mở lại bản nháp: không có danh sách cột => khoá kiểu kt_mat).
export function faceOfExtra(extra, cols) {
  const e = extra || {};
  const k = sizeCols(cols).face || Object.keys(e).find((x) => FACE_COL.test(fold(x)));
  return k ? sizeText(e[k]) : '';
}
const toScaled = (t) => { const [i, f = ''] = t.split('.'); return BigInt(i) * PF_SCALE + BigInt((f + '0000').slice(0, 4)); };
// Giá mua × hệ số riêng × hệ số lợi nhuận, làm tròn LÊN nghìn; markup trống => như profitUnitPrice.
export function markedUnitPrice(cost, markup, factor) {
  if (!markup) return profitUnitPrice(cost, factor);
  const c = String(cost == null ? '' : cost).replace(/\D/g, '');
  const pf = parseProfitFactor(factor); const mk = String(markup).trim().replace(',', '.');
  if (!c || pf === null || !/^\d{1,5}(\.\d{1,4})?$/.test(mk)) return '';
  const den = PF_SCALE * PF_SCALE * 1000n;
  return groupVnd(((BigInt(c) * toScaled(mk) * toScaled(pf) + den - 1n) / den) * 1000n);
}
// Giá gợi ý của một kết quả tìm (ô "Thêm model").
export const itemUnitPrice = (it, factor, filterFactor = FILTER_FACTOR_DEFAULT, tier = TIER_DEFAULT) => (it && it.tierPrices ? tierUnitPrice(tierOf(it.tierPrices, tier), factor) : it && isFilterModel(it.model) ? (it.costVnd && parseProfitFactor(filterFactor) !== null ? profitUnitPrice(it.costVnd, parseProfitFactor(filterFactor)) : '') : it && it.minSellVnd ? minUnitPrice(it.minSellVnd, factor) : it && it.costVnd ? markedUnitPrice(it.costVnd, it.markup, factor) : '');
// Owner 18/12/2026: đơn giá cửa gió = "Giá tối thiểu bán ra cho khách hàng trực tiếp" × hệ số lợi nhuận, luôn làm tròn lên nghìn
// (giá tối thiểu của cửa dài đã nhân chiều dài, chưa tròn). Mirror sizedSellPrice (price-list.sized.ts).
export function minUnitPrice(min, factor) {
  const c = String(min == null ? '' : min).replace(/\D/g, '');
  const pf = parseProfitFactor(factor);
  if (!c || pf === null) return '';
  const den = PF_SCALE * 1000n;
  return groupVnd(((BigInt(c) * toScaled(pf) + den - 1n) / den) * 1000n);
}
const keyOf = (l) => l.priceKey + '|' + (l.plFace || '');
// Bảng giá theo kích thước: chèn kèm dòng cha như VRV (Owner 18/12/2026 "hiện thư mục cha"), trừ dòng cha trùng tên hàng (cấp 3 của tệp AMIV
// là chính tên hàng, in ra sẽ lặp). Cùng mã khác KT mặt (cửa dài tính từ cửa 1000) là dòng riêng.
function insertFlat(cur0, item, cols, pos, pending = null) {
  const line = pending || modelLine(item, cols);
  const at = pending ? -1 : cur0.findIndex((l) => l.kind === 'ITEM' && isPl(l) && keyOf(l) === keyOf(line));
  if (at >= 0) return { lines: cur0, index: at, added: false };
  const p = { ...(pos || {}) };
  const nodes = (item.path || []).filter((n) => fold(oneLine(n.label)) !== fold(oneLine(item.description)));
  for (const n of nodes) p[n.key] = n.seq;
  if (p[item.key] === undefined) p[item.key] = item.seq;
  const cur = cur0.slice();
  for (const n of nodes) {
    if (cur.some((l) => l.kind === 'SECTION' && l.priceKey === n.key)) continue;
    cur.splice(slot(cur, n.seq, p), 0, sectionLine(n));
  }
  const parent = nodes.length ? nodes[nodes.length - 1].key : null;
  const pi = parent ? cur.findIndex((l) => l.kind === 'SECTION' && l.priceKey === parent) : -1;
  // Chèn ngay sau dòng cùng loại (cùng tên hàng) gần nhất và lưới đi kèm dòng đó; không có thì sau dòng bảng giá cuối cùng.
  const same = (l) => l.kind === 'ITEM' && isPl(l) && oneLine(l.description).toLowerCase() === oneLine(line.description).toLowerCase();
  const isFilterLine = (l) => l.kind === 'ITEM' && isPl(l) && (!!l.filterFor || isFilterModel(l.model) || /^lưới lọc/i.test(oneLine(l.description)));
  let i;
  if (pi >= 0) {   // cuối nhóm cha: tới dòng nhóm kế tiếp cùng cấp hoặc cấp trên
    const lv = cur[pi].sectionLevel || 1; i = pi + 1;
    for (let j = pi + 1; j < cur.length && !(cur[j].kind === 'SECTION' && (cur[j].sectionLevel || 1) <= lv); j += 1) if (cur[j].kind === 'SECTION' || isPlx(cur[j])) i = j + 1;
  } else { i = 0; cur.forEach((l, j) => { if (isPlx(l)) i = j + 1; }); }
  if (!isFilterModel(item.model)) {   // ngay sau dòng cùng loại gần nhất (trong nhóm cha nếu có) và lưới của nó
    const lo = pi >= 0 ? pi : 0; let k = -1;
    cur.forEach((l, j) => { if (j >= lo && j < i && same(l)) k = j; });
    if (k < 0 && pi < 0) cur.forEach((l, j) => { if (same(l)) k = j; });
    if (k >= 0) { i = k + 1; while (i < cur.length && isFilterLine(cur[i])) i += 1; }
  }
  const out = cur; out.splice(i, 0, line);
  return { lines: out, index: i, added: true };
}
// Chỉ số các dòng có đơn giá dưới giá bán tối thiểu (cảnh báo đỏ, vẫn lưu được — Owner 18/12/2026).
const vndNum = (s) => { const t = String(s == null ? '' : s).replace(/\D/g, ''); return t ? BigInt(t) : null; };
export function belowMin(lines) {
  const out = [];
  (lines || []).forEach((l, i) => {
    if (!l || l.kind !== 'ITEM' || !isPl(l)) return;
    const p = vndNum(l.unitPriceVnd); const m = vndNum(l.minSellVnd);
    if (p !== null && m !== null && p < m) out.push(i);
  });
  return out;
}
// Lưới lọc đi theo cửa: chuỗi tìm lưới cùng họ, cùng KT; chọn đúng lưới của họ đó.
export const filterQuery = (door) => 'lưới ' + familyOf(door.model) + ' ' + door.faceSize;
export function pickFilter(items, door) {
  const fam = 'LUOI ' + familyOf(door.model);
  return (Array.isArray(items) ? items : []).find((it) => isFilterModel(it.model) && familyOf(it.model) === fam) || null;
}
// Chèn lưới ngay sau dòng cửa i, cùng SL; filterFor nối lưới với cửa (khoá + KT) để SL đi theo / cửa bị xoá thì lưới bỏ theo.
export function addFilterAfter(lines, i, filter, cols) {
  const door = (lines || [])[i];
  if (!door) return lines;
  const out = lines.slice();
  out.splice(i + 1, 0, { ...modelLine(filter, cols), quantity: filterQty(door.quantity), filterQtyFrom: door.quantity || '', filterFor: keyOf(door) });
  return out;
}
export function syncFilters(lines) {
  const cur = lines || []; let changed = false;
  const doors = new Map(); for (const l of cur) if (l.kind === 'ITEM' && isPl(l) && !l.filterFor) doors.set(keyOf(l), l);
  const out = [];
  for (const l of cur) {
    if (!l.filterFor) { out.push(l); continue; }
    const d = doors.get(l.filterFor);
    if (!d) { changed = true; continue; }
    // SL lưới = nửa SL cửa (filterQty); người lập đã sửa tay (SL khác nửa SL cửa lần trước) thì giữ nguyên.
    const dq = d.quantity || ''; const from = l.filterQtyFrom;
    if (from !== undefined && from === dq) { out.push(l); continue; }
    const auto = from === undefined || (l.quantity || '') === filterQty(from);
    changed = true; out.push({ ...l, filterQtyFrom: dq, ...(auto ? { quantity: filterQty(dq) } : {}) });
  }
  return changed ? out : cur;
}
// Dòng cửa / lưới mà người lập đã gõ KT mặt khác KT đã tính giá (dạng D x R) => cần tra lại bảng giá.
export function pendingResize(lines, cols) {
  const out = [];
  (lines || []).forEach((l, i) => {
    if (!l || l.kind !== 'ITEM' || !((isPl(l) && l.plFace) || (!isPl(l) && l.plFamily))) return;   // dòng chờ KT (gõ họ mã) cũng tra
    const face = faceOfExtra(l.extra, cols);
    if (!face || face === l.plFace || !/^\d{2,5}x\d{2,4}$/.test(face)) return;
    out.push({ index: i, face, query: (isFilterModel(l.model) ? 'lưới ' : '') + familyOf(l.model).replace(/^LUOI\s+/, '') + ' ' + face });
  });
  return out;
}
// Dòng i nhận bản `item` (kết quả tra lại theo KT mới): giá mua, giá tối thiểu, KT mặt / cổ, mã; giữ SL, ghi chú, liên kết lưới.
export function resizeLine(line, item, cols) {
  const n = modelLine(item, cols);
  return { ...line, priceKey: n.priceKey, model: n.model, costPriceVnd: n.costPriceVnd, unitPriceVnd: n.unitPriceVnd, minSellVnd: n.minSellVnd, markup: n.markup, plFace: n.plFace, extra: { ...(line.extra || {}), ...n.extra } };
}
// Dòng i nhận KT mới; lưới đi theo cửa đó đổi liên kết sang KT mới và nhận KT mặt mới (sẽ được tra lại như một dòng đổi KT).
export function resizeAt(lines, i, item, cols) {
  const cur = lines || []; const old = cur[i];
  if (!old) return lines;
  const next = resizeLine(old, item, cols);
  const fk = sizeCols(cols).face;
  return cur.map((l, j) => {
    if (j === i) return next;
    if (old.filterFor || !l.filterFor || l.filterFor !== keyOf(old)) return l;
    return { ...l, filterFor: keyOf(next), extra: fk ? { ...(l.extra || {}), [fk]: next.plFace } : l.extra };
  });
}

// ───── Gõ họ mã cửa gió trong ô Nội dung (Owner 18/12/2026: gõ "AMS-NB" => hiện dòng cha; nhập KT mặt => tính giá) ─────
// Họ = mã bỏ KT. Họ đúng bằng chữ gõ trước; không có => các họ bắt đầu bằng chữ gõ + "-", lấy họ đứng trước trong bảng giá (số hàng nhỏ nhất).
export function pickFamily(items, text) {
  const t = codeOf(text); if (!t) return null;
  const fams = new Map();
  for (const it of Array.isArray(items) ? items : []) {
    if (!it || !isSized(it) || isFilterModel(it.model)) continue;
    const fam = familyOf(it.model); const c = codeOf(fam);
    if (c !== t && !c.startsWith(t + '-')) continue;
    const cur = fams.get(fam);
    if (!cur || (it.seq ?? Infinity) < (cur.seq ?? Infinity)) fams.set(fam, it);
  }
  if (!fams.size) return null;
  const list = [...fams.entries()].sort((a, b) => (codeOf(b[0]) === t) - (codeOf(a[0]) === t) || (a[1].seq ?? Infinity) - (b[1].seq ?? Infinity));
  return { family: list[0][0], item: list[0][1], others: list.slice(1).map((x) => x[0]) };
}
// Hàng i (chữ đã gõ) => dòng chờ KT mặt của họ đó, kèm dòng cha; chưa có khoá, chưa có giá (nhập KT mặt => pendingResize tra giá).
export function insertFamily(lines, i, item, family, cols, pos) {
  const typed = (lines || [])[i];
  const base = modelLine(item, cols);
  const blank = Object.fromEntries(Object.keys(base.extra || {}).map((k) => [k, '']));
  const qty = typed && String(typed.quantity || '').trim() ? typed.quantity : '';
  const pending = { ...base, priceKey: null, plFace: '', model: family, plFamily: family, unitPriceVnd: '', costPriceVnd: '', minSellVnd: '', extra: blank, quantity: qty };
  return insertFlat((lines || []).filter((_, j) => j !== i), item, cols, pos, pending);
}

// ───── Gợi ý ngay dưới ô Nội dung của bảng (Owner 21/12/2026) ─────
// Chỉ dòng hàng gõ tay (chưa lấy từ bảng giá), gõ từ 2 ký tự.
export const wantsSuggest = (line) => !!line && line.kind === 'ITEM' && !line.priceKey && String(line.description || '').trim().length >= 2;
// Phím khi danh sách gợi ý đang mở: mũi tên lên / xuống chọn hàng, Enter lấy hàng đang chọn, Esc đóng; null => để bảng xử lý như thường.
// active = -1 (gợi ý gần đúng chưa chọn hàng nào) => Enter không tự lấy.
export function suggestKey(key, count, active) {
  if (!count) return null;
  if (key === 'ArrowDown') return { act: 'move', active: Math.min(active + 1, count - 1) };
  if (key === 'ArrowUp') return { act: 'move', active: Math.max(active - 1, 0) };
  if (key === 'Enter') return active >= 0 && active < count ? { act: 'pick', index: active } : null;
  if (key === 'Escape') return { act: 'close' };
  return null;
}

// ── AI đọc tệp: tự khớp dòng AI điền với bảng giá (Owner 21/12/2026) ──
// Mỗi dòng AI điền (chưa có model) được dò trong bảng giá của loại báo giá: trước bằng cả câu, rồi bằng từng mã có chữ lẫn số
// (FXSQ80PAVE9, RXMQ5AVE…). Chỉ nhận khi chắc chắn (pickTyped: trùng đúng mã, hoặc tìm chính xác ra đúng một model); còn lại để
// nguyên dòng và đánh dấu aiPl = 'miss' để người lập chọn (gõ vào ô Nội dung có gợi ý). Giá do CRM lấy từ bảng giá, không qua AI.
const AI_CODE = /[A-Za-z0-9][A-Za-z0-9\-/.]{4,}/g;
// Cụm giống mã model: có cả chữ lẫn số, từ 5 ký tự; bỏ số đo kèm đơn vị (1200mm, 28.000BTU) và kích thước trần (600x600).
export function codeTokens(text) {
  const t = oneLine(text).slice(0, 300);
  return Array.from(new Set((t.match(AI_CODE) || []).map((w) => w.replace(/[.,]+$/, '')).filter((w) => w.length >= 5 && /[A-Za-z]/.test(w) && /\d/.test(w) && !/^\d[\d.,]*[A-Za-z]+$/.test(w) && !/^\d+(?:[xX*]\d+)+$/.test(w))));
}
export function aiQueries(text) {
  const t = oneLine(text).slice(0, 120);
  if (t.length < 2) return [];
  return Array.from(new Set([t, ...codeTokens(t)])).slice(0, 3);
}
export const nextAiMatch = (lines) => (lines || []).findIndex((l) => !!l && l.ai && l.kind === 'ITEM' && !l.priceKey && !l.aiPl && String(l.description || '').trim().length >= 2);
export function aiMatched(lines) {
  let hit = 0; let miss = 0;
  for (const l of lines || []) { if (!l || !l.ai || l.kind !== 'ITEM') continue; if (l.priceKey) hit++; else if (l.aiPl === 'miss') miss++; }
  return { hit, miss };
}
// Dòng AI ở hàng i => model `item` của bảng giá (replaceTyped: kèm dòng cha, giữ SL). Dòng model và dòng cha MỚI thêm vẫn mang dấu AI
// để "Hoàn tác" gỡ được. item rỗng, hoặc model đã có trong báo giá => giữ nguyên dòng, đánh dấu aiPl = 'miss' (không gộp, không mất SL).
export function aiReplace(lines, i, item, cols, pos) {
  const cur = lines || [];
  const miss = () => ({ lines: cur.map((l, j) => (j === i ? { ...l, aiPl: 'miss' } : l)), index: i, added: false });
  if (!item) return miss();
  const r = replaceTyped(cur, i, item, cols, pos);
  if (!r.added) return miss();
  const had = new Set(cur.filter((l) => l.kind === 'SECTION' && l.priceKey).map((l) => l.priceKey));
  return { ...r, lines: r.lines.map((l, j) => (j === r.index ? { ...l, ai: true, aiPl: 'hit' } : l.kind === 'SECTION' && l.priceKey && !had.has(l.priceKey) ? { ...l, ai: true } : l)) };
}
