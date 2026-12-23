// Run: node --test tests/quoteAiFill.test.mjs   (cũng chạy trong CI qua import ở tests/quoteQuickCreate.test.mjs)
// AI đọc tệp trong trang "Tạo báo giá" (Owner chốt "Theo đề xuất" 10/12/2026). Phần thuần (không React): chỉ điền ô đang
// trống, chèn dòng hàng lên trên khối hàng ghim, tóm tắt tệp đã đọc, kiểm tệp trước khi tải lên. Dữ liệu giả.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isImageFile, imageTargetSize, MAX_IMAGE_SIDE } from '../src/features/quotes/quoteAiFill.js';
import { applyAiFill, undoAiFill, headFromContacts, fileSummary, warningTexts, checkPickedFile, AI_HEAD_KEYS, textChoicesFromView, unknownColumnsFromView, issueTexts, aiContext , autoTemplate, fillForTemplate, fileRows, planAutoFill } from '../src/features/quotes/quoteAiFill.js';
import { emptyLine } from '../src/features/quotes/quotesModel.js';

const form = (over = {}) => ({ clientName: '', clientCompany: 'Công ty đã gõ', projectName: '', clientAddress: '', clientPhone: '', clientEmail: '', lines: [emptyLine(), emptyLine(), emptyLine()], ...over });

describe('headFromContacts', () => {
  it('lấy số và email đầu tiên', () => {
    assert.deepEqual(headFromContacts({ phones: ['0912345678', '0283812345'], emails: ['a@vi-du.vn'] }), { clientPhone: '0912345678', clientEmail: 'a@vi-du.vn' });
    assert.deepEqual(headFromContacts({ phones: [], emails: [] }), {});
    assert.deepEqual(headFromContacts(null), {});
  });
});

describe('applyAiFill — ô đầu trang', () => {
  it('chỉ điền ô đang trống, giữ ô người dùng đã gõ, trả danh sách ô đã điền', () => {
    const r = applyAiFill(form(), { head: { clientCompany: 'Công ty AI', clientPhone: '0912345678', projectName: '  Nhà xưởng A  ' } });
    assert.equal(r.form.clientCompany, 'Công ty đã gõ');
    assert.equal(r.form.clientPhone, '0912345678');
    assert.equal(r.form.projectName, 'Nhà xưởng A');
    assert.deepEqual(r.keys.sort(), ['clientPhone', 'projectName']);
    assert.equal(r.lineCount, 0);
  });
  it('bỏ qua khoá lạ và giá trị rỗng; cắt theo độ dài tối đa của ô', () => {
    const r = applyAiFill(form(), { head: { costPriceVnd: '1', vatPercent: 10, clientName: '   ', clientAddress: 'x'.repeat(600) } });
    assert.deepEqual(r.keys, ['clientAddress']);
    assert.equal(r.form.clientAddress.length, 500);
    assert.equal(r.form.costPriceVnd, undefined);
    assert.ok(AI_HEAD_KEYS.includes('clientEmail'));
  });
  it('không đổi biểu mẫu gốc', () => {
    const f = form();
    applyAiFill(f, { head: { clientPhone: '0912345678' } });
    assert.equal(f.clientPhone, '');
  });
});

