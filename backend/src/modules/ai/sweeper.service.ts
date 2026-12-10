import { Inject, Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import type { SweepStorePort } from './execution/ports';
import { sweepOnce } from './execution/sweeper';

export const AI_SWEEP_STORE = Symbol('AI_SWEEP_STORE');
export const AI_SWEEPER_OPTIONS = Symbol('AI_SWEEPER_OPTIONS');

export interface AiSweeperOptions {
  enabled: boolean;
  intervalMs: number;
  // Khi tắt máy chủ: chờ vòng quét đang chạy xong tối đa bấy nhiêu ms.
  shutdownWaitMs: number;
  now?: () => Date;
}
export const DEFAULT_AI_SWEEPER_OPTIONS: AiSweeperOptions = { enabled: true, intervalMs: 30_000, shutdownWaitMs: 10_000 };

// Bộ quét lượt chạy treo (STATE-02 của kế hoạch R1-5b-2). Chạy một vòng lúc khởi động rồi định kỳ.
//   - Vòng trước chưa xong thì vòng mới bị BỎ QUA (cờ running), không chồng lên nhau.
//   - Lỗi một vòng được ghi nhật ký (chỉ tên lỗi, không nội dung) và lịch vẫn tiếp tục.
//   - Khi tắt: dừng hẹn giờ rồi chờ vòng đang chạy tối đa shutdownWaitMs.
// Nhiều tiến trình cùng quét vẫn an toàn: closeBySweeper chỉ đóng khi điều kiện treo còn đúng ngay lúc cập nhật.
@Injectable()
export class AiSweeperService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger('AiSweeper');
  private timer: NodeJS.Timeout | null = null;
  private current: Promise<void> | null = null;
  private stopped = false;

  constructor(@Inject(AI_SWEEP_STORE) private readonly store: SweepStorePort, @Inject(AI_SWEEPER_OPTIONS) private readonly opts: AiSweeperOptions) {}

  onApplicationBootstrap(): void {
    if (!this.opts.enabled) {
      this.log.log('Bộ quét lượt AI đang tắt (AI_SWEEPER_ENABLED=false).');
      return;
    }
    void this.tick();
    this.timer = setInterval(() => void this.tick(), this.opts.intervalMs);
    this.timer.unref?.();
  }

  // Một vòng quét. Trả về false nếu bị bỏ qua (đang có vòng khác chạy, hoặc đã dừng).
  async tick(): Promise<boolean> {
    if (this.stopped || this.current !== null) return false;
    const run = (async (): Promise<void> => {
      try {
        const report = await sweepOnce(this.store, (this.opts.now ?? ((): Date => new Date()))());
        if (report.timedOut.length || report.abandoned.length) this.log.log(JSON.stringify({ event: 'ai.sweep', timedOut: report.timedOut.length, abandoned: report.abandoned.length, lostRace: report.lostRace.length }));
      } catch (e) {
        this.log.error(JSON.stringify({ event: 'ai.sweep.failed', error: e instanceof Error ? e.name : 'unknown' }));
      }
    })();
    this.current = run;
    try {
      await run;
    } finally {
      this.current = null;
    }
    return true;
  }

  async onApplicationShutdown(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    const pending = this.current;
    if (!pending) return;
    let waited: NodeJS.Timeout | undefined;
    await Promise.race([pending, new Promise<void>((resolve) => (waited = setTimeout(resolve, this.opts.shutdownWaitMs)))]);
    if (waited) clearTimeout(waited);
  }
}
