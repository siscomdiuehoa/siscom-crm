import { makeXlsx, num, row, str } from '../../../../test/helpers/file-reader/fixtures';
import type { SheetSpec } from '../../../../test/helpers/file-reader/fixtures';
import { makeZip } from '../../../../test/helpers/file-reader/zip-writer';
import { readFileBuffer } from '../read-file';
import { openSafeZip } from '../safe-zip';
import type { Cell, ReadErrorCode, TableBlock } from '../types';
import { readXlsx } from './xlsx-reader';

// Bài kiểm của bộ đọc Excel theo bảng đối chiếu C.4.2 của docs/CUSTOMER_FILE_READER_DESIGN.md.
// Mọi tệp mẫu là dữ liệu giả, dựng ngay trong bài kiểm.

const read = async (buf: Buffer) => readFileBuffer(buf);
const tables = (x: Awaited<ReturnType<typeof read>>): TableBlock[] => x.blocks as TableBlock[];
const cellAt = (t: TableBlock, ref: string): Cell | undefined => t.rows.flatMap((r) => r.cells).find((c) => c.ref === ref);
const codes = (x: Awaited<ReturnType<typeof read>>): string[] => x.warnings.map((w) => w.code);
const failsWith = async (buf: Buffer, code: ReadErrorCode): Promise<void> => {
  await expect(read(buf)).rejects.toMatchObject({ code });
};

const header = row(1, [str('A1', 'STT'), str('B1', 'Tên hàng'), str('C1', 'ĐVT'), str('D1', 'Số lượng'), str('E1', 'Ghi chú')]);
const one = (rows: string[], extra: Partial<SheetSpec> = {}): SheetSpec => ({ name: 'Yêu cầu', rows, ...extra });