describe('applyAiFill — dòng hàng', () => {
  it('thay hàng trống bằng dòng AI, đánh dấu ai, giữ hàng đã gõ và hàng ghim ở cuối, giữ đủ số hàng', () => {
    const typed = { ...emptyLine(), description: 'Dòng đã gõ' };
    const pinned = { ...emptyLine(), description: 'Vận chuyển', pinned: true };
    const f = form({ lines: [typed, emptyLine(), emptyLine(), emptyLine(), pinned] });
    const r = applyAiFill(f, { lines: [{ kind: 'ITEM', description: 'Quạt ly tâm', unit: 'cái', quantity: '2', note: 'Tầng 1', extra: { dk: '300' } }, { kind: 'SECTION', description: 'Hệ ống gió' }] });
    assert.equal(r.lineCount, 2);
    assert.equal(r.form.lines.length, 5);
    assert.deepEqual(r.form.lines.map((l) => l.description), ['Dòng đã gõ', 'Quạt ly tâm', 'Hệ ống gió', '', 'Vận chuyển']);
    const ai = r.form.lines[1];
    assert.equal(ai.ai, true);
    assert.equal(ai.unitPriceVnd, '');
    assert.equal(ai.costPriceVnd, '');
    assert.deepEqual(ai.extra, { dk: '300' });
    assert.equal(r.form.lines[2].kind, 'SECTION');
  });
  it('không bao giờ nhận đơn giá hay giá vốn từ AI', () => {
    const r = applyAiFill(form(), { lines: [{ kind: 'ITEM', description: 'Cửa gió', unitPriceVnd: '450.000', costPriceVnd: '300.000', quantity: '4' }] });
    assert.equal(r.form.lines[0].unitPriceVnd, '');
    assert.equal(r.form.lines[0].costPriceVnd, '');
  });
  it('bỏ dòng không có nội dung và không vượt giới hạn 300 dòng', () => {
    const many = Array.from({ length: 320 }, (_, i) => ({ kind: 'ITEM', description: 'Dòng ' + i }));
    const r = applyAiFill(form(), { lines: [{ kind: 'ITEM', description: '  ' }].concat(many) });
    assert.equal(r.form.lines.length, 300);
    assert.equal(r.form.lines[0].description, 'Dòng 0');
  });
});

describe('fileSummary / warningTexts', () => {
  it('tóm tắt loại tệp và số khối', () => {
    const view = { kind: 'xlsx', sheetCount: 2, warnings: [], blocks: [{ type: 'table', rowCount: 12 }, { type: 'table', rowCount: 3, hidden: true }] };
    assert.equal(fileSummary(view), 'Excel · 2 trang tính · 15 dòng');
    assert.equal(fileSummary({ ...view, kind: 'xls' }), 'Excel (.xls) · 2 trang tính · 15 dòng');
    assert.equal(fileSummary({ kind: 'docx', warnings: [], blocks: [{ type: 'paragraph' }, { type: 'table', rowCount: 4 }] }), 'Word · 1 đoạn văn · 1 bảng (4 dòng)');
    assert.equal(fileSummary({ kind: 'pdf', pageCount: 3, warnings: [], blocks: [] }), 'PDF · 3 trang');
  });
  it('đổi mã cảnh báo sang câu tiếng Việt, không lặp', () => {
    const t = warningTexts({ warnings: [{ code: 'HIDDEN_ROWS', where: 'Yêu cầu', count: 2 }, { code: 'SCANNED_PAGE', where: 'page 2' }, { code: 'SCANNED_PAGE', where: 'page 3' }] });
    assert.deepEqual(t, ['Có 2 hàng bị ẩn ở "Yêu cầu" — không dùng.', 'Có trang là ảnh chụp (bản đầu chưa đọc ảnh) — không dùng.']);
  });
});

describe('checkPickedFile', () => {
  it('nhận .xlsx .docx .pdf đến 10 MB', () => {
    assert.equal(checkPickedFile({ name: 'Yeu cau.XLSX', size: 1000 }), null);
    assert.equal(checkPickedFile({ name: 'a.pdf', size: 10 * 1024 * 1024 }), null);
    // Excel đời cũ (.xls): máy chủ đã có bộ đọc riêng.
    assert.equal(checkPickedFile({ name: 'Yeu cau cu.xls', size: 1000 }), null);
  });
  it('từ chối loại khác, tệp cũ và tệp quá lớn', () => {
    assert.match(checkPickedFile({ name: 'a.doc', size: 10 }), /\.docx/);
    assert.match(checkPickedFile({ name: 'anh.jpg', size: 10 }), /chưa bật/);
    assert.match(checkPickedFile({ name: 'anh.heic', size: 10 }, { image: true }), /JPG, PNG hoặc WEBP/);
    assert.match(checkPickedFile({ name: 'anh.png', size: 20 * 1024 * 1024 + 1 }, { image: true }), /20 MB/);
  });
  it('ảnh JPG / PNG / WEBP: nhận khi máy chủ bật AI đọc ảnh (Owner chốt 22/12/2026)', () => {
    for (const name of ['Yeu cau.JPG', 'a.jpeg', 'b.png', 'c.webp']) {
      assert.equal(checkPickedFile({ name, size: 5 * 1024 * 1024 }, { image: true }), null);
      assert.equal(isImageFile({ name }), true);
    }
    assert.equal(isImageFile({ name: 'a.xlsx' }), false);
    assert.equal(isImageFile({ name: 'a.heic' }), false);
  });
  it('thu ảnh về cạnh dài tối đa 1.568 điểm ảnh, giữ tỉ lệ; ảnh nhỏ giữ nguyên', () => {
    assert.equal(MAX_IMAGE_SIDE, 1568);
    assert.deepEqual(imageTargetSize(4000, 3000), { width: 1568, height: 1176 });
    assert.deepEqual(imageTargetSize(3000, 4000), { width: 1176, height: 1568 });
    assert.deepEqual(imageTargetSize(800, 600), { width: 800, height: 600 });
    assert.equal(imageTargetSize(0, 600), null);
  });
  it('cảnh báo của gợi ý đọc từ ảnh chỉ theo thứ tự dòng', () => {
    assert.deepEqual(issueTexts([{ source: 3, code: 'MONEY_REMOVED' }], { image: true }), ['Dòng thứ 3 AI đọc từ ảnh: có số tiền — đã bỏ phần đó (Đơn giá luôn để trống).']);
    assert.match(checkPickedFile({ name: 'a.docx', size: 10 * 1024 * 1024 + 1 }), /10 MB/);
    assert.match(checkPickedFile({ name: 'a.docx', size: 0 }), /rỗng/);
  });
});

