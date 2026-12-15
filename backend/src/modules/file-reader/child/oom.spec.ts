import { readFileSync } from 'node:fs';
import { raiseOomScore } from './oom';

// K7: tiến trình đọc tệp tự đặt oom_score_adj = 1000 để khi dịch vụ chạm trần bộ nhớ, hệ điều hành dừng NÓ trước, không dừng CRM.
describe('raiseOomScore', () => {
  it('Linux: ghi 1000 vào /proc/self/oom_score_adj', () => {
    const w: Array<[string, string]> = [];
    expect(raiseOomScore('linux', (p, v) => { w.push([p, v]); })).toBe(true);
    expect(w).toEqual([['/proc/self/oom_score_adj', '1000']]);
  });
  it('Linux: không ghi được => false (tiến trình con sẽ thoát, không đọc tệp)', () => {
    expect(raiseOomScore('linux', () => { throw new Error('EACCES'); })).toBe(false);
  });
  it('không phải Linux: bỏ qua, coi như đạt (máy dev Windows)', () => {
    expect(raiseOomScore('win32', () => { throw new Error('nope'); })).toBe(true);
  });
  (process.platform === 'linux' ? it : it.skip)('Linux thật: tiến trình không đặc quyền tự nâng được điểm của mình', () => {
    expect(raiseOomScore()).toBe(true);
    expect(readFileSync('/proc/self/oom_score_adj', 'utf8').trim()).toBe('1000');
  });
});
