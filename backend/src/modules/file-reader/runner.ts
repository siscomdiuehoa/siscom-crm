import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { CHILD_EXIT, LIMITS } from './limits';
import type { ReadErrorCode, ReadOutcome } from './types';
import { isExtractBody } from './validate-extract';

// Tiến trình cha của bộ đọc tệp (mục C.2.1, C.2.2 của tài liệu thiết kế).
// Mỗi lượt đọc = một tiến trình con riêng, khởi chạy bằng lệnh và tham số cố định, không qua shell,
// với biến môi trường rỗng. Cha đặt hạn giờ cứng, đếm dung lượng bản trích trên đường ống, buộc dừng con
// khi quá hạn / quá dung lượng / yêu cầu bị huỷ, và giới hạn số tiến trình đọc đồng thời.
// Hàm read() không bao giờ ném lỗi vì nội dung tệp: mọi kết thúc bất thường thành một mã lỗi cố định.

export interface RunnerOptions {
  childPath: string;
  rssCapMb: number;
  heapCapMb: number;
  timeoutMs: number;
  maxConcurrent: number;
  maxQueued: number;
  queueWaitMs: number;
  maxInputBytes: number;
  maxOutputBytes: number;
  // Trả kèm nội dung công thức của ô Excel (chỉ bảng giá bật); mặc định tắt.
  formulas: boolean;
  // Chẩn đoán cho nhật ký vận hành: chỉ số liệu, không bao giờ có nội dung tệp.
  onDiagnostics?: (d: RunDiagnostics) => void;
}

export interface RunDiagnostics {
  code: ReadErrorCode | 'OK';
  exitCode: number | null;
  durationMs: number;
  rssBytesAtStop?: number;
}

const ERROR_CODES: ReadonlySet<string> = new Set<ReadErrorCode>([
  'FILE_EMPTY', 'FILE_TOO_LARGE', 'UNSUPPORTED_TYPE', 'PASSWORD_PROTECTED', 'FILE_CORRUPT', 'ARCHIVE_TOO_LARGE',
  'XML_NOT_ALLOWED', 'CONTENT_TOO_LARGE', 'MEMORY_LIMIT', 'TIMEOUT', 'OUTPUT_TOO_LARGE', 'OUTPUT_INVALID',
  'READER_CRASHED', 'BUSY', 'CANCELLED',
]);

type Slot = 'ok' | 'BUSY' | 'CANCELLED';

export class FileReaderRunner {
  private readonly opts: RunnerOptions;
  private active = 0;
  private readonly waiters: Array<(slot: Slot) => void> = [];
  private readonly children = new Set<ChildProcess>();

  constructor(opts: Partial<RunnerOptions> = {}) {
    this.opts = {
      childPath: join(__dirname, 'child', 'main.js'),
      rssCapMb: LIMITS.childRssCapMb,
      heapCapMb: LIMITS.childHeapCapMb,
      timeoutMs: LIMITS.readTimeoutMs,
      maxConcurrent: LIMITS.maxConcurrentReads,
      maxQueued: LIMITS.maxQueuedReads,
      queueWaitMs: LIMITS.queueWaitMs,
      maxInputBytes: LIMITS.maxFileBytes,
      maxOutputBytes: LIMITS.maxExtractBytes,
      formulas: false,
      ...opts,
    };
  }

  get activeChildren(): number {
    return this.children.size;
  }

  get queued(): number {
    return this.waiters.length;
  }

  async read(buf: Buffer, opts: { signal?: AbortSignal } = {}): Promise<ReadOutcome> {
    if (buf.length === 0) return { ok: false, code: 'FILE_EMPTY' };
    if (buf.length > this.opts.maxInputBytes) return { ok: false, code: 'FILE_TOO_LARGE' };
    if (opts.signal?.aborted) return { ok: false, code: 'CANCELLED' };
    const slot = await this.acquire(opts.signal);
    if (slot !== 'ok') return { ok: false, code: slot };
    try {
      // Yêu cầu có thể bị huỷ đúng lúc được nhận chỗ (giữa lúc chờ và lúc chạy): không khởi chạy tiến trình con nữa.
      if (opts.signal?.aborted) return { ok: false, code: 'CANCELLED' };
      return await this.runChild(buf, opts.signal);
    } finally {
      this.release();
    }
  }

