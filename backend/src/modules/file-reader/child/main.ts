import { writeSync } from 'node:fs';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { CHILD_EXIT, LIMITS } from '../limits';
import { raiseOomScore } from './oom';

// Tiến trình con của một lượt đọc tệp (mục C.2.1 của tài liệu thiết kế).
//   - Nội dung tệp vào qua stdin; kết quả ra qua stdout dưới dạng một dòng JSON. Không ghi gì ra đĩa.
//   - Không nhận biến môi trường nào của backend, không mở cơ sở dữ liệu, không gọi mạng.
//   - Luồng chính đo bộ nhớ toàn tiến trình (RSS) theo chu kỳ và tự thoát khi vượt trần; việc đọc chạy ở luồng phụ.
// Đây là lớp giảm thiệt hại, KHÔNG phải giới hạn bộ nhớ cứng (mục C.2.4).

// K7: việc đầu tiên — tự đánh dấu "dừng tôi trước" với hệ điều hành; không được thì thoát, không đọc tệp.
if (!raiseOomScore()) process.exit(CHILD_EXIT.oomGuard);

const rssCapBytes = Number(process.argv[2]) * 1024 * 1024;
if (!Number.isFinite(rssCapBytes) || rssCapBytes <= 0) process.exit(CHILD_EXIT.badUsage);
// Tham số thứ hai: '1' = trả kèm nội dung công thức (bảng giá); thiếu / khác => tắt.
const formulas = process.argv[3] === '1';

const watchdog = setInterval(() => {
  const rss = process.memoryUsage.rss();
  if (rss > rssCapBytes) {
    try {
      writeSync(2, `RSS ${rss}\n`);
    } catch {
      // Không ghi được chẩn đoán cũng vẫn phải thoát.
    }
    process.exit(CHILD_EXIT.rssExceeded);
  }
}, LIMITS.rssPollMs);

let responded = false;
function respond(message: unknown): void {
  if (responded) return;
  responded = true;
  clearInterval(watchdog);
  process.stdout.write(JSON.stringify(message), () => process.exit(CHILD_EXIT.ok));
}

const chunks: Buffer[] = [];
let size = 0;
process.stdin.on('data', (chunk: Buffer) => {
  size += chunk.length;
  if (size <= LIMITS.maxFileBytes) chunks.push(chunk);
});
process.stdin.on('error', () => respond({ ok: false, code: 'READER_CRASHED' }));
process.stdin.on('end', () => {
  if (size > LIMITS.maxFileBytes) return respond({ ok: false, code: 'FILE_TOO_LARGE' });
  const bytes = new Uint8Array(Buffer.concat(chunks));
  chunks.length = 0;
  const worker = new Worker(join(__dirname, 'worker.js'), {
    workerData: { bytes, formulas },
    env: {},
    // Không cho thư viện in gì ra đầu ra của tiến trình con: lời cảnh báo của thư viện có thể chứa nội dung tệp,
    // và chữ lạ trên stdout sẽ làm hỏng dòng JSON kết quả.
    stdout: true,
    stderr: true,
    resourceLimits: { maxOldGenerationSizeMb: LIMITS.childHeapCapMb },
  });
  worker.stdout.resume();
  worker.stderr.resume();
  worker.on('message', (message) => respond(message));
  worker.on('error', (error: NodeJS.ErrnoException) =>
    respond({ ok: false, code: error.code === 'ERR_WORKER_OUT_OF_MEMORY' ? 'MEMORY_LIMIT' : 'READER_CRASHED' }),
  );
  worker.on('exit', () => respond({ ok: false, code: 'READER_CRASHED' }));
});
