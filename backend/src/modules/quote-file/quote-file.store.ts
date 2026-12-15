import { randomUUID } from 'node:crypto';
import type { Extract } from '../file-reader';

// Đọc tệp báo giá. Tệp gốc KHÔNG được lưu (thiết kế §11.2, C.2.1): chỉ giữ bản trích đã đọc, trong BỘ NHỚ của tiến trình,
// gắn với đúng nhân viên đã đọc, tối đa 15 phút — đủ cho bước chọn nội dung rồi nhờ AI gợi ý. Khởi động lại máy chủ = mất,
// người dùng đọc lại tệp. Không ghi đĩa, không ghi CSDL, không ghi log nội dung.
export const READ_TTL_MS = 15 * 60_000;
const PER_EMPLOYEE = 3;
const TOTAL = 200;

interface Entry {
  employeeId: string;
  extract: Extract;
  at: number;
}

export class QuoteFileStore {
  private readonly entries = new Map<string, Entry>();
  constructor(private readonly now: () => number = Date.now) {}

  put(employeeId: string, extract: Extract): string {
    this.sweep();
    const mine = [...this.entries].filter(([, e]) => e.employeeId === employeeId);
    for (const [id] of mine.slice(0, Math.max(0, mine.length - PER_EMPLOYEE + 1))) this.entries.delete(id);
    while (this.entries.size >= TOTAL) this.entries.delete(this.entries.keys().next().value as string);
    const id = randomUUID();
    this.entries.set(id, { employeeId, extract, at: this.now() });
    return id;
  }

  get(employeeId: string, readId: string): Extract | null {
    this.sweep();
    const e = this.entries.get(readId);
    return e && e.employeeId === employeeId ? e.extract : null;
  }

  private sweep(): void {
    const limit = this.now() - READ_TTL_MS;
    for (const [id, e] of this.entries) if (e.at < limit) this.entries.delete(id);
  }
}

// Giới hạn theo người (thiết kế C.2.2): một tệp một lúc, tối đa 10 lần đọc trong 10 phút.
export const READS_PER_WINDOW = 10;
export const READ_WINDOW_MS = 10 * 60_000;

export class ReadLimiter {
  private readonly active = new Set<string>();
  private readonly times = new Map<string, number[]>();
  constructor(private readonly now: () => number = Date.now) {}

  // 'busy' = đang có một lần đọc; 'rate' = quá số lần; null = được đọc (đã giữ chỗ, phải gọi end).
  begin(employeeId: string): 'busy' | 'rate' | null {
    if (this.active.has(employeeId)) return 'busy';
    const t = this.now();
    const recent = (this.times.get(employeeId) ?? []).filter((x) => x > t - READ_WINDOW_MS);
    if (recent.length >= READS_PER_WINDOW) {
      this.times.set(employeeId, recent);
      return 'rate';
    }
    recent.push(t);
    this.times.set(employeeId, recent);
    this.active.add(employeeId);
    return null;
  }

  end(employeeId: string): void {
    this.active.delete(employeeId);
  }
}
