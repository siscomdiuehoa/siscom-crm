import React from 'react';
import { Button, Checkbox, IconButton, Input, Select } from '../../ds/index.js';
import { ApiErrorBox } from '../customers/ApiListStatus.jsx';
import { useCustomerApiState } from '../customers/useCustomerApi.js';
import { addDays } from './quoteQuickCreate.js';
import { applyAiFill, undoAiFill } from './quoteAiFill.js';
import { SALE_KEYS, SALE_LABELS, isPriced, pricingInfo, reprice, calcParams, liveRate, vnDec, editQty } from './quotePricing.js';
import { clearedLines, hasLineContent, colMinCh, sideStep, insertAbovePinned, isBlankLine, padLines, rowIndex, starterLines, starterOf, parseGrid, pasteGrid, remapLineErrors, stripBlank } from './quoteSheet.js';
import { emptyLine, fmtVnd, fromVersion, headerLabels, moveLine, previewMargin, previewTotals, MAX_LINES, liveVnd, isTypedInput } from './quotesModel.js';
import { applyProfitFactor, accChoices, accChoose, accFromLines, insertModel, isOutdoorItem, lineModel, needsPositions, outdoorSystems, pickTyped, pickVariant, plNumbers, removeLineAt, replaceTyped, sameCode, suggestKey, swapLine, syncAccessories, variantCandidates, wantsSuggest } from './priceListModel.js';
import { addFilterAfter, belowMin, faceOfExtra, familyOf, filterQuery, FILTER_FACTOR_DEFAULT, insertFamily, isSized, pendingResize, pickFamily, pickFilter, PROFIT_FACTOR_DEFAULT, resizeAt, sizeCols, syncFilters } from './priceListModel.js';
import { applyTier, TIER_DEFAULT, TIER_OPTIONS, aiMatched, aiQueries, aiReplace, nextAiMatch } from './priceListModel.js';
import { ModelSuggestList, PriceModelPicker, suggestPrice } from './PriceModelPicker.jsx';

// Báo giá Q7: màn hình SOẠN bản nháp (docs/QUOTES_DESIGN.md mục 8 điểm 2, mục 10). Hai khối đầu trang; bảng dòng hàng nhập trực tiếp với các cột
// riêng của loại (dòng hàng / dòng tiêu đề nhóm, đổi thứ tự, xoá; VAT chung hoặc theo từng dòng); các dòng tổng TẠM TÍNH bằng BigInt (số chính thức
// là số máy chủ trả về sau khi lưu); câu chào, điều khoản, thông tin tài khoản. Điện thoại: mỗi dòng một thẻ.
// Giá vốn và lãi gộp chỉ hiện khi máy chủ báo costVisible (người tạo phiên bản / Quản trị CRM — mục 7.3; báo giá có dòng từ bảng giá:
// mọi người đọc được phiên bản — Owner 12/12/2026, docs/PRICE_LIST_DESIGN.md mục 5).
const VAT_OPTIONS = [{ value: '8', label: 'VAT 8 %' }, { value: '10', label: 'VAT 10 %' }];
const cellStyle = { padding: '4px', verticalAlign: 'top' };
const thStyle = { padding: '6px 4px', textAlign: 'left', font: 'var(--type-caption)', color: 'var(--text-3)', fontWeight: 600, whiteSpace: 'nowrap' };
const errText = (e) => (e ? <div role="alert" style={{ font: 'var(--type-caption)', color: 'var(--error-text)', marginTop: 2 }}>{e}</div> : null);

// Các ô đầu trang (khách hàng, người báo giá, ngày) được giữ khi trang "Tạo báo giá" đổi loại báo giá.
const HEAD_KEYS = ['clientName', 'clientContact', 'clientCompany', 'clientPhone', 'clientEmail', 'clientAddress', 'projectName', 'quoterName', 'quoterTitle', 'quoterPhone', 'quoterEmail', 'quoteDate', 'validUntil'];

