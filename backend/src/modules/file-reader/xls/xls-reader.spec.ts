import { makeWorkbookStream, makeXls, wrapCfb } from '../../../../test/helpers/file-reader/xls-writer';
import type { XlsCell, XlsSheet } from '../../../../test/helpers/file-reader/xls-writer';
import { LIMITS } from '../limits';
import { readFileBuffer } from '../read-file';
import type { Cell, ReadErrorCode, TableBlock } from '../types';
import { isExtractBody } from '../validate-extract';

// Bài kiểm của bộ đọc Excel đời cũ (.xls). Mọi tệp mẫu là dữ liệu giả, dựng ngay trong bài kiểm.

const read = async (buf: Buffer) => readFileBuffer(buf);
type Out = Awaited<ReturnType<typeof read>>;
const tables = (x: Out): TableBlock[] => x.blocks as TableBlock[];
const cellAt = (t: TableBlock, ref: string): Cell | undefined => t.rows.flatMap((r) => r.cells).find((c) => c.ref === ref);
const codes = (x: Out): string[] => x.warnings.map((w) => w.code);
const failsWith = async (buf: Buffer, code: ReadErrorCode): Promise<void> => {
  await expect(read(buf)).rejects.toMatchObject({ code });
};
const s = (r: number, c: number, v: string): XlsCell => ({ r, c, kind: 's', v });
const headerCells: XlsCell[] = [s(0, 0, 'STT'), s(0, 1, 'Tên hàng'), s(0, 2, 'ĐVT'), s(0, 3, 'Số lượng'), s(0, 4, 'Ghi chú')];
const one = (cells: XlsCell[], extra: Partial<XlsSheet> = {}): XlsSheet => ({ name: 'Yêu cầu', cells, ...extra });

