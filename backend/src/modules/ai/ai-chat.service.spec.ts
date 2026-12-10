import { AI_MAX_REJECTED_PER_EMPLOYEE_PER_MINUTE, AI_REJECTION_LIMITER_MAX_KEYS, RejectionLimiter } from './ai-chat.service';

// R1-5b-2 kế hoạch bản 2 mục 4 / bản 3 mục B.5: lớp phụ trong bộ nhớ chống gửi dồn dập câu bị từ chối — 30 câu mỗi phút mỗi
// nhân viên mỗi tiến trình, Map có GIỚI HẠN KÍCH THƯỚC. Không phải Q3 (Q3 đếm trong PostgreSQL).
describe('RejectionLimiter (R1-5b-2)', () => {
  const T0 = 1_000_000;

  it('30 câu bị từ chối trong một phút: câu thứ 31 bị chặn; nhân viên khác không bị ảnh hưởng', () => {
    expect(AI_MAX_REJECTED_PER_EMPLOYEE_PER_MINUTE).toBe(30);
    const l = new RejectionLimiter();
    for (let i = 0; i < 30; i++) {
      expect(l.blocked('a', T0 + i)).toBe(false);
      l.record('a', T0 + i);
    }
    expect(l.blocked('a', T0 + 30)).toBe(true);
    expect(l.blocked('b', T0 + 30)).toBe(false);
  });

  it('cửa sổ trượt 60 giây: câu cũ hơn một phút không còn tính', () => {
    const l = new RejectionLimiter();
    for (let i = 0; i < 30; i++) l.record('a', T0);
    expect(l.blocked('a', T0 + 59_999)).toBe(true);
    expect(l.blocked('a', T0 + 60_000)).toBe(false);
  });

  it('số nhân viên được nhớ có trần: vượt trần thì bỏ khoá cũ nhất, Map không lớn quá trần', () => {
    const l = new RejectionLimiter(30, 60_000, 3);
    for (const e of ['a', 'b', 'c', 'd']) l.record(e, T0);
    expect(l.size()).toBe(3);
    for (let i = 0; i < 30; i++) l.record('d', T0);
    expect(l.blocked('d', T0 + 1)).toBe(true);
    // 'a' là khoá cũ nhất, đã bị bỏ: nhớ lại từ đầu.
    expect(l.blocked('a', T0 + 1)).toBe(false);
  });

  it('vượt trần: khoá đã hết hạn được dọn trước, khoá còn hiệu lực được giữ', () => {
    const l = new RejectionLimiter(30, 60_000, 3);
    l.record('old1', T0);
    l.record('old2', T0);
    for (let i = 0; i < 30; i++) l.record('hot', T0 + 50_000);
    l.record('new', T0 + 61_000);
    expect(l.size()).toBe(2);
    expect(l.blocked('hot', T0 + 61_000)).toBe(true);
  });

  it('mỗi khoá giữ tối đa `max` mốc thời gian', () => {
    const l = new RejectionLimiter(5, 60_000, 10);
    for (let i = 0; i < 50; i++) l.record('a', T0 + i);
    expect(l.timestamps('a')).toBe(5);
  });

  it('trần mặc định của Map là một hằng số hữu hạn', () => {
    expect(Number.isInteger(AI_REJECTION_LIMITER_MAX_KEYS)).toBe(true);
    expect(AI_REJECTION_LIMITER_MAX_KEYS).toBeGreaterThan(0);
    expect(AI_REJECTION_LIMITER_MAX_KEYS).toBeLessThanOrEqual(100_000);
  });
});