  private acquire(signal?: AbortSignal): Promise<Slot> {
    if (this.active < this.opts.maxConcurrent) {
      this.active++;
      return Promise.resolve('ok');
    }
    // Không xếp hàng vô hạn (mục C.2.2).
    if (this.waiters.length >= this.opts.maxQueued) return Promise.resolve('BUSY');
    return new Promise<Slot>((resolve) => {
      const finish = (slot: Slot): void => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        const i = this.waiters.indexOf(grant);
        if (i >= 0) this.waiters.splice(i, 1);
        resolve(slot);
      };
      const grant = (slot: Slot): void => finish(slot);
      const onAbort = (): void => finish('CANCELLED');
      const timer = setTimeout(() => finish('BUSY'), this.opts.queueWaitMs);
      signal?.addEventListener('abort', onAbort, { once: true });
      this.waiters.push(grant);
    });
  }

  private release(): void {
    const next = this.waiters.shift();
    // Chuyển thẳng chỗ cho lượt đang chờ; số đang chạy không đổi.
    if (next) next('ok');
    else this.active--;
  }

  private runChild(buf: Buffer, signal?: AbortSignal): Promise<ReadOutcome> {
    return new Promise<ReadOutcome>((resolve) => {
      const started = Date.now();
      const o = this.opts;
      // Kiểm lần cuối ngay trước khi khởi chạy: đã huỷ thì không tạo tiến trình.
      if (signal?.aborted) {
        o.onDiagnostics?.({ code: 'CANCELLED', exitCode: null, durationMs: 0 });
        return resolve({ ok: false, code: 'CANCELLED' });
      }
      let child: ChildProcess;
      try {
        child = spawn(process.execPath, [`--max-old-space-size=${o.heapCapMb}`, o.childPath, String(o.rssCapMb), o.formulas ? '1' : '0'], {
          env: {},
          stdio: ['pipe', 'pipe', 'pipe'],
          shell: false,
          windowsHide: true,
        });
      } catch {
        o.onDiagnostics?.({ code: 'READER_CRASHED', exitCode: null, durationMs: 0 });
        return resolve({ ok: false, code: 'READER_CRASHED' });
      }
      this.children.add(child);
      const out: Buffer[] = [];
      let outBytes = 0;
      let err = '';
      let forced: ReadErrorCode | undefined;
      let settled = false;

      const kill = (code: ReadErrorCode): void => {
        if (forced) return;
        forced = code;
        child.kill('SIGKILL');
      };
      const timer = setTimeout(() => kill('TIMEOUT'), o.timeoutMs);
      const onAbort = (): void => kill('CANCELLED');
      signal?.addEventListener('abort', onAbort, { once: true });
      // Sự kiện huỷ đã bắn trước khi kịp gắn bộ nghe thì bộ nghe không bao giờ chạy: tự kiểm và buộc dừng ngay.
      if (signal?.aborted) kill('CANCELLED');

      const settle = (exitCode: number | null): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        this.children.delete(child);
        let outcome: ReadOutcome;
        if (forced) outcome = { ok: false, code: forced };
        else if (exitCode === CHILD_EXIT.rssExceeded) outcome = { ok: false, code: 'MEMORY_LIMIT' };
        else if (exitCode === CHILD_EXIT.ok) outcome = this.parse(Buffer.concat(out), buf);
        else outcome = { ok: false, code: 'READER_CRASHED' };
        const rss = /^RSS (\d+)/m.exec(err);
        o.onDiagnostics?.({
          code: outcome.ok ? 'OK' : outcome.code,
          exitCode,
          durationMs: Date.now() - started,
          ...(rss ? { rssBytesAtStop: Number(rss[1]) } : {}),
        });
        resolve(outcome);
      };

      child.stdout?.on('data', (chunk: Buffer) => {
        outBytes += chunk.length;
        if (outBytes > o.maxOutputBytes) kill('OUTPUT_TOO_LARGE');
        else out.push(chunk);
      });
      child.stderr?.on('data', (chunk: Buffer) => {
        // Chỉ giữ một đoạn ngắn để đọc dòng chẩn đoán RSS; không ghi lại, không trả ra.
        if (err.length < 256) err += chunk.toString('latin1').slice(0, 256 - err.length);
      });
      child.on('error', () => settle(null));
      child.on('close', (code) => settle(code));
      // Con có thể thoát trước khi đọc hết đầu vào (vượt trần, bị buộc dừng): lỗi đường ống là bình thường.
      child.stdin?.on('error', () => undefined);
      child.stdin?.end(buf);
    });
  }

  private parse(raw: Buffer, input: Buffer): ReadOutcome {
    let msg: unknown;
    try {
      msg = JSON.parse(raw.toString('utf8'));
    } catch {
      return { ok: false, code: 'OUTPUT_INVALID' };
    }
    if (typeof msg !== 'object' || msg === null) return { ok: false, code: 'OUTPUT_INVALID' };
    const m = msg as { ok?: unknown; code?: unknown; body?: unknown };
    if (m.ok === false && typeof m.code === 'string' && ERROR_CODES.has(m.code)) return { ok: false, code: m.code as ReadErrorCode };
    if (m.ok === true && isExtractBody(m.body)) {
      const sha256 = createHash('sha256').update(input).digest('hex');
      return { ok: true, extract: { ...m.body, sha256 } };
    }
    return { ok: false, code: 'OUTPUT_INVALID' };
  }
}
