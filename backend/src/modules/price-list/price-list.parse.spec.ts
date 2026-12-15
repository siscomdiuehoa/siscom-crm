import type { Cell, Extract, Row, TableBlock } from '../file-reader';
import { parsePriceSheet, extractModel } from './price-list.parse';
import { storedAccessories, readStoredAccessories } from './price-list.accessory';

// Bảng giá giả dựng theo BỐ CỤC tệp giá VRV thật (trang "Detail 1"): cột A STT (giá trị đã tính của công thức), B Chi tiết,
// C Công suất (kW), I Nước sản xuất, Q giá nhập. MỌI số và tên ở đây là giả.
const C = { A: 0, B: 1, C: 2, E: 4, F: 5, H: 7, I: 8, J: 9, Q: 16, R: 17, U: 20 };
type V = string | number | boolean | { f: string };
function cell(col: number, v: V): Cell {
  if (typeof v === 'object') return { col, text: '0', rawType: 'number', raw: 0, flags: ['FORMULA'], formula: v.f };
  if (typeof v === 'number') return { col, text: String(v), rawType: 'number', raw: v };
  if (typeof v === 'boolean') return { col, text: v ? 'TRUE' : 'FALSE', rawType: 'boolean', raw: v };
  return { col, text: v, rawType: 'string', raw: v };
}
function row(n: number, cols: Partial<Record<keyof typeof C, V>>): Row {
  return { n, cells: Object.entries(cols).map(([k, v]) => ({ ...cell(C[k as keyof typeof C], v as V), ref: k + n })) };
}
function extractOf(rows: Row[], extra: Partial<TableBlock> = {}): Extract {
  const block: TableBlock = { id: 's1', type: 'table', source: { sheet: 'Detail 1' }, columnCount: 20, headerRows: [], columns: [], rows, ...extra };
  return { version: 1, kind: 'xlsx', sha256: 'x', warnings: [], blocks: [block] };
}
// Tệp cũ: chỉ có cột giá nhập "Giá mau vào" (không có cột "Đơn giá, chưa VAT") => giá nhập lấy ở Q.
const HEADER = row(21, { A: 'STT', B: 'Chi tiết', C: 'Công suất\n(kW)', E: 'Số\nlượng', I: 'Nước sản xuất/\nNhập khẩu từ', Q: 'Giá mau vào', R: 'Hệ số' });
// Tệp của Owner: có cả "Đơn giá, chưa VAT" (F) — Owner 14/12/2026: giá nhập lấy ở cột F.
const HEADER_F = row(21, { A: 'STT', B: 'Chi tiết', C: 'Công suất\n(kW)', E: 'Số\nlượng', F: 'Đơn giá, \nchưa VAT\n(VND)', I: 'Nước sản xuất/\nNhập khẩu từ', J: 'Đơn giá, \ncó VAT (VND)', Q: 'Giá mau vào', R: 'Hệ số' });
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