// ── Phần 2: chọn phần gửi AI (cổng kiểm Phần C — máy chủ kiểm lại) và đọc kết quả ──
const VIEW2 = { kind: 'xlsx', warnings: [], blocks: [
  { id: 'p1', type: 'paragraph', source: {}, text: 'Kính gửi Quý công ty' },
  { id: 't1', type: 'table', source: { sheet: 'Yêu cầu' }, columnCount: 4, headerRows: [3], rowCount: 5,
    columns: [{ col: 0, header: 'Tên hàng', cls: 'allowed', role: 'description' }, { col: 1, header: 'Đơn giá', cls: 'money' }, { col: 2, header: 'Mã riêng', cls: 'unknown' }, { col: 3, header: 'Cột ẩn', cls: 'unknown', hidden: true }],
    rows: [{ n: 1, cells: [{ col: 0, text: 'Công ty: Mẫu' }] }, { n: 2, hidden: true, cells: [{ col: 0, text: 'ẩn' }] }, { n: 3, cells: [{ col: 0, text: 'Tên hàng' }] }, { n: 4, cells: [{ col: 0, text: 'Ống gió' }, { col: 2, text: 'MR-01' }] }, { n: 5, hidden: true, cells: [{ col: 2, text: 'ẩn-02' }] }] },
  { id: 't2', type: 'table', hidden: true, source: { sheet: 'Ẩn' }, columnCount: 1, headerRows: [1], rowCount: 2, columns: [{ col: 0, header: 'X', cls: 'unknown' }], rows: [{ n: 1, cells: [] }] },
] };

describe('textChoicesFromView / unknownColumnsFromView', () => {
  it('đoạn văn và hàng trên tiêu đề bảng (không ẩn) là đoạn chọn được — khớp mã máy chủ dùng', () => {
    assert.deepEqual(textChoicesFromView(VIEW2), [{ id: 'p1', text: 'Kính gửi Quý công ty', where: '' }, { id: 't1#1', text: 'Công ty: Mẫu', where: 'Trang tính "Yêu cầu"' }]);
  });
  it('có danh sách máy chủ dựng thì dùng đúng danh sách đó (đã bỏ khối bên báo giá); vị trí lấy theo bảng trong bản xem', () => {
    assert.deepEqual(textChoicesFromView(VIEW2, [{ id: 't1#1', text: 'Công ty: Mẫu' }, { id: 'x', text: 'Đoạn lạ' }, { id: 7 }]), [
      { id: 't1#1', text: 'Công ty: Mẫu', where: 'Trang tính "Yêu cầu"' },
      { id: 'x', text: 'Đoạn lạ', where: '' },
    ]);
  });
  it('chỉ cột "chưa rõ" không ẩn của bảng không ẩn mới chọn gửi được; kèm giá trị mẫu dưới tiêu đề (hàng không ẩn)', () => {
    assert.deepEqual(unknownColumnsFromView(VIEW2), [{ blockId: 't1', col: 2, header: 'Mã riêng', where: 'Trang tính "Yêu cầu"', sample: ['MR-01'] }]);
  });
  it('cột không có tiêu đề hiện "Cột N" (đếm từ 1), giá trị mẫu tối đa 3, bỏ ô trống', () => {
    const v = { blocks: [{ id: 'p', type: 'table', source: { page: 1 }, columnCount: 2, headerRows: [1], columns: [{ col: 0, header: 'Tên hàng', cls: 'allowed' }, { col: 1, header: '', cls: 'unknown' }],
      rows: [{ n: 1, cells: [] }, { n: 2, cells: [{ col: 1, text: 'm' }] }, { n: 3, cells: [{ col: 1, text: ' ' }] }, { n: 4, cells: [{ col: 1, text: 'cái' }] }, { n: 5, cells: [{ col: 1, text: 'bộ' }] }, { n: 6, cells: [{ col: 1, text: 'tấm' }] }] }] };
    assert.deepEqual(unknownColumnsFromView(v), [{ blockId: 'p', col: 1, header: 'Cột 2', where: 'Trang 1', sample: ['m', 'cái', 'bộ'] }]);
  });
});

