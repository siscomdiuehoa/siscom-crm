import type { Cell, Extract, Row, TableBlock } from '../file-reader';
import { parsePriceSheet, extractModel } from './price-list.parse';

// Bảng giá giả dựng theo BỐ CỤC tệp giá VRV thật (trang "Detail 1"): cột A STT (giá trị đã tính của công thức), B Chi tiết,
// C Công suất (kW), I Nước sản xuất, Q giá nhập. MỌI số và tên ở đây là giả.
const C = { A: 0, B: 1, C: 2, E: 4, F: 5, H: 7, I: 8, Q: 16, R: 17 };
function cell(col: number, v: string | number | boolean): Cell {
  if (typeof v === 'number') return { col, text: String(v), rawType: 'number', raw: v };
  if (typeof v === 'boolean') return { col, text: v ? 'TRUE' : 'FALSE', rawType: 'boolean', raw: v };
  return { col, text: v, rawType: 'string', raw: v };
}
function row(n: number, cols: Partial<Record<keyof typeof C, string | number | boolean>>): Row {
  return { n, cells: Object.entries(cols).map(([k, v]) => cell(C[k as keyof typeof C], v as string | number | boolean)) };
}
function extractOf(rows: Row[], extra: Partial<TableBlock> = {}): Extract {
  const block: TableBlock = { id: 's1', type: 'table', source: { sheet: 'Detail 1' }, columnCount: 20, headerRows: [], columns: [], rows, ...extra };
  return { version: 1, kind: 'xlsx', sha256: 'x', warnings: [], blocks: [block] };
}
const HEADER = row(21, { A: 'STT', B: 'Chi tiết', C: 'Công suất\n(kW)', E: 'Số\nlượng', F: 'Đơn giá, \nchưa VAT\n(VND)', I: 'Nước sản xuất/\nNhập khẩu từ', Q: 'Giá mau vào', R: 'Hệ số' });
const SAMPLE = [
  row(1, { A: 'VRV A', B: 'bảng phụ phía trên tiêu đề — bỏ qua' }),
  HEADER,
  row(22, { A: '-', B: 'Hệ thống thử nghiệm mini' }),
  row(23, { A: 'I.0', B: 'Dàn nóng thử, một chiều lạnh, Model:', R: 1 }),
  row(24, { B: 'RXT4A', C: 11.2, E: 0, F: 999, I: 'Thái Lan', Q: 12345678 }),
  row(25, { B: 'RXT5B', C: 14, E: 0, I: 'Thái Lan', Q: 23456789 }),
  row(48, { A: 'II', B: 'Dàn lạnh hệ thử :' }),
  row(49, { A: 0, B: 'Loại Treo tường, Model:' }),
  row(50, { B: 'FXT20', C: 2.2, I: 'Thái Lan', Q: 5000000 }),
  row(51, { B: 'Bộ xử lý mẫu gồm :\nModel : ……………', A: '' }),
  row(52, { A: true, B: 'Điều khiển dây\r\nModel: BRT63', I: 'Trung Quốc/ \nThái Lan', Q: 1500000 }),
  row(60, { A: '-', B: 'Hệ thống thử nghiệm lớn' }),
  row(61, { A: 'I.0', B: 'Dàn nóng thử, một chiều lạnh, Model:' }),
  row(62, { B: 'RXT4A', C: 11.2, I: 'Thái Lan', Q: 22222222 }),
];

