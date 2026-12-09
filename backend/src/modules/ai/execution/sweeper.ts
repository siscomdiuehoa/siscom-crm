import type { RunningRunView, SweepStorePort } from './ports';

// Bộ quét lượt chạy treo (docs/SISCOM_AI_R1_DB_PLAN.md mục 3.6a). Không xoá, không sửa lịch sử: chỉ ĐÓNG lượt bằng một
// trạng thái kết thúc nói đúng sự thật. Không bao giờ tự chạy lại lượt treo.

export interface SweepConfig {
  // heartbeat_at cũ hơn ngưỡng này thì coi như tiến trình giữ lượt đã chết.
  heartbeatStaleMs: number;
}

export const DEFAULT_SWEEP_CONFIG: SweepConfig = { heartbeatStaleMs: 60_000 };

export const SWEEP_ERROR = { TIMED_OUT: 'SWEEP_DEADLINE', ABANDONED: 'SWEEP_NO_HEARTBEAT' } as const;

// Quá hạn chót được xét TRƯỚC: lượt vừa quá hạn vừa mất nhịp là TIMED_OUT.
export function classifyStalled(run: RunningRunView, now: Date, cfg: SweepConfig = DEFAULT_SWEEP_CONFIG): 'TIMED_OUT' | 'ABANDONED' | null {
  const t = now.getTime();
  if (t > run.deadlineAt.getTime()) return 'TIMED_OUT';
  if (t - run.heartbeatAt.getTime() > cfg.heartbeatStaleMs) return 'ABANDONED';
  return null;
}

export interface SweepReport {
  examined: number;
  timedOut: string[];
  abandoned: string[];
  // Lượt mà một bên khác (chính tiến trình xử lý) đã kịp đóng trước, hoặc vừa báo nhịp sau khi bộ quét đọc: bộ quét không làm gì.
  lostRace: string[];
}

// Chạy lúc backend khởi động và định kỳ. Mỗi lượt được đóng bằng một lần cập nhật có điều kiện ở lớp lưu trữ.
export async function sweepOnce(store: SweepStorePort, now: Date, cfg: SweepConfig = DEFAULT_SWEEP_CONFIG): Promise<SweepReport> {
  const running = await store.listRunning();
  const report: SweepReport = { examined: running.length, timedOut: [], abandoned: [], lostRace: [] };
  for (const run of running) {
    const verdict = classifyStalled(run, now, cfg);
    if (verdict === null) continue;
    const won = await store.closeBySweeper(run.id, verdict, SWEEP_ERROR[verdict], now, new Date(now.getTime() - cfg.heartbeatStaleMs));
    if (!won) report.lostRace.push(run.id);
    else if (verdict === 'TIMED_OUT') report.timedOut.push(run.id);
    else report.abandoned.push(run.id);
  }
  return report;
}
