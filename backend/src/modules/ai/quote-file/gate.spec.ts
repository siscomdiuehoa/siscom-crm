import type { Extract, TableBlock, TextBlock } from '../../file-reader';
import { buildSendPlan, parseSelection, textChoices, type Selection } from './gate';

// Cổng kiểm Phần C (Owner giữ nguyên khi chốt "Theo đề xuất" 10/12/2026): chỉ những gì được phép mới rời máy chủ.
const cell = (col: number, text: string, extra: Record<string, unknown> = {}) => ({ col, text, rawType: 'string' as const, ...extra });
const table = (over: Partial<TableBlock> = {}): TableBlock => ({
  id: 't1', type: 'table', source: { sheet: 'Yêu cầu' }, columnCount: 6, headerRows: [3],
  columns: [
    { col: 0, header: 'STT', cls: 'allowed', role: 'ordinal' },
    { col: 1, header: 'Tên hàng', cls: 'allowed', role: 'description' },
    { col: 2, header: 'ĐVT', cls: 'allowed', role: 'unit' },
    { col: 3, header: 'Số lượng', cls: 'allowed', role: 'quantity' },
    { col: 4, header: 'Đơn giá', cls: 'money' },
    { col: 5, header: 'Mã hiệu riêng', cls: 'unknown' },
  ],
  rows: [
    { n: 1, cells: [cell(0, 'Công ty: Công ty TNHH Mẫu, ĐT 0901 234 567')] },
    { n: 2, cells: [cell(0, 'Dự án: Nhà xưởng thử')] },
    { n: 3, cells: [cell(0, 'STT'), cell(1, 'Tên hàng'), cell(2, 'ĐVT'), cell(3, 'Số lượng'), cell(4, 'Đơn giá'), cell(5, 'Mã hiệu riêng')] },
    { n: 4, cells: [cell(0, '1'), cell(1, 'Ống gió vải D400'), cell(2, 'm'), cell(3, '120'), cell(4, '150000'), cell(5, 'X-01')] },
    { n: 5, hidden: true, cells: [cell(0, '2'), cell(1, 'Hàng ẩn'), cell(2, 'cái'), cell(3, '1')] },
    { n: 6, cells: [cell(0, '3'), cell(1, 'Co 90 độ, giá 15 triệu'), cell(2, 'cái'), cell(3, '6')] },
    { n: 7, cells: [cell(0, '4'), cell(1, 'Cáp treo (giá vốn 2 triệu)'), cell(2, 'bộ'), cell(3, '40')] },
  ],
  ...over,
});
const para = (id: string, text: string): TextBlock => ({ id, type: 'paragraph', source: { part: 'body' }, text });
const ex = (blocks: Extract['blocks']): Extract => ({ version: 1, kind: 'xlsx', sha256: 'x', warnings: [], blocks });
const sel = (over: Record<string, unknown> = {}): Selection => {
  const s = parseSelection({ confirmRfq: true, extraColumns: {}, texts: [], ...over });
  if (!s) throw new Error('lựa chọn sai dạng');
  return s;
};

describe('parseSelection', () => {
  it('nhận đúng dạng, bỏ khoá lạ', () => {
    expect(parseSelection({ confirmRfq: true, extraColumns: { t1: [5] }, texts: ['p1'], hack: 1 })).toEqual({ confirmRfq: true, extraColumns: { t1: [5] }, texts: ['p1'] });
  });
  it.each([null, 'x', { confirmRfq: 'yes' }, { confirmRfq: true, extraColumns: { t1: ['5'] } }, { confirmRfq: true, texts: [1] }, { confirmRfq: true, texts: Array(501).fill('a') }])('từ chối dạng sai %#', (b) => {
    expect(parseSelection(b)).toBeNull();
  });
});

describe('textChoices', () => {
  it('đoạn văn và các hàng phía trên tiêu đề bảng là đoạn chữ để chọn; hàng ẩn / bảng ẩn không có', () => {
    const c = textChoices(ex([para('p1', 'Kính gửi'), table(), table({ id: 't2', hidden: true })]));
    expect(c.map((x) => x.id)).toEqual(['p1', 't1#1', 't1#2']);
  });
});