describe('issueTexts / aiContext', () => {
  it('đổi mã cảnh báo của máy chủ sang câu dễ hiểu, không lặp', () => {
    assert.deepEqual(issueTexts([{ source: 8, code: 'QTY_MISMATCH' }, { source: 9, code: 'NOT_IN_SOURCE' }, { source: 9, code: 'NO_SOURCE' }, { source: 3, code: 'MONEY_REMOVED' }, { source: 8, code: 'QTY_MISMATCH' }]), [
      'Dòng nguồn [8]: số lượng AI đọc không khớp với tệp — để trống, cần nhập tay.',
      'AI đưa ra dòng không có trong tệp (nguồn [9]) — đã bỏ.',
      'Dòng nguồn [3]: có số tiền — đã bỏ phần đó (Đơn giá luôn để trống).',
    ]);
  });
  it('gửi kèm loại báo giá và cột riêng (chỉ mã + tên)', () => {
    assert.deepEqual(aiContext([{ id: 'a', name: 'Ống gió vải', code: 'OGV', columns: [] }], 'a', [{ key: 'dk', label: 'Đường kính', unit: 'mm' }]), { templates: [{ id: 'a', name: 'Ống gió vải' }], templateId: 'a', columns: [{ key: 'dk', label: 'Đường kính' }] });
    assert.deepEqual(aiContext(null, '', null), { templates: [], templateId: null, columns: [] });
  });
});

// Sau lượt duyệt cuối (10/12/2026): Hoàn tác chỉ gỡ phần điền từ tệp, giữ những gì người dùng gõ sau đó.
describe('undoAiFill', () => {
  const base = () => ({ clientName: '', clientCompany: 'Có sẵn', clientPhone: '', note: '', quoteDate: '2026-12-10', lines: [emptyLine(), emptyLine(), emptyLine()] });
  it('trả ô đầu trang AI đã điền về như trước, bỏ dòng AI điền; ô người dùng sửa sau đó và dòng gõ tay được giữ', () => {
    const before = base();
    const r = applyAiFill(before, { head: { clientName: 'Anh Thử', clientPhone: '0901234567' }, lines: [{ description: 'Ống gió vải D400', quantity: '120' }, { description: 'Co 90 độ' }] });
    const typed = { ...r.form, note: 'Giao tháng 1', quoteDate: '2026-12-12', lines: r.form.lines.map((l, i) => (i === 2 ? { ...l, description: 'Dòng gõ tay' } : l)) };
    const u = undoAiFill(typed, before, ['clientName', 'clientPhone']);
    assert.equal(u.clientName, ''); assert.equal(u.clientPhone, ''); assert.equal(u.clientCompany, 'Có sẵn');
    assert.equal(u.note, 'Giao tháng 1'); assert.equal(u.quoteDate, '2026-12-12');
    assert.deepEqual(u.lines.map((l) => l.description), ['Dòng gõ tay', '', '']);
    assert.ok(u.lines.every((l) => !l.ai));
  });
  it('chỉ gỡ khoá được đưa vào (ô người dùng đã sửa tay không nằm trong danh sách nên giữ); không có dòng AI thì giữ nguyên bảng', () => {
    const f = { ...base(), clientName: 'Sửa tay', clientPhone: '0901234567' };
    const u = undoAiFill(f, base(), ['clientPhone', 'quoteDate']);
    assert.equal(u.clientName, 'Sửa tay'); assert.equal(u.clientPhone, ''); assert.equal(u.quoteDate, '2026-12-10');
    assert.equal(u.lines, f.lines);
  });
});

