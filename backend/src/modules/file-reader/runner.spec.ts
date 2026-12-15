import { createHash } from 'node:crypto';
import * as os from 'node:os';
import { buildChild, distChild, fakeChild } from '../../../test/helpers/file-reader/build-child';
import { makeDocx, makePdf, makePdfTextOpsBomb, makePdfWhitespaceBomb, makeXlsx, makeZipBombXlsx, num, para, row, str } from '../../../test/helpers/file-reader/fixtures';
import type { PdfText } from '../../../test/helpers/file-reader/fixtures';
import { LIMITS } from './limits';
import { FileReaderRunner } from './runner';
import type { RunDiagnostics } from './runner';
import type { ReadOutcome, TableBlock, TextBlock } from './types';

// Bài kiểm của tiến trình cha + tiến trình con THẬT (mục C.2.5 và C.5 của docs/CUSTOMER_FILE_READER_DESIGN.md).
// Chạy trong bước test:unit sẵn có của CI (Linux); không đổi cấu hình Jest (K4).

const MB = 1024 * 1024;
const LONG = 90_000;
const child = buildChild();
const diags: RunDiagnostics[] = [];
const real = (opts: ConstructorParameters<typeof FileReaderRunner>[0] = {}): FileReaderRunner =>
  new FileReaderRunner({ childPath: child, onDiagnostics: (d) => diags.push(d), ...opts });

const goodXlsx = makeXlsx({ sheets: [{ name: 'Yêu cầu', rows: [row(1, [str('A1', 'Tên hàng'), str('B1', 'Số lượng')]), row(2, [str('A2', 'Quạt ly tâm'), num('B2', 2)])] }] });
const expectGood = (o: ReadOutcome): void => {
  expect(o.ok).toBe(true);
  if (!o.ok) return;
  expect(o.extract.kind).toBe('xlsx');
  expect((o.extract.blocks[0] as TableBlock).rows[1].cells.map((c) => c.raw)).toEqual(['Quạt ly tâm', 2]);
};
const code = (o: ReadOutcome): string => (o.ok ? 'OK' : o.code);
const line = (y: number, cells: Array<[number, string]>): PdfText[] => cells.map(([x, text]) => ({ x, y, text }));

beforeAll(() => {
  // Ghi môi trường chạy vào nhật ký bài kiểm (mục C.5, K1).
  process.stdout.write(`[file-reader] Node ${process.version} | ${os.platform()} ${os.release()} ${os.arch()} | CI=${process.env.CI ?? ''}\n`);
});

