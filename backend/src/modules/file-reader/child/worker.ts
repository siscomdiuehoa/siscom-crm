import { parentPort, workerData } from 'node:worker_threads';
import { readFileBuffer } from '../read-file';
import { ReadError } from '../types';

// Luồng phụ bên trong tiến trình con: làm việc đọc, để luồng chính của tiến trình con rảnh mà canh bộ nhớ.
async function run(): Promise<void> {
  const { bytes, formulas } = workerData as { bytes: Uint8Array; formulas?: boolean };
  try {
    const body = await readFileBuffer(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), { formulas: formulas === true });
    parentPort?.postMessage({ ok: true, body });
  } catch (error) {
    // Không chuyển thông điệp lỗi ra ngoài: thông điệp của thư viện có thể chứa nội dung tệp.
    parentPort?.postMessage({ ok: false, code: error instanceof ReadError ? error.code : 'READER_CRASHED' });
  }
}

void run();
