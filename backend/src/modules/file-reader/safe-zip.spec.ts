import { makeZipBombXlsx } from '../../../test/helpers/file-reader/fixtures';
import { deflateRepeated, makeZip } from '../../../test/helpers/file-reader/zip-writer';
import { readFileBuffer } from './read-file';
import { openSafeZip } from './safe-zip';

// Bài kiểm của lớp mở tệp nén an toàn (mục C.2.3 của docs/CUSTOMER_FILE_READER_DESIGN.md).

const MB = 1024 * 1024;
const small = { maxEntries: 5, maxEntryBytes: MB, maxTotalBytes: 2 * MB };

describe('mở tệp nén an toàn', () => {
  it('đọc được tệp con theo tên, theo từng khúc', async () => {
    const zip = await openSafeZip(makeZip([{ name: 'a.txt', data: 'xin chào' }, { name: 'b/c.txt', data: 'x', store: true }]));
    expect(zip.names).toEqual(['a.txt', 'b/c.txt']);
    expect(zip.has('a.txt')).toBe(true);
    expect(zip.has('không có')).toBe(false);
    const parts: Buffer[] = [];
    await zip.stream('a.txt', (c) => parts.push(c));
    expect(Buffer.concat(parts).toString('utf8')).toBe('xin chào');
    await expect(zip.stream('không có', () => undefined)).rejects.toMatchObject({ code: 'FILE_CORRUPT' });
    zip.close();
  });

  it('từ chối theo mục lục, trước khi giải nén: quá số tệp con, tệp con khai quá lớn, tổng khai quá lớn', async () => {
    const many = makeZip(Array.from({ length: 6 }, (_, i) => ({ name: `f${i}`, data: 'x' })));
    await expect(openSafeZip(many, small)).rejects.toMatchObject({ code: 'ARCHIVE_TOO_LARGE' });
    await expect(openSafeZip(makeZip([{ name: 'big', data: 'x', declaredSize: MB + 1 }]), small)).rejects.toMatchObject({ code: 'ARCHIVE_TOO_LARGE' });
    const total = makeZip([1, 2, 3].map((i) => ({ name: `f${i}`, data: 'x', declaredSize: MB - 1 })));
    await expect(openSafeZip(total, small)).rejects.toMatchObject({ code: 'ARCHIVE_TOO_LARGE' });
  });

  it('tệp con khai gian kích thước bị dừng theo số byte thật, không giải nén hết', async () => {
    const z = await deflateRepeated(Buffer.alloc(MB, 0x41), 8);
    const zip = await openSafeZip(makeZip([{ name: 'bomb', precompressed: z, declaredSize: 1000 }]), small);
    let seen = 0;
    await expect(zip.stream('bomb', (c) => void (seen += c.length))).rejects.toMatchObject({ code: expect.stringMatching(/^(ARCHIVE_TOO_LARGE|FILE_CORRUPT)$/) });
    expect(seen).toBeLessThanOrEqual(MB + 256 * 1024);
    zip.close();
  });

  it('tổng số byte thật qua nhiều tệp con cũng bị chặn', async () => {
    const z = await deflateRepeated(Buffer.alloc(MB - 1024, 0x41), 1);
    const zip = await openSafeZip(makeZip([1, 2, 3].map((i) => ({ name: `f${i}`, precompressed: z, declaredSize: 600 * 1024 }))), { ...small, maxEntryBytes: 4 * MB });
    const outcome: string[] = [];
    for (const name of zip.names) {
      await zip.stream(name, () => undefined).then(
        () => outcome.push('ok'),
        (e: { code: string }) => outcome.push(e.code),
      );
    }
    expect(outcome.filter((o) => o === 'ok').length).toBeLessThan(3);
    zip.close();
  });

  it('tệp con mã hoá, trùng tên, tệp không phải tệp nén, tệp nén bị cắt cụt', async () => {
    await expect(openSafeZip(makeZip([{ name: 'a', data: 'x', encrypted: true }]))).rejects.toMatchObject({ code: 'PASSWORD_PROTECTED' });
    await expect(openSafeZip(makeZip([{ name: 'a', data: 'x' }, { name: 'a', data: 'y' }]))).rejects.toMatchObject({ code: 'FILE_CORRUPT' });
    await expect(openSafeZip(Buffer.from('không phải tệp nén'))).rejects.toMatchObject({ code: 'FILE_CORRUPT' });
    const good = makeZip([{ name: 'a', data: 'x'.repeat(1000) }]);
    await expect(openSafeZip(good.subarray(0, good.length - 10))).rejects.toMatchObject({ code: 'FILE_CORRUPT' });
  });

  it('hàm nhận khúc ném lỗi thì việc giải nén dừng ngay', async () => {
    const zip = await openSafeZip(makeZip([{ name: 'a', data: Buffer.alloc(4 * MB, 0x42) }]));
    let calls = 0;
    await expect(
      zip.stream('a', () => {
        calls++;
        throw new Error('dừng');
      }),
    ).rejects.toMatchObject({ code: 'FILE_CORRUPT' });
    expect(calls).toBe(1);
    zip.close();
  });

  it('"bom nén" trong tệp Excel: khai thật bị từ chối theo mục lục; khai gian bị dừng trong lúc giải nén', async () => {
    const started = Date.now();
    await expect(readFileBuffer(await makeZipBombXlsx(200, true))).rejects.toMatchObject({ code: 'ARCHIVE_TOO_LARGE' });
    const lying = readFileBuffer(await makeZipBombXlsx(200, false));
    await expect(lying).rejects.toMatchObject({ code: expect.stringMatching(/^(ARCHIVE_TOO_LARGE|FILE_CORRUPT|CONTENT_TOO_LARGE)$/) });
    expect(Date.now() - started).toBeLessThan(15_000);
  });
});
