import type { Cell, Extract, Row, TableBlock } from '../file-reader';
import { parseSizedSheets, familyOf, normSize, sizeOf, FILTER_PREFIX, FILTER_MARKUP } from './price-list.parse-sized';
import { parsePriceSheet } from './price-list.parse';

// Bảng giá giả dựng theo BỐ CỤC tệp giá cửa gió nhựa AMIV thật (Owner gửi 18/12/2026). MỌI số và tên ở đây là giả.
type V = string | number;
function cell(col: number, v: V): Cell {
  return typeof v === 'number' ? { col, text: String(v), rawType: 'number', raw: v } : { col, text: v, rawType: 'string', raw: v };
}
const row = (n: number, vals: (V | undefined)[]): Row => ({ n, cells: vals.flatMap((v, col) => (v === undefined ? [] : [cell(col, v)])) });
const sheet = (name: string, rows: Row[], hidden = false): TableBlock => ({ id: name, type: 'table', source: { sheet: name }, columnCount: 9, headerRows: [], columns: [], rows, hidden });
const extract = (...blocks: TableBlock[]): Extract => ({ version: 1, kind: 'xlsx', sha256: 'x', warnings: [], blocks });

const H_MAIN = ['STT', 'TÊN SẢN PHẨM', 'MÃ SẢN PHẨM', 'KÍCH THƯỚC MẶT PHỦ BÌ\n(FACE SIZE)', 'KÍCH THƯỚC CỔ (NECK SIZE)', 'Giá mua vào năm 2026', 'Giá tối thiểu bán ra cho khách hàng trực tiếp', 'Giá lưới lọc bụi'];
const MAIN = sheet('BẢNG GIÁ CỬA GIÓ', [
  row(10, ['BẢNG GIÁ CỬA GIÓ THỬ 2026']),
  row(11, H_MAIN),
  row(12, ['A ', 'DÒNG SẢN PHẨM - THỬ SAVE AIR']),
  row(13, [undefined, 'LOẠI CỬA GIÓ KHUNG VIỀN 15MM']),
  row(14, [undefined, 'Cửa gió khung viền thử nan bầu dục', 'TST-15B-600x150', '600x150', '578x128', 100000, 120000, 20000]),
  row(15, [undefined, 'Cửa gió khung viền thử nan bầu dục', 'TST-15B-1000x150', '1000 x 150', '978x128', 150000, 180000, 30000]),
  row(16, [undefined, undefined, 'TST-15B-1200x150', '1200x150', '1178x128', 170000, 210000]),
  row(17, ['B', 'DÒNG SẢN PHẨM - THỬ SIGNATURE', 'DÒNG SẢN PHẨM - THỬ SIGNATURE', 'DÒNG SẢN PHẨM - THỬ SIGNATURE']),   // ô gộp B..D
  row(18, [undefined, 'MẪU HOA VĂN']),
  row(19, [undefined, undefined, 'N01']),
  row(20, [undefined, 'Cửa gió hoa văn thử', 'TSG-N01-600x600', '600x600', '560x560', 0]),
  row(21, [undefined, 'CỬA GIÓ SIGNATURE']),
  row(22, [undefined, 'Cửa gió sai giá', 'TSB-1-600x150', '600x150', '578x128', 12.5]),
  row(23, [undefined, 'Cửa gió thử signature', 'TSS-20-600x150', '600x150', '560x110', 300000, 360000]),
]);
// Bản trích (mọi mã đều có ở trang chính) => bỏ cả trang.
const EXTRACT_SHEET = sheet('Dòng THỬ', [
  row(11, H_MAIN),
  row(12, ['B', 'DÒNG SẢN PHẨM - THỬ SAVE AIR']),
  row(14, [1, 'Cửa gió khung viền thử nan bầu dục', 'TST-15B-600x150', '600x150', '578x128', 100000, 120000, 20000]),
]);
const PHI = sheet('CỬA PHI TIÊU CHUẨN + NAN Z', [
  row(9, ['STT', 'TÊN SẢN PHẨM', 'KÍCH THƯỚC MẶT', 'KÍCH THƯỚC CỔ', 'Giá áp dụng 10.08', 'GIÁ BÁN LẺ\nTỐI THIỂU', 'GIÁ LƯỚI LỌC BỤI']),
  row(10, ['AMIV STANDARD\nÁp dụng cho khung viền 15mm', 'AMIV STANDARD\nÁp dụng cho khung viền 15mm']),   // ô gộp A..B
  row(11, [1, 'TPS-15B-200x200', '200x200', '178x178', 50001, 60000, 10000, 'Eco/Plus = Standard x 1.2']),
  row(12, ['CỬA GIÓ LOUVER']),
  row(13, [1, 'Cửa gió louver 200x150', '200x150', '180x130', 40000, 48000]),
]);
const DIFF = sheet('Cửa khuếch tán', [
  row(9, ['BẢNG GIÁ CỬA KHUẾCH TÁN THỬ']),
  row(11, ['STT', 'Model', 'Tên Sản phẩm', 'KT phủ bì', 'KT cổ', 'KT lỗ mở', 'Đơn giá', 'Giá bán lẻ', 'Hình ảnh']),
  row(12, [1, 'TKT-S2-605x605', 'Cửa gió khuếch tán vuông thử 605', '605x605', '363x363', '430x430', 400000, 480000]),
  row(13, [2, undefined, 'Hộp cho cửa gió thử 605', '363x363', undefined, undefined, 90000, 110000]),
  row(14, [3, 'TKT-R-310', 'Cửa gió khuếch tán tròn thử', 310, 'D250', undefined, 200000, 240000]),
]);

