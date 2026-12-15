import { readFileSync } from 'node:fs';

// K7 (thiết kế đọc tệp docs/CUSTOMER_FILE_READER_DESIGN.md C.2.4a; Owner duyệt 15/12/2026): điều kiện để bật nút Tải bảng giá trên production.
// Bộ đọc tệp chạy trong tiến trình con có tự canh RSS (lớp giảm thiệt hại). Giới hạn CỨNG là của hệ điều hành cho cả dịch vụ:
//   - nhóm tài nguyên (cgroup v2) của tiến trình có memory.max là một con số, không quá 2 GiB (VPS 3 GB, chừa chỗ cho PostgreSQL);
//   - memory.swap.max = 0: chạm trần thì hệ điều hành dừng tiến trình ngay, không đẩy sang swap làm cả máy chậm;
//   - OOMPolicy=continue (unit đặt kèm SISCOM_OOM_POLICY=continue): hệ điều hành dừng tiến trình con thì systemd KHÔNG dừng cả CRM.
// Tiến trình con tự đặt oom_score_adj = 1000 (child/oom.ts) để luôn bị chọn trước. Không đọc được / thiếu điều kiện nào => không đạt.
export type OsGuardReason = 'NOT_LINUX' | 'NO_CGROUP_V2' | 'NO_MEMORY_MAX' | 'MEMORY_MAX_TOO_HIGH' | 'SWAP_ALLOWED' | 'OOM_POLICY';
export type OsGuardResult = { ok: true } | { ok: false; reason: OsGuardReason };

const MAX_BYTES = 2 * 1024 ** 3;

export function osMemoryGuard(
  read: (path: string) => string = (p) => readFileSync(p, 'utf8'),
  env: Record<string, unknown> = process.env,
  platform: string = process.platform,
): OsGuardResult {
  if (platform !== 'linux') return { ok: false, reason: 'NOT_LINUX' };
  const tryRead = (p: string): string | null => {
    try {
      return read(p).trim();
    } catch {
      return null;
    }
  };
  const line = (tryRead('/proc/self/cgroup') ?? '').split('\n').find((l) => l.startsWith('0::'));
  if (!line) return { ok: false, reason: 'NO_CGROUP_V2' };
  const dir = '/sys/fs/cgroup' + line.slice(3).replace(/\/+$/, '');
  const max = tryRead(dir + '/memory.max');
  if (max === null || !/^\d+$/.test(max)) return { ok: false, reason: 'NO_MEMORY_MAX' };
  if (Number(max) > MAX_BYTES) return { ok: false, reason: 'MEMORY_MAX_TOO_HIGH' };
  if (tryRead(dir + '/memory.swap.max') !== '0') return { ok: false, reason: 'SWAP_ALLOWED' };
  if (env.SISCOM_OOM_POLICY !== 'continue') return { ok: false, reason: 'OOM_POLICY' };
  return { ok: true };
}