describe('issueTexts — ô không có trong tệp', () => {
  it('báo ô AI thêm chữ không có trong tệp đã bị bỏ', () => {
    assert.deepEqual(issueTexts([{ source: 4, code: 'FIELD_NOT_IN_SOURCE' }]), ['Dòng nguồn [4]: AI thêm chữ không có trong tệp — đã bỏ phần đó.']);
  });
});

describe('AI đọc tệp — tự chuyển Loại báo giá theo gợi ý của AI (Owner 21/12/2026)', () => {
  const tpls = [{ id: 'chung', name: 'Báo giá chung' }, { id: 'cgn', name: 'Cửa gió nhựa' }];
  const blank = { kind: 'ITEM', description: '', unit: '', note: '', quantity: '', unitPriceVnd: '' };
  it('AI gợi ý loại khác và bảng chưa có dòng gõ tay => chuyển', () => {
    assert.deepEqual(autoTemplate({ templateId: 'cgn' }, 'chung', tpls, [blank, blank]), { id: 'cgn', name: 'Cửa gió nhựa' });
  });
  it('dòng do AI điền lần trước không giữ chân: vẫn chuyển', () => {
    assert.deepEqual(autoTemplate({ templateId: 'cgn' }, 'chung', tpls, [{ ...blank, description: 'Cửa gió', ai: true }]), { id: 'cgn', name: 'Cửa gió nhựa' });
  });
  it('đã có dòng người lập gõ tay => không tự chuyển (giữ nút đổi tay)', () => {
    assert.equal(autoTemplate({ templateId: 'cgn' }, 'chung', tpls, [{ ...blank, description: 'Nhân công' }]), null);
  });
  it('cùng loại, không gợi ý, hoặc loại lạ => không chuyển', () => {
    assert.equal(autoTemplate({ templateId: 'chung' }, 'chung', tpls, []), null);
    assert.equal(autoTemplate({ templateId: null }, 'chung', tpls, []), null);
    assert.equal(autoTemplate({ templateId: 'la' }, 'chung', tpls, []), null);
    assert.equal(autoTemplate(null, 'chung', tpls, []), null);
  });
  it('dòng mang sang loại mới: bỏ cột riêng của loại cũ, giữ nội dung / ĐVT / SL', () => {
    const f = fillForTemplate({ head: { projectName: 'A' }, lines: [{ kind: 'ITEM', description: 'Cửa gió', unit: 'cái', quantity: '2', extra: { kw: '5' } }] });
    assert.deepEqual(f, { head: { projectName: 'A' }, lines: [{ kind: 'ITEM', description: 'Cửa gió', unit: 'cái', quantity: '2', extra: {} }] });
  });
});