describe('bộ đọc Excel đời cũ (.xls)', () => {
  describe('nhận tệp', () => {
    it('đọc được bảng có tiêu đề tiếng Việt và trả kind = xls', async () => {
      const x = await read(
        makeXls({
          sheets: [one([...headerCells, { r: 1, c: 0, kind: 'rk', v: 1 }, s(1, 1, 'Cửa gió âm viền AMS-NB-W10-800x95'), s(1, 2, 'Cái'), { r: 1, c: 3, kind: 'n', v: 8 }])],
        }),
      );
      expect(x.kind).toBe('xls');
      expect(x.sheetCount).toBe(1);
      expect(x.sheets).toEqual([{ name: 'Yêu cầu', hidden: false, read: true }]);
      const t = tables(x)[0];
      expect(t.source).toEqual({ sheet: 'Yêu cầu', range: 'A1:E2' });
      expect(t.headerRows).toEqual([1]);
      expect(t.columns.map((c) => c.role)).toEqual(['ordinal', 'description', 'unit', 'quantity', 'note']);
      expect(cellAt(t, 'B2')).toMatchObject({ text: 'Cửa gió âm viền AMS-NB-W10-800x95', rawType: 'string' });
      expect(cellAt(t, 'D2')).toMatchObject({ text: '8', rawType: 'number', raw: 8 });
    });

    it('bản trích qua được bộ kiểm đầu ra của tiến trình cha', async () => {
      const x = await read(makeXls({ sheets: [one([...headerCells, s(1, 1, 'Ống gió'), { r: 1, c: 3, kind: 'n', v: 2 }])] }));
      expect(isExtractBody(x)).toBe(true);
    });

    it('luồng nhỏ nằm trong luồng mini của gói OLE vẫn đọc được', async () => {
      const x = await read(makeXls({ mini: true, sheets: [one([s(0, 0, 'Tên hàng'), s(1, 0, 'Van gió')])] }));
      expect(cellAt(tables(x)[0], 'A2')?.text).toBe('Van gió');
    });

    it('sổ làm việc lưu trong luồng tên "Book" vẫn đọc được', async () => {
      const x = await read(makeXls({ streamName: 'Book', sheets: [one([s(0, 0, 'Tên hàng'), s(1, 0, 'Van gió')])] }));
      expect(cellAt(tables(x)[0], 'A2')?.text).toBe('Van gió');
    });

    it('tệp OLE không có sổ làm việc (ví dụ Word .doc) bị từ chối là loại không hỗ trợ', async () => {
      await failsWith(wrapCfb(Buffer.alloc(5000, 1), { streamName: 'WordDocument' }), 'UNSUPPORTED_TYPE');
    });

    it('BIFF đời trước BIFF8 bị từ chối là loại không hỗ trợ', async () => {
      await failsWith(makeXls({ biffVersion: 0x0500, sheets: [one([s(0, 0, 'a')])] }), 'UNSUPPORTED_TYPE');
    });

    it('tệp đặt mật khẩu (bản ghi FILEPASS) báo có mật khẩu', async () => {
      await failsWith(makeXls({ password: true, sheets: [one([s(0, 0, 'a')])] }), 'PASSWORD_PROTECTED');
    });

    it('gói OLE hỏng: bảng FAT trỏ vòng hoặc ra ngoài tệp báo tệp hỏng, không treo', async () => {
      const good = makeXls({ sheets: [one([s(0, 0, 'a')])] });
      const loop = Buffer.from(good);
      // Cung 0 trỏ về chính nó.
      const fatOffset = good.length - 512;
      loop.writeUInt32LE(0, fatOffset);
      await failsWith(loop, 'FILE_CORRUPT');
      const out = Buffer.from(good);
      out.writeUInt32LE(0x00ffffff, fatOffset);
      await failsWith(out, 'FILE_CORRUPT');
      await failsWith(good.subarray(0, 700), 'FILE_CORRUPT');
    });

    it('bản ghi BIFF khai độ dài vượt luồng báo tệp hỏng', async () => {
      const stream = makeWorkbookStream({ sheets: [one([s(0, 0, 'a')])] });
      const cut = stream.subarray(0, stream.length - 3);
      await failsWith(wrapCfb(cut, { mini: true }), 'FILE_CORRUPT');
    });

    it('có macro thì gắn cảnh báo', async () => {
      const x = await read(makeXls({ macro: true, sheets: [one([s(0, 0, 'a')])] }));
      expect(codes(x)).toContain('HAS_MACRO');
    });
  });

  describe('giá trị ô', () => {
    it('số thực, số RK nguyên, RK chia 100 và MULRK', async () => {
      const x = await read(
        makeXls({
          sheets: [
            one([
              { r: 0, c: 0, kind: 'n', v: 0.30000000000000004 },
              { r: 0, c: 1, kind: 'rk', v: 1234 },
              { r: 0, c: 2, kind: 'rk', v: 12.34, div100: true },
              { r: 0, c: 3, kind: 'rk', v: -5 },
              { r: 1, c: 0, kind: 'mulrk', vals: [10, 20, 30] },
            ]),
          ],
        }),
      );
      const t = tables(x)[0];
      expect(cellAt(t, 'A1')).toMatchObject({ rawType: 'number', raw: 0.30000000000000004 });
      expect(cellAt(t, 'B1')).toMatchObject({ raw: 1234, text: '1234' });
      expect(cellAt(t, 'C1')?.raw).toBe(12.34);
      expect(cellAt(t, 'D1')?.raw).toBe(-5);
      expect([cellAt(t, 'A2')?.raw, cellAt(t, 'B2')?.raw, cellAt(t, 'C2')?.raw]).toEqual([10, 20, 30]);
    });

    it('chữ hiển thị dựng theo mã định dạng dựng sẵn và mã tự khai; ngày có giá trị ISO', async () => {
      const x = await read(
        makeXls({
          formats: ['0" bộ"', '#,##0 [$₫-42A]'],
          xfs: [0, 4, 164, 165, 14],
          sheets: [
            one([
              { r: 0, c: 0, kind: 'n', v: 1234.5, xf: 1 },
              { r: 0, c: 1, kind: 'rk', v: 12, xf: 2 },
              { r: 0, c: 2, kind: 'n', v: 1500000, xf: 3 },
              { r: 0, c: 3, kind: 'rk', v: 46363, xf: 4 },
            ]),
          ],
        }),
      );
      const t = tables(x)[0];
      expect(cellAt(t, 'A1')).toMatchObject({ text: '1,234.50', format: '#,##0.00', raw: 1234.5 });
      expect(cellAt(t, 'B1')).toMatchObject({ text: '12 bộ', unitHint: 'bộ', raw: 12 });
      expect(cellAt(t, 'C1')).toMatchObject({ text: '1,500,000 ₫', currency: true });
      expect(cellAt(t, 'D1')).toMatchObject({ rawType: 'date', raw: 46363, iso: '2026-12-07' });
    });

    it('hệ ngày 1904 có cảnh báo', async () => {
      const x = await read(makeXls({ date1904: true, xfs: [0, 14], sheets: [one([{ r: 0, c: 0, kind: 'rk', v: 100, xf: 1 }])] }));
      expect(codes(x)).toContain('DATE_SYSTEM_1904');
    });

    it('đúng/sai, lỗi và chuỗi LABEL đặt thẳng trong ô', async () => {
      const x = await read(
        makeXls({ sheets: [one([{ r: 0, c: 0, kind: 'b', v: true }, { r: 0, c: 1, kind: 'e', v: 0x07 }, { r: 0, c: 2, kind: 'label', v: 'Miệng gió' }])] }),
      );
      const t = tables(x)[0];
      expect(cellAt(t, 'A1')).toMatchObject({ text: 'TRUE', rawType: 'boolean', raw: true });
      expect(cellAt(t, 'B1')).toMatchObject({ text: '#DIV/0!', rawType: 'error', flags: ['ERROR'] });
      expect(cellAt(t, 'C1')).toMatchObject({ text: 'Miệng gió', rawType: 'string' });
      expect(codes(x)).toContain('CELL_ERROR');
    });

    it('công thức: lấy giá trị đã lưu (số, chữ, đúng/sai, lỗi), gắn cờ FORMULA; chữ rỗng thì gắn cờ chưa có giá trị', async () => {
      const x = await read(
        makeXls({
          sheets: [
            one([
              { r: 0, c: 0, kind: 'fn', v: 42.5 },
              { r: 0, c: 1, kind: 'fs', v: 'Tổng cộng' },
              { r: 0, c: 2, kind: 'fb', v: false },
              { r: 0, c: 3, kind: 'fe', v: 0x2a },
              { r: 0, c: 4, kind: 'f0' },
            ]),
          ],
        }),
      );
      const t = tables(x)[0];
      expect(cellAt(t, 'A1')).toMatchObject({ raw: 42.5, rawType: 'number', flags: ['FORMULA'] });
      expect(cellAt(t, 'B1')).toMatchObject({ text: 'Tổng cộng', rawType: 'string', flags: ['FORMULA'] });
      expect(cellAt(t, 'C1')).toMatchObject({ text: 'FALSE', rawType: 'boolean', flags: ['FORMULA'] });
      expect(cellAt(t, 'D1')).toMatchObject({ text: '#N/A', rawType: 'error', flags: ['FORMULA', 'ERROR'] });
      expect(cellAt(t, 'E1')).toMatchObject({ rawType: 'empty', flags: ['FORMULA', 'FORMULA_WITHOUT_VALUE'] });
      expect(codes(x)).toContain('FORMULA_WITHOUT_VALUE');
    });

    it('chuỗi giống tiền gắn cờ MONEY_TEXT', async () => {
      const x = await read(makeXls({ sheets: [one([s(0, 0, '1.500.000 đ')])] }));
      expect(cellAt(tables(x)[0], 'A1')?.flags).toContain('MONEY_TEXT');
    });

    it('ô chữ quá dài bị cắt kèm cảnh báo', async () => {
      const x = await read(makeXls({ sheets: [one([s(0, 0, 'a'.repeat(LIMITS.maxCellTextChars + 50))])] }));
      expect(cellAt(tables(x)[0], 'A1')?.text.length).toBe(LIMITS.maxCellTextChars);
      expect(codes(x)).toContain('TEXT_TRUNCATED');
    });
  });

  describe('bảng chuỗi dùng chung vắt qua nhiều bản ghi', () => {
    const texts = ['Cửa gió nan thẳng khung nhôm', 'plain ascii text here', 'Ống gió mềm cách nhiệt D150', 'x', 'Lưới lọc bụi cho cửa hồi 1200x150'];
    for (const max of [16, 21, 34, 47]) {
      it(`trần bản ghi ${max} byte: mọi chuỗi đọc lại nguyên vẹn`, async () => {
        const x = await read(makeXls({ sstMax: max, sheets: [one(texts.map((v, i) => s(i, 0, v)))] }));
        const t = tables(x)[0];
        expect(t.rows.map((r) => r.cells[0].text)).toEqual(texts);
      });
    }
  });

  describe('trang tính, hàng, cột', () => {
    it('nhiều trang tính theo thứ tự sổ làm việc; trang ẩn có cờ và cảnh báo; trang trống không thành khối', async () => {
      const x = await read(
        makeXls({
          sheets: [
            { name: 'Chính', cells: [s(0, 0, 'a')] },
            { name: 'Ẩn', hidden: 1, cells: [s(0, 0, 'b')] },
            { name: 'Ẩn sâu', hidden: 2, cells: [s(0, 0, 'c')] },
            { name: 'Trống', cells: [] },
          ],
        }),
      );
      expect(x.sheets).toEqual([
        { name: 'Chính', hidden: false, read: true },
        { name: 'Ẩn', hidden: true, read: true },
        { name: 'Ẩn sâu', hidden: true, read: true },
        { name: 'Trống', hidden: false, read: true },
      ]);
      expect(tables(x).map((t) => [t.id, t.hidden === true])).toEqual([['s1', false], ['s2', true], ['s3', true]]);
      expect(codes(x)).toEqual(expect.arrayContaining(['HIDDEN_SHEET', 'VERY_HIDDEN_SHEET']));
    });

    it('hàng ẩn, cột ẩn và lọc', async () => {
      const cells = [s(0, 0, 'Tên hàng'), s(0, 1, 'Ghi chú'), s(1, 0, 'a'), s(1, 1, 'b'), s(2, 0, 'c')];
      const x = await read(makeXls({ sheets: [one(cells, { hiddenRows: [1], hiddenCols: [1] })] }));
      const t = tables(x)[0];
      expect(t.rows.find((r) => r.n === 2)?.hidden).toBe(true);
      expect(t.columns[1].hidden).toBe(true);
      expect(codes(x)).toEqual(expect.arrayContaining(['HIDDEN_ROWS', 'HIDDEN_COLUMNS']));
      const y = await read(makeXls({ sheets: [one(cells, { hiddenRows: [1], filtered: true })] }));
      expect(codes(y)).toContain('FILTERED_ROWS');
    });

    it('vùng gộp: giá trị ô góc trải ra cả vùng', async () => {
      const x = await read(makeXls({ sheets: [one([s(0, 0, 'Khu A'), s(0, 2, 'x'), s(1, 2, 'y')], { merges: [[0, 1, 0, 1]] })] }));
      const t = tables(x)[0];
      expect(cellAt(t, 'B2')).toMatchObject({ text: 'Khu A', mergedFrom: 'A1' });
    });

    it('hàng và cột vượt trần bị bỏ kèm cảnh báo', async () => {
      const x = await read(
        makeXls({ sheets: [one([s(0, 0, 'a'), s(LIMITS.maxRowsPerSheet, 0, 'quá hàng'), s(0, LIMITS.maxColumnsPerSheet, 'quá cột')])] }),
      );
      const t = tables(x)[0];
      expect(t.rows.flatMap((r) => r.cells).map((c) => c.text)).toEqual(['a']);
      expect(codes(x)).toEqual(expect.arrayContaining(['ROWS_TRUNCATED', 'COLUMNS_TRUNCATED']));
    });

    it('quá số trang tính cho phép: trang thừa không đọc, có cảnh báo', async () => {
      const sheets = Array.from({ length: LIMITS.maxSheets + 1 }, (_, i) => ({ name: `S${i + 1}`, cells: [s(0, 0, 'a')] }));
      const x = await read(makeXls({ sheets }));
      expect(tables(x)).toHaveLength(LIMITS.maxSheets);
      expect(x.sheets?.[LIMITS.maxSheets]).toEqual({ name: `S${LIMITS.maxSheets + 1}`, hidden: false, read: false });
      expect(codes(x)).toContain('SHEETS_TRUNCATED');
    });
  });
});