describe('buildSendPlan', () => {
  it('chưa xác nhận là tệp yêu cầu báo giá: không gửi', () => {
    expect(buildSendPlan(ex([table()]), sel({ confirmRfq: false }))).toEqual({ ok: false, code: 'NOT_CONFIRMED' });
  });

  it('chỉ cột được phép; không cột giá, không cột chưa rõ, không hàng ẩn; ô có tiền / từ khoá cấm bị bỏ', () => {
    const r = buildSendPlan(ex([table()]), sel());
    if (!r.ok) throw new Error(r.code);
    const all = r.units.map((u) => u.text).join('\n');
    expect(all).toContain('Tên hàng=Ống gió vải D400');
    expect(all).toContain('Số lượng=120');
    expect(all).not.toMatch(/150000|Đơn giá|X-01|Mã hiệu riêng|Hàng ẩn|15 triệu|giá vốn|2 triệu/i);
    expect(r.units.map((u) => u.ref)).toEqual(['t1#4', 't1#6', 't1#7']);
    expect(r.counts).toMatchObject({ rows: 3, texts: 0, droppedCells: 2, lockedColumns: 1, skippedColumns: 1 });
  });

  it('cột chưa rõ chỉ gửi khi người dùng chọn; cột giá / ẩn / nhạy cảm không mở được', () => {
    const r = buildSendPlan(ex([table()]), sel({ extraColumns: { t1: [5] } }));
    if (!r.ok) throw new Error(r.code);
    expect(r.units[0].text).toContain('Mã hiệu riêng=X-01');
    expect(buildSendPlan(ex([table()]), sel({ extraColumns: { t1: [4] } }))).toEqual({ ok: false, code: 'LOCKED_COLUMN' });
    expect(buildSendPlan(ex([table()]), sel({ extraColumns: { t9: [1] } }))).toEqual({ ok: false, code: 'UNKNOWN_ITEM' });
  });

  it('ô gộp ngang ở hàng phía trên tiêu đề chỉ lấy chữ một lần', () => {
    const t = table({ rows: [{ n: 1, cells: [cell(0, 'BẢNG BÁO GIÁ THỬ'), cell(1, 'BẢNG BÁO GIÁ THỬ', { mergedFrom: 'A1' }), cell(2, 'BẢNG BÁO GIÁ THỬ', { mergedFrom: 'A1' })] }, ...table().rows.slice(2)] });
    expect(textChoices(ex([t])).map((c) => c.text)).toEqual(['BẢNG BÁO GIÁ THỬ']);
  });

  it('ô thuộc khối "Báo giá bởi" và dòng "Người báo giá" không bao giờ được gửi (Owner chốt 11/12/2026)', () => {
    const head = table({ rows: [
      { n: 1, cells: [cell(0, 'Client/ Khách hàng:'), cell(3, 'Quotation by/ Báo giá bởi:'), cell(5, 'Người Bán Thử')] },
      { n: 2, cells: [cell(0, 'Project/ Dự án:'), cell(1, 'Nhà xưởng thử'), cell(3, 'Position/ Chức vụ:'), cell(5, 'Kinh doanh')] },
      ...table().rows.slice(2),
    ] });
    const doc = ex([para('p1', 'Kính gửi: Công ty Khách Thử\nNgười báo giá: Người Bán Thử'), head]);
    expect(textChoices(doc).map((c) => c.text)).toEqual(['Kính gửi: Công ty Khách Thử', 'Client/ Khách hàng:', 'Project/ Dự án: Nhà xưởng thử']);
    const r = buildSendPlan(doc, sel({ texts: ['p1', 't1#1', 't1#2'] }));
    if (!r.ok) throw new Error(r.code);
    expect(r.units.map((u) => u.text).join('\n')).not.toMatch(/Người Bán Thử|Kinh doanh|Báo giá bởi|Chức vụ/);
  });

  it('đoạn chữ chỉ gửi khi được chọn, điện thoại / email bị che', () => {
    const r = buildSendPlan(ex([para('p1', 'Liên hệ chị Mẫu: 0912 000 111, a@b-thu.vn'), table()]), sel({ texts: ['p1', 't1#1'] }));
    if (!r.ok) throw new Error(r.code);
    const texts = r.units.filter((u) => u.kind === 'text').map((u) => u.text);
    expect(texts).toEqual(['Liên hệ chị Mẫu: [điện thoại], [email]', 'Công ty: Công ty TNHH Mẫu, ĐT [điện thoại]']);
    expect(buildSendPlan(ex([table()]), sel({ texts: ['t1#5'] }))).toEqual({ ok: false, code: 'UNKNOWN_ITEM' });
  });

  it('đoạn chữ có tiền hoặc từ khoá cấm bị loại (không cắt giữa chừng)', () => {
    const r = buildSendPlan(ex([para('p1', 'Ngân sách 500 triệu'), para('p2', 'Biên lợi nhuận mong muốn'), para('p3', 'Giao hàng tháng 3'), table()]), sel({ texts: ['p1', 'p2', 'p3'] }));
    if (!r.ok) throw new Error(r.code);
    expect(r.units.filter((u) => u.kind === 'text').map((u) => u.text)).toEqual(['Giao hàng tháng 3']);
    expect(r.counts.droppedTexts).toBe(2);
  });

  it('tệp có dấu hiệu tài liệu nội bộ: giữ lại cả tệp', () => {
    expect(buildSendPlan(ex([para('p1', 'TÀI LIỆU LƯU HÀNH NỘI BỘ'), table()]), sel())).toEqual({ ok: false, code: 'INTERNAL_DOCUMENT' });
  });

  it('mỗi đơn vị gửi đi mang số thứ tự và các số trong hàng để đối chiếu', () => {
    const r = buildSendPlan(ex([table()]), sel());
    if (!r.ok) throw new Error(r.code);
    expect(r.units[0]).toMatchObject({ no: 1, kind: 'row', numbers: ['120'] });
    expect(r.units[1].no).toBe(2);
  });

  it('không còn gì để gửi', () => {
    expect(buildSendPlan(ex([para('p1', 'Kính gửi')]), sel())).toEqual({ ok: false, code: 'NOTHING_TO_SEND' });
  });
});