describe('Tự điền từ tệp KHÔNG cần AI (Owner 21/12/2026: việc đơn giản không tốn token)', () => {
  const cell = (col, text, raw) => ({ col, text, rawType: typeof raw === 'number' ? 'number' : 'string', ...(raw !== undefined ? { raw } : {}) });
  const view = { kind: 'xlsx', blocks: [
    { id: 'p1', type: 'paragraph', text: 'Công ty ABC' },
    { id: 't1', type: 'table', headerRows: [2], columns: [
      { col: 0, header: 'STT', cls: 'allowed', role: 'ordinal' }, { col: 1, header: 'Nội dung', cls: 'allowed', role: 'description' },
      { col: 2, header: 'ĐVT', cls: 'allowed', role: 'unit' }, { col: 3, header: 'Số lượng', cls: 'allowed', role: 'quantity' },
      { col: 4, header: 'Đơn giá', cls: 'money' }, { col: 5, header: 'Ghi chú ẩn', cls: 'allowed', hidden: true }],
      rows: [
        { n: 1, cells: [cell(1, 'YÊU CẦU BÁO GIÁ FXSQ99')] },
        { n: 2, cells: [cell(0, 'STT'), cell(1, 'Nội dung'), cell(2, 'ĐVT'), cell(3, 'Số lượng')] },
        { n: 3, cells: [cell(0, '1', 1), cell(1, 'Dàn lạnh FXSQ80PAVE9'), cell(2, 'Bộ'), cell(3, '4', 4), cell(4, '15.000.000', 15000000), cell(5, 'XYZ123')] },
        { n: 4, hidden: true, cells: [cell(1, 'Ẩn FXSQ50PAVE9'), cell(3, '1', 1)] },
        { n: 5, cells: [cell(0, '2', 2), cell(1, 'Nhân công lắp đặt'), cell(2, 'Gói'), cell(3, '1,5', 1.5)] },
        { n: 6, cells: [cell(1, 'Ghi chú: giao hàng tại công trình')] },
        { n: 7, cells: [cell(0, '3', 3), cell(1, 'Ống đồng'), cell(2, 'm'), cell(3, 'theo thực tế')] }] },
    { id: 't2', type: 'table', hidden: true, headerRows: [], columns: [{ col: 0, header: '', cls: 'unknown' }], rows: [{ n: 1, cells: [cell(0, 'RXQ20AYM')] }] }] };
  it('fileRows: hàng hiện dưới dòng tiêu đề; bỏ cột tiền / ẩn / STT; SL lấy số gốc, không phải số thì để trống', () => {
    assert.deepEqual(fileRows(view), [
      { text: 'Dàn lạnh FXSQ80PAVE9', quantity: '4', unit: 'Bộ' },
      { text: 'Nhân công lắp đặt', quantity: '1,5', unit: 'Gói' },
      { text: 'Ghi chú: giao hàng tại công trình', quantity: '', unit: '' },
      { text: 'Ống đồng', quantity: '', unit: 'm' }]);
    assert.deepEqual(fileRows(null), []);
  });
  it('planAutoFill: chọn loại khớp nhiều model nhất; dòng khớp ghi đúng mã, dòng có SL mà không khớp giữ chữ của tệp, dòng không SL bỏ', () => {
    const rows = fileRows(view);
    const p = planAutoFill(rows, { vrv: ['FXSQ80PAVE9', null, null, null], cgn: [null, null, null, null] });
    assert.equal(p.templateId, 'vrv'); assert.equal(p.hit, 1); assert.equal(p.plain, 1);
    assert.deepEqual(p.lines, [
      { kind: 'ITEM', description: 'FXSQ80PAVE9', unit: 'Bộ', quantity: '4', note: '', extra: {} },
      { kind: 'ITEM', description: 'Nhân công lắp đặt', unit: 'Gói', quantity: '1,5', note: '', extra: {} }]);
  });
  it('planAutoFill: không dòng nào khớp bảng giá nào => null (để người lập gửi AI như cũ)', () => {
    assert.equal(planAutoFill(fileRows(view), { vrv: [null, null, null, null] }), null);
    assert.equal(planAutoFill([], {}), null);
  });
  it('applyAiFill replaceAi: bỏ các dòng điền từ tệp lần trước rồi mới thêm (AI đọc lại không sinh dòng trùng)', () => {
    const old = { ...emptyLine('ITEM'), description: 'FXSQ80PAVE9', ai: true };
    const mine = { ...emptyLine('ITEM'), description: 'Gõ tay', quantity: '1', unitPriceVnd: '5' };
    const r = applyAiFill({ lines: [old, mine] }, { replaceAi: true, lines: [{ kind: 'ITEM', description: 'Mới' }] });
    assert.deepEqual(r.form.lines.map((l) => l.description), ['Gõ tay', 'Mới']);
    assert.deepEqual(applyAiFill({ lines: [old, mine] }, { lines: [{ kind: 'ITEM', description: 'Mới' }] }).form.lines.map((l) => l.description), ['FXSQ80PAVE9', 'Gõ tay', 'Mới']);
  });
});

describe('planAutoFill — cùng một model xuất hiện hai lần trong tệp', () => {
  it('lần sau giữ nguyên chữ của tệp (không gộp, không mất ghi chú vị trí); chỉ tính một dòng khớp', () => {
    const rows = [{ text: 'Dàn lạnh FX80', quantity: '4', unit: 'Bộ' }, { text: 'Dàn lạnh FX80 (khu sảnh)', quantity: '2', unit: 'Bộ' }];
    const p = planAutoFill(rows, { vrv: ['FX80', 'fx80'] });
    assert.deepEqual(p.lines.map((l) => l.description), ['FX80', 'Dàn lạnh FX80 (khu sảnh)']);
    assert.equal(p.hit, 1); assert.equal(p.plain, 1);
  });
});