// clientTop / linesTop (tuỳ chọn): nội dung trang "Tạo báo giá" chèn vào đầu khối "Khách hàng" (ô tìm khách) và đầu khối dòng hàng.
// headFields (tuỳ chọn): các ô của trang chèn vào lưới khối Khách hàng, sau Địa chỉ, trước Điện thoại / Email (Owner 17/12/2026: Loại báo giá, Hạng mục).
// submit (tuỳ chọn): trang "Tạo báo giá" (mục 27) tự lo việc lưu — biểu mẫu chưa gắn với báo giá nào trên máy chủ (q = null).
// aiFill / aiUndo / onAiFilled (tuỳ chọn, trang "Tạo báo giá" — AI đọc tệp, Owner chốt 10/12/2026): xem hiệu ứng ngay dưới `prefill`.
export function QuoteEditor({ ui, q, v, onSaved, submit = null, busy: extBusy = false, saveDisabled = false, saveLabel = 'Lưu nháp', autoFillNote = null, prefill = null, clientTop = null, headFields = null, linesTop = null, quoterNote = null, notesNote = null, minRows = 0, onHead = null, locked = false, aiFill = null, aiUndo = 0, onAiFilled = null, onAiUndone = null, priceTemplateId = null, linesRef = null }) {
  const ctl = ui.customerApi.quotes;
  const s = useCustomerApiState(ctl);
  // locked (BIZ-02 PR B, trang "Tạo báo giá"): lần lưu đang gửi / chưa rõ / chưa xác minh => khoá MỌI ô và nút lưu (B2), nhưng nút lưu không quay "đang lưu".
  const busy = !!s.busy || extBusy || locked;
  // Hàng mặc định của loại báo giá (mục 32, chỉ có ở bản nháp của trang "Tạo báo giá"): bảng mở đúng số hàng của loại, hàng điền sẵn ghim ở cuối.
  const st = starterOf(v); const sheet = !!minRows || !!st;
  const seedLines = (n) => { if (st) n.lines = n.lines.concat(starterLines(st)); if (sheet) n.lines = padLines(n.lines, minRows ? (st ? st.rows : minRows) : n.lines.length); };
  // minRows (tuỳ chọn, trang "Tạo báo giá"): bảng mở sẵn chừng ấy hàng trống để gõ như bảng tính; hàng trống không được kiểm / gửi khi lưu.
  const [f, setF] = React.useState(() => { const n = fromVersion(v); seedLines(n); return n; });
  const [errs, setErrs] = React.useState({});
  const [error, setError] = React.useState(null);
  const [savedAt, setSavedAt] = React.useState(null);
  // Sau khi lưu, trang đưa vào phiên bản máy chủ vừa trả về => biểu mẫu lấy đúng số / dòng của máy chủ (lần đầu đã dựng ở useState).
  const first = React.useRef(true);
  // Trang "Tạo báo giá" (có `submit`): `v` đổi khi người dùng đổi loại báo giá => dựng lại dòng hàng / VAT / câu chào / điều khoản theo loại mới
  // nhưng GIỮ các ô khách hàng, người báo giá và ngày đã gõ.
  React.useEffect(() => {
    if (first.current) { first.current = false; return; }
    setF((x) => { const n = fromVersion(v); if (submit) for (const k of HEAD_KEYS) n[k] = x[k]; seedLines(n); return n; }); setErrs({});
  }, [v]);
  // prefill (tuỳ chọn, trang "Tạo báo giá"): giá trị tự điền cho các ô đầu trang khi chọn khách. Chỉ ghi vào ô đang trống hoặc còn nguyên giá trị
  // tự điền lần trước — ô người dùng đã sửa tay thì giữ. Ô còn nguyên giá trị của bản nháp `v` (câu chào / điều khoản lấy từ loại báo giá) cũng coi là
  // chưa sửa => nhận mặc định người dùng đã ghi nhớ cho loại đó (mục 29).
  const applied = React.useRef({});
  React.useEffect(() => {
    if (!prefill) return;
    const prev = applied.current; applied.current = prefill;
    const base = fromVersion(v);
    setF((x) => { const n = { ...x }; for (const [k, val] of Object.entries(prefill)) { const cur = x[k] || ''; if (cur === '' || cur === (prev[k] || '') || cur === (base[k] || '')) n[k] = val || ''; } return n; });
  }, [prefill]);
  // AI đọc tệp (Owner chốt 10/12/2026): trang đưa vào { head, lines } (mỗi lần một đối tượng mới). Chỉ điền ô đang trống, dòng hàng thay
  // các hàng trống (applyAiFill); ô / dòng được điền có viền màu riêng. Giữ biểu mẫu ngay trước lần điền để "Hoàn tác" (aiUndo tăng) trả lại.
  // Trang không được đổi loại báo giá và đưa aiFill trong CÙNG một lần vẽ (hiệu ứng `v` ở trên dựng lại biểu mẫu).
  const fRef = React.useRef(f); fRef.current = f;
  if (linesRef) linesRef.current = f.lines;   // trang đọc dòng hiện có để quyết định tự chuyển Loại báo giá theo gợi ý AI
  const aiBefore = React.useRef(null);
  const [aiKeys, setAiKeys] = React.useState([]);
  // Nhiều lần điền liên tiếp (điện thoại / email rồi AI) dùng chung MỘT bản chụp: Hoàn tác trả về như trước lần điền đầu tiên.
  // Đổi loại báo giá (hiệu ứng `v`): bản chụp đổi theo — ô đầu trang giữ như trước lần điền, dòng hàng là bảng trống của loại mới.
  React.useEffect(() => {
    if (!aiFill) return;
    const before = fRef.current;
    const r = applyAiFill(before, aiFill);
    if (!aiBefore.current) aiBefore.current = before;
    setF(r.form); setAiKeys((a) => Array.from(new Set(a.concat(r.keys)))); setErrs({}); setSavedAt(null);
    if (onAiFilled) onAiFilled({ keys: r.keys, lineCount: r.lineCount });
  }, [aiFill]);
  React.useEffect(() => {
    const b = aiBefore.current; if (!b) return;
    const n = fromVersion(v); if (submit) for (const k of HEAD_KEYS) n[k] = b[k]; seedLines(n); aiBefore.current = n;
  }, [v]);
  // Hoàn tác: chỉ gỡ phần điền từ tệp (undoAiFill) — giữ mọi thứ người dùng gõ sau đó; báo trang các ô đầu trang đã gỡ.
  React.useEffect(() => {
    if (!aiUndo || !aiBefore.current) return;
    const b = aiBefore.current; const keys = aiKeys;
    setF((x) => undoAiFill(x, b, keys)); aiBefore.current = null; setAiKeys([]); setErrs({}); setSavedAt(null);
    if (onAiUndone) onAiUndone(keys);
  }, [aiUndo]);
  const aiMark = (k) => (aiKeys.includes(k) ? { className: 'sg-control--ai', hint: 'Điền từ tệp của khách — kiểm lại' } : {});
  const cols =Array.isArray(v.columns) ? v.columns : [];
  const H = headerLabels(v);   // tên cột cố định của phiên bản / loại đang chọn (mục 36)
  // Bảng giá (docs/PRICE_LIST_DESIGN.md mục 4): loại báo giá có bảng giá đang dùng => hiện ô "Thêm model". Dòng lấy từ bảng giá có priceKey:
  // đơn giá chỉ để xem (máy chủ tính khi lưu), xoá model cuối cùng của một dòng cha thì dòng cha tự bỏ.
  const [plInfo, setPlInfo] = React.useState(null);
  React.useEffect(() => {
    let live = true; setPlInfo(null);
    if (priceTemplateId && typeof ctl.priceTemplates === 'function') ctl.priceTemplates().then((r) => { if (live && r.ok) setPlInfo((r.data || []).find((x) => x.templateId === priceTemplateId && x.hasActive) || null); });
    return () => { live = false; };
  }, [priceTemplateId]);
  const posRef = React.useRef({});
  // Hàng đi kèm (docs/PRICE_LIST_DESIGN.md mục 2.5; Owner chốt 6 câu 11/12/2026): quy tắc đọc từ công thức cột Số lượng của tệp giá.
  // Gõ SL model nguồn => dòng đi kèm tự thêm / đổi SL / tự bỏ (syncAccessories); SL gõ tay được giữ, xoá trống => tự tính lại, gõ 0 => bỏ.
  const [acc, setAcc] = React.useState(null);   // { rules, sel }
  React.useEffect(() => {
    let live = true; setAcc(null);
    if (plInfo && typeof ctl.priceAccessories === 'function') ctl.priceAccessories(priceTemplateId).then((r) => {
      const rules = live && r.ok && r.data && Array.isArray(r.data.rules) ? r.data.rules : [];
      if (!rules.length) return;
      const base = fRef.current.lines; const init = accFromLines(rules, base);
      setF((x) => (x.lines === base ? { ...x, lines: init.lines } : x));
      setAcc({ rules, sel: init.sel });
    });
    return () => { live = false; };
  }, [plInfo]);
  const accKeys = React.useMemo(() => new Set(acc ? acc.rules.map((r) => r.target.key) : []), [acc]);
  const pickAcc = (keys, on) => setAcc((a) => (a ? { ...a, sel: keys.reduce((sel, k) => accChoose(a.rules, sel, k, on), a.sel) } : a));
  const [posTick, setPosTick] = React.useState(0);
  const posAsk = React.useRef(false);
  const focusQty = (i) => setTimeout(() => { const el = document.querySelector('input[data-r="' + i + '"][data-k="quantity"]'); if (el) { el.focus(); if (typeof el.select === 'function') el.select(); } }, 0);
  // fromRow (tuỳ chọn): hàng người lập vừa gõ mã model rồi Enter — hàng đó được thay bằng model + dòng cha (replaceTyped).
  // Các bản cùng mã model (dàn lạnh có ở hệ VRV-S và hệ VRV — Owner 12/12/2026). Lỗi mạng => null (giữ bản đã chọn).
  const variantsOf = async (model) => {
    const r = await ctl.priceSearch(priceTemplateId, model);
    return r.ok ? ((r.data && r.data.items) || []).filter((it) => sameCode(it.model, model)) : null;
  };
  const addModel = async (item0, fromRow = null) => {
    let item = item0;
    if (fromRow === null && !isOutdoorItem(item0) && !isSized(item0)) {   // chọn trong "Thêm model": dàn lạnh trùng mã => bản của hệ đang có dàn nóng
      const vs = await variantsOf(item0.model);
      const pick = vs && vs.length > 1 ? pickVariant(vs, fRef.current.lines) : null;
      if (pick && pick.key !== item0.key) { item = pick; ui.toast({ tone: 'info', title: item.model + ': dùng giá ' + ((item.path || [])[0] || {}).label, message: 'Dàn lạnh này có ở hai hệ; CRM luôn lấy giá hệ VRV.' }); }
    }
    const miss = needsPositions(fRef.current.lines, posRef.current);
    if (miss.length) { const r = await ctl.pricePositions(priceTemplateId, miss.slice(0, 500)); if (r.ok) posRef.current = { ...posRef.current, ...r.data }; }
    const cur = fRef.current.lines;
    const r0 = fromRow === null ? insertModel(cur, item, cols, posRef.current) : replaceTyped(cur, fromRow, item, cols, posRef.current);
    let r = fromRow !== null && sheet ? { ...r0, lines: padLines(r0.lines, cur.length) } : r0;
    if (r.added && r.lines.length > MAX_LINES) { ui.toast({ tone: 'warning', title: 'Đã đủ ' + MAX_LINES + ' dòng', message: 'Không thêm được model ' + item.model + '.' }); return; }
    // Cửa gió (mục 8): "Kèm lưới lọc" bật => thêm lưới cùng loại, cùng KT ngay sau cửa (giá lưới = giá mua × hệ số lưới).
    if (r.added && withFilterRef.current && isSized(item) && !/^LUOI\s/i.test(item.model) && r.lines.length < MAX_LINES) {
      const fr = await ctl.priceSearch(priceTemplateId, filterQuery(item));
      const fi = fr.ok ? pickFilter((fr.data && fr.data.items) || [], item) : null;
      if (fi) r = { ...r, lines: addFilterAfter(r.lines, r.index, fi, cols) };
      else ui.toast({ tone: 'info', title: 'Không có lưới lọc cho ' + item.model, message: 'Bảng giá không có giá lưới của cửa này.' });
    }
    for (const n of item.path || []) posRef.current[n.key] = n.seq;
    posRef.current[item.key] = item.seq;
    if (accKeys.has(item.key)) pickAcc([item.key], true);   // tự thêm một hàng đi kèm = chọn nó (bỏ lựa chọn khác cùng nhóm)
    if (r.added || fromRow !== null) { setF((x) => ({ ...x, lines: r.lines })); setErrs({}); setSavedAt(null); }
    if (!r.added) ui.toast({ tone: 'info', title: 'Model đã có trong báo giá', message: item.model + ' — dòng ' + (r.index + 1) });
    focusQty(r.index);
  };
  // Gõ mã model trong ô Nội dung của một dòng gõ tay rồi Enter (Owner 11/12/2026): tìm trong bảng giá đang dùng; khớp một model => thay hàng đó
  // bằng model + dòng cha (kW, xuất xứ, ĐVT, đơn giá, VAT tự điền); không khớp / nhiều model => báo, giữ nguyên chữ đã gõ.
  const typedBusy = React.useRef(false);
  const typedModel = async (i) => {
    const text = String((fRef.current.lines[i] || {}).description || '').trim();
    if (typedBusy.current || text.length < 2) return false;
    typedBusy.current = true;
    try {
      const r = await ctl.priceSearch(priceTemplateId, text);
      if (!r.ok) { ui.toast({ tone: 'danger', title: 'Không tìm được model', message: (r.error && r.error.message) || 'Thử lại sau.' }); return true; }
      const items = (r.data && r.data.items) || [];
      const it = pickTyped(items, text, fRef.current.lines);
      const fam = !it && sizeCols(cols).face ? pickFamily(items, text) : null;
      if (fam) {   // cửa gió (Owner 18/12/2026): gõ họ mã => dòng cha + dòng chờ KT mặt; nhập KT mặt thì CRM tính giá
        const cur = fRef.current.lines[i];
        if (!cur || String(cur.description || '').trim() !== text) return true;
        const miss = needsPositions(fRef.current.lines, posRef.current);
        if (miss.length) { const rp = await ctl.pricePositions(priceTemplateId, miss.slice(0, 500)); if (rp.ok) posRef.current = { ...posRef.current, ...rp.data }; }
        const r2 = insertFamily(fRef.current.lines, i, fam.item, fam.family, cols, posRef.current);
        fRef.current = { ...fRef.current, lines: r2.lines }; setF((x) => ({ ...x, lines: r2.lines })); setSavedAt(null);
        if (fam.others.length) ui.toast({ tone: 'info', title: 'Đã chọn ' + fam.family, message: 'Cũng có: ' + fam.others.slice(0, 4).join(', ') + '. Gõ đủ mã nếu cần loại khác.' });
        const fk = sizeCols(cols).face;
        setTimeout(() => { const el = document.querySelector('input[data-r="' + r2.index + '"][data-k="extra.' + fk + '"]'); if (el) el.focus(); }, 0);
        return true;
      }
      if (!it && items.length && items[0].fuzzy) { ui.toast({ tone: 'info', title: 'Không thấy đúng "' + text + '" — gần giống: ' + items.slice(0, 3).map((x) => x.model).join(', '), message: 'Gõ lại cho đúng hoặc chọn trong ô "Thêm model". Dòng giữ nguyên như đã gõ.' }); return true; }
      if (!it) { ui.toast({ tone: 'info', title: items.length ? 'Có ' + items.length + ' model khớp "' + text + '"' : 'Không thấy model "' + text + '" trong bảng giá', message: items.length ? 'Gõ đủ mã model hoặc chọn trong ô "Thêm model".' : 'Dòng giữ nguyên như đã gõ (dòng gõ tay).' }); return true; }
      const cur = fRef.current.lines[i];
      if (!cur || String(cur.description || '').trim() !== text) return true;   // người lập đã sửa hàng trong lúc chờ
      await addModel(it, i);
      return true;
    } finally { typedBusy.current = false; }
  };
  // Gợi ý ngay dưới ô Nội dung của bảng (Owner 21/12/2026): dòng gõ tay, gõ từ 2 ký tự => danh sách model như ô "Thêm model";
  // mũi tên chọn, Enter / bấm chuột lấy (thay dòng đó bằng model + dòng cha), Esc đóng. Gợi ý gần đúng: chưa chọn sẵn hàng nào.
  const [sugRow, setSugRow] = React.useState(null);
  const [sug, setSug] = React.useState(null);
  const sugSeq = React.useRef(0);
  const sugText = sugRow !== null && f.lines[sugRow] ? String(f.lines[sugRow].description || '').trim() : '';
  const sugOn = !!plInfo && sugRow !== null && wantsSuggest(f.lines[sugRow]);
  React.useEffect(() => {
    const my = ++sugSeq.current;
    if (!sugOn) { setSug(null); return undefined; }
    const t = setTimeout(async () => {
      const r = await ctl.priceSearch(priceTemplateId, sugText);
      if (my !== sugSeq.current) return;
      const items = r.ok ? (r.data && r.data.items) || [] : [];
      const el = document.querySelector('input[data-r="' + sugRow + '"][data-k="description"]');
      if (!items.length || !el || document.activeElement !== el) { setSug(null); return; }
      const b = el.getBoundingClientRect();
      setSug({ row: sugRow, term: sugText, items, active: items[0].fuzzy ? -1 : 0, rect: { left: b.left, top: b.bottom + 2, width: Math.max(b.width, 560) } });
    }, 250);
    return () => clearTimeout(t);
  }, [sugOn, sugText, sugRow, priceTemplateId]);
  React.useEffect(() => {   // cuộn trang => vị trí danh sách lệch: đóng
    if (!sug) return undefined;
    const close = () => { setSug(null); setSugRow(null); };
    window.addEventListener('scroll', close, true);
    return () => window.removeEventListener('scroll', close, true);
  }, [sug]);
  const pickInline = async (item) => {
    const row = sug ? sug.row : null;
    setSug(null); setSugRow(null);
    if (row === null || busy || !item) return;
    let it = item;
    if (!isOutdoorItem(item) && !isSized(item)) {   // dàn lạnh trùng mã ở hai hệ => luôn bản hệ VRV (như ô "Thêm model")
      const vs = await variantsOf(item.model);
      const p = vs && vs.length > 1 ? pickVariant(vs, fRef.current.lines) : null;
      if (p) it = p;
    }
    await addModel(it, row);
  };
  React.useEffect(() => {
    if (!acc || busy) return;
    const miss = needsPositions(f.lines, posRef.current);
    if (miss.length) {
      if (posAsk.current) return;
      posAsk.current = true;
      ctl.pricePositions(priceTemplateId, miss.slice(0, 500)).then((r) => {
        posAsk.current = false;
        const n = { ...posRef.current, ...(r.ok ? r.data || {} : {}) };
        for (const k of miss) if (n[k] === undefined) n[k] = Infinity;   // khoá không còn trong bảng giá: không làm mốc chèn, không hỏi lại
        posRef.current = n; setPosTick((t) => t + 1);
      });
      return;
    }
    const r = syncAccessories(f.lines, acc.rules, acc.sel, cols, posRef.current);
    posRef.current = r.pos;
    if (r.lines.length > MAX_LINES) return;
    if (r.sel !== acc.sel) setAcc((a) => ({ ...a, sel: r.sel }));
    if (r.lines !== f.lines) setF((x) => (x.lines === f.lines ? { ...x, lines: r.lines } : x));
  }, [f.lines, acc, posTick, busy]);
  // Thêm / bỏ dàn nóng => dàn lạnh trùng mã đang dùng bản hệ VRV-S (báo giá cũ) đổi sang bản hệ VRV (Owner 14/12/2026). Không chạy khi mở báo giá.
  const odSig = Array.from(outdoorSystems(f.lines)).sort().join(',');
  const odPrev = React.useRef(odSig);
  const swapBusy = React.useRef(false);
  React.useEffect(() => {
    if (odPrev.current === odSig) return;
    odPrev.current = odSig;
    if (!plInfo || swapBusy.current) return;
    swapBusy.current = true;
    (async () => {
      let n = 0;
      const keys = variantCandidates(fRef.current.lines).map((i) => fRef.current.lines[i].priceKey);
      for (const key of keys) {
        const at = (ls) => ls.findIndex((l) => l.kind === 'ITEM' && l.priceKey === key);
        const cur = fRef.current.lines; const i = at(cur); const m = i >= 0 ? lineModel(cur[i]) : null;
        if (!m) continue;
        const vs = await variantsOf(m);
        const pick = vs && vs.length > 1 ? pickVariant(vs, fRef.current.lines) : null;
        if (!pick || pick.key === key) continue;
        const miss = needsPositions(fRef.current.lines, posRef.current);
        if (miss.length) { const r = await ctl.pricePositions(priceTemplateId, miss.slice(0, 500)); if (r.ok) posRef.current = { ...posRef.current, ...r.data }; }
        const now = fRef.current.lines; const j = at(now);
        if (j < 0) continue;
        const out = swapLine(now, j, pick, cols, posRef.current);
        for (const x of pick.path || []) posRef.current[x.key] = x.seq;
        posRef.current[pick.key] = pick.seq;
        fRef.current = { ...fRef.current, lines: out };
        setF((x) => (x.lines === now ? { ...x, lines: out } : x));
        n += 1;
      }
      if (n) { setErrs({}); setSavedAt(null); ui.toast({ tone: 'info', title: 'Đã đổi ' + n + ' dàn lạnh sang giá hệ VRV', message: 'Dàn lạnh có ở hai hệ (VRV-S / VRV) luôn lấy giá hệ VRV.' }); }
    })().finally(() => { swapBusy.current = false; });
  }, [odSig]);
  const plNo = plNumbers(f.lines);
  const lineMode = f.vatMode === 'LINE';
  // Tự tính giá (mục 28): cấu hình = bản chép của phiên bản / loại báo giá + ba tham số người lập đang sửa. Mỗi khi dòng hàng hoặc tham số đổi,
  // dòng có đủ đường kính + chiều dài nhận lại đơn giá / giá vốn; reprice trả đúng mảng cũ khi không có gì đổi nên hiệu ứng tự dừng.
  const cfg = React.useMemo(() => (v.pricing && f.pricing ? { ...v.pricing, ...calcParams(f.pricing) } : null), [v.pricing, f.pricing]);
  React.useEffect(() => {
    if (!cfg) return;
    setF((x) => { const lines = reprice(cfg, x.lines, x.costVisible); return lines === x.lines ? x : { ...x, lines }; });
  }, [cfg, f.lines]);
  // Hệ số lợi nhuận (Owner 14/12/2026, PRICE_LIST_DESIGN mục 2.4): một ô cho cả báo giá bảng giá, mặc định 1,02, không dưới 1.
  // Dòng model có giá nhập nhận lại đơn giá = giá nhập × hệ số (làm tròn lên nghìn) mỗi khi dòng hoặc hệ số đổi; máy chủ tính lại khi lưu.
  React.useEffect(() => {
    if (!plInfo) return;
    setF((x) => { const lines = applyProfitFactor(x.lines, x.profitFactor, x.filterFactor); return lines === x.lines ? x : { ...x, lines }; });
  }, [plInfo, f.lines, f.profitFactor, f.filterFactor]);
  // Cửa gió (mục 8): lưới đi theo SL cửa, cửa bị xoá thì lưới bỏ theo; gõ KT mặt khác => tra lại bảng giá (cửa dài tính từ cửa 1000).
  const [withFilter, setWithFilter] = React.useState(false);
  const withFilterRef = React.useRef(false); withFilterRef.current = withFilter;
  const sizedList = !!sizeCols(cols).face;
  React.useEffect(() => {
    if (!plInfo) return;
    setF((x) => { const lines = syncFilters(x.lines); return lines === x.lines ? x : { ...x, lines }; });
  }, [plInfo, f.lines]);
  const resizeBusy = React.useRef(false);
  React.useEffect(() => {
    if (!plInfo || busy) return undefined;
    const todo = pendingResize(f.lines, cols);
    if (!todo.length) return undefined;
    const t = setTimeout(async () => {
      if (resizeBusy.current) return;
      resizeBusy.current = true;
      try {
        for (const job of todo) {
          const r = await ctl.priceSearch(priceTemplateId, job.query);
          const now = fRef.current.lines; const l = now[job.index];
          if (!l || faceOfExtra(l.extra, cols) !== job.face) continue;   // người lập đã gõ tiếp
          const hit = r.ok ? ((r.data && r.data.items) || []).find((it) => familyOf(it.model) === familyOf(l.model) && it.faceSize === job.face) : null;
          let out = hit ? resizeAt(now, job.index, hit, cols) : now.map((y, j) => (j === job.index ? { ...y, plFace: job.face, costPriceVnd: '', unitPriceVnd: '', minSellVnd: '' } : y));
          if (hit && !l.priceKey && withFilterRef.current && out.length < MAX_LINES) {   // dòng gõ họ mã vừa có KT: kèm lưới nếu đang bật
            const fr = await ctl.priceSearch(priceTemplateId, filterQuery(hit));
            const fi = fr.ok ? pickFilter((fr.data && fr.data.items) || [], hit) : null;
            if (fi) out = addFilterAfter(out, job.index, fi, cols);
          }
          if (!hit) ui.toast({ tone: 'warning', title: 'Dòng ' + (job.index + 1) + ': không tính được giá cho KT ' + job.face, message: 'Không có cửa dài 1000 cùng loại, cùng chiều cao. Chọn mã khác, hoặc xoá dòng rồi nhập tay.' });
          fRef.current = { ...fRef.current, lines: out };
          setF((x) => (x.lines === now ? { ...x, lines: out } : x)); setSavedAt(null);
        }
      } finally { resizeBusy.current = false; }
    }, 500);
    return () => clearTimeout(t);
  }, [plInfo, f.lines, busy]);
  // AI đọc tệp (Owner 21/12/2026): mỗi dòng AI điền được dò trong bảng giá của loại báo giá — khớp chắc chắn (pickTyped) thì thành dòng
  // model, CRM tự lấy đơn giá (giá không đi qua AI); không chắc thì giữ nguyên dòng và đánh dấu để người lập chọn. Chạy lần lượt từng dòng.
  const aiPlBusy = React.useRef(false);
  const ptRef = React.useRef(priceTemplateId); ptRef.current = priceTemplateId;
  const [aiPlRun, setAiPlRun] = React.useState(false);
  React.useEffect(() => {
    if (!plInfo || busy || aiPlBusy.current || nextAiMatch(f.lines) < 0) return;
    const tplAt = priceTemplateId;
    aiPlBusy.current = true; setAiPlRun(true);
    (async () => {
      try {
        for (let n = 0; n < MAX_LINES * 2; n++) {
          if (ptRef.current !== tplAt) break;   // đã đổi loại báo giá: bảng dòng hàng và bảng giá đã khác
          const i = nextAiMatch(fRef.current.lines); if (i < 0) break;
          const text = String(fRef.current.lines[i].description || '').trim();
          let it = null;
          for (const q of aiQueries(text)) {
            const r = await ctl.priceSearch(tplAt, q);
            if (!r.ok) break;
            it = pickTyped((r.data && r.data.items) || [], q, fRef.current.lines);
            if (it) break;
          }
          if (it) { const miss = needsPositions(fRef.current.lines, posRef.current); if (miss.length) { const rp = await ctl.pricePositions(tplAt, miss.slice(0, 500)); if (rp.ok) posRef.current = { ...posRef.current, ...rp.data }; } }
          if (ptRef.current !== tplAt) break;
          const now = fRef.current.lines; const l = now[i];
          if (!l || !l.ai || l.priceKey || String(l.description || '').trim() !== text) continue;   // người lập đã sửa dòng trong lúc chờ
          let r0 = aiReplace(now, i, it, cols, posRef.current);
          if (r0.added && r0.lines.length > MAX_LINES) r0 = aiReplace(now, i, null, cols, posRef.current);
          const out = sheet ? padLines(r0.lines, now.length) : r0.lines;
          if (r0.added) { for (const p of it.path || []) posRef.current[p.key] = p.seq; posRef.current[it.key] = it.seq; if (accKeys.has(it.key)) pickAcc([it.key], true); }
          fRef.current = { ...fRef.current, lines: out };
          setF((x) => (x.lines === now ? { ...x, lines: out } : x)); setSavedAt(null);
        }
      } finally { aiPlBusy.current = false; setAiPlRun(false); }
    })();
  }, [plInfo, f.lines, busy, aiPlRun]);
  const aiPl = aiMatched(f.lines);
  // Bảng giá nhiều mức (ống gió nhựa HDPE, Owner 19/12/2026 Q1=A): báo giá chọn một mức, mặc định bán lẻ; đổi mức => dòng model nhận giá mức mới.
  const tiered = !!(plInfo && plInfo.tiers);
  React.useEffect(() => {
    if (!tiered) return;
    setF((x) => { const t = x.priceTier || TIER_DEFAULT; const lines = applyTier(x.lines, t); return lines === x.lines && x.priceTier === t ? x : { ...x, priceTier: t, lines }; });
  }, [tiered, f.lines, f.priceTier]);
  const setTier = (val) => { setF((x) => ({ ...x, priceTier: val || TIER_DEFAULT })); setSavedAt(null); };
  const setShowImages = (on) => { setF((x) => ({ ...x, showImages: !!on })); setSavedAt(null); };
  // Cửa gió (Owner 18/12/2026): đơn giá = giá tối thiểu bán cho khách trực tiếp => hệ số mặc định 1 (báo giá chưa có dòng bảng giá nào).
  // Bảng giá nhiều mức: đơn giá = đúng giá của mức => hệ số mặc định 1.
  React.useEffect(() => {
    if (!plInfo || !(sizedList || tiered)) return;
    setF((x) => (x.profitFactor === PROFIT_FACTOR_DEFAULT && !x.lines.some((l) => l.priceKey && l.kind === 'ITEM') ? { ...x, profitFactor: '1' } : x));
  }, [plInfo, sizedList, tiered]);
  const lowRows = plInfo ? belowMin(f.lines) : [];
  const setFilterFactor = (e) => { const val = e.target.value; setF((x) => ({ ...x, filterFactor: val })); setErrs((er) => { const n = { ...er }; delete n.filterFactor; return n; }); setSavedAt(null); };
  const setProfitFactor = (e) => { const val = e.target.value; setF((x) => ({ ...x, profitFactor: val })); setErrs((er) => { const n = { ...er }; delete n.profitFactor; return n; }); setSavedAt(null); };
  const setPricing = (k) => (e) => {
    const val = e && e.target ? e.target.value : e; const typed = isTypedInput(e);
    setF((x) => ({ ...x, pricing: { ...x.pricing, [k]: k === 'exchangeRate' ? liveRate(val, x.pricing[k], typed) : val } }));
    setErrs((x) => ({ ...x, ['pricing.' + k]: undefined })); setSavedAt(null);
  };
  const qtyHint = (i, k) => (cfg && k === 'quantity' && f.lines[i].pinned && f.lines[i].quantityFactor ? { title: f.lines[i].qtyManual ? 'Đã sửa tay — xoá trống để tự tính lại từ tổng chiều dài các dòng ống.' : 'Tự tính từ tổng chiều dài các dòng ống — gõ số khác để sửa tay.' } : null);
  const accHint = (i, k) => (k === 'quantity' && accKeys.has(f.lines[i].priceKey) ? { title: f.lines[i].qtyManual ? 'Hàng đi kèm — SL đã sửa tay. Xoá trống để tự tính lại, gõ 0 để bỏ dòng.' : 'Hàng đi kèm — SL tự tính bằng tổng SL các model đi cùng. Gõ số khác để sửa tay, gõ 0 để bỏ dòng.' } : null);
  const autoCell = (i, k) => accHint(i, k) || qtyHint(i, k) || (f.lines[i].priceKey && f.lines[i].kind === 'ITEM' && (k === 'unitPriceVnd' || k === 'costPriceVnd') && !(k === 'unitPriceVnd' && f.lines[i].plTier && !String(f.lines[i].minSellVnd || '').trim()) ? { readOnly: true, title: 'Giá theo bảng giá — máy chủ tính lại khi lưu, không sửa tay.' } : null) || (cfg && (k === 'unitPriceVnd' || k === 'costPriceVnd') && isPriced(cfg, f.lines[i]) ? { readOnly: true, title: 'Tự tính từ đường kính, chiều dài và tham số tính giá — muốn đổi giá thì đổi Hệ số.' } : null);
  // Trang "Tạo báo giá": đổi ngày báo giá => "Hiệu lực đến" đi theo (ngày mới + số ngày hiệu lực của loại) khi ô đó còn trống hoặc còn đúng giá trị tự tính;
  // người dùng đã sửa tay ngày hiệu lực thì giữ.
  const setHead = (k) => (e) => {
    const val = e && e.target ? e.target.value : e;
    setF((x) => {
      const n = { ...x, [k]: val };
      if (submit && k === 'quoteDate' && v.validDays && addDays(val, v.validDays) && (!x.validUntil || x.validUntil === addDays(x.quoteDate, v.validDays))) n.validUntil = addDays(val, v.validDays);
      return n;
    });
    setErrs((x) => ({ ...x, [k]: undefined, ...(k === 'quoteDate' ? { validUntil: undefined } : {}) })); setSavedAt(null);
    if (aiKeys.includes(k)) setAiKeys((a) => a.filter((x) => x !== k));   // ô đã sửa tay: bỏ dấu "điền từ tệp"
    if (onHead) onHead(k, val);   // trang "Tạo báo giá" theo dõi ô Công ty để nhận ra khách mới
  };
  const setLine = (i, k) => (e) => {
    const raw = e && e.target ? e.target.value : e; const typed = isTypedInput(e);
    const money = k === 'unitPriceVnd' || k === 'costPriceVnd';   // ô tiền: hiện dấu chấm hàng nghìn ngay khi gõ; so với giá trị trước để biết đang gõ hay dán
    setF((x) => ({ ...x, lines: x.lines.map((l, j) => { if (j !== i) return l; const val = money ? liveVnd(raw, l[k], typed) : raw; if (k === 'quantity') return accKeys.has(l.priceKey) ? { ...l, quantity: val, qtyManual: String(val == null ? '' : val).trim() !== '' } : editQty(l, val); return k.startsWith('extra.') ? { ...l, extra: { ...l.extra, [k.slice(6)]: val } } : { ...l, [k]: val }; }) }));
    setErrs((x) => ({ ...x, ['lines[' + i + '].' + k]: undefined })); setSavedAt(null);
  };
  const add = (kind) => { setF((x) => (x.lines.length >= MAX_LINES ? x : { ...x, lines: insertAbovePinned(x.lines, emptyLine(kind)) })); setSavedAt(null); };
  const remove = (i) => {
    const gone = f.lines[i];
    if (gone && gone.kind === 'ITEM' && accKeys.has(gone.priceKey)) pickAcc([gone.priceKey], false);   // xoá dòng đi kèm = tắt nó (không tự thêm lại)
    setF((x) => ({ ...x, lines: removeLineAt(x.lines, i) })); setErrs({}); setSavedAt(null);
  };
  // Xoá hết dòng (Owner 22/12/2026): hỏi lại một lần; bảng về như lúc mới mở. Các dòng đi kèm đang bật được tắt để không tự thêm lại.
  const clearAll = () => ui.confirm({ title: 'Xoá hết dòng hàng?', description: 'Mọi dòng hàng và dòng nhóm trong bảng sẽ bị xoá để nhập lại từ đầu' + (st ? '; các hàng điền sẵn của loại báo giá trở lại như lúc mới mở' : '') + '. Các ô khách hàng, ngày, điều khoản được giữ nguyên. Chưa có gì được lưu cho tới khi bạn bấm lưu.',
    icon: 'trash-2', confirmLabel: 'Xoá hết', cancelLabel: 'Giữ lại', onConfirm: () => {
      const on = f.lines.filter((l) => l && l.kind === 'ITEM' && accKeys.has(l.priceKey)).map((l) => l.priceKey);
      if (on.length) pickAcc(on, false);
      setF((x) => ({ ...x, lines: clearedLines(st, minRows) })); setErrs({}); setSavedAt(null);
    } });
  const move = (i, d) => { setF((x) => ({ ...x, lines: moveLine(x.lines, i, d) })); setErrs({}); setSavedAt(null); };
  // Hàng trống của bảng tính không tham gia tổng tạm tính / lãi gộp (giữ nguyên vị trí để chỉ số dòng không lệch).
  const calcLines = sheet ? f.lines.map((l) => (isBlankLine(l) ? { ...l, kind: 'SECTION' } : l)) : f.lines;
  const t = previewTotals(calcLines, f.vatMode, f.vatPercent);
  const mg = f.costVisible ? previewMargin(calcLines, t.amounts) : null;
  const save = async () => {
    const sb = sheet ? stripBlank(f.lines) : null;
    const form = sb ? { ...f, lines: sb.lines } : f;
    const r0 = submit ? await submit(form) : await ctl.save(q, v.versionNo, form);
    const r = sb && r0 && r0.fieldErrors ? { ...r0, fieldErrors: remapLineErrors(r0.fieldErrors, sb.kept) } : r0;
    if (r.duplicate) return;
    if (r.handled) { setErrs(r.fieldErrors || {}); setError(null); return; }   // trang "Tạo báo giá" tự báo tình trạng lưu ở khung riêng (BIZ-02)
    if (r.ok && submit) return;   // trang "Tạo báo giá" tự báo và chuyển sang báo giá vừa tạo
    if (r.ok) { setErrs({}); setError(null); setSavedAt(new Date()); ui.toast({ tone: 'success', title: 'Đã lưu nháp', message: q.code + ' v' + v.versionNo }); onSaved(r.data); return; }
    setErrs(r.fieldErrors || {});
    setError(r.invalid ? (Object.keys(r.fieldErrors || {}).some((k) => k.startsWith('lines')) ? { title: 'Còn dòng chưa hợp lệ', message: 'Sửa các ô được đánh dấu rồi lưu lại.' } : null) : r.error);
  };

  // Ô chọn hàng đi kèm (chỉ quy tắc có ô chọn trong tệp, khi báo giá đang có model nguồn): một lựa chọn => ô tích; nhiều lựa chọn thay nhau => chọn một.
  const accBar = () => {
    const groups = acc ? accChoices(acc.rules, f.lines) : [];
    if (!groups.length) return null;
    return (
      <div role="group" aria-label="Hàng đi kèm" style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
        <span style={{ font: 'var(--type-caption)', color: 'var(--text-3)', fontWeight: 600 }}>Hàng đi kèm:</span>
        {groups.map((g) => (g.length === 1
          ? <Checkbox key={g[0].target.key} label={g[0].target.model} checked={!!acc.sel[g[0].target.key]} disabled={busy} onChange={(on) => pickAcc([g[0].target.key], on)} />
          : <div key={'g' + g[0].group} style={{ minWidth: 220 }}><Select size="sm" ariaLabel={'Hàng đi kèm, chọn một: ' + g.map((r) => r.target.model).join(' / ')} value={(g.find((r) => acc.sel[r.target.key]) || { target: { key: '' } }).target.key}
              onChange={(val) => (val ? pickAcc([val], true) : pickAcc(g.map((r) => r.target.key), false))} options={[{ value: '', label: 'Không kèm (' + g.map((r) => r.target.model).join(' / ') + ')' }].concat(g.map((r) => ({ value: r.target.key, label: r.target.model })))} disabled={busy} /></div>))}
      </div>
    );
  };
  const inp = (i, k, label, extra = {}) => (
    <><Input size="sm" data-r={i} data-k={k} aria-label={'Dòng ' + (i + 1) + ': ' + label} value={k.startsWith('extra.') ? f.lines[i].extra[k.slice(6)] || '' : f.lines[i][k] || ''} onChange={setLine(i, k)} disabled={busy} error={undefined} {...(f.lines[i].ai && String(k.startsWith('extra.') ? f.lines[i].extra[k.slice(6)] || '' : f.lines[i][k] || '').trim() ? { className: 'sg-control--ai' } : {})} {...extra} {...autoCell(i, k)} />{errText(errs['lines[' + i + '].' + k.replace(/^extra\..*/, 'extra')])}</>
  );
  // Dòng từ bảng giá đã có mức VAT => khoá (máy chủ dùng mức VAT của model trong bảng giá khi lưu).
  const vatFromList = (i) => !!(f.lines[i].priceKey && f.lines[i].vatPercent != null);
  const vatSel = (i) => <Select size="sm" aria-label={'Dòng ' + (i + 1) + ': VAT'} value={f.lines[i].vatPercent == null ? '' : String(f.lines[i].vatPercent)} onChange={(val) => setLine(i, 'vatPercent')(val === '' ? null : val === '8' ? 8 : 10)} options={[{ value: '', label: '—' }].concat(VAT_OPTIONS)} disabled={busy || vatFromList(i)} />;
  const tools = (i) => (
    <div style={{ display: 'flex', gap: 2 }}>
      <IconButton icon="arrow-up" size="sm" label={'Đưa dòng ' + (i + 1) + ' lên'} disabled={busy || i === 0} onClick={() => move(i, -1)} />
      <IconButton icon="arrow-down" size="sm" label={'Đưa dòng ' + (i + 1) + ' xuống'} disabled={busy || i === f.lines.length - 1} onClick={() => move(i, 1)} />
      <IconButton icon="trash-2" size="sm" label={'Xoá dòng ' + (i + 1)} disabled={busy} onClick={() => remove(i)} />
    </div>
  );
  // Độ rộng cột theo nội dung (Owner 11/12/2026): mỗi ô rộng tối thiểu bằng nội dung dài nhất của cột => kW, xuất xứ, đơn giá, VAT… không bị che;
  // bảng rộng hơn khung thì cuộn ngang. Dòng tiêu đề nhóm trải ngang nhiều cột nên không tính.
  const items = f.lines.filter((l) => l.kind === 'ITEM');
  const mw = { description: colMinCh(items.map((l) => l.description), 24, 60), unit: colMinCh(items.map((l) => l.unit), 4, 12), quantity: colMinCh(items.map((l) => l.quantity), 4, 12),
    unitPriceVnd: colMinCh(items.map((l) => l.unitPriceVnd), 9, 16), costPriceVnd: colMinCh(items.map((l) => l.costPriceVnd), 9, 16), note: colMinCh(items.map((l) => l.note), 10, 40) };
  for (const c of cols) mw['extra.' + c.key] = colMinCh(items.map((l) => (l.extra || {})[c.key]), 6, 30);
  const box = (k, node) => <div style={{ minWidth: 'calc(' + mw[k] + 'ch + 28px)' }}>{node}</div>;
  const amountOf = (i) => (f.lines[i].kind === 'ITEM' ? (t.amounts[i] === null ? (sheet && isBlankLine(f.lines[i]) ? '' : '—') : fmtVnd(t.amounts[i])) : '');
  const nItemCols = 6 + cols.length + (lineMode ? 1 : 0) + (f.costVisible ? 1 : 0);

  // Bảng kiểu bảng tính: Enter / mũi tên xuống-lên chuyển sang ô cùng cột ở hàng dưới / trên, mũi tên trái-phải sang ô kề bên; dán nhiều ô chép từ Excel thì điền sang phải và xuống dưới.
  const sheetKeys = ['description'].concat(cols.map((c) => 'extra.' + c.key), ['unit', 'quantity', 'unitPriceVnd'], lineMode ? [null] : [], [null], f.costVisible ? ['costPriceVnd'] : [], ['note']);
  const cellOf = (e) => { const el = e.target; return el && el.tagName === 'INPUT' && el.dataset && el.dataset.r != null ? el : null; };
  const onSheetKey = (e) => {
    const el = cellOf(e); if (!el) return;
    if (sug && el.dataset.k === 'description' && rowIndex(el.dataset.r) === sug.row) {
      const a = suggestKey(e.key, sug.items.length, sug.active);
      if (a) {
        e.preventDefault();
        if (a.act === 'move') setSug((x) => (x ? { ...x, active: a.active } : x));
        else if (a.act === 'close') { setSug(null); setSugRow(null); }
        else pickInline(sug.items[a.index]);
        return;
      }
    }
    if (e.key === 'Enter' && plInfo && el.dataset.k === 'description' && !busy) {
      const ln = f.lines[rowIndex(el.dataset.r)];
      if (ln && ln.kind === 'ITEM' && !ln.priceKey && String(ln.description || '').trim().length >= 2) { e.preventDefault(); typedModel(rowIndex(el.dataset.r)); return; }
    }
    if (e.key.startsWith('Arrow') && (e.shiftKey || e.ctrlKey || e.altKey || e.metaKey)) return;   // Shift + mũi tên = bôi chọn chữ, giữ như thường
    const s = sideStep(e.key, el.value, el.selectionStart, el.selectionEnd);
    if (s) {   // mũi tên trái / phải (Owner 15/12/2026): sang ô kề bên cùng hàng, theo thứ tự trên màn hình
      const row = Array.from(e.currentTarget.querySelectorAll('input[data-r="' + el.dataset.r + '"]')); const nx = row[row.indexOf(el) + s];
      if (nx) { e.preventDefault(); nx.focus(); if (typeof nx.select === 'function') nx.select(); }
      return;
    }
    const d = e.key === 'ArrowDown' || e.key === 'Enter' ? 1 : e.key === 'ArrowUp' ? -1 : 0; if (!d) return;
    const r = rowIndex(el.dataset.r) + d;
    const nx = e.currentTarget.querySelector('input[data-r="' + r + '"][data-k="' + el.dataset.k + '"]') || e.currentTarget.querySelector('input[data-r="' + r + '"]');
    if (nx) { e.preventDefault(); nx.focus(); if (typeof nx.select === 'function') nx.select(); }
  };
  const onSheetPaste = (e) => {
    const el = cellOf(e); if (!el || busy) return;
    const g = parseGrid(e.clipboardData ? e.clipboardData.getData('text') : ''); const start = sheetKeys.indexOf(el.dataset.k);
    if (!g || start < 0) return;
    e.preventDefault(); const row = rowIndex(el.dataset.r);
    setF((x) => ({ ...x, lines: pasteGrid(x.lines, row, sheetKeys.slice(start), g) })); setErrs({}); setSavedAt(null);
  };
  // Dải tham số tính giá: ba ô người lập sửa được; giá mua vào, tổng diện tích và mức đơn lớn chỉ để xem (giá mua hiện cho mọi người đọc được báo giá — Owner 05/12/2026: Kinh doanh, Kế toán, Quản trị CRM).
  const vn = vnDec;   // số thập phân hiển thị: dấu chấm hàng nghìn, dấu phẩy thập phân
  const colLabel = (key) => { const c = cols.find((x) => x.key === key); return c ? c.label : key; };
  const pricingStrip = () => {
    const info = pricingInfo(cfg, calcLines);
    return (
      <div aria-label="Tham số tính giá" style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-start', padding: '10px 12px', borderRadius: 10, background: 'var(--surface-sunken)' }}>
        {SALE_KEYS.map((k) => <div key={k} style={{ width: ui.mobile ? '100%' : 160 }}><Input label={SALE_LABELS[k]} size="sm" inputMode="decimal" autoComplete="off" maxLength={15} value={f.pricing[k] || ''} onChange={setPricing(k)} error={errs['pricing.' + k]} disabled={busy} /></div>)}
        <div role="note" style={{ flex: 1, minWidth: 220, display: 'flex', flexDirection: 'column', gap: 2, font: 'var(--type-caption)', color: 'var(--text-3)' }}>
          <div>{'Dòng có đủ ' + colLabel(cfg.diameterKey) + ' và ' + colLabel(cfg.lengthKey) + ' tự ra đơn giá (làm tròn lên nghìn đồng). Muốn đổi giá thì đổi Hệ số; dòng khác nhập đơn giá tay.'}</div>
          <div>{'Tổng diện tích: ' + vn(info.areaM2) + ' m²' + (cfg ? ' · Giá mua vào: ' + vn(info.bulk ? cfg.bulkCostUsdPerM2 : cfg.costUsdPerM2) + ' USD / m² · Tiền mua vào (giá thường): ' + vn(info.purchaseUsd) + ' USD' : '')}</div>
          {info.bulk ? <div style={{ color: 'var(--text-2)', fontWeight: 600 }}>{'Đơn lớn (tiền mua vào trên ' + vn(cfg.bulkThresholdUsd) + ' USD): giá vốn tính theo giá mua của đơn lớn.'}</div> : null}
        </div>
      </div>
    );
  };
  const table = (
    <div style={{ overflowX: 'auto' }} onKeyDown={onSheetKey} onPaste={onSheetPaste}
      onInput={(e) => { const el = cellOf(e); if (el && el.dataset.k === 'description' && plInfo) setSugRow(rowIndex(el.dataset.r)); }}
      onBlur={(e) => { const el = cellOf(e); if (el && el.dataset.k === 'description') setSugRow(null); }}>
      <table className="sg-sheet" style={{ width: '100%', borderCollapse: 'collapse', minWidth: 760 + cols.length * 110 }}>
        <thead><tr style={{ borderBottom: '1px solid var(--border-subtle)' }}>
          <th style={thStyle}>{H.tt}</th><th style={{ ...thStyle, minWidth: 220 }}>{H.description}</th>
          {cols.map((c) => <th key={c.key} style={thStyle}>{c.label + (c.unit ? ' (' + c.unit + ')' : '')}</th>)}
          <th style={thStyle}>{H.unit}</th><th style={thStyle}>{H.quantity}</th><th style={thStyle}>{H.unit_price}</th>{lineMode ? <th style={thStyle}>{H.vat}</th> : null}
          <th style={{ ...thStyle, textAlign: 'right' }}>{H.amount}</th>{f.costVisible ? <th style={thStyle}>Giá vốn / đv</th> : null}<th style={thStyle}>{H.note}</th><th style={thStyle} aria-label="Thao tác" />
        </tr></thead>
        <tbody>
          {f.lines.map((l, i) => (l.kind === 'SECTION' ? (
            <tr key={i} style={{ borderBottom: '1px solid var(--border-subtle)', background: 'var(--surface-sunken)' }}>
              <td style={{ ...cellStyle, paddingTop: 10, fontWeight: 600, color: 'var(--text-2)', whiteSpace: 'nowrap' }}>{plNo ? plNo[i] : ''}</td>
              <td style={cellStyle} colSpan={nItemCols - 1}>{inp(i, 'description', 'Nội dung', { placeholder: 'TIÊU ĐỀ NHÓM' })}</td>
              <td style={cellStyle}>{tools(i)}</td>
            </tr>
          ) : (
            <tr key={i} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
              <td style={{ ...cellStyle, paddingTop: 10, color: 'var(--text-3)' }}>{plNo ? plNo[i] : f.lines.slice(0, i + 1).filter((x) => x.kind === 'ITEM').length}</td>
              <td style={cellStyle}>{box('description', inp(i, 'description', 'Nội dung'))}</td>
              {cols.map((c) => <td key={c.key} style={cellStyle}>{box('extra.' + c.key, inp(i, 'extra.' + c.key, c.label))}</td>)}
              <td style={cellStyle}>{box('unit', inp(i, 'unit', 'ĐVT'))}</td>
              <td style={cellStyle}>{box('quantity', inp(i, 'quantity', 'Số lượng', { inputMode: 'decimal' }))}</td>
              <td style={cellStyle}>{box('unitPriceVnd', inp(i, 'unitPriceVnd', 'Đơn giá', { inputMode: 'numeric' }))}</td>
              {lineMode ? <td style={cellStyle}><div style={{ minWidth: 108 }}>{vatSel(i)}</div>{errText(errs['lines[' + i + '].vatPercent'])}</td> : null}
              <td style={{ ...cellStyle, paddingTop: 10, textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{amountOf(i)}</td>
              {f.costVisible ? <td style={cellStyle}>{box('costPriceVnd', inp(i, 'costPriceVnd', 'Giá vốn', { inputMode: 'numeric' }))}</td> : null}
              <td style={cellStyle}>{box('note', inp(i, 'note', 'Ghi chú'))}</td>
              <td style={cellStyle}>{tools(i)}</td>
            </tr>
          )))}
        </tbody>
      </table>
      {sug ? <ModelSuggestList items={sug.items} active={sug.active} term={sug.term} disabled={busy} priceOf={(it) => suggestPrice(it, f.profitFactor, f.filterFactor, tiered ? f.priceTier || TIER_DEFAULT : undefined)}
        onHover={(i) => setSug((x) => (x ? { ...x, active: i } : x))} onPick={pickInline}
        style={{ position: 'fixed', left: sug.rect.left, top: sug.rect.top, width: sug.rect.width, zIndex: 50, background: 'var(--surface-1, var(--surface))', borderRadius: 8, boxShadow: '0 8px 24px rgba(0,0,0,.18)' }} /> : null}
    </div>
  );
  const cards = (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {f.lines.map((l, i) => (
        <div key={i} data-line-card="1" className="sg-card sg-solid" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 8, background: l.kind === 'SECTION' ? 'var(--surface-sunken)' : undefined }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', font: 'var(--type-caption)', color: 'var(--text-3)' }}><span>{(l.kind === 'SECTION' ? 'Dòng nhóm ' : 'Dòng ') + (i + 1)}</span>{tools(i)}</div>
          {inp(i, 'description', 'Nội dung', l.kind === 'SECTION' ? { placeholder: 'TIÊU ĐỀ NHÓM' } : {})}
          {l.kind === 'ITEM' ? (
            <>
              {cols.map((c) => <div key={c.key}><div style={{ font: 'var(--type-caption)', color: 'var(--text-3)' }}>{c.label}</div>{inp(i, 'extra.' + c.key, c.label)}</div>)}
              <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 8 }}>
                <div><div style={{ font: 'var(--type-caption)', color: 'var(--text-3)' }}>{H.quantity}</div>{inp(i, 'quantity', 'Số lượng', { inputMode: 'decimal' })}</div>
                <div><div style={{ font: 'var(--type-caption)', color: 'var(--text-3)' }}>{H.unit}</div>{inp(i, 'unit', 'ĐVT')}</div>
                <div><div style={{ font: 'var(--type-caption)', color: 'var(--text-3)' }}>{H.unit_price}</div>{inp(i, 'unitPriceVnd', 'Đơn giá', { inputMode: 'numeric' })}</div>
                {lineMode ? <div><div style={{ font: 'var(--type-caption)', color: 'var(--text-3)' }}>VAT</div>{vatSel(i)}</div> : null}
                {f.costVisible ? <div><div style={{ font: 'var(--type-caption)', color: 'var(--text-3)' }}>Giá vốn / đv</div>{inp(i, 'costPriceVnd', 'Giá vốn', { inputMode: 'numeric' })}</div> : null}
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', font: 'var(--type-sm)' }}><span style={{ color: 'var(--text-3)' }}>{H.amount}</span><b style={{ fontVariantNumeric: 'tabular-nums' }}>{amountOf(i)}</b></div>
            </>
          ) : null}
        </div>
      ))}
    </div>
  );
  const totalRow = (label, val, strong) => <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, font: strong ? 'var(--type-body)' : 'var(--type-sm)', fontWeight: strong ? 700 : 400 }}><span>{label}</span><span style={{ fontVariantNumeric: 'tabular-nums' }}>{fmtVnd(val)}</span></div>;
  const usesVat8 = t.base8 !== '0' || (!lineMode && f.vatPercent === 8);
  const usesVat10 = t.base10 !== '0' || (!lineMode && f.vatPercent === 10);
  const grid = { display: 'grid', gridTemplateColumns: ui.mobile ? '1fr' : 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 };
  // Khối khách hàng: 4 cột cố định trên màn hình rộng — hàng trên Client / Công ty / Dự án / Địa chỉ, hàng dưới (Loại báo giá / Hạng mục nếu trang truyền vào) rồi Điện thoại / Email bên phải.
  // Owner 17/12/2026: Ngày báo giá / Hiệu lực đến nằm dưới bảng dòng hàng, bên trái phần tổng tiền.
  const headGrid = { display: 'grid', gridTemplateColumns: ui.mobile ? '1fr' : 'repeat(4, minmax(0, 1fr))', gap: 12, alignItems: 'start' };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {error ? <ApiErrorBox error={error} /> : null}
      <section className="sg-card sg-solid" style={{ padding: ui.mobile ? 14 : 20, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <h3 style={{ margin: 0, font: 'var(--type-h4, var(--type-body))', fontWeight: 600 }}>Khách hàng</h3>
        {clientTop}
        {autoFillNote ? <div role="note" style={{ font: 'var(--type-caption)', color: 'var(--text-3)' }}>{autoFillNote}</div> : null}
        <div style={headGrid}>
          <Input label="Khách hàng / Client" autoComplete="off" maxLength={200} value={f.clientName} onChange={setHead('clientName')} error={errs.clientName} disabled={busy} {...aiMark('clientName')} />
          <Input label="Công ty / Company" autoComplete="off" maxLength={200} value={f.clientCompany} onChange={setHead('clientCompany')} error={errs.clientCompany} disabled={busy} {...aiMark('clientCompany')} />
          <Input label="Dự án / Project" autoComplete="off" maxLength={200} value={f.projectName} onChange={setHead('projectName')} error={errs.projectName} disabled={busy} {...aiMark('projectName')} />
          <Input label="Địa chỉ / Address" autoComplete="off" maxLength={500} value={f.clientAddress} onChange={setHead('clientAddress')} error={errs.clientAddress} disabled={busy} {...aiMark('clientAddress')} />
          {headFields}
          <Input label="Điện thoại khách" autoComplete="off" maxLength={30} value={f.clientPhone} onChange={setHead('clientPhone')} error={errs.clientPhone} disabled={busy} {...aiMark('clientPhone')} />
          <Input label="Email khách" autoComplete="off" maxLength={254} value={f.clientEmail} onChange={setHead('clientEmail')} error={errs.clientEmail} disabled={busy} {...aiMark('clientEmail')} />
        </div>
      </section>

      <section className="sg-card sg-solid" style={{ padding: ui.mobile ? 14 : 20, display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
        {linesTop}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <h3 style={{ margin: 0, flex: 1, font: 'var(--type-h4, var(--type-body))', fontWeight: 600 }}>{'Dòng hàng (' + (sheet ? stripBlank(f.lines).lines.length : f.lines.length) + ' / ' + MAX_LINES + ')'}</h3>
        </div>
        {cfg ? pricingStrip() : null}
        {plInfo ? <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <div style={{ width: 160 }}><Input label="Hệ số lợi nhuận" size="sm" inputMode="decimal" autoComplete="off" maxLength={7} value={f.profitFactor == null ? '' : f.profitFactor} onChange={setProfitFactor} error={errs.profitFactor} disabled={busy} /></div>
          {tiered ? <div style={{ width: 170 }}><Select label="Mức giá" size="sm" value={f.priceTier || TIER_DEFAULT} onChange={setTier} options={TIER_OPTIONS} disabled={busy} /></div> : null}
          {sizedList ? <div style={{ width: 120 }}><Input label="Hệ số lưới" size="sm" inputMode="decimal" autoComplete="off" maxLength={7} value={f.filterFactor == null ? FILTER_FACTOR_DEFAULT : f.filterFactor} onChange={setFilterFactor} error={errs.filterFactor} disabled={busy} /></div> : null}
          <span style={{ font: 'var(--type-caption)', color: 'var(--text-3)', paddingBottom: 6 }}>{tiered ? 'Đơn giá = giá của mức đã chọn × hệ số (mặc định 1 = đúng giá của mức; khác 1 thì làm tròn lên nghìn). Mức chưa có giá cho model: ô đơn giá để trống — gõ tay.' : sizedList ? 'Đơn giá cửa = giá tối thiểu bán cho khách trực tiếp × hệ số, làm tròn lên nghìn (mặc định 1 = đúng giá tối thiểu). Lưới = giá mua × hệ số lưới (mặc định 1,2), không nhân hệ số lợi nhuận.' : 'Đơn giá = giá nhập × hệ số, làm tròn lên nghìn. Mặc định 1,02; nhập 1 để xem tổng giá mua vào.'}</span>
        </div> : null}
        {plInfo ? <PriceModelPicker ui={ui} templateId={priceTemplateId} priceListName={plInfo.name} profitFactor={f.profitFactor} filterFactor={f.filterFactor} tier={tiered ? f.priceTier || TIER_DEFAULT : undefined} disabled={busy || f.lines.length >= MAX_LINES} onPick={addModel} sized={sizedList} /> : null}
        {plInfo && (aiPlRun || aiPl.hit || aiPl.miss) ? <div role="status" style={{ font: 'var(--type-sm)', color: 'var(--text-2)' }}>{aiPlRun ? 'Đang dò các dòng từ tệp trong bảng giá "' + plInfo.name + '"…'
          : 'Dòng từ tệp: ' + aiPl.hit + ' dòng đã khớp bảng giá (model và đơn giá do CRM điền)' + (aiPl.miss ? '; ' + aiPl.miss + ' dòng chưa khớp — gõ vào ô Nội dung của dòng đó để chọn model, hoặc nhập giá tay.' : '.')}</div> : null}
        {plInfo && (plInfo.images || tiered) ? <Checkbox label="Kèm hình ảnh minh hoạ (bản PDF / Excel có thêm cột Hình ảnh: hình nhóm ở dòng tiêu đề nhóm, hình riêng ở dòng model)" checked={!!f.showImages} disabled={busy} onChange={setShowImages} /> : null}
        {plInfo && sizedList ? <label style={{ display: 'flex', gap: 8, alignItems: 'center', font: 'var(--type-sm)' }}><input type="checkbox" checked={withFilter} onChange={(e) => setWithFilter(e.target.checked)} disabled={busy} />Kèm lưới lọc bụi khi thêm cửa (lưới cùng KT; SL = nửa SL cửa, lẻ thì giảm 1, sửa tay được; giá lưới = giá mua × hệ số lưới)</label> : null}
        {accBar()}
        {cols.length ? <div style={{ font: 'var(--type-caption)', color: 'var(--text-3)' }}>{'Cột riêng của loại báo giá này: ' + cols.map((c) => c.label + (c.unit ? ' (' + c.unit + ')' : '')).join(', ') + '.'}</div> : null}
        {errs.lines ? errText(errs.lines) : null}
        {minRows && !ui.mobile ? <div role="note" style={{ font: 'var(--type-caption)', color: 'var(--text-3)' }}>Gõ như trên Excel: Tab hoặc mũi tên trái / phải sang ô bên cạnh, Enter hoặc mũi tên lên / xuống để đổi hàng; chép nhiều ô từ Excel rồi dán vào là điền cả vùng. Hàng để trống không được lưu.</div> : null}
        {f.lines.length ? (ui.mobile ? cards : table) : <div style={{ font: 'var(--type-sm)', color: 'var(--text-3)' }}>Chưa có dòng nào.</div>}
        {lowRows.length ? <div role="alert" style={{ font: 'var(--type-sm)', color: 'var(--error-text)', fontWeight: 600 }}>{'Dưới giá bán tối thiểu của nhà cung cấp: dòng ' + lowRows.map((i) => i + 1).join(', ') + '. Vẫn lưu được — kiểm tra lại hệ số lợi nhuận.'}</div> : null}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Button size="sm" variant="secondary" icon="plus" disabled={busy || f.lines.length >= MAX_LINES} onClick={() => add('ITEM')}>Thêm dòng hàng</Button>
          <Button size="sm" variant="ghost" icon="heading" disabled={busy || f.lines.length >= MAX_LINES} onClick={() => add('SECTION')}>Thêm dòng nhóm</Button>
          <Button size="sm" variant="ghost" icon="trash-2" disabled={busy || !hasLineContent(f.lines)} onClick={clearAll} style={{ marginLeft: 'auto' }}>Xoá hết dòng</Button>
        </div>
        <div style={{ display: 'flex', flexDirection: ui.mobile ? 'column' : 'row', justifyContent: 'space-between', alignItems: ui.mobile ? 'stretch' : 'flex-start', gap: 16 }}>
        <div aria-label="Ngày và hiệu lực báo giá" style={{ display: 'grid', gridTemplateColumns: ui.mobile ? '1fr' : 'repeat(2, minmax(160px, 220px))', gap: 12, paddingTop: 8 }}>
            <Input label="Ngày báo giá" type="date" value={f.quoteDate} onChange={setHead('quoteDate')} error={errs.quoteDate} disabled={busy} />
            <Input label="Hiệu lực đến" type="date" value={f.validUntil} onChange={setHead('validUntil')} error={errs.validUntil} disabled={busy} />
            {/* Owner 17/12/2026: VAT cho cả báo giá nằm dưới ô Ngày báo giá. */}
            {!lineMode ? <Select label="VAT cho cả báo giá" value={f.vatPercent == null ? '' : String(f.vatPercent)} onChange={(val) => setHead('vatPercent')(val === '8' ? 8 : val === '10' ? 10 : null)} options={VAT_OPTIONS} placeholder="Chọn mức VAT" error={errs.vatPercent} disabled={busy} /> : <span style={{ font: 'var(--type-caption)', color: 'var(--text-3)', alignSelf: 'center' }}>Loại này tính VAT theo từng dòng.</span>}
        </div>
        <div aria-label="Tổng tạm tính" style={{ minWidth: ui.mobile ? 0 : 320, display: 'flex', flexDirection: 'column', gap: 4, paddingTop: 8, borderTop: '1px solid var(--border-subtle)' }}>
          {totalRow('Tổng giá trị trước VAT', t.subtotal)}
          {usesVat8 ? totalRow('VAT 8 %', t.vat8) : null}
          {usesVat10 ? totalRow('VAT 10 %', t.vat10) : null}
          {totalRow('Tổng giá trị sau VAT', t.total, true)}
          <div style={{ font: 'var(--type-caption)', color: 'var(--text-3)' }}>{t.ok ? 'Tạm tính — máy chủ tính lại khi lưu.' : 'Tạm tính chưa đủ: còn dòng chưa nhập đúng số lượng / đơn giá / VAT.'}</div>
          {mg ? <div style={{ marginTop: 6, padding: '8px 10px', borderRadius: 10, background: 'var(--surface-sunken)', font: 'var(--type-sm)' }}>
            <div style={{ fontWeight: 600 }}>{f.lines.some((l) => l.kind === 'ITEM' && l.priceKey) ? 'Lãi gộp tạm tính (Kinh doanh, Kế toán và Quản trị CRM thấy; không in cho khách)' : 'Lãi gộp tạm tính (chỉ bạn và Quản trị CRM thấy)'}</div>
            <div>{mg.costedLines === 0 ? 'Chưa nhập giá vốn dòng nào — nhập ô "Giá vốn / đv" để xem lãi gộp.' : fmtVnd(mg.grossProfitVnd) + ' đ trên ' + mg.costedLines + ' / ' + mg.itemLines + ' dòng đã nhập giá vốn (doanh thu ' + fmtVnd(mg.costedAmountVnd) + ', giá vốn ' + fmtVnd(mg.costVnd) + ')'}</div>
          </div> : null}
        </div>
        </div>
      </section>

      <section className="sg-card sg-solid" style={{ padding: ui.mobile ? 14 : 20, display: 'flex', flexDirection: 'column', gap: 12 }}>
        {/* Owner 04/12/2026: điều khoản trước; thông tin tài khoản và ghi chú nội bộ cùng một hàng; câu chào ở dưới cùng. */}
        <Input label="Điều khoản / Ghi chú in trên báo giá" multiline rows={5} maxLength={4000} value={f.terms} onChange={setHead('terms')} disabled={busy} />
        <div data-row="payment-note" style={{ display: 'grid', gridTemplateColumns: ui.mobile ? '1fr' : 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
          <Input label="Thông tin tài khoản" multiline rows={3} maxLength={2000} value={f.paymentInfo} onChange={setHead('paymentInfo')} disabled={busy} />
          <Input label="Ghi chú nội bộ (không in)" multiline rows={3} maxLength={2000} value={f.note} onChange={setHead('note')} disabled={busy} />
        </div>
        <Input label="Câu chào" maxLength={300} value={f.intro} onChange={setHead('intro')} disabled={busy} />
        {notesNote ? <div role="note" style={{ font: 'var(--type-caption)', color: 'var(--text-3)' }}>{notesNote}</div> : null}
      </section>

      {/* Người báo giá ở CUỐI biểu mẫu (Owner 04/12/2026) — cũng là vị trí chữ ký trên tờ báo giá. */}
      <section className="sg-card sg-solid" style={{ padding: ui.mobile ? 14 : 20, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <h3 style={{ margin: 0, font: 'var(--type-h4, var(--type-body))', fontWeight: 600 }}>Người báo giá</h3>
        {quoterNote ? <div role="note" style={{ font: 'var(--type-caption)', color: 'var(--text-3)' }}>{quoterNote}</div> : null}
        <div style={grid}>
          <Input label="Báo giá bởi" autoComplete="off" required={!submit} maxLength={200} value={f.quoterName} onChange={setHead('quoterName')} error={errs.quoterName} disabled={busy} />
          <Input label="Chức vụ" autoComplete="off" maxLength={120} value={f.quoterTitle} onChange={setHead('quoterTitle')} disabled={busy} />
          <Input label="Điện thoại người báo giá" autoComplete="off" maxLength={30} value={f.quoterPhone} onChange={setHead('quoterPhone')} disabled={busy} />
          <Input label="Email người báo giá" autoComplete="off" maxLength={254} value={f.quoterEmail} onChange={setHead('quoterEmail')} disabled={busy} />
        </div>
      </section>

      {/* Thanh lưu dính đáy: nền ĐẶC + viền trên để không đè lên nội dung bên dưới khi cuộn. Lỗi gần nút bấm (hộp lỗi đầy đủ ở đầu trang). */}
      <div className="sg-card sg-solid" style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', position: 'sticky', bottom: 8, padding: '10px 14px', boxShadow: 'var(--shadow-md, 0 4px 16px rgba(0,0,0,.18))', zIndex: 2 }}>
        <Button icon="save" loading={!!s.busy || extBusy} disabled={saveDisabled || locked} onClick={save}>{saveLabel}</Button>
        {error ? <span role="alert" style={{ font: 'var(--type-sm)', color: 'var(--error-text)' }}>{error.title + (error.message ? ' — ' + error.message : '')}</span>
          : savedAt ? <span role="status" style={{ font: 'var(--type-sm)', color: 'var(--success-text, var(--text-2))' }}>{'Đã lưu lúc ' + savedAt.toTimeString().slice(0, 5)}</span>
          : <span style={{ font: 'var(--type-caption)', color: 'var(--text-3)' }}>Chưa lưu thay đổi.</span>}
        <span style={{ marginLeft: 'auto', font: 'var(--type-sm)', color: 'var(--text-2)' }}>{'Tạm tính sau VAT: '}<b style={{ fontVariantNumeric: 'tabular-nums' }}>{fmtVnd(t.total)}</b></span>
      </div>
    </div>
  );
}
