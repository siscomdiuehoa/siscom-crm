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
export function applyProfitFactor(lines, factorText) {
  const pf = parseProfitFactor(factorText);
  if (pf === null) return lines;
  let changed = false;
  const out = (lines || []).map((l) => {
    if (!l || l.kind !== 'ITEM' || !l.priceKey || !String(l.costPriceVnd || '').trim()) return l;
    const p = profitUnitPrice(l.costPriceVnd, pf);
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
  }
  return out;
}

const sectionLine = (node) => ({ kind: 'SECTION', description: oneLine(node.label), unit: '', note: '', extra: {}, quantity: '', unitPriceVnd: '', vatPercent: null, costPriceVnd: '', priceKey: node.key, sectionLevel: node.level });
const modelLine = (item, cols) => ({
  kind: 'ITEM', description: oneLine(item.description || item.model), unit: item.unit || 'Bộ', note: '', extra: plExtra(cols, item),
  quantity: '', unitPriceVnd: item.unitPriceVnd ? liveVnd(item.unitPriceVnd) : '', vatPercent: item.vatPercent === 8 || item.vatPercent === 10 ? item.vatPercent : null,
  costPriceVnd: item.costVnd ? liveVnd(item.costVnd) : '', priceKey: item.key, sectionLevel: null, model: item.model,   // giá vốn chỉ để xem; máy chủ lấy lại khi lưu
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

// Chữ người lập gõ trong ô Nội dung => model của kết quả tìm: trùng đúng mã (bỏ khoảng trắng, không phân biệt hoa thường) trước;
// chỉ một kết quả => chính nó; nhiều kết quả mà không trùng mã nào => null (người lập chọn trong ô "Thêm model").
const codeOf = (s) => String(s == null ? '' : s).replace(/\s+/g, '').toUpperCase();
// Mã có ở nhiều hệ (dàn lạnh VRV-S / VRV — Owner 12/12/2026) => chọn theo dàn nóng đang có trên báo giá (pickVariant; `lines` tuỳ chọn).
export function pickTyped(items, text, lines = []) {
  const t = codeOf(text); const list = Array.isArray(items) ? items : [];
  if (!t) return null;
  const same = list.filter((it) => codeOf(it.model) === t);
  if (same.length > 1) return pickVariant(same, lines);
  return same[0] || (list.length === 1 ? list[0] : null);
}
export const sameCode = (a, b) => !!codeOf(a) && codeOf(a) === codeOf(b);

// ───── Dàn lạnh trùng mã ở hai hệ (Owner 12/12/2026) ─────
// Tệp có hệ "mini VRV-S" và hệ "VRV" cùng nhiều mã dàn lạnh nhưng giá khác nhau. Bản của một hệ chỉ dùng khi báo giá có dàn nóng của hệ đó;
// chưa có dàn nóng nào => bản của hệ SAU trong tệp (hệ VRV). Dàn nóng = model dưới dòng cha cấp 2 có nhãn bắt đầu "Dàn nóng".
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
// cands: các model cùng mã (kết quả tìm). Đúng một hệ có dàn nóng => bản của hệ đó; không hệ nào => bản đứng sau cùng trong tệp; nhiều => null.
export function pickVariant(cands, lines) {
  const list = Array.isArray(cands) ? cands : [];
  if (list.length <= 1) return list[0] || null;
  const has = outdoorSystems(lines);
  const hit = list.filter((it) => has.has(((it.path || [])[0] || {}).key));
  if (hit.length === 1) return hit[0];
  if (hit.length > 1) return null;
  return list.reduce((a, b) => (b.seq > a.seq ? b : a));
}
// Chỉ số các dòng dàn lạnh (không dưới "Dàn nóng") thuộc hệ chưa có dàn nóng — cần xem lại có bản của hệ khác hợp hơn không.
export function variantCandidates(lines) {
  const has = outdoorSystems(lines); const out = [];
  places(lines).forEach((p, i) => { if (p && !p.outdoor && !has.has(p.sys)) out.push(i); });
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