describe('Bảng giá — cột giá nhập "Đơn giá, chưa VAT" (Owner 14/12/2026)', () => {
  it('có cột "Đơn giá, chưa VAT" => giá nhập lấy ở cột đó (kể cả ô công thức đã có giá trị), bỏ qua "Giá mau vào" và "Đơn giá, có VAT"', () => {
    const r = parsePriceSheet(extractOf([HEADER_F, row(22, { A: '-', B: 'Hệ thống' }), row(23, { A: 'I.0', B: 'Dàn nóng, Model:' }),
      row(24, { B: 'RXT4A', F: { f: 'ROUNDUP(Q24*$R$23,-3)' }, J: 777, Q: 100 }), row(25, { B: 'RXT5B', F: 2200000, J: 2420000, Q: 2000000 }), row(26, { B: 'RXT6C', Q: 3000000 })]));
    if (!r.ok) throw new Error('parse');
    expect(r.items.map((i) => [i.model, i.costVnd])).toEqual([['RXT5B', 2200000n]]);
  });
  it('ô công thức cột F mang giá trị Excel đã tính => đọc được giá trị đó', () => {
    const fcell = { col: 5, text: '1.100.000', rawType: 'number', raw: 1100000, flags: ['FORMULA'], formula: 'ROUNDUP(Q24*$R$23,-3)' };
    const ex = extractOf([HEADER_F, row(22, { A: '-', B: 'Hệ thống' }), row(24, { B: 'RXT4A', Q: 1000000 })]);
    const blk = ex.blocks[0] as { rows: { n: number; cells: unknown[] }[] };
    blk.rows.find((x) => x.n === 24)!.cells.push(fcell);
    const r = parsePriceSheet(ex);
    if (!r.ok) throw new Error('parse');
    expect(r.items.map((i) => [i.model, i.costVnd])).toEqual([['RXT4A', 1100000n]]);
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

// Hàng đi kèm (Owner 11/12/2026): SL của hàng đi kèm là công thức cột "Số lượng" theo SL các model khác — CRM đọc công thức thành quy tắc.
// Dạng đọc được: SUM(ô / vùng cột Số lượng, ...), SUMIF(vùng mã nhóm, "mã", vùng Số lượng), bọc trong IF($A$n=TRUE, ..., 0) = ô chọn bật / tắt.
describe('Bảng giá — quy tắc hàng đi kèm từ công thức cột Số lượng', () => {
  const ACC = [
    HEADER,
    row(22, { A: '-', B: 'Hệ thống thử' }),
    row(23, { A: 'I.0', B: 'Dàn nóng ghép thử, Model:' }),
    row(24, { B: 'RXK8', I: 'Thái Lan', Q: 9000000, U: 'K1' }),
    row(25, { B: 'RXK10', I: 'Thái Lan', Q: 9500000, U: 'K2' }),
    row(26, { B: 'RXK12', I: 'Thái Lan', Q: 9900000, U: 'K1' }),
    row(30, { A: 'II', B: 'Dàn lạnh thử :' }),
    row(31, { A: 1, B: 'Loại Treo tường, Model:' }),
    row(32, { B: 'FXT20', I: 'Thái Lan', Q: 5000000 }),
    row(33, { A: 2, B: 'Loại Cassette, Model:' }),
    row(34, { B: 'FXC25', I: 'Thái Lan', Q: 6000000 }),
    row(35, { B: 'FXC32', I: 'Thái Lan', Q: 6100000 }),
    row(36, { A: 3, B: 'Loại Áp trần, Model:' }),
    row(37, { B: 'FXH32', I: 'Thái Lan', Q: 7000000 }),
    row(40, { A: 'III', B: 'Phụ kiện :' }),
    row(41, { A: true, B: 'Điều khiển dây Model: BRT63', E: { f: 'IF($A$41=TRUE,SUM($E$32,$E$34:$E$37),0)' }, Q: 1500000 }),
    row(42, { A: false, B: 'Điều khiển dây Model: BRT61', E: { f: 'IF($A$42=TRUE,SUM($E$32,$E$34:$E$37),0)' }, Q: 1400000 }),
    row(43, { B: 'Mặt nạ cho FXC25-32 Model: PNL1', E: { f: 'SUM($E$34:$E$35)' }, Q: 800000 }),
    row(44, { A: false, B: 'Phin lọc ( cho FXT20 ) Model: FLT1', E: { f: 'IF($A$45=TRUE,SUM($E$34),0)' }, Q: 300000 }),
    row(45, { A: true, B: 'Phin lọc ( cho FXH32 ) Model: FLT2', E: { f: 'IF($A$45=TRUE,SUM($E$37),0)' }, Q: 310000 }),
    row(46, { B: 'KIT1', E: { f: 'SUMIF($U$24:$U$26,"K1",$E$24:$E$26)' }, Q: 200000 }),
    row(47, { B: 'KIT9', E: { f: 'SUM(E32)*2' }, Q: 210000 }),
  ];
  const parsed = () => { const r = parsePriceSheet(extractOf(ACC)); if (!r.ok) throw new Error('parse'); return r; };
  const models = (r: ReturnType<typeof parsed>, ix: number[]) => ix.map((i) => r.items[i].model);
  const rule = (r: ReturnType<typeof parsed>, model: string) => {
    const a = r.accessories.find((x) => r.items[x.target].model === model);
    if (!a) throw new Error('không có quy tắc cho ' + model);
    return { ...a, sources: models(r, a.sources) };
  };

  it('SUM theo ô / vùng cột Số lượng => nguồn là các model trong vùng (bỏ dòng cha); không có IF => luôn bật, không có ô chọn', () => {
    const r = parsed();
    expect(rule(r, 'PNL1')).toMatchObject({ optional: false, on: true, sources: ['FXC25', 'FXC32'] });
    expect(rule(r, 'BRT63')).toMatchObject({ optional: true, on: true, sources: ['FXT20', 'FXC25', 'FXC32', 'FXH32'], fixes: [] });
  });
  it('IF($A$n=TRUE, …, 0) => có ô chọn; mặc định theo ô A (TRUE bật / FALSE tắt); hai quy tắc có ô chọn cùng nguồn => một nhóm thay thế nhau', () => {
    const r = parsed();
    const a = rule(r, 'BRT63'); const b = rule(r, 'BRT61');
    expect(b).toMatchObject({ optional: true, on: false });
    expect(a.group).toBe(b.group);
    expect(rule(r, 'PNL1').group).not.toBe(a.group);
  });
  it('SUMIF(vùng mã, "mã", vùng Số lượng) => nguồn là model có mã đó ở cột mã nhóm', () => {
    expect(rule(parsed(), 'KIT1')).toMatchObject({ optional: false, sources: ['RXK8', 'RXK12'] });
  });
  it('chỉnh theo chữ trong ô: mặt nạ ghi "cho FXC…" mà công thức gồm cả FXH => bỏ FXH (ghi chỗ chỉnh)', () => {
    const r = parsed();
    expect(rule(r, 'PNL1').fixes).toEqual([]);
    const r2 = parsePriceSheet(extractOf(ACC.map((x) => (x.n === 43 ? row(43, { B: 'Mặt nạ cho FXC25-32 Model: PNL1', E: { f: 'SUM($E$34:$E$37)' }, Q: 800000 }) : x))));
    if (!r2.ok) throw new Error('parse');
    const x = r2.accessories.find((a) => r2.items[a.target].model === 'PNL1');
    expect(x && models(r2, x.sources)).toEqual(['FXC25', 'FXC32']);
    expect(x?.fixes).toEqual([{ code: 'NAMED_FAMILIES', detail: 'FXH' }]);
  });
  it('chỉnh theo chữ trong ô: ghi "cho FXT20" mà công thức lấy model khác => nguồn là FXT20; ô chọn của hàng khác => dùng ô chọn của chính hàng', () => {
    const f = rule(parsed(), 'FLT1');
    expect(f).toMatchObject({ optional: true, on: false, sources: ['FXT20'] });
    expect(f.fixes).toEqual([{ code: 'CHECKBOX_OWN_ROW', detail: 'A45 → A44' }, { code: 'NAMED_MODELS', detail: 'FXT20' }]);
    expect(rule(parsed(), 'FLT2')).toMatchObject({ on: true, sources: ['FXH32'], fixes: [] });
  });
  it('công thức dạng khác (nhân, chia, hàm khác…) => không thành quy tắc, liệt kê BAD_FORMULA; model vẫn có trong bảng giá', () => {
    const r = parsed();
    expect(r.accessories.some((a) => r.items[a.target].model === 'KIT9')).toBe(false);
    expect(r.items.some((i) => i.model === 'KIT9')).toBe(true);
    expect(r.skipped).toContainEqual({ row: 47, reason: 'BAD_FORMULA', text: 'KIT9' });
  });
  it('tệp không có công thức => không có quy tắc nào', () => {
    const r = parsePriceSheet(extractOf(SAMPLE));
    expect(r.ok && r.accessories).toEqual([]);
  });
});

describe('Bảng giá — lưu quy tắc hàng đi kèm theo khoá model', () => {
  it('lưu theo khoá model (ổn định giữa các bản) và đọc lại được; dữ liệu hỏng => bỏ phần hỏng', () => {
    const r = parsePriceSheet(extractOf([
      HEADER, row(22, { A: '-', B: 'Hệ thống thử' }), row(23, { A: 'I', B: 'Dàn lạnh :' }),
      row(24, { B: 'FXT20', Q: 5000000 }), row(25, { A: true, B: 'Điều khiển Model: BRT63', E: { f: 'IF($A$25=TRUE,SUM($E$24),0)' }, Q: 1500000 }),
    ]));
    if (!r.ok) throw new Error('parse');
    const st = storedAccessories(r);
    expect(st).toEqual([{ target: r.items[1].key, sources: [r.items[0].key], optional: true, on: true, group: 0, fixes: [] }]);
    expect(readStoredAccessories(JSON.parse(JSON.stringify(st)))).toEqual(st);
    expect(readStoredAccessories([{ target: 1 }, null, 'x', { ...st[0], sources: 'k' }, st[0]])).toEqual(st);
    expect(readStoredAccessories(null)).toEqual([]);
  });
});