describe('normSize / sizeOf / familyOf', () => {
  it('chuẩn hoá kích thước "1000 x 150" / "600×95" và tách dài × cao', () => {
    expect(normSize('1000 x 150')).toBe('1000x150');
    expect(normSize('600×95')).toBe('600x95');
    expect(sizeOf('5600 x 150')).toEqual({ len: 5600, h: 150 });
    expect(sizeOf('310')).toBeNull();
  });
  it('họ mã = mã bỏ phần kích thước', () => {
    expect(familyOf('AME-15BA-BW10N2-1200x150')).toBe('AME-15BA-BW10N2');
    expect(familyOf('tst-15b-1000x150')).toBe('TST-15B');
  });
});

describe('parseSizedSheets — tệp cửa gió nhựa AMIV', () => {
  const r = parseSizedSheets(extract(EXTRACT_SHEET, MAIN, PHI, DIFF));
  if (!r.ok) throw new Error('parse failed');
  const by = (m: string) => r.items.find((x) => x.model === m)!;

  it('tệp VRV-style parser không nhận tệp này (để rơi sang bộ đọc theo kích thước)', () => {
    expect(parsePriceSheet(extract(MAIN)).ok).toBe(false);
  });
  it('bỏ trang bản trích, giữ 3 trang còn lại', () => {
    expect(r.sheet).toBe('BẢNG GIÁ CỬA GIÓ + CỬA PHI TIÊU CHUẨN + NAN Z + Cửa khuếch tán');
  });
  it('đọc mã, KT mặt / cổ, giá mua, giá tối thiểu, ĐVT Cái', () => {
    const it = by('TST-15B-1000x150');
    expect(it).toMatchObject({ faceSize: '1000x150', neckSize: '978x128', costVnd: 150000n, minSellVnd: 180000n, unit: 'Cái', markup: null, vatPercent: null });
    expect(it.description).toBe('Cửa gió khung viền thử nan bầu dục');
    expect(by('TST-15B-1200x150').minSellVnd).toBe(210000n);
  });
  it('dòng cha: DÒNG SẢN PHẨM cấp 1, loại cấp 2, tên cửa cấp 3', () => {
    const it = by('TST-15B-600x150');
    const n3 = r.nodes[it.nodeIndex]; const n2 = r.nodes[n3.parentIndex!]; const n1 = r.nodes[n2.parentIndex!];
    expect([n1.level, n1.label, n2.level, n2.label, n3.level, n3.label]).toEqual([1, 'DÒNG SẢN PHẨM - THỬ SAVE AIR', 2, 'LOẠI CỬA GIÓ KHUNG VIỀN 15MM', 3, 'Cửa gió khung viền thử nan bầu dục']);
    expect(by('TST-15B-1000x150').nodeIndex).toBe(it.nodeIndex);
  });
  it('lưới lọc: mã "LUOI <mã>", giá mua = giá lưới, hệ số 1,2 (Owner 18/12/2026); cửa không có giá lưới thì không có lưới', () => {
    const lu = by(FILTER_PREFIX + 'TST-15B-1000x150');
    expect(FILTER_MARKUP).toBe('1.2');
    expect(lu).toMatchObject({ costVnd: 30000n, markup: FILTER_MARKUP, faceSize: '1000x150', minSellVnd: null });
    expect(lu.description).toBe('Lưới lọc bụi');   // KT nằm ở cột KT mặt (cửa dài dùng chung lưới 1000)
    expect(r.items.some((x) => x.model === FILTER_PREFIX + 'TST-15B-1200x150')).toBe(false);
  });
  it('hàng không giá (hoa văn, giá 0) => NO_COST, không có số giá trong danh sách bỏ qua; giá lẻ => BAD_COST', () => {
    expect(r.skipped).toEqual(expect.arrayContaining([
      { row: 19, reason: 'NO_COST', text: 'N01' },
      { row: 20, reason: 'NO_COST', text: 'Cửa gió hoa văn thử' },
      { row: 22, reason: 'BAD_COST', text: 'Cửa gió sai giá' },
    ]));
    expect(JSON.stringify(r.skipped)).not.toMatch(/12\.5|300000/);
  });
  it('dòng cha không còn mã nào (MẪU HOA VĂN) bị bỏ', () => {
    expect(r.nodes.some((n) => n.label === 'MẪU HOA VĂN')).toBe(false);
    expect(r.nodes.find((n) => n.label === 'DÒNG SẢN PHẨM - THỬ SIGNATURE')?.level).toBe(1);
  });
  it('trang phi tiêu chuẩn: cột Tên chứa mã; thêm bản Eco/Plus × 1,2 và Luxury × 1,3 (giá mua làm tròn lên đồng, giá tối thiểu tròn nghìn)', () => {
    expect(by('TPS-15B-200x200')).toMatchObject({ costVnd: 50001n, minSellVnd: 60000n, description: 'Cửa gió khung viền Standard' });
    expect(by('TPS-15B-200x200 ECO/PLUS')).toMatchObject({ costVnd: 60002n, minSellVnd: 72000n, faceSize: '200x200', neckSize: '178x178', description: 'Cửa gió khung viền Eco/Plus' });
    expect(by('TPS-15B-200x200 LUXURY')).toMatchObject({ costVnd: 65002n, minSellVnd: 78000n });
    expect(by(FILTER_PREFIX + 'TPS-15B-200x200 LUXURY')).toMatchObject({ costVnd: 10000n, markup: FILTER_MARKUP });
    expect(r.items.some((x) => x.model.startsWith('Cửa gió louver 200x150 '))).toBe(false);   // louver không có bản Eco/Luxury
  });
  it('louver không mã: tên làm mã, dòng cha cấp 1 "CỬA GIÓ LOUVER"', () => {
    const it = by('Cửa gió louver 200x150');
    expect(it).toMatchObject({ faceSize: '200x150', costVnd: 40000n });
    expect(r.nodes[it.nodeIndex].label).toBe('CỬA GIÓ LOUVER');
  });
  it('trang khuếch tán: Model + Tên; hộp không mã; KT số 310; dòng cha gốc = tiêu đề bảng', () => {
    expect(by('TKT-S2-605x605')).toMatchObject({ description: 'Cửa gió khuếch tán vuông thử 605', faceSize: '605x605', costVnd: 400000n, minSellVnd: 480000n });
    expect(by('Hộp cho cửa gió thử 605')).toMatchObject({ faceSize: '363x363', costVnd: 90000n });
    expect(by('TKT-R-310')).toMatchObject({ faceSize: '310', neckSize: 'D250' });
    let n: number | null = by('TKT-S2-605x605').nodeIndex; while (r.nodes[n!].parentIndex !== null) n = r.nodes[n!].parentIndex;
    expect(r.nodes[n!].label).toBe('CỬA KHUẾCH TÁN THỬ');   // dòng cha in cho khách: bỏ chữ "BẢNG GIÁ" và năm
  });
  it('tên nhóm Eco/Plus, Luxury không lộ công thức giá (dòng cha in cho khách)', () => {
    const labels = r.nodes.map((x) => x.label);
    expect(labels).toEqual(expect.arrayContaining(['AMIV ECO / PLUS (phi tiêu chuẩn)', 'AMIV LUXURY (phi tiêu chuẩn)']));
    expect(labels.join('|')).not.toMatch(/×|Standard x/);
  });
  it('khoá và seq không trùng', () => {
    expect(new Set(r.items.map((x) => x.key)).size).toBe(r.items.length);
    expect(new Set(r.nodes.map((x) => x.key)).size).toBe(r.nodes.length);
    expect(new Set(r.items.map((x) => x.seq)).size).toBe(r.items.length);
    for (const it of r.items) expect(r.nodes[it.nodeIndex]).toBeDefined();
  });
  it('không có trang nào có hàng tiêu đề => HEADER_NOT_FOUND', () => {
    expect(parseSizedSheets(extract(sheet('x', [row(1, ['a', 'b'])])))).toEqual({ ok: false, code: 'HEADER_NOT_FOUND' });
  });
});