describe('tiến trình đọc tệp', () => {
  describe('đọc tệp hợp lệ qua tiến trình con thật', () => {
    it('Excel: trả bản trích kèm mã băm SHA-256 do tiến trình cha tính', async () => {
      const o = await real().read(goodXlsx);
      expectGood(o);
      if (o.ok) expect(o.extract.sha256).toBe(createHash('sha256').update(goodXlsx).digest('hex'));
    });

    it('Word', async () => {
      const o = await real().read(makeDocx(para('Yêu cầu báo giá ống gió vải')));
      expect(o).toMatchObject({ ok: true, extract: { kind: 'docx' } });
      if (o.ok) expect((o.extract.blocks[0] as TextBlock).text).toBe('Yêu cầu báo giá ống gió vải');
    });

    it('PDF gõ sẵn: đoạn văn và bảng dựng theo toạ độ ở mức cố gắng tốt nhất, kèm số trang', async () => {
      const page1 = [
        ...line(780, [[50, 'Kinh gui cong ty, de nghi bao gia cac hang muc sau day.']]),
        ...line(700, [[50, 'STT'], [120, 'Ten hang'], [330, 'So luong'], [450, 'Don gia']]),
        ...line(680, [[50, '1'], [120, 'Quat ly tam 5.5kW'], [330, '2'], [450, '12.000.000 VND']]),
        ...line(660, [[50, '2'], [120, 'Ong gio vai D400'], [330, '30'], [450, '500.000 VND']]),
      ];
      const page2 = line(780, [[50, 'Trang hai: dieu kien giao hang tai cong trinh.']]);
      const o = await real().read(makePdf([page1, page2]));
      expect(o).toMatchObject({ ok: true, extract: { kind: 'pdf', pageCount: 2 } });
      if (!o.ok) return;
      const table = o.extract.blocks.find((b) => b.type === 'table') as TableBlock;
      expect(table).toMatchObject({ bestEffort: true, source: { page: 1 }, headerRows: [1] });
      expect(table.columns.map((c) => c.cls)).toEqual(['allowed', 'allowed', 'allowed', 'money']);
      expect(table.rows[1].cells.map((c) => c.text)).toEqual(['1', 'Quat ly tam 5.5kW', '2', '12.000.000 VND']);
      const texts = o.extract.blocks.filter((b) => b.type !== 'table').map((b) => [b.source.page, (b as TextBlock).text]);
      expect(texts).toEqual([
        [1, 'Kinh gui cong ty, de nghi bao gia cac hang muc sau day.'],
        [2, 'Trang hai: dieu kien giao hang tai cong trinh.'],
      ]);
    });

    it('PDF: trang không có chữ được báo là trang ảnh quét; quá 60 trang thì cắt và cảnh báo', async () => {
      const text = line(700, [[50, 'Noi dung du dai de khong bi coi la trang anh quet.']]);
      const scanned = await real().read(makePdf([text, []]));
      expect(scanned.ok && scanned.extract.warnings).toContainEqual({ code: 'SCANNED_PAGE', where: 'page 2', count: 1 });
      const many = await real().read(makePdf(Array.from({ length: 62 }, () => text)));
      expect(many).toMatchObject({ ok: true, extract: { pageCount: 62 } });
      if (!many.ok) return;
      expect(many.extract.warnings).toContainEqual({ code: 'PAGES_TRUNCATED', count: 2 });
      expect(new Set(many.extract.blocks.map((b) => b.source.page)).size).toBe(LIMITS.maxPdfPages);
    }, LONG);

    it('PDF: trang ít chữ vẫn giữ nguyên chữ đã đọc được, phân biệt với trang không có chữ (PR282-R1-FE-01)', async () => {
      const o = await real().read(makePdf([line(700, [[50, 'SL: 2 bo']]), [], line(700, [[50, 'OK']])]));
      expect(o.ok).toBe(true);
      if (!o.ok) return;
      expect(o.extract.blocks.map((b) => [b.source.page, (b as TextBlock).text])).toEqual([
        [1, 'SL: 2 bo'],
        [3, 'OK'],
      ]);
      expect(o.extract.warnings).toEqual(
        expect.arrayContaining([
          { code: 'SPARSE_TEXT_PAGE', where: 'page 1', count: 1 },
          { code: 'SCANNED_PAGE', where: 'page 2', count: 1 },
          { code: 'SPARSE_TEXT_PAGE', where: 'page 3', count: 1 },
        ]),
      );
      expect(o.extract.warnings.filter((w) => w.code === 'SCANNED_PAGE')).toHaveLength(1);
    }, LONG);

    it('PDF đặt mật khẩu bị từ chối', async () => {
      expect(code(await real().read(makePdf([line(700, [[50, 'bi mat']])], { encrypt: true })))).toBe('PASSWORD_PROTECTED');
    });

    it('PDF hỏng và tệp không thuộc loại hỗ trợ trả mã lỗi cố định', async () => {
      expect(code(await real().read(Buffer.from('%PDF-1.4\nkhông phải PDF thật\n')))).toBe('FILE_CORRUPT');
      expect(code(await real().read(Buffer.from('STT,Ten hang\n1,Quat\n')))).toBe('UNSUPPORTED_TYPE');
    });

    it('tệp rỗng và tệp quá 10 MB bị từ chối mà không khởi chạy tiến trình con', async () => {
      const r = new FileReaderRunner({ childPath: '/không/tồn/tại.js' });
      expect(code(await r.read(Buffer.alloc(0)))).toBe('FILE_EMPTY');
      expect(code(await r.read(Buffer.alloc(LIMITS.maxFileBytes + 1)))).toBe('FILE_TOO_LARGE');
    });
  });

  describe('tệp gây quá tải (mục C.2.5, điểm 1 đến 4)', () => {
    const parentGrowthMb: number[] = [];
    const bombs: Array<[string, () => Promise<Buffer>, RegExp]> = [
      ['"bom nén" khai thật 1 GB', () => makeZipBombXlsx(1024, true), /^ARCHIVE_TOO_LARGE$/],
      ['"bom nén" khai gian 1 GB', () => makeZipBombXlsx(1024, false), /^(ARCHIVE_TOO_LARGE|FILE_CORRUPT|CONTENT_TOO_LARGE|MEMORY_LIMIT)$/],
      ['PDF có luồng nén nở thành 1 GB khoảng trắng', () => makePdfWhitespaceBomb(1024), /^(MEMORY_LIMIT|TIMEOUT|FILE_CORRUPT|CONTENT_TOO_LARGE|OK)$/],
      ['PDF có 200 MB lệnh vẽ chữ', () => makePdfTextOpsBomb(200), /^(MEMORY_LIMIT|TIMEOUT|FILE_CORRUPT|CONTENT_TOO_LARGE|OK)$/],
    ];

    it.each(bombs)(
      '%s: kết thúc bằng mã cố định trong hạn giờ, không để lại tiến trình con, rồi đọc đúng một tệp hợp lệ',
      async (_name, make, allowed) => {
        const buf = await make();
        expect(buf.length).toBeLessThanOrEqual(LIMITS.maxFileBytes);
        const runner = real();
        const seen = diags.length;
        // Bộ nhớ của tiến trình cha: đo đỉnh trong suốt lượt đọc so với ngay trước lượt đọc (điểm 3).
        const rssBefore = process.memoryUsage().rss;
        let rssPeak = rssBefore;
        const sampler = setInterval(() => (rssPeak = Math.max(rssPeak, process.memoryUsage().rss)), 5);
        const started = Date.now();
        const o = await runner.read(buf);
        const elapsed = Date.now() - started;
        clearInterval(sampler);
        rssPeak = Math.max(rssPeak, process.memoryUsage().rss);
        const grownMb = (rssPeak - rssBefore) / MB;
        parentGrowthMb.push(grownMb);
        const d = diags[seen];
        process.stdout.write(
          `[file-reader] ${_name}: ${code(o)} sau ${elapsed} ms, exit=${d?.exitCode}, rss con=${d?.rssBytesAtStop ?? '-'}, cha tăng ${grownMb.toFixed(1)} MB\n`,
        );
        expect(grownMb).toBeLessThan(50);
        expect(code(o)).toMatch(allowed);
        // Tệp gây quá tải không được trả về như một tệp đọc trọn vẹn mà không có cảnh báo cắt bớt.
        if (o.ok) expect(o.extract.warnings.map((w) => w.code)).toEqual(expect.arrayContaining(['TEXT_TRUNCATED']));
        expect(elapsed).toBeLessThan(LIMITS.readTimeoutMs + 3000);
        expect(runner.activeChildren).toBe(0);
        // Tiến trình con tự dừng trước khi bộ nhớ vượt 120% trần (điểm 2).
        if (d?.rssBytesAtStop !== undefined) expect(d.rssBytesAtStop).toBeLessThan(LIMITS.childRssCapMb * MB * 1.2);
        expectGood(await runner.read(goodXlsx));
      },
      LONG,
    );

    it('tệp tự khai vùng dữ liệu khổng lồ: đọc xong nhanh, phần ngoài trần bị bỏ kèm cảnh báo', async () => {
      const raw =
        '<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:XFD1048576"/><sheetData>' +
        `${row(1, [str('A1', 'thật')])}${row(1048576, [num('XFD1048576', 1)])}</sheetData></worksheet>`;
      const runner = real();
      const started = Date.now();
      const o = await runner.read(makeXlsx({ sheets: [{ name: 'S', rows: [], rawXml: raw }] }));
      expect(Date.now() - started).toBeLessThan(LIMITS.readTimeoutMs);
      expect(o.ok && o.extract.warnings.map((w) => w.code)).toContain('ROWS_TRUNCATED');
      expectGood(await runner.read(goodXlsx));
    });

    it('đã đo bộ nhớ của tiến trình cha cho cả 4 tệp gây quá tải', () => {
      expect(parentGrowthMb).toHaveLength(4);
    });
  });

  describe('tiến trình con hỏng hoặc không hợp tác', () => {
    it('vòng lặp vô hạn: cha buộc dừng đúng hạn giờ, không để lại tiến trình con, lượt sau vẫn đọc được', async () => {
      const runner = new FileReaderRunner({ childPath: fakeChild('loop'), timeoutMs: 800 });
      const started = Date.now();
      expect(code(await runner.read(goodXlsx))).toBe('TIMEOUT');
      expect(Date.now() - started).toBeLessThan(5000);
      expect(runner.activeChildren).toBe(0);
      expectGood(await real().read(goodXlsx));
    });

    it('tiến trình con không nhận biến môi trường nào của backend; lệnh và tham số là cố định', async () => {
      process.env.FILE_READER_PROBE_DATABASE_URL = 'giá trị giả để dò rò rỉ';
      try {
        expect(Object.keys(process.env).length).toBeGreaterThan(3);
        // Tiến trình con giả trả FILE_CORRUPT khi không thấy biến nào của cha, READER_CRASHED khi có rò rỉ.
        expect(code(await new FileReaderRunner({ childPath: fakeChild('env') }).read(goodXlsx))).toBe('FILE_CORRUPT');
      } finally {
        delete process.env.FILE_READER_PROBE_DATABASE_URL;
      }
    });

    it('đầu ra quá trần dung lượng: cha buộc dừng', async () => {
      const runner = new FileReaderRunner({ childPath: fakeChild('flood'), maxOutputBytes: 2 * MB });
      expect(code(await runner.read(goodXlsx))).toBe('OUTPUT_TOO_LARGE');
      expect(runner.activeChildren).toBe(0);
    });

    it('đầu ra không đúng dạng bản trích bị từ chối; tiến trình con chết bất thường trả mã cố định', async () => {
      expect(code(await new FileReaderRunner({ childPath: fakeChild('garbage') }).read(goodXlsx))).toBe('OUTPUT_INVALID');
      expect(code(await new FileReaderRunner({ childPath: fakeChild('crash') }).read(goodXlsx))).toBe('READER_CRASHED');
      expect(code(await new FileReaderRunner({ childPath: '/không/tồn/tại.js' }).read(goodXlsx))).toBe('READER_CRASHED');
    });

    it('vỏ ngoài đúng dạng nhưng một ô bên trong mang cờ lạ: cha từ chối cả bản trích (PR282-R1-SEC-02)', async () => {
      // Hai tiến trình con giả chỉ khác nhau một cờ của một ô: bản hợp lệ phải qua, bản có cờ lạ phải bị từ chối.
      expect(code(await new FileReaderRunner({ childPath: fakeChild('deepValid') }).read(goodXlsx))).toBe('OK');
      expect(code(await new FileReaderRunner({ childPath: fakeChild('deepInvalid') }).read(goodXlsx))).toBe('OUTPUT_INVALID');
    });

    it('vượt trần bộ nhớ: tiến trình con tự thoát, cha trả MEMORY_LIMIT kèm số đo', async () => {
      const seen: RunDiagnostics[] = [];
      const runner = new FileReaderRunner({ childPath: child, rssCapMb: 8, onDiagnostics: (d) => seen.push(d) });
      expect(code(await runner.read(goodXlsx))).toBe('MEMORY_LIMIT');
      expect(seen[0]).toMatchObject({ code: 'MEMORY_LIMIT', exitCode: 97 });
      expect(seen[0].rssBytesAtStop).toBeGreaterThan(8 * MB);
    });
  });

  describe('giới hạn đồng thời và hàng chờ (mục C.2.2, C.2.5 điểm 5)', () => {
    it('không bao giờ quá 2 tiến trình con; lượt thừa xếp hàng có hạn rồi bị từ chối', async () => {
      const runner = new FileReaderRunner({ childPath: fakeChild('loop'), timeoutMs: 1500, maxConcurrent: 2, maxQueued: 2, queueWaitMs: 300 });
      let peak = 0;
      const watch = setInterval(() => (peak = Math.max(peak, runner.activeChildren)), 5);
      const all = Promise.all(Array.from({ length: 5 }, () => runner.read(goodXlsx)));
      await new Promise((r) => setTimeout(r, 50));
      expect(runner.activeChildren).toBe(2);
      expect(runner.queued).toBe(2);
      const results = (await all).map(code);
      clearInterval(watch);
      expect(peak).toBe(2);
      expect(results).toEqual(['TIMEOUT', 'TIMEOUT', 'BUSY', 'BUSY', 'BUSY']);
      expect(runner.activeChildren).toBe(0);
      expect(runner.queued).toBe(0);
    });

    it('5 tệp xấu cùng lúc: không quá 2 tiến trình con, lượt chờ được chạy tiếp, sau đó tệp hợp lệ vẫn đọc đúng', async () => {
      const bomb = await makeZipBombXlsx(200, false);
      const runner = real();
      let peak = 0;
      const watch = setInterval(() => (peak = Math.max(peak, runner.activeChildren)), 2);
      const results = (await Promise.all(Array.from({ length: 5 }, () => runner.read(bomb)))).map(code);
      clearInterval(watch);
      expect(peak).toBeLessThanOrEqual(2);
      expect(peak).toBeGreaterThan(0);
      for (const r of results) expect(r).toMatch(/^(ARCHIVE_TOO_LARGE|FILE_CORRUPT|CONTENT_TOO_LARGE|MEMORY_LIMIT)$/);
      expect(runner.activeChildren).toBe(0);
      expectGood(await runner.read(goodXlsx));
    }, LONG);

    it('lượt đang chờ được nhận chỗ khi lượt trước xong', async () => {
      const runner = real({ maxConcurrent: 1 });
      const results = await Promise.all([runner.read(goodXlsx), runner.read(goodXlsx), runner.read(goodXlsx)]);
      results.forEach(expectGood);
    }, LONG);
  });

  describe('huỷ yêu cầu (mục C.2.5 điểm 6)', () => {
    it('huỷ khi đang đọc: tiến trình con bị buộc dừng, không còn tiến trình con', async () => {
      const runner = new FileReaderRunner({ childPath: fakeChild('loop'), timeoutMs: 15_000 });
      const ac = new AbortController();
      const pending = runner.read(goodXlsx, { signal: ac.signal });
      await new Promise((r) => setTimeout(r, 150));
      expect(runner.activeChildren).toBe(1);
      const started = Date.now();
      ac.abort();
      expect(code(await pending)).toBe('CANCELLED');
      expect(Date.now() - started).toBeLessThan(3000);
      expect(runner.activeChildren).toBe(0);
    });

    it('huỷ khi đang xếp hàng hoặc huỷ từ trước: không khởi chạy tiến trình con', async () => {
      const runner = new FileReaderRunner({ childPath: fakeChild('loop'), timeoutMs: 600, maxConcurrent: 1 });
      const first = runner.read(goodXlsx);
      const ac = new AbortController();
      const queued = runner.read(goodXlsx, { signal: ac.signal });
      expect(runner.queued).toBe(1);
      ac.abort();
      expect(code(await queued)).toBe('CANCELLED');
      expect(runner.queued).toBe(0);
      expect(code(await runner.read(goodXlsx, { signal: ac.signal }))).toBe('CANCELLED');
      expect(code(await first)).toBe('TIMEOUT');
      expect(runner.activeChildren).toBe(0);
    });

    // Tín hiệu giả: lần đọc thứ k trở đi của thuộc tính aborted mới trả true, và KHÔNG bao giờ bắn sự kiện abort.
    // Nhờ vậy mỗi k rơi đúng vào một điểm kiểm trên đường chuyển tiếp: 2 = ngay sau khi nhận chỗ, 3 = ngay trước khi
    // khởi chạy tiến trình con, 4 = ngay sau khi khởi chạy (sự kiện huỷ đã lỡ). Thiếu một điểm kiểm thì lượt đọc chạy tới TIMEOUT.
    const abortsAtCheck = (k: number): AbortSignal => {
      let reads = 0;
      return {
        get aborted() {
          return ++reads >= k;
        },
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      } as unknown as AbortSignal;
    };

    it.each([2, 3])('huỷ ở khoảng chuyển tiếp trước khi khởi chạy (điểm kiểm %p): không tạo tiến trình con, trả chỗ (PR282-R1-STATE-01)', async (k) => {
      const seen: RunDiagnostics[] = [];
      const runner = new FileReaderRunner({ childPath: child, maxConcurrent: 1, timeoutMs: 15_000, onDiagnostics: (d) => seen.push(d) });
      expect(code(await runner.read(goodXlsx, { signal: abortsAtCheck(k) }))).toBe('CANCELLED');
      expect(runner.activeChildren).toBe(0);
      // Không có lượt nào chạy tới lúc tiến trình con thoát: exitCode luôn là null.
      expect(seen.every((d) => d.code === 'CANCELLED' && d.exitCode === null && d.durationMs === 0)).toBe(true);
      // Chỗ đã được trả lại: với trần 1 lượt đồng thời, lượt sau vẫn đọc được ngay.
      expectGood(await runner.read(goodXlsx));
    });

    it('huỷ ngay sau khi khởi chạy mà sự kiện huỷ đã lỡ: tiến trình con bị buộc dừng, trả chỗ (PR282-R1-STATE-01)', async () => {
      const runner = new FileReaderRunner({ childPath: fakeChild('loop'), maxConcurrent: 1, timeoutMs: 15_000 });
      const started = Date.now();
      expect(code(await runner.read(goodXlsx, { signal: abortsAtCheck(4) }))).toBe('CANCELLED');
      expect(Date.now() - started).toBeLessThan(5000);
      expect(runner.activeChildren).toBe(0);
      expect(runner.queued).toBe(0);
    });
  });

  describe('bản build thật của dự án (mục C.5, K3)', () => {
    const dist = distChild();
    // Trên CI bước build chạy trước bài kiểm nên bắt buộc phải có; ở máy phát triển chưa build thì bỏ qua.
    (dist || process.env.CI ? it : it.skip)('mã CommonJS đã build nạp được gói PDF chỉ-ESM và đọc đúng', async () => {
      expect(dist).toBeDefined();
      const runner = new FileReaderRunner({ childPath: dist });
      expectGood(await runner.read(goodXlsx));
      const o = await runner.read(makePdf([line(700, [[50, 'Noi dung PDF doc bang ban build that cua du an.']])]));
      expect(o).toMatchObject({ ok: true, extract: { kind: 'pdf', pageCount: 1 } });
    }, LONG);
  });
});

describe('tuỳ chọn lấy công thức (bảng giá — quy tắc hàng đi kèm)', () => {
  const withFormula = makeXlsx({ sheets: [{ name: 'S', rows: [row(1, ['<c r="A1"><f>SUM($B$1:$B$2)</f><v>3</v></c>', num('B1', 1)])] }] });
  const a1 = (o: ReadOutcome): unknown => (o.ok ? (o.extract.blocks[0] as TableBlock).rows[0].cells.find((c) => c.ref === 'A1') : null);
  it('mặc định không trả nội dung công thức; bật formulas thì trả, qua được bước kiểm kết quả', async () => {
    expect(a1(await real().read(withFormula))).not.toHaveProperty('formula');
    expect(a1(await real({ formulas: true }).read(withFormula))).toMatchObject({ raw: 3, formula: 'SUM($B$1:$B$2)' });
  }, LONG);
});
