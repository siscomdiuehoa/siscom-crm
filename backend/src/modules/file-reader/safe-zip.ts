import * as yauzl from 'yauzl';
import { LIMITS } from './limits';
import { ReadError } from './types';

// Mở tệp nén một cách an toàn (mục C.2.3): đọc MỤC LỤC trước, từ chối theo số tệp con và dung lượng khai báo,
// rồi mới giải nén từng tệp con được gọi tên, đếm byte thật trong lúc giải nén.
// Bộ đọc chỉ mở các tệp con nó cần; macro, liên kết ngoài, ảnh không bao giờ được giải nén.

export interface SafeZip {
  names: string[];
  has(name: string): boolean;
  // Giải nén một tệp con theo từng khúc. onChunk ném lỗi thì việc giải nén dừng ngay.
  stream(name: string, onChunk: (chunk: Buffer) => void): Promise<void>;
  close(): void;
}

export interface ZipLimits {
  maxEntries: number;
  maxEntryBytes: number;
  maxTotalBytes: number;
}

const DEFAULT_LIMITS: ZipLimits = {
  maxEntries: LIMITS.maxZipEntries,
  maxEntryBytes: LIMITS.maxZipEntryBytes,
  maxTotalBytes: LIMITS.maxZipTotalBytes,
};

export function openSafeZip(buf: Buffer, limits: ZipLimits = DEFAULT_LIMITS): Promise<SafeZip> {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(buf, { lazyEntries: true, autoClose: false, validateEntrySizes: true }, (err, zip) => {
      if (err || !zip) return reject(new ReadError('FILE_CORRUPT'));
      const entries = new Map<string, yauzl.Entry>();
      let declared = 0;
      let inflated = 0;
      let done = false;
      const fail = (code: ReadError['code']): void => {
        if (done) return;
        done = true;
        zip.close();
        reject(new ReadError(code));
      };
      if (zip.entryCount > limits.maxEntries) return fail('ARCHIVE_TOO_LARGE');
      zip.on('error', () => fail('FILE_CORRUPT'));
      zip.on('entry', (entry: yauzl.Entry) => {
        if (entry.isEncrypted()) return fail('PASSWORD_PROTECTED');
        if (entries.has(entry.fileName)) return fail('FILE_CORRUPT');
        if (entry.uncompressedSize > limits.maxEntryBytes) return fail('ARCHIVE_TOO_LARGE');
        declared += entry.uncompressedSize;
        if (declared > limits.maxTotalBytes) return fail('ARCHIVE_TOO_LARGE');
        entries.set(entry.fileName, entry);
        zip.readEntry();
      });
      zip.on('end', () => {
        if (done) return;
        done = true;
        resolve({
          names: [...entries.keys()],
          has: (name) => entries.has(name),
          close: () => zip.close(),
          stream: (name, onChunk) =>
            new Promise<void>((res, rej) => {
              const entry = entries.get(name);
              if (!entry) return rej(new ReadError('FILE_CORRUPT'));
              zip.openReadStream(entry, (e, rs) => {
                if (e || !rs) return rej(new ReadError('FILE_CORRUPT'));
                let settled = false;
                let seen = 0;
                const stop = (error: unknown): void => {
                  if (settled) return;
                  settled = true;
                  rs.destroy();
                  rej(error instanceof ReadError ? error : new ReadError('FILE_CORRUPT'));
                };
                rs.on('data', (chunk: Buffer) => {
                  if (settled) return;
                  seen += chunk.length;
                  inflated += chunk.length;
                  // Tệp nén khai gian kích thước: dừng theo số byte THẬT, không theo số khai báo.
                  if (seen > limits.maxEntryBytes || inflated > limits.maxTotalBytes) return stop(new ReadError('ARCHIVE_TOO_LARGE'));
                  try {
                    onChunk(chunk);
                  } catch (error) {
                    stop(error);
                  }
                });
                rs.on('error', (error) => stop(error));
                rs.on('end', () => {
                  if (settled) return;
                  settled = true;
                  res();
                });
              });
            }),
        });
      });
      zip.readEntry();
    });
  });
}