// Sau lượt duyệt cuối (người duyệt độc lập, 10/12/2026): giá viết trần, tên trang tính / tiêu đề cột, số lượng khi không có cột Số lượng.
describe('buildSendPlan — giá viết trần, tên trang tính, tiêu đề cột, số đối chiếu', () => {
  const notes = (rows: [string, string][], over: Partial<TableBlock> = {}): TableBlock => ({
    id: 'n1', type: 'table', source: { sheet: 'Yêu cầu' }, columnCount: 2, headerRows: [1],
    columns: [{ col: 0, header: 'Tên hàng', cls: 'allowed', role: 'description' }, { col: 1, header: 'Ghi chú', cls: 'allowed', role: 'note' }],
    rows: [{ n: 1, cells: [cell(0, 'Tên hàng'), cell(1, 'Ghi chú')] }, ...rows.map(([a, b], i) => ({ n: i + 2, cells: [cell(0, a), cell(1, b)] }))],
    ...over,
  });
  const sent = (r: ReturnType<typeof buildSendPlan>): string => {
    if (!r.ok) throw new Error(r.code);
    return r.units.map((u) => `${u.section}\n${u.text}`).join('\n');
  };

  it('ô / đoạn có giá viết không kèm đơn vị tiền bị bỏ; "giá treo", "gia công", "giá tham khảo" (không số) vẫn gửi', () => {
    const t = notes([
      ['Ống gió vải D400', 'Đơn giá 350.000'], ['Ống gió vải D300', 'giá chào 1500000'], ['Co 90 độ', '350k/m'],
      ['Giá treo ống gió 1200', 'Lắp trên trần'], ['Gia công ống 1000x500', 'Giá tham khảo của khách'], ['Cút', 'Tổng 1.250.000.000'],
    ]);
    const r = buildSendPlan(ex([para('p1', 'Ngân sách dự kiến: giá trị 2500000'), t]), sel({ texts: ['p1'] }));
    const all = sent(r);
    expect(all).not.toMatch(/350\.000|1500000|350k|1\.250\.000\.000|2500000/);
    expect(all).toContain('Tên hàng=Giá treo ống gió 1200');
    expect(all).toContain('Tên hàng=Gia công ống 1000x500');
    expect(all).toContain('Ghi chú=Giá tham khảo của khách');
    if (!r.ok) throw new Error(r.code);
    expect(r.counts).toMatchObject({ droppedCells: 4, droppedTexts: 1 });
  });

  it('tên trang tính có từ cấm / số điện thoại không được gửi; trang tính tên "Nội bộ" giữ lại cả tệp', () => {
    expect(sent(buildSendPlan(ex([notes([['Ống gió', 'x']], { source: { sheet: 'Giá vốn' } })]), sel()))).not.toMatch(/giá vốn/i);
    expect(sent(buildSendPlan(ex([notes([['Ống gió', 'x']], { source: { sheet: 'KH 0901234567' } })]), sel()))).not.toContain('0901234567');
    expect(sent(buildSendPlan(ex([notes([['Ống gió', 'x']], { source: { sheet: 'Giá vốn' } })]), sel()))).toContain('Bảng 1');
    expect(buildSendPlan(ex([notes([['Ống gió', 'x']], { source: { sheet: 'NỘI BỘ' } })]), sel())).toEqual({ ok: false, code: 'INTERNAL_DOCUMENT' });
  });

  it('tiêu đề cột chưa rõ được chọn đi qua bộ lọc: che điện thoại, tiêu đề bị chặn thì gọi "Cột N"', () => {
    const t = notes([['Ống gió', 'x']], {
      columnCount: 4,
      columns: [{ col: 0, header: 'Tên hàng', cls: 'allowed', role: 'description' }, { col: 1, header: 'Ghi chú', cls: 'allowed', role: 'note' },
        { col: 2, header: 'Liên hệ 0901234567', cls: 'unknown' }, { col: 3, header: 'Giá chào 150000', cls: 'unknown' }],
      rows: [{ n: 1, cells: [] }, { n: 2, cells: [cell(0, 'Ống gió'), cell(2, 'A1'), cell(3, 'B2')] }],
    });
    const all = sent(buildSendPlan(ex([t]), sel({ extraColumns: { n1: [2, 3] } })));
    expect(all).not.toMatch(/0901234567|150000/);
    expect(all).toContain('Liên hệ [điện thoại]=A1');
    expect(all).toContain('Cột 4=B2');
  });

  it('mỗi hàng mang chữ ở cột STT (nhận ra dòng nhóm đánh số La Mã); bảng không có cột STT thì không có', () => {
    const t = table({ rows: [...table().rows.slice(0, 3), { n: 4, cells: [cell(0, 'II.'), cell(1, 'Phụ kiện:')] }, { n: 5, cells: [cell(0, '1'), cell(1, 'Ống gió vải D400'), cell(3, '2')] }] });
    const r = buildSendPlan(ex([t]), sel());
    if (!r.ok) throw new Error(r.code);
    expect(r.units.filter((u) => u.kind === 'row').map((u) => u.ordinal)).toEqual(['II.', '1']);
    const r2 = buildSendPlan(ex([notes([['Ống gió', 'x']])]), sel());
    if (!r2.ok) throw new Error(r2.code);
    expect(r2.units[0].ordinal).toBeUndefined();
  });

  it('bảng không có cột Số lượng: chỉ số đứng riêng dùng để đối chiếu (không lấy 100 từ "DN100", 300/200 từ "300x200")', () => {
    const t = notes([['Ống DN100 300x200', '12'], ['Quạt 300 m3/h', 'D500']]);
    const r = buildSendPlan(ex([para('p1', 'Giao 2 đợt, ống D500'), t]), sel({ texts: ['p1'] }));
    if (!r.ok) throw new Error(r.code);
    expect(r.units.map((u) => u.numbers)).toEqual([['2'], ['12'], ['300']]);
  });
});