describe('bộ đọc Excel', () => {
  describe('giá trị gốc và chữ hiển thị', () => {
    it('số giữ nguyên giá trị gốc, không qua chuỗi làm tròn', async () => {
      const x = await read(makeXlsx({ sheets: [one([row(1, [num('A1', '0.30000000000000004'), num('B1', '1234567.891'), num('C1', '1E-3')])])] }));
      const t = tables(x)[0];
      expect(cellAt(t, 'A1')).toMatchObject({ rawType: 'number', raw: 0.30000000000000004 });
      expect(cellAt(t, 'B1')).toMatchObject({ raw: 1234567.891, text: '1234567.891' });
      expect(cellAt(t, 'C1')?.raw).toBe(0.001);
    });

    it('chữ hiển thị dựng theo mã định dạng dựng sẵn và mã tự khai', async () => {
      const x = await read(
        makeXlsx({
          numFmts: ['0" bộ"', '#,##0 [$₫-42A]', '[h]:mm'],
          xfs: [0, 4, 10, 164, 165, 166],
          sheets: [one([row(1, [num('A1', 1234.5, 1), num('B1', 0.125, 2), num('C1', 12, 3), num('D1', 1500000, 4), num('E1', 1.5, 5)])])],
        }),
      );
      const t = tables(x)[0];
      expect(cellAt(t, 'A1')).toMatchObject({ text: '1,234.50', format: '#,##0.00', raw: 1234.5 });
      expect(cellAt(t, 'B1')).toMatchObject({ text: '12.50%' });
      expect(cellAt(t, 'C1')).toMatchObject({ text: '12 bộ', unitHint: 'bộ', raw: 12 });
      expect(cellAt(t, 'D1')).toMatchObject({ text: '1,500,000 ₫', currency: true });
      // Mã ngoài tập hỗ trợ: chữ hiển thị trống kèm cờ, giá trị gốc vẫn có.
      expect(cellAt(t, 'E1')).toMatchObject({ text: '', raw: 1.5, flags: ['UNSUPPORTED_NUMBER_FORMAT'] });
      expect(codes(x)).toContain('UNSUPPORTED_NUMBER_FORMAT');
    });

    it('ngày: số sê-ri, ngày có giờ, ô kiểu ngày ISO', async () => {
      const x = await read(
        makeXlsx({
          xfs: [0, 14, 22],
          sheets: [one([row(1, [num('A1', 46363, 1), num('B1', 46363.5, 2), '<c r="C1" t="d"><v>2026-12-07T08:30:00</v></c>'])])],
        }),
      );
      const t = tables(x)[0];
      expect(cellAt(t, 'A1')).toMatchObject({ rawType: 'date', raw: 46363, iso: '2026-12-07', text: '2026-12-07' });
      expect(cellAt(t, 'B1')).toMatchObject({ rawType: 'date', iso: '2026-12-07 12:00' });
      expect(cellAt(t, 'C1')).toMatchObject({ rawType: 'date', iso: '2026-12-07 08:30:00' });
    });

    it('hệ ngày 1904 được tính đúng và có cảnh báo', async () => {
      const x = await read(makeXlsx({ date1904: true, xfs: [0, 14], sheets: [one([row(1, [num('A1', 44901, 1)])])] }));
      expect(cellAt(tables(x)[0], 'A1')?.iso).toBe('2026-12-07');
      expect(codes(x)).toContain('DATE_SYSTEM_1904');
    });

    it('chuỗi dùng chung, chuỗi nhiều kiểu chữ, chuỗi nội tuyến, ô đúng / sai; bỏ phần phiên âm', async () => {
      const shared =
        '<?xml version="1.0"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
        '<si><t>Ống gió vải</t></si>' +
        '<si><r><rPr><b/></rPr><t>Quạt </t></r><r><t xml:space="preserve">ly tâm</t></r></si>' +
        '<si><t>東京</t><rPh sb="0" eb="2"><t>トウキョウ</t></rPh><phoneticPr fontId="1"/></si></sst>';
      const x = await read(
        makeXlsx({
          sharedStringsXml: shared,
          sheets: [one([row(1, ['<c r="A1" t="s"><v>0</v></c>', '<c r="B1" t="s"><v>1</v></c>', '<c r="C1" t="s"><v>2</v></c>', str('D1', 'nội tuyến'), '<c r="E1" t="b"><v>1</v></c>', '<c r="F1" t="b"><v>0</v></c>'])])],
        }),
      );
      const t = tables(x)[0];
      expect(cellAt(t, 'A1')).toMatchObject({ text: 'Ống gió vải', rawType: 'string' });
      expect(cellAt(t, 'B1')?.text).toBe('Quạt ly tâm');
      expect(cellAt(t, 'C1')?.text).toBe('東京');
      expect(cellAt(t, 'D1')?.text).toBe('nội tuyến');
      expect(cellAt(t, 'E1')).toMatchObject({ rawType: 'boolean', raw: true, text: 'TRUE' });
      expect(cellAt(t, 'F1')).toMatchObject({ raw: false, text: 'FALSE' });
    });

    it('công thức lấy giá trị lưu sẵn, không tính lại; ô chưa có giá trị, ô lỗi, công thức mảng', async () => {
      const x = await read(
        makeXlsx({
          sheets: [
            one([
              row(1, [
                '<c r="A1"><f>B1*2</f><v>24</v></c>',
                '<c r="B1"><f>SUM(X1:X9)</f></c>',
                '<c r="C1" t="e"><f>VLOOKUP(1,A:A,1,0)</f><v>#N/A</v></c>',
                '<c r="D1" t="e"><v>#REF!</v></c>',
                '<c r="E1"><f t="array" ref="E1:E2">A1:A2*2</f><v>48</v></c>',
                '<c r="F1" t="str"><f>"a"&amp;"b"</f><v>ab</v></c>',
              ]),
            ]),
          ],
        }),
      );
      const t = tables(x)[0];
      expect(cellAt(t, 'A1')).toMatchObject({ raw: 24, flags: ['FORMULA'] });
      expect(cellAt(t, 'B1')).toMatchObject({ rawType: 'empty', text: '', flags: ['FORMULA', 'FORMULA_WITHOUT_VALUE'] });
      expect(cellAt(t, 'C1')).toMatchObject({ rawType: 'error', text: '#N/A' });
      expect(cellAt(t, 'D1')).toMatchObject({ rawType: 'error', text: '#REF!', flags: ['ERROR'] });
      expect(cellAt(t, 'E1')).toMatchObject({ raw: 48 });
      expect(cellAt(t, 'F1')).toMatchObject({ rawType: 'string', text: 'ab' });
      expect(codes(x)).toEqual(expect.arrayContaining(['FORMULA_WITHOUT_VALUE', 'CELL_ERROR']));
    });

    it('nội dung công thức: chỉ trả khi bật tuỳ chọn formulas (bảng giá — quy tắc hàng đi kèm); công thức dùng chung / quá dài thì bỏ', async () => {
      const long = 'SUM(' + Array.from({ length: 600 }, (_, i) => 'B' + (i + 1)).join(',') + ')';
      const buf = makeXlsx({
        sheets: [
          one([
            row(1, [
              '<c r="A1"><f>IF($C$1=TRUE,SUM($B$1:$B$2),0)</f><v>3</v></c>',
              '<c r="B1"><f t="shared" ref="B1:B2" si="0">C1*2</f><v>2</v></c>',
              '<c r="C1" t="str"><f>"a"&amp;"b"</f><v>ab</v></c>',
              '<c r="D1"><f>' + long + '</f><v>0</v></c>',
            ]),
            row(2, ['<c r="B2"><f t="shared" si="0"/><v>4</v></c>']),
          ]),
        ],
      });
      const off = tables(await read(buf))[0];
      expect(off.rows.flatMap((r) => r.cells).some((c) => 'formula' in c)).toBe(false);
      const on = tables(await readFileBuffer(buf, { formulas: true }))[0];
      expect(cellAt(on, 'A1')).toMatchObject({ raw: 3, formula: 'IF($C$1=TRUE,SUM($B$1:$B$2),0)', flags: ['FORMULA'] });
      expect(cellAt(on, 'B1')?.formula).toBe('C1*2');
      expect(cellAt(on, 'C1')?.formula).toBe('"a"&"b"');
      expect(cellAt(on, 'B2')?.formula).toBeUndefined();
      expect(cellAt(on, 'D1')?.formula).toBeUndefined();
      expect(cellAt(on, 'D1')?.flags).toEqual(['FORMULA']);
    });
  });

  describe('trang tính, vị trí gốc, ô gộp', () => {
    it('mọi trang tính có dữ liệu, đúng thứ tự của sổ làm việc chứ không theo tên tệp con', async () => {
      const x = await read(
        makeXlsx({
          reverseParts: true,
          sheets: [
            { name: 'Một', rows: [row(1, [str('A1', 'm')])] },
            { name: 'Trống', rows: [] },
            { name: 'Ba', rows: [row(3, [str('B3', 'b')])] },
          ],
        }),
      );
      expect(x.sheetCount).toBe(3);
      expect(x.sheets?.map((s) => s.name)).toEqual(['Một', 'Trống', 'Ba']);
      expect(tables(x).map((t) => [t.id, t.source.sheet, t.source.range])).toEqual([
        ['s1', 'Một', 'A1:A1'],
        ['s3', 'Ba', 'A3:B3'],
      ]);
    });

    it('mỗi ô mang địa chỉ gốc, kể cả khi tệp không ghi thuộc tính r', async () => {
      const raw =
        '<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
        '<row><c t="inlineStr"><is><t>a</t></is></c><c><v>2</v></c></row><row><c><v>3</v></c></row></sheetData></worksheet>';
      const t = tables(await read(makeXlsx({ sheets: [{ name: 'S', rows: [], rawXml: raw }] })))[0];
      expect(t.rows.map((r) => r.cells.map((c) => c.ref))).toEqual([['A1', 'B1'], ['A2']]);
    });

    it('ô gộp được trải ra cả vùng, có ghi ô gốc', async () => {
      const x = await read(makeXlsx({ sheets: [one([row(1, [str('A1', 'Nhóm A'), num('C1', 5)]), row(2, [str('C2', 'x')])], { merges: ['A1:B2'] })] }));
      const t = tables(x)[0];
      expect(cellAt(t, 'A1')?.mergedFrom).toBeUndefined();
      for (const ref of ['B1', 'A2', 'B2']) expect(cellAt(t, ref)).toMatchObject({ text: 'Nhóm A', mergedFrom: 'A1' });
    });

    it('vùng gộp chờm ra ngoài trần bị cắt và gắn cờ; vùng gộp chồng nhau bị bỏ vùng sau và gắn cờ', async () => {
      const x = await read(
        makeXlsx({ sheets: [one([row(1, [str('A1', 'a'), str('CU1', 'rìa')]), row(2, [str('B2', 'b')])], { merges: ['CU1:CZ1', 'A1:B2', 'B2:C3'] })] }),
      );
      const t = tables(x)[0];
      expect(codes(x)).toEqual(expect.arrayContaining(['MERGE_CLIPPED', 'MERGE_OVERLAP']));
      expect(cellAt(t, 'CV1')).toMatchObject({ text: 'rìa', mergedFrom: 'CU1' });
      expect(cellAt(t, 'CW1')).toBeUndefined();
      expect(cellAt(t, 'B2')).toMatchObject({ text: 'a', mergedFrom: 'A1' });
      expect(cellAt(t, 'C3')).toBeUndefined();
    });

    // PR282-R1-SEC-01: ô gộp không được đưa nội dung của hàng / cột ẩn sang hàng / cột hiện mà không có dấu vết.
    it('ô gốc ở HÀNG ẩn, vùng gộp chờm xuống hàng hiện: ô nhận mang cờ nguồn ẩn', async () => {
      const rows = [header, row(2, [str('A2', 'Ghi chú nội bộ'), num('D2', 7)], 'hidden="1"'), row(3, [num('D3', 9)])];
      const x = await read(makeXlsx({ sheets: [one(rows, { merges: ['A2:B3'] })] }));
      const t = tables(x)[0];
      expect(t.rows.map((r) => [r.n, r.hidden ?? false])).toEqual([[1, false], [2, true], [3, false]]);
      // Hàng 3 đang hiện nhưng A3, B3 lấy nội dung từ A2 ở hàng ẩn.
      for (const ref of ['A3', 'B3']) expect(cellAt(t, ref)).toMatchObject({ text: 'Ghi chú nội bộ', mergedFrom: 'A2', flags: ['MERGED_FROM_HIDDEN'] });
      // B2 nằm ngay trong hàng ẩn cũng mang cờ; ô gốc và các ô không thuộc vùng gộp thì không.
      expect(cellAt(t, 'B2')?.flags).toEqual(['MERGED_FROM_HIDDEN']);
      expect(cellAt(t, 'A2')?.flags).toBeUndefined();
      expect(cellAt(t, 'D3')?.flags).toBeUndefined();
      expect(x.warnings).toContainEqual({ code: 'MERGE_FROM_HIDDEN', where: 'Yêu cầu', count: 1 });
    });

    it('ô gốc ở CỘT ẩn, vùng gộp chờm sang cột hiện: ô nhận mang cờ nguồn ẩn, giữ cả cờ sẵn có của ô gốc', async () => {
      const rows = [header, row(2, [num('A2', 1), str('B2', '12.000.000 VND'), num('D2', 2)])];
      const x = await read(makeXlsx({ sheets: [one(rows, { cols: '<col min="2" max="2" hidden="1"/>', merges: ['B2:C2'] })] }));
      const t = tables(x)[0];
      expect(t.columns.map((c) => c.hidden ?? false)).toEqual([false, true, false, false, false]);
      expect(cellAt(t, 'C2')).toMatchObject({ text: '12.000.000 VND', mergedFrom: 'B2', flags: ['MONEY_TEXT', 'MERGED_FROM_HIDDEN'] });
      expect(cellAt(t, 'B2')?.flags).toEqual(['MONEY_TEXT']);
      expect(codes(x)).toContain('MERGE_FROM_HIDDEN');
    });

    it('chiều ngược lại: ô gốc ở hàng / cột HIỆN, vùng gộp chờm vào hàng / cột ẩn thì không gắn cờ nguồn ẩn', async () => {
      const rows = [header, row(2, [str('A2', 'Quạt'), str('D2', 'x')]), row(3, [num('E3', 1)], 'hidden="1"')];
      const x = await read(makeXlsx({ sheets: [one(rows, { cols: '<col min="2" max="2" hidden="1"/>', merges: ['A2:B3'] })] }));
      const t = tables(x)[0];
      for (const ref of ['B2', 'A3', 'B3']) {
        expect(cellAt(t, ref)).toMatchObject({ text: 'Quạt', mergedFrom: 'A2' });
        expect(cellAt(t, ref)?.flags).toBeUndefined();
      }
      // Các ô đó vẫn được bảo vệ bằng cờ ẩn của chính hàng / cột chứa chúng.
      expect(t.rows.find((r) => r.n === 3)?.hidden).toBe(true);
      expect(t.columns[1].hidden).toBe(true);
      expect(codes(x)).not.toContain('MERGE_FROM_HIDDEN');
    });
  });

  describe('nội dung ẩn', () => {
    it('trang tính ẩn và rất ẩn vẫn đọc, có cờ và cảnh báo', async () => {
      const x = await read(
        makeXlsx({
          sheets: [
            { name: 'Hiện', rows: [row(1, [str('A1', 'a')])] },
            { name: 'Ẩn', state: 'hidden', rows: [row(1, [num('A1', 1)])] },
            { name: 'Rất ẩn', state: 'veryHidden', rows: [row(1, [num('A1', 2)])] },
          ],
        }),
      );
      expect(tables(x).map((t) => t.hidden ?? false)).toEqual([false, true, true]);
      expect(x.sheets?.map((s) => s.hidden)).toEqual([false, true, true]);
      expect(codes(x)).toEqual(expect.arrayContaining(['HIDDEN_SHEET', 'VERY_HIDDEN_SHEET']));
      expect(cellAt(tables(x)[2], 'A1')?.raw).toBe(2);
    });

    it('hàng ẩn, cột ẩn, hàng bị lọc', async () => {
      const rows = [header, row(2, [num('A2', 1), str('B2', 'Quạt')], 'hidden="1"'), row(3, [num('A3', 2), str('B3', 'Ống')])];
      const hidden = await read(makeXlsx({ sheets: [one(rows, { cols: '<col min="2" max="3" hidden="1"/>' })] }));
      const t = tables(hidden)[0];
      expect(t.rows.map((r) => r.hidden ?? false)).toEqual([false, true, false]);
      expect(t.columns.map((c) => c.hidden ?? false)).toEqual([false, true, true, false, false]);
      expect(hidden.warnings).toEqual(
        expect.arrayContaining([
          { code: 'HIDDEN_ROWS', where: 'Yêu cầu', count: 1 },
          { code: 'HIDDEN_COLUMNS', where: 'Yêu cầu', count: 2 },
        ]),
      );
      const filtered = await read(makeXlsx({ sheets: [one(rows, { autoFilter: 'A1:E3' })] }));
      expect(codes(filtered)).toContain('FILTERED_ROWS');
      expect(codes(filtered)).not.toContain('HIDDEN_ROWS');
    });
  });

  describe('các trần', () => {
    it('trần 20 trang tính', async () => {
      const sheets = Array.from({ length: 22 }, (_, i) => ({ name: `S${i + 1}`, rows: [row(1, [num('A1', i)])] }));
      const x = await read(makeXlsx({ sheets }));
      expect(tables(x)).toHaveLength(20);
      expect(x.sheetCount).toBe(22);
      expect(x.warnings).toContainEqual({ code: 'SHEETS_TRUNCATED', count: 2 });
      expect(x.sheets?.filter((s) => !s.read).map((s) => s.name)).toEqual(['S21', 'S22']);
    });

    it('trần 5.000 hàng và trần 100 cột; ô ngoài trần bị bỏ, có cảnh báo', async () => {
      const rows = [row(1, [str('A1', 'a'), str('CV1', 'cột 100'), str('CW1', 'cột 101')]), row(5000, [num('A5000', 1)]), row(5001, [num('A5001', 2)]), row(9000, [num('B9000', 3)])];
      const x = await read(makeXlsx({ sheets: [one(rows)] }));
      const t = tables(x)[0];
      expect(t.source.range).toBe('A1:CV5000');
      expect(t.columnCount).toBe(100);
      expect(cellAt(t, 'CW1')).toBeUndefined();
      expect(cellAt(t, 'A5001')).toBeUndefined();
      expect(x.warnings).toEqual(expect.arrayContaining([{ code: 'ROWS_TRUNCATED', where: 'Yêu cầu', count: 2 }, { code: 'COLUMNS_TRUNCATED', where: 'Yêu cầu', count: 1 }]));
    });

    it('tệp tự khai ô ở XFD1048576 đọc xong nhanh, ô đó bị bỏ', async () => {
      const raw =
        '<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:XFD1048576"/><sheetData>' +
        `${row(1, [str('A1', 'thật')])}${row(1048576, [num('XFD1048576', 1)])}</sheetData><mergeCells><mergeCell ref="A2:XFD1048576"/></mergeCells></worksheet>`;
      const started = Date.now();
      const x = await read(makeXlsx({ sheets: [{ name: 'S', rows: [], rawXml: raw }] }));
      expect(Date.now() - started).toBeLessThan(2000);
      expect(tables(x)[0].source.range).toBe('A1:A1');
      expect(codes(x)).toEqual(expect.arrayContaining(['ROWS_TRUNCATED', 'MERGE_CLIPPED']));
    });

    // PR282-R2-DOC-01 / C.2.5 điểm 1a: tệp CHỈ khai vùng dữ liệu vượt trần ở thẻ dimension, mọi hàng, ô, vùng gộp thật
    // đều trong trần, vẫn phải có cảnh báo cắt bớt; dữ liệu thật đọc đủ.
    const declared = (ref: string): Buffer =>
      makeXlsx({
        sheets: [
          {
            name: 'S',
            rows: [],
            rawXml:
              `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="${ref}"/><sheetData>` +
              `${row(1, [str('A1', 'Tên hàng'), str('B1', 'Số lượng')])}${row(2, [str('A2', 'Quạt'), num('B2', 2)])}</sheetData>` +
              '<mergeCells><mergeCell ref="C1:D1"/></mergeCells></worksheet>',
          },
        ],
      });
    const truncation = (x: Awaited<ReturnType<typeof read>>): string[] =>
      codes(x).filter((c) => ['ROWS_TRUNCATED', 'COLUMNS_TRUNCATED', 'CELLS_TRUNCATED', 'MERGE_CLIPPED'].includes(c)).sort();

    it.each([
      ['A1:XFD1048576', ['COLUMNS_TRUNCATED', 'ROWS_TRUNCATED']],
      ['A1:B5001', ['ROWS_TRUNCATED']],
      ['A1:CW2', ['COLUMNS_TRUNCATED']],
      ['$A$1:$XFD$1048576', ['COLUMNS_TRUNCATED', 'ROWS_TRUNCATED']],
      ['XFD1048576', ['COLUMNS_TRUNCATED', 'ROWS_TRUNCATED']],
    ])('chỉ thẻ dimension khai %p vượt trần: dữ liệu thật đọc đủ, có cảnh báo %p', async (ref, expected) => {
      const x = await read(declared(ref));
      const t = tables(x)[0];
      expect(t.rows.map((r) => r.cells.map((c) => c.text))).toEqual([
        ['Tên hàng', 'Số lượng'],
        ['Quạt', '2'],
      ]);
      expect(truncation(x)).toEqual(expected);
      for (const w of x.warnings.filter((w) => expected.includes(w.code))) expect(w).toEqual({ code: w.code, where: 'S', count: 1 });
    });

    it.each(['A1:CV5000', 'A1:B2', 'A1', '', 'rác', 'A1:'])('thẻ dimension %p trong trần hoặc không đọc được: không có cảnh báo cắt bớt, không lỗi', async (ref) => {
      const x = await read(declared(ref));
      expect(tables(x)[0].rows).toHaveLength(2);
      expect(truncation(x)).toEqual([]);
    });
  });

  describe('tệp không an toàn hoặc không đọc được', () => {
    it('Excel đặt mật khẩu (gói OLE có EncryptedPackage) bị từ chối theo chữ ký', async () => {
      const ole = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(512), Buffer.from('EncryptedPackage', 'utf16le'), Buffer.alloc(64)]);
      await failsWith(ole, 'PASSWORD_PROTECTED');
    });

    // Từ khi có bộ đọc .xls: gói OLE được mở ra đọc; vỏ OLE rỗng là tệp hỏng. Word .doc bị từ chối ở xls/xls-reader.spec.ts.
    it('gói OLE chỉ có chữ ký, không có nội dung hợp lệ: báo tệp hỏng', async () => {
      await failsWith(Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(512)]), 'FILE_CORRUPT');
    });

    it('tệp nén có tệp con mã hoá bị từ chối', async () => {
      await failsWith(makeZip([{ name: 'xl/workbook.xml', data: 'x', encrypted: true }]), 'PASSWORD_PROTECTED');
    });

    it('tệp rỗng, tệp giả định dạng, tệp nén không phải Excel / Word, tệp hỏng', async () => {
      await failsWith(Buffer.alloc(0), 'FILE_EMPTY');
      await failsWith(Buffer.from('STT,Ten hang\n1,Quat\n'), 'UNSUPPORTED_TYPE');
      await failsWith(makeZip([{ name: 'readme.txt', data: 'x' }]), 'UNSUPPORTED_TYPE');
      const good = makeXlsx({ sheets: [one([header])] });
      await failsWith(good.subarray(0, good.length - 40), 'FILE_CORRUPT');
      await failsWith(makeXlsx({ sheets: [{ name: 'S', rows: [], rawXml: '<worksheet><sheetData><row>' }] }), 'FILE_CORRUPT');
    });

    it('tệp lớn hơn 10 MB bị từ chối trước khi đọc', async () => {
      await failsWith(Buffer.alloc(10 * 1024 * 1024 + 1, 0x50), 'FILE_TOO_LARGE');
    });

    it('DOCTYPE và thực thể ngoài (XXE) bị từ chối', async () => {
      const xxe =
        '<?xml version="1.0"?><!DOCTYPE worksheet [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>' +
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>&xxe;</t></is></c></row></sheetData></worksheet>';
      await failsWith(makeXlsx({ sheets: [{ name: 'S', rows: [], rawXml: xxe }] }), 'XML_NOT_ALLOWED');
    });

    it('XML lồng quá sâu bị từ chối', async () => {
      const deep = `<worksheet>${'<a>'.repeat(200)}${'</a>'.repeat(200)}</worksheet>`;
      await failsWith(makeXlsx({ sheets: [{ name: 'S', rows: [], rawXml: deep }] }), 'XML_NOT_ALLOWED');
    });

    it('tệp có macro và liên kết ngoài: chỉ gắn cảnh báo; danh sách tệp con được mở là cố định', async () => {
      const buf = makeXlsx({
        sheets: [one([header])],
        sharedStringsXml: '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"/>',
        extra: [
          { name: 'xl/vbaProject.bin', data: Buffer.from('MACRO') },
          { name: 'xl/externalLinks/externalLink1.xml', data: '<externalLink/>' },
          { name: 'xl/media/image1.png', data: Buffer.from('PNG') },
          { name: 'xl/comments1.xml', data: '<comments/>' },
          { name: 'docProps/core.xml', data: '<coreProperties><creator>MARKER</creator></coreProperties>' },
        ],
      });
      const zip = await openSafeZip(buf);
      const opened: string[] = [];
      const spy = { ...zip, stream: (name: string, onChunk: (c: Buffer) => void) => (opened.push(name), zip.stream(name, onChunk)) };
      const x = await readXlsx(spy);
      zip.close();
      expect(opened.sort()).toEqual(['xl/_rels/workbook.xml.rels', 'xl/sharedStrings.xml', 'xl/styles.xml', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml']);
      expect(x.warnings.map((w) => w.code)).toEqual(expect.arrayContaining(['HAS_MACRO', 'HAS_EXTERNAL_LINKS']));
      expect(JSON.stringify(x)).not.toContain('MARKER');
    });

    it('trang tính trỏ ra ngoài thư mục xl hoặc ra liên kết ngoài không được mở', async () => {
      const rels =
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="../docProps/core.xml"/>' +
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="http://example.invalid/s.xml" TargetMode="External"/></Relationships>';
      const wb =
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
        '<sheet name="A" sheetId="1" r:id="rId1"/><sheet name="B" sheetId="2" r:id="rId2"/></sheets></workbook>';
      const x = await read(makeZip([{ name: 'xl/workbook.xml', data: wb }, { name: 'xl/_rels/workbook.xml.rels', data: rels }, { name: 'docProps/core.xml', data: '<a/>' }]));
      expect(x.blocks).toHaveLength(0);
      expect(x.sheets?.every((s) => !s.read)).toBe(true);
    });

    // PR282-R1-SEC-03: quan hệ kiểu worksheet chỉ được trỏ tới một tệp .xml nằm trực tiếp trong xl/worksheets/.
    const WS = '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>MARKER</t></is></c></row></sheetData></worksheet>';
    const book = (targets: string[], extra: Array<{ name: string; data: string }>): Buffer => {
      const rels =
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        targets.map((t, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="${t}"/>`).join('') +
        '</Relationships>';
      const wb =
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
        targets.map((_, i) => `<sheet name="S${i + 1}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') +
        '</sheets></workbook>';
      return makeZip([{ name: 'xl/workbook.xml', data: wb }, { name: 'xl/_rels/workbook.xml.rels', data: rels }, ...extra]);
    };

    it.each([
      ['tệp XML khác ngay trong xl/', 'other.xml', 'xl/other.xml'],
      ['thư mục khác trong xl/', 'drawings/drawing1.xml', 'xl/drawings/drawing1.xml'],
      ['thư mục con của xl/worksheets/', 'worksheets/sub/sheet1.xml', 'xl/worksheets/sub/sheet1.xml'],
      ['tệp không phải .xml', 'worksheets/sheet1.bin', 'xl/worksheets/sheet1.bin'],
      ['đường dẫn tuyệt đối ra ngoài xl/worksheets/', '/xl/comments1.xml', 'xl/comments1.xml'],
    ])('trang tính trỏ tới %s không được mở dù nội dung có dạng trang tính', async (_label, target, name) => {
      const zip = await openSafeZip(book([target], [{ name, data: WS }]));
      const opened: string[] = [];
      const spy = { ...zip, stream: (n: string, onChunk: (c: Buffer) => void) => (opened.push(n), zip.stream(n, onChunk)) };
      const x = await readXlsx(spy);
      zip.close();
      expect(opened.sort()).toEqual(['xl/_rels/workbook.xml.rels', 'xl/workbook.xml']);
      expect(x.blocks).toHaveLength(0);
      expect(x.sheets).toEqual([{ name: 'S1', hidden: false, read: false }]);
      expect(x.warnings).toContainEqual({ code: 'SHEET_TARGET_REJECTED', where: 'S1', count: 1 });
      expect(JSON.stringify(x)).not.toContain('MARKER');
    });

    it('bảng kiểu và bảng chuỗi dùng chung không đọc được như trang tính', async () => {
      const x = await read(book(['styles.xml', 'sharedStrings.xml'], []));
      expect(x.blocks).toHaveLength(0);
      expect(x.sheets?.map((s) => s.read)).toEqual([false, false]);
      expect(x.warnings.filter((w) => w.code === 'SHEET_TARGET_REJECTED')).toHaveLength(2);
    });

    it('đích hợp lệ (tương đối hoặc tuyệt đối) vẫn đọc được; hai trang tính trỏ chung một tệp thì chỉ trang đầu được đọc', async () => {
      const x = await read(book(['worksheets/a.xml', '/xl/worksheets/b.xml', 'worksheets/a.xml'], [{ name: 'xl/worksheets/a.xml', data: WS }, { name: 'xl/worksheets/b.xml', data: WS }]));
      expect(x.sheets?.map((s) => s.read)).toEqual([true, true, false]);
      expect(x.blocks).toHaveLength(2);
      expect(x.warnings).toContainEqual({ code: 'SHEET_TARGET_REJECTED', where: 'S3', count: 1 });
    });

    it.each([
      ['bảng kiểu', '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData></styleSheet>'],
      ['trang biểu đồ', '<chartsheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"/>'],
      ['thẻ gốc lạ bọc ngoài worksheet', '<x><worksheet><sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData></worksheet></x>'],
    ])('tệp ở đúng chỗ của trang tính nhưng thẻ gốc là %s: tệp hỏng, không cố đọc', async (_label, xml) => {
      await failsWith(book(['worksheets/sheet1.xml'], [{ name: 'xl/worksheets/sheet1.xml', data: xml }]), 'FILE_CORRUPT');
    });
  });

  describe('cờ cho cổng kiểm (mục C.1.2)', () => {
    it('nhận ra dòng tiêu đề và vai trò của cột thuộc từ vựng được phép', async () => {
      const t = tables(await read(makeXlsx({ sheets: [one([row(1, [str('A1', 'BẢNG YÊU CẦU BÁO GIÁ')]), row(3, [str('A3', 'STT'), str('B3', 'Tên hàng hoá'), str('C3', 'Quy cách'), str('D3', 'ĐVT'), str('E3', 'Số lượng'), str('F3', 'Xuất xứ'), str('G3', 'Ghi chú')]), row(4, [num('A4', 1), str('B4', 'Quạt ly tâm'), str('C4', '5.5kW'), str('D4', 'bộ'), num('E4', 2), str('F4', 'VN')])])] })))[0];
      expect(t.headerRows).toEqual([3]);
      expect(t.columns.map((c) => [c.letter, c.cls, c.role])).toEqual([
        ['A', 'allowed', 'ordinal'],
        ['B', 'allowed', 'description'],
        ['C', 'allowed', 'specification'],
        ['D', 'allowed', 'unit'],
        ['E', 'allowed', 'quantity'],
        ['F', 'allowed', 'origin'],
        ['G', 'allowed', 'note'],
      ]);
    });

    it('ô tiêu đề tài liệu gộp ngang cả bảng không phải dòng tiêu đề cột', async () => {
      const rows = [
        row(1, [str('A1', 'BẢNG KÊ THIẾT BỊ')]),
        row(3, [str('A3', 'STT'), str('B3', 'Tên hàng'), str('C3', 'ĐVT'), str('D3', 'Số lượng')]),
        row(4, [num('A4', 1), str('B4', 'Quạt ly tâm'), str('C4', 'bộ'), num('D4', 2)]),
      ];
      const t = tables(await read(makeXlsx({ sheets: [one(rows, { merges: ['A1:D1'] })] })))[0];
      expect(t.headerRows).toEqual([3]);
      expect(t.columns.map((c) => c.role)).toEqual(['ordinal', 'description', 'unit', 'quantity']);
    });

    it('mẫu báo giá có khối thông tin "Nhãn:" phía trên: dòng tiêu đề là hàng STT / Chi tiết / Số lượng, cột tiền vẫn là tiền', async () => {
      const rows = [
        row(2, [str('A2', 'BÁO GIÁ THIẾT BỊ ĐIỀU HÒA KHÔNG KHÍ')]),
        row(3, [str('B3', 'Client/ Khách hàng:'), str('F3', 'Quotation by/ Báo giá bởi:'), str('H3', 'Người Bán Thử')]),
        row(4, [str('B4', 'Project/ Dự án:'), str('F4', 'Position/ Chức vụ:'), str('H4', 'Kinh doanh')]),
        row(5, [str('B5', 'Mobile/ Điện thoại:'), str('F5', 'Mobile/ Điện thoại:'), str('H5', '0900.000.001')]),
        row(6, [str('B6', 'Company/ Công ty:'), str('F6', 'Date/ Ngày:'), str('H6', '01/01/2026')]),
        row(11, [
          str('A11', 'STT'), str('B11', 'Chi tiết'), str('C11', 'Công suất\n(kW)'), str('D11', 'Công suất\n(Btu/h)'), str('E11', 'Số\nlượng'),
          str('F11', 'Đơn giá, \nchưa VAT\n(VND)'), str('G11', 'Thành tiền chưa VAT (VND)'), str('H11', 'VAT%'), str('I11', 'Nước sản xuất/\nNhập khẩu từ'),
        ]),
        row(12, [str('A12', 'I.'), str('B12', 'Dàn nóng thử, Model:')]),
        row(13, [num('A13', 1), str('B13', 'MAU-001'), num('C13', 10), num('D13', 34000), num('E13', 2), num('F13', 0), num('G13', 0), num('H13', 0.08), str('I13', 'Thái Lan')]),
      ];
      const t = tables(await read(makeXlsx({ sheets: [one(rows, { merges: ['A2:I2'] })] })))[0];
      expect(t.headerRows).toEqual([11]);
      expect(t.columns.map((c) => [c.letter, c.cls, c.role])).toEqual([
        ['A', 'allowed', 'ordinal'],
        ['B', 'allowed', 'description'],
        ['C', 'allowed', 'specification'],
        ['D', 'allowed', 'specification'],
        ['E', 'allowed', 'quantity'],
        ['F', 'money', undefined],
        ['G', 'money', undefined],
        ['H', 'money', undefined],
        ['I', 'allowed', 'origin'],
      ]);
    });

    it('cột tiền và cột có từ khoá Restricted được phân loại riêng; tiêu đề lạ là chưa xác định', async () => {
      const t = tables(
        await read(
          makeXlsx({
            sheets: [one([row(1, [str('A1', 'Tên hàng'), str('B1', 'Số lượng'), str('C1', 'Đơn giá'), str('D1', 'Thành tiền'), str('E1', 'Giá vốn'), str('F1', 'Biên LN'), str('G1', 'Margin'), str('H1', 'Cột lạ')]), row(2, [str('A2', 'Quạt'), num('B2', 2), num('C2', 100), num('D2', 200), num('E2', 70), num('F2', 0.3), num('G2', 0.3), str('H2', '70')])])],
          }),
        ),
      )[0];
      expect(t.columns.map((c) => c.cls)).toEqual(['allowed', 'allowed', 'money', 'money', 'restricted', 'restricted', 'restricted', 'unknown']);
    });

    it('từ khoá viết không dấu, viết hoa, thừa khoảng trắng, trong ô tiêu đề gộp hai tầng vẫn bị nhận ra', async () => {
      const rows = [
        row(1, [str('A1', 'Thông tin hàng'), str('C1', '  GIA   VON  '), str('E1', 'LỢI NHUẬN (%)')]),
        row(2, [str('A2', 'Tên hàng'), str('B2', 'Số lượng'), str('C2', 'VND'), str('D2', 'USD'), str('E2', 'Tỷ lệ')]),
        row(3, [str('A3', 'Quạt'), num('B3', 2), num('C3', 70), num('D3', 3), num('E3', 0.3)]),
      ];
      const t = tables(await read(makeXlsx({ sheets: [one(rows, { merges: ['A1:B1', 'C1:D1'] })] })))[0];
      expect(t.headerRows).toEqual([1, 2]);
      expect(t.columns.map((c) => c.cls)).toEqual(['allowed', 'allowed', 'restricted', 'restricted', 'restricted']);
      expect(t.columns[2].header).toBe('GIA   VON / VND');
    });

    it('bảng không có dòng tiêu đề nhận ra được: không cột nào được xác định', async () => {
      const t = tables(await read(makeXlsx({ sheets: [one([row(1, [num('A1', 1), str('B1', 'Quạt ly tâm'), str('C1', 'bộ'), num('D1', 2)]), row(2, [num('A2', 2), str('B2', 'Ống gió'), str('C2', 'm'), num('D2', 30)])])] })))[0];
      expect(t.headerRows).toEqual([]);
      expect(t.columns.every((c) => c.cls === 'unknown')).toBe(true);
    });

    it('cột có ô định dạng tiền hoặc chữ kèm đơn vị tiền là cột tiền dù tiêu đề lạ; ô chữ kèm tiền được gắn cờ', async () => {
      const rows = [
        row(1, [str('A1', 'Tên hàng'), str('B1', 'Số lượng'), str('C1', 'Khoản A'), str('D1', 'Khoản B'), str('E1', 'Ghi chú')]),
        row(2, [str('A2', 'Quạt'), num('B2', 2), num('C2', 1500000, 1), str('D2', '1.200.000 đ'), str('E2', 'ngân sách 15 triệu')]),
        row(3, [str('A3', 'Ống'), num('B3', 5), num('C3', 20000, 1), str('D3', '$300'), str('E3', 'giao tại công trình')]),
      ];
      const t = tables(await read(makeXlsx({ numFmts: ['#,##0 [$₫-42A]'], xfs: [0, 164], sheets: [one(rows)] })))[0];
      expect(t.columns.map((c) => c.cls)).toEqual(['allowed', 'allowed', 'money', 'money', 'money']);
      expect(cellAt(t, 'E2')?.flags).toEqual(['MONEY_TEXT']);
      expect(cellAt(t, 'E3')?.flags).toBeUndefined();
    });
  });
});
