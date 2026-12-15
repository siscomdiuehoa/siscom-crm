import { writeFileSync } from 'node:fs';

// K7: tiến trình đọc tệp tự nâng oom_score_adj lên 1000 (tiến trình không đặc quyền được NÂNG điểm của chính mình). Khi dịch vụ CRM chạm
// trần bộ nhớ của hệ điều hành, nhân Linux dừng tiến trình có điểm cao nhất trong nhóm => dừng tiến trình đọc tệp, không dừng CRM.
// Trả false khi Linux mà không ghi được => tiến trình con thoát, không đọc tệp (an toàn mặc định). Ngoài Linux (máy dev): bỏ qua.
export function raiseOomScore(
  platform: string = process.platform,
  write: (path: string, value: string) => void = (p, v) => writeFileSync(p, v),
): boolean {
  if (platform !== 'linux') return true;
  try {
    write('/proc/self/oom_score_adj', '1000');
    return true;
  } catch {
    return false;
  }
}
