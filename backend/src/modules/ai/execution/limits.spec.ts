import { AI_HISTORY_MESSAGE_WINDOW, AI_MAX_MESSAGES_PER_CONVERSATION, AI_MAX_RUNS_PER_EMPLOYEE_PER_DAY, AI_MAX_RUNS_PER_EMPLOYEE_PER_MINUTE, conversationHasRoom, decideRate, maxProducedMessages, rateWindow } from './limits';

// Giới hạn vận hành R1-5b-2 (L1, L2, Q3) — phần hàm thuần. Phần đếm trong CSDL ở test/ai-run-store.int-spec.ts.

describe('hằng số đã chốt', () => {
  it('L1 = 40 tin, L2 = 400 tin, Q3 = 10 lượt/phút và 200 lượt/ngày', () => {
    expect([AI_HISTORY_MESSAGE_WINDOW, AI_MAX_MESSAGES_PER_CONVERSATION, AI_MAX_RUNS_PER_EMPLOYEE_PER_MINUTE, AI_MAX_RUNS_PER_EMPLOYEE_PER_DAY]).toEqual([40, 400, 10, 200]);
  });
});

describe('L2 — chỗ còn lại của cuộc trò chuyện', () => {
  it('số tin một lượt có thể ghi thêm: 1 + 2 × số vòng công cụ (giá trị sai dạng = 0 vòng)', () => {
    expect([maxProducedMessages(0), maxProducedMessages(3), maxProducedMessages(-1), maxProducedMessages(1.5)]).toEqual([1, 7, 1, 1]);
  });
  it('398 tin + câu hỏi + 1 câu trả lời = 400: còn chỗ; 399 tin: hết chỗ; 400 tin: hết chỗ', () => {
    expect(conversationHasRoom(398, 1)).toBe(true);
    expect(conversationHasRoom(399, 1)).toBe(false);
    expect(conversationHasRoom(400, 1)).toBe(false);
  });
  it('giữ chỗ cho CẢ lượt: 398 tin với 3 vòng công cụ (7 tin) => hết chỗ; 392 tin => vừa đủ', () => {
    expect(conversationHasRoom(398, maxProducedMessages(3))).toBe(false);
    expect(conversationHasRoom(392, maxProducedMessages(3))).toBe(true);
    expect(conversationHasRoom(393, maxProducedMessages(3))).toBe(false);
  });
});

describe('Q3 — cửa sổ đếm và quyết định', () => {
  it('cửa sổ phút: lượt có started_at > dbNow − 60 giây', () => {
    const now = new Date('2026-12-10T03:00:30.000Z');
    expect(rateWindow(now).minuteAfter.toISOString()).toBe('2026-12-10T02:59:30.000Z');
  });
  it('TEST-01 biên ngày giờ Việt Nam: trước 17:00Z là ngày cũ, từ 17:00Z là ngày mới', () => {
    expect(rateWindow(new Date('2026-12-10T16:59:59.999Z')).dayFrom.toISOString()).toBe('2026-12-09T17:00:00.000Z');
    expect(rateWindow(new Date('2026-12-10T17:00:00.000Z')).dayFrom.toISOString()).toBe('2026-12-10T17:00:00.000Z');
    expect(rateWindow(new Date('2026-12-10T17:00:00.001Z')).dayFrom.toISOString()).toBe('2026-12-10T17:00:00.000Z');
  });
  it('quyết định: 9 lượt/phút còn được; 10 thì chặn phút; 199/ngày còn được; 200 thì chặn ngày; phút được ưu tiên báo', () => {
    expect(decideRate({ minute: 9, day: 9 })).toBe('OK');
    expect(decideRate({ minute: 10, day: 10 })).toBe('RATE_LIMITED_MINUTE');
    expect(decideRate({ minute: 0, day: 199 })).toBe('OK');
    expect(decideRate({ minute: 0, day: 200 })).toBe('RATE_LIMITED_DAY');
    expect(decideRate({ minute: 10, day: 200 })).toBe('RATE_LIMITED_MINUTE');
  });
});
