import { Logger } from '@nestjs/common';
import type { RunningRunView, SweepStorePort } from './execution/ports';
import { AiSweeperOptions, AiSweeperService, DEFAULT_AI_SWEEPER_OPTIONS } from './sweeper.service';

// R1-5b-2 STATE-02 — bộ quét lượt treo: không chồng vòng, lỗi một vòng không dừng lịch, tắt máy chủ chờ có giới hạn.
const NOW = new Date('2026-12-10T03:00:00.000Z');
const stale: RunningRunView = { id: 'r-timed-out', deadlineAt: new Date(NOW.getTime() - 1), heartbeatAt: NOW };

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

class FakeSweepStore implements SweepStorePort {
  listCalls = 0;
  closed: string[] = [];
  gate: Promise<void> | null = null;
  failWith: Error | null = null;
  async listRunning(): Promise<RunningRunView[]> {
    this.listCalls++;
    if (this.gate) await this.gate;
    if (this.failWith) throw this.failWith;
    return [stale];
  }
  async closeBySweeper(runId: string): Promise<boolean> {
    this.closed.push(runId);
    return true;
  }
}

const opts = (o: Partial<AiSweeperOptions> = {}): AiSweeperOptions => ({ ...DEFAULT_AI_SWEEPER_OPTIONS, now: () => NOW, ...o });

describe('AiSweeperService (R1-5b-2)', () => {
  let errSpy: jest.SpyInstance;
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    errSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('một vòng quét đóng lượt quá hạn', async () => {
    const store = new FakeSweepStore();
    const s = new AiSweeperService(store, opts());
    expect(await s.tick()).toBe(true);
    expect(store.closed).toEqual(['r-timed-out']);
    await s.onApplicationShutdown();
  });

  it('vòng trước chưa xong thì vòng sau bị bỏ qua (không chồng lên nhau)', async () => {
    const store = new FakeSweepStore();
    const g = deferred();
    store.gate = g.promise;
    const s = new AiSweeperService(store, opts());
    const first = s.tick();
    expect(await s.tick()).toBe(false);
    expect(await s.tick()).toBe(false);
    expect(store.listCalls).toBe(1);
    g.resolve();
    expect(await first).toBe(true);
    store.gate = null;
    expect(await s.tick()).toBe(true);
    expect(store.listCalls).toBe(2);
    await s.onApplicationShutdown();
  });

  it('một vòng lỗi: chỉ ghi tên lỗi (không nội dung), vòng sau vẫn chạy', async () => {
    const store = new FakeSweepStore();
    store.failWith = new TypeError('chi tiết nhạy cảm không được ghi');
    const s = new AiSweeperService(store, opts());
    expect(await s.tick()).toBe(true);
    expect(errSpy).toHaveBeenCalledTimes(1);
    const line = String(errSpy.mock.calls[0][0]);
    expect(JSON.parse(line)).toEqual({ event: 'ai.sweep.failed', error: 'TypeError' });
    expect(line).not.toContain('nhạy cảm');
    store.failWith = null;
    expect(await s.tick()).toBe(true);
    expect(store.closed).toEqual(['r-timed-out']);
    await s.onApplicationShutdown();
  });

  it('tắt (AI_SWEEPER_ENABLED=false): khởi động không quét, không hẹn giờ', async () => {
    jest.useFakeTimers();
    try {
      const store = new FakeSweepStore();
      const s = new AiSweeperService(store, opts({ enabled: false }));
      s.onApplicationBootstrap();
      await jest.advanceTimersByTimeAsync(10 * DEFAULT_AI_SWEEPER_OPTIONS.intervalMs);
      expect(store.listCalls).toBe(0);
      await s.onApplicationShutdown();
    } finally {
      jest.useRealTimers();
    }
  });

  it('bật: quét ngay khi khởi động rồi theo chu kỳ; sau khi tắt máy chủ thì dừng hẳn', async () => {
    jest.useFakeTimers();
    try {
      const store = new FakeSweepStore();
      const s = new AiSweeperService(store, opts({ intervalMs: 1_000 }));
      s.onApplicationBootstrap();
      await Promise.resolve();
      expect(store.listCalls).toBe(1);
      for (let i = 0; i < 3; i++) await jest.advanceTimersByTimeAsync(1_000);
      expect(store.listCalls).toBe(4);
      await s.onApplicationShutdown();
      await jest.advanceTimersByTimeAsync(5_000);
      expect(store.listCalls).toBe(4);
      expect(await s.tick()).toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });

  it('A8: mặc định chu kỳ 30 giây, dừng an toàn trong tối đa 10 giây', () => {
    expect(DEFAULT_AI_SWEEPER_OPTIONS).toMatchObject({ enabled: true, intervalMs: 30_000, shutdownWaitMs: 10_000 });
  });

  it('tắt máy chủ khi đang quét: chờ tối đa shutdownWaitMs rồi trả về, không treo', async () => {
    jest.useFakeTimers();
    try {
      const store = new FakeSweepStore();
      store.gate = new Promise<void>(() => undefined); // vòng quét không bao giờ xong
      const s = new AiSweeperService(store, opts({ shutdownWaitMs: 250 }));
      void s.tick();
      let done = false;
      const shut = s.onApplicationShutdown().then(() => (done = true));
      await jest.advanceTimersByTimeAsync(249);
      expect(done).toBe(false);
      await jest.advanceTimersByTimeAsync(1);
      await shut;
      expect(done).toBe(true);
    } finally {
      jest.useRealTimers();
    }
  });

  it('tắt máy chủ khi đang quét: vòng xong sớm thì trả về ngay', async () => {
    const store = new FakeSweepStore();
    const g = deferred();
    store.gate = g.promise;
    const s = new AiSweeperService(store, opts({ shutdownWaitMs: 60_000 }));
    void s.tick();
    const shut = s.onApplicationShutdown();
    g.resolve();
    const t0 = Date.now();
    await shut;
    expect(Date.now() - t0).toBeLessThan(1_000);
  });
});