// Cổng API đọc tệp: thêm đúng một đường cho ảnh (Owner chốt 22/12/2026); đường lạ vẫn bị chặn trước khi gọi máy chủ.
import { createCustomerApi } from '../src/data/api/customerApiClient.js';
describe('cổng API /quote-file', () => {
  const auth = { getState: () => ({ status: 'AUTHENTICATED' }), getAuthHeader: () => 'Bearer test.token-value', handleUnauthorized() {} };
  const make = () => {
    const calls = [];
    const f = async (url, init) => { calls.push({ url: String(url), init }); return new Response(JSON.stringify({ data: { ok: true } }), { status: 200, headers: { 'content-type': 'application/json' } }); };
    return { api: createCustomerApi({ enabled: true, baseUrl: 'https://crm.example.test/api/v1' }, f, { auth }), calls };
  };
  it('nhận /quote-file/image-suggest với FormData (không tự đặt Content-Type)', async () => {
    const { api, calls } = make();
    const fd = new FormData(); fd.append('confirm', 'true');
    await api.quoteFile('POST', '/quote-file/image-suggest', fd, { form: true });
    assert.equal(calls.length, 1);
    assert.match(calls[0].url, /\/quote-file\/image-suggest$/);
    assert.equal(calls[0].init.body, fd);
  });
  it('đường lạ: từ chối, không gọi máy chủ', async () => {
    const { api, calls } = make();
    await assert.rejects(() => api.quoteFile('POST', '/quote-file/image-suggest/x', {}));
    await assert.rejects(() => api.quoteFile('POST', '/quote-file/anything', {}));
    assert.equal(calls.length, 0);
  });
});

// Dán ảnh từ bộ nhớ tạm (Owner 23/12/2026: sao chép ảnh ở Zalo rồi Ctrl+V, không phải tải về rồi chọn tệp).
import { pastedImageFile } from '../src/features/quotes/quoteAiFill.js';
describe('pastedImageFile — ảnh dán từ bộ nhớ tạm', () => {
  const item = (type, name, kind = 'file') => ({ kind, type, getAsFile: () => (kind === 'file' ? new File([new Uint8Array(8)], name, { type }) : null) });
  const cd = (...items) => ({ items });
  const at = new Date(2026, 11, 23, 9, 5, 7);
  it('lấy ảnh PNG / JPG / WEBP đầu tiên; đặt lại tên theo giờ dán để ảnh nào cũng có đuôi đúng', () => {
    const f = pastedImageFile(cd(item('text/plain', '', 'string'), item('image/png', 'image.png')), at);
    assert.equal(f.name, 'anh-dan-090507.png');
    assert.equal(f.type, 'image/png');
    assert.equal(f.size, 8);
    assert.equal(isImageFile(f), true);
    assert.equal(checkPickedFile(f, { image: true }), null);
    assert.equal(pastedImageFile(cd(item('image/jpeg', 'x')), at).name, 'anh-dan-090507.jpg');
    assert.equal(pastedImageFile(cd(item('image/webp', '')), at).name, 'anh-dan-090507.webp');
  });
  it('không có ảnh (dán chữ, dán tệp Excel) => null, để trình duyệt dán như thường', () => {
    assert.equal(pastedImageFile(cd(item('text/plain', '', 'string')), at), null);
    assert.equal(pastedImageFile(cd(item('application/vnd.ms-excel', 'a.xls')), at), null);
    assert.equal(pastedImageFile(null, at), null);
    assert.equal(pastedImageFile({}, at), null);
  });
  it('ảnh loại khác (BMP, GIF…) vẫn trả về với đuôi gốc để khung báo đúng lỗi "chỉ đọc JPG, PNG, WEBP"', () => {
    const f = pastedImageFile(cd(item('image/bmp', 'a.bmp')), at);
    assert.equal(f.name, 'anh-dan-090507.bmp');
    assert.match(checkPickedFile(f, { image: true }), /JPG, PNG hoặc WEBP/);
  });
});
