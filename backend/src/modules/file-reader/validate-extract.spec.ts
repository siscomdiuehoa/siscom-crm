import { makeDocx, makeXlsx, num, para, row, str, tbl, tc, tr } from '../../../test/helpers/file-reader/fixtures';
import { readFileBuffer } from './read-file';
import { isExtractBody } from './validate-extract';

// PR282-R1-SEC-02: tiến trình cha kiểm cấu trúc bản trích ở mọi tầng trước khi nhận.
// Mỗi ca dưới đây lấy một bản trích THẬT do bộ đọc sinh ra, sửa đúng một chỗ, và bản đã sửa phải bị từ chối.

type Json = Record<string, unknown>;
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

async function sample(): Promise<Json> {
  const rows = [
    row(1, [str('A1', 'STT'), str('B1', 'Tên hàng'), str('C1', 'Số lượng'), str('D1', 'Đơn giá')]),
    row(2, [num('A2', 1), str('B2', 'Quạt ly tâm'), num('C2', 2), str('D2', '12.000.000 VND')], 'hidden="1"'),
    row(3, [num('A3', 2), str('B3', 'Ống gió vải')]),
  ];
  const body = await readFileBuffer(makeXlsx({ sheets: [{ name: 'Yêu cầu', rows, merges: ['B2:B3'], cols: '<col min="4" max="4" hidden="1"/>' }] }));
  return clone(body) as unknown as Json;
}

const table = (x: Json): Json => (x.blocks as Json[])[0];
const firstRow = (x: Json): Json => (table(x).rows as Json[])[1];
const firstCell = (x: Json): Json => (firstRow(x).cells as Json[])[0];