describe('Bảng giá — đọc trang tính giá nhập thành cây dòng cha + model', () => {
  it('tìm hàng tiêu đề theo "Chi tiết" + cột giá nhập, bỏ mọi hàng phía trên', () => {
    const r = parsePriceSheet(extractOf(SAMPLE));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.nodes.map((n) => [n.level, n.label])).toEqual([
      [1, 'Hệ thống thử nghiệm mini'],
      [2, 'Dàn nóng thử, một chiều lạnh, Model:'],
      [2, 'Dàn lạnh hệ thử :'],
      [3, 'Loại Treo tường, Model:'],
      [1, 'Hệ thống thử nghiệm lớn'],
      [2, 'Dàn nóng thử, một chiều lạnh, Model:'],
    ]);
  });
  it('cấp theo STT: "-" hệ thống, số La Mã nhóm, số / chữ khác loại; cha là dòng cấp trên gần nhất', () => {
    const r = parsePriceSheet(extractOf(SAMPLE));
    if (!r.ok) throw new Error('parse');
    const [sys, outdoor, indoor, wall] = r.nodes;
    expect(sys.parentIndex).toBeNull();
    expect(outdoor.parentIndex).toBe(0);
    expect(indoor.parentIndex).toBe(0);
    expect(wall.parentIndex).toBe(2);
    expect(r.nodes[5].parentIndex).toBe(4);
  });
  it('model = dòng có giá nhập > 0; gắn vào dòng cha sâu nhất phía trên; lấy kW, xuất xứ, giá nhập (số nguyên)', () => {
    const r = parsePriceSheet(extractOf(SAMPLE));
    if (!r.ok) throw new Error('parse');
    expect(r.items.map((i) => [i.model, i.nodeIndex, i.capacityKw, i.origin, i.costVnd])).toEqual([
      ['RXT4A', 1, '11.2', 'Thái Lan', 12345678n],
      ['RXT5B', 1, '14', 'Thái Lan', 23456789n],
      ['FXT20', 3, '2.2', 'Thái Lan', 5000000n],
      ['BRT63', 3, '', 'Trung Quốc/ Thái Lan', 1500000n],
      ['RXT4A', 5, '11.2', 'Thái Lan', 22222222n],
    ]);
    expect(r.items[3].description).toBe('Điều khiển dây\nModel: BRT63');
    expect(r.items.every((i) => i.unit === 'Bộ')).toBe(true);
  });
  it('cột "VAT%": 0.08 / 0.1 (tỉ lệ), 8 / 10, "10%" => 8 hoặc 10; trống / mức khác => null (người lập tự chọn)', () => {
    const H = row(21, { A: 'STT', B: 'Chi tiết', H: 'VAT%', Q: 'Giá mau vào' });
    const r = parsePriceSheet(extractOf([H, row(22, { A: '-', B: 'Hệ thống thử' }),
      row(23, { B: 'M1', H: 0.08, Q: 1000 }), row(24, { B: 'M2', H: 0.1, Q: 1000 }), row(25, { B: 'M3', H: 10, Q: 1000 }),
      row(26, { B: 'M4', H: '8%', Q: 1000 }), row(27, { B: 'M5', Q: 1000 }), row(28, { B: 'M6', H: 0.05, Q: 1000 })]));
    if (!r.ok) throw new Error('parse');
    expect(r.items.map((i) => [i.model, i.vatPercent])).toEqual([['M1', 8], ['M2', 10], ['M3', 10], ['M4', 8], ['M5', null], ['M6', null]]);
  });
  it('tệp không có cột VAT => mọi model vatPercent null', () => {
    const r = parsePriceSheet(extractOf(SAMPLE));
    if (!r.ok) throw new Error('parse');
    expect(r.items.every((i) => i.vatPercent === null)).toBe(true);
  });
  it('dòng có chữ, không giá, không STT => bỏ qua và liệt kê (không kèm số nào)', () => {
    const r = parsePriceSheet(extractOf(SAMPLE));
    if (!r.ok) throw new Error('parse');
    expect(r.skipped).toEqual([{ row: 51, reason: 'NO_STT', text: 'Bộ xử lý mẫu gồm : Model : ……………' }]);
  });
  it('khoá ổn định: cùng đường dẫn => cùng khoá; cùng mã model ở hai hệ thống => khoá khác nhau', () => {
    const a = parsePriceSheet(extractOf(SAMPLE));
    const b = parsePriceSheet(extractOf(SAMPLE));
    if (!a.ok || !b.ok) throw new Error('parse');
    expect(a.items.map((i) => i.key)).toEqual(b.items.map((i) => i.key));
    expect(a.nodes.map((n) => n.key)).toEqual(b.nodes.map((n) => n.key));
    expect(a.items[0].key).not.toBe(a.items[4].key);
    expect(a.nodes[1].key).not.toBe(a.nodes[5].key);
    expect(a.items.every((i) => /^[0-9a-f]{64}$/.test(i.key))).toBe(true);
  });
  it('không thấy hàng tiêu đề => lỗi HEADER_NOT_FOUND; trang ẩn bị bỏ', () => {
    expect(parsePriceSheet(extractOf(SAMPLE.filter((r) => r.n !== 21)))).toEqual({ ok: false, code: 'HEADER_NOT_FOUND' });
    expect(parsePriceSheet(extractOf(SAMPLE, { hidden: true }))).toEqual({ ok: false, code: 'HEADER_NOT_FOUND' });
  });
  it('có tiêu đề nhưng không có model nào => lỗi NO_ITEMS; model đứng trước mọi dòng cha => bỏ qua NO_PARENT', () => {
    expect(parsePriceSheet(extractOf([HEADER, row(22, { A: '-', B: 'Hệ thống' })]))).toEqual({ ok: false, code: 'NO_ITEMS' });
    const r = parsePriceSheet(extractOf([HEADER, row(22, { B: 'RXT1', Q: 100 }), row(23, { A: '-', B: 'Hệ thống' }), row(24, { B: 'RXT2', Q: 200 })]));
    if (!r.ok) throw new Error('parse');
    expect(r.items.map((i) => i.model)).toEqual(['RXT2']);
    expect(r.skipped).toEqual([{ row: 22, reason: 'NO_PARENT', text: 'RXT1' }]);
  });
  it('giá nhập dạng chữ có dấu chấm hàng nghìn vẫn đọc được; giá lẻ / âm / quá lớn => bỏ qua BAD_COST', () => {
    const base = [HEADER, row(22, { A: '-', B: 'Hệ thống' })];
    const r = parsePriceSheet(extractOf([...base, row(23, { B: 'A1', Q: '12.500.000' }), row(24, { B: 'A2', Q: -5 }), row(25, { B: 'A3', Q: 1e13 }), row(26, { B: 'A4', Q: 10.5 })]));
    if (!r.ok) throw new Error('parse');
    expect(r.items.map((i) => [i.model, i.costVnd])).toEqual([['A1', 12500000n]]);
    expect(r.skipped.map((s) => [s.row, s.reason])).toEqual([[24, 'BAD_COST'], [25, 'BAD_COST'], [26, 'BAD_COST']]);
  });
});

describe('Bảng giá — mã model từ ô Chi tiết', () => {
  it.each([
    ['RXMQ5BVM', 'RXMQ5BVM'],
    ['Điều khiển dây\nModel: BRC1E63', 'BRC1E63'],
    ['Lưu lượng 150 m3/h\nModel:VAM150HVE', 'VAM150HVE'],
    ['Phụ kiện kết nối không hàn loại thử', 'Phụ kiện kết nối không hàn loại thử'],
  ])('%s => %s', (text, model) => expect(extractModel(text)).toBe(model));
});