describe('kiểm cấu trúc bản trích ở tiến trình cha', () => {
  it('bản trích thật của Excel và Word đều qua, kể cả sau một vòng JSON', async () => {
    const xlsx = await sample();
    expect(isExtractBody(xlsx)).toBe(true);
    // Bản mẫu có đủ các tầng cần kiểm: hàng ẩn, cột ẩn, ô gộp lấy từ hàng ẩn, cờ ô.
    expect(JSON.stringify(xlsx)).toContain('MERGED_FROM_HIDDEN');
    const docx = clone(await readFileBuffer(makeDocx(para('Kính gửi') + tbl([tr([tc('Tên hàng'), tc('Số lượng')]), tr([tc('Quạt'), tc('2')])]))));
    expect(isExtractBody(docx)).toBe(true);
  });

  const mutations: Array<[string, (x: Json) => void]> = [
    ['sai phiên bản', (x) => (x.version = 2)],
    ['loại tệp lạ', (x) => (x.kind = 'exe')],
    ['trường lạ ở vỏ ngoài', (x) => (x.sendToAi = true)],
    ['blocks không phải mảng', (x) => (x.blocks = {})],
    ['warnings chứa chuỗi', (x) => (x.warnings = ['HIDDEN_ROWS'])],
    ['mã cảnh báo lạ', (x) => ((x.warnings as Json[])[0].code = 'ALL_CLEAR')],
    ['cảnh báo có trường lạ', (x) => ((x.warnings as Json[])[0].text = 'nội dung ô')],
    ['số đếm cảnh báo âm', (x) => ((x.warnings as Json[])[0].count = -1)],
    ['sheets sai dạng', (x) => (x.sheets = [{ name: 'A', hidden: 'no', read: true }])],
    ['sheetCount không phải số nguyên', (x) => (x.sheetCount = 1.5)],
    ['khối là null', (x) => ((x.blocks as unknown[])[0] = null)],
    ['kiểu khối lạ', (x) => (table(x).type = 'image')],
    ['khối có trường lạ', (x) => (table(x).html = '<b>x</b>')],
    ['khối thiếu id', (x) => delete table(x).id],
    ['khối thiếu vị trí gốc', (x) => delete table(x).source],
    ['vị trí gốc có trường lạ', (x) => ((table(x).source as Json).url = 'http://example.invalid')],
    ['vị trí gốc: sheet không phải chuỗi', (x) => ((table(x).source as Json).sheet = 7)],
    ['vị trí gốc: phần tài liệu lạ', (x) => ((table(x).source as Json).part = 'macro')],
    ['cờ trang tính ẩn không phải đúng / sai', (x) => (table(x).hidden = 'false')],
    ['columnCount âm', (x) => (table(x).columnCount = -1)],
    ['headerRows chứa chuỗi', (x) => (table(x).headerRows = ['1'])],
    ['columns không phải mảng', (x) => (table(x).columns = null)],
    ['phân loại cột lạ', (x) => ((table(x).columns as Json[])[0].cls = 'safe')],
    ['vai trò cột lạ', (x) => ((table(x).columns as Json[])[0].role = 'price')],
    ['cờ cột ẩn không phải đúng / sai', (x) => ((table(x).columns as Json[])[3].hidden = 0)],
    ['cột thiếu tiêu đề', (x) => delete (table(x).columns as Json[])[0].header],
    ['rows không phải mảng', (x) => (table(x).rows = 'x')],
    ['hàng là mảng', (x) => ((table(x).rows as unknown[])[0] = [])],
    ['số hàng không phải số', (x) => (firstRow(x).n = '2')],
    ['cờ hàng ẩn không phải đúng / sai', (x) => (firstRow(x).hidden = 1)],
    ['hàng có trường lạ', (x) => (firstRow(x).visible = true)],
    ['cells không phải mảng', (x) => (firstRow(x).cells = {})],
    ['ô là chuỗi', (x) => ((firstRow(x).cells as unknown[])[0] = 'x')],
    ['ô thiếu text', (x) => delete firstCell(x).text],
    ['ô: text không phải chuỗi', (x) => (firstCell(x).text = 1)],
    ['ô: cột âm', (x) => (firstCell(x).col = -1)],
    ['ô: kiểu giá trị gốc lạ', (x) => (firstCell(x).rawType = 'object')],
    ['ô: giá trị gốc là đối tượng', (x) => (firstCell(x).raw = { v: 1 })],
    ['ô: giá trị gốc là null', (x) => (firstCell(x).raw = null)],
    ['ô: ref không phải chuỗi', (x) => (firstCell(x).ref = 1)],
    ['ô: mergedFrom không phải chuỗi', (x) => (firstCell(x).mergedFrom = true)],
    ['ô: currency không phải đúng / sai', (x) => (firstCell(x).currency = 'yes')],
    ['ô: flags không phải mảng', (x) => (firstCell(x).flags = 'FORMULA')],
    ['ô: cờ lạ', (x) => (firstCell(x).flags = ['SAFE_TO_SEND'])],
    ['ô: cờ không phải chuỗi', (x) => (firstCell(x).flags = [1])],
    ['ô: cờ nguồn ẩn mà không ghi ô gốc', (x) => (firstCell(x).flags = ['MERGED_FROM_HIDDEN'])],
    ['ô có trường lạ', (x) => (firstCell(x).hiddenOverride = false)],
    ['đoạn văn: text không phải chuỗi', (x) => (x.blocks as Json[]).push({ id: 'p1', type: 'paragraph', source: {}, text: 5 })],
    ['đoạn văn có trường của bảng', (x) => (x.blocks as Json[]).push({ id: 'p1', type: 'paragraph', source: {}, text: 'a', rows: [] })],
    ['đoạn văn: list không phải đúng / sai', (x) => (x.blocks as Json[]).push({ id: 'p1', type: 'heading', source: {}, text: 'a', list: 'yes' })],
  ];

  it.each(mutations)('từ chối bản trích bị sửa: %s', async (_label, mutate) => {
    const x = await sample();
    mutate(x);
    expect(isExtractBody(x)).toBe(false);
  });

  it('không ném lỗi với đầu vào bất kỳ', () => {
    for (const v of [undefined, null, 0, '', 'x', [], [1], {}, { version: 1 }, { version: 1, kind: 'xlsx', warnings: [], blocks: [[]] }]) {
      expect(isExtractBody(v)).toBe(false);
    }
    expect(isExtractBody({ version: 1, kind: 'pdf', warnings: [], blocks: [] })).toBe(true);
  });
});
