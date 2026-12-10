import { periodStart } from './budget';

// Giới hạn vận hành R1-5b-2 (docs/SISCOM_AI_R1_OPERATIONAL_LIMITS.md, Owner đã chốt 09/12; kế hoạch R1-5b-2 Q3 Owner chốt).
// Là HẰNG SỐ trong mã, không đọc từ CSDL hay biến môi trường: đổi con số = một PR được duyệt.

// L1: số tin nhắn gần nhất tối đa được đọc để dựng ngữ cảnh một lượt.
export const AI_HISTORY_MESSAGE_WINDOW = 40;
// L2: số tin nhắn tối đa của một cuộc trò chuyện. Hết chỗ thì người dùng phải mở cuộc trò chuyện mới.
export const AI_MAX_MESSAGES_PER_CONVERSATION = 400;
// Q3: số lượt tối đa của MỘT nhân viên (mọi Agent cộng lại). Đếm mọi lượt đã tạo trừ REFUSED_BUDGET; lượt FAILED,
// TIMED_OUT, ABANDONED vẫn tính (chúng có thể đã tốn tiền). Áp TRƯỚC và ĐỘC LẬP với hạn mức chi phí (decideBudget):
// một dòng hạn mức EMPLOYEE lớn hơn không nới được trần này.
export const AI_MAX_RUNS_PER_EMPLOYEE_PER_MINUTE = 10;
export const AI_MAX_RUNS_PER_EMPLOYEE_PER_DAY = 200;
export const AI_RATE_MINUTE_MS = 60_000;

// Số tin nhắn một lượt có thể ghi thêm SAU tin của người hỏi: mỗi vòng công cụ 2 tin (lời gọi + kết quả), cộng câu trả lời cuối.
export function maxProducedMessages(maxToolRounds: number): number {
  const rounds = Number.isInteger(maxToolRounds) && maxToolRounds > 0 ? maxToolRounds : 0;
  return 1 + 2 * rounds;
}

// L2 khi bắt đầu lượt: chỗ còn lại phải đủ cho tin của người hỏi + mọi tin lượt này có thể ghi.
export function conversationHasRoom(existingMessages: number, produced: number): boolean {
  return existingMessages + 1 + produced <= AI_MAX_MESSAGES_PER_CONVERSATION;
}

export interface RateWindow {
  // Lượt có started_at > minuteAfter thuộc cửa sổ một phút.
  minuteAfter: Date;
  // Lượt có started_at >= dayFrom thuộc ngày hiện tại (giờ Việt Nam).
  dayFrom: Date;
}

// Cửa sổ đếm Q3, tính từ đồng hồ CSDL lấy NGAY SAU khi giữ khoá (thời gian chờ khoá không làm lệch cửa sổ).
export function rateWindow(dbNow: Date): RateWindow {
  return { minuteAfter: new Date(dbNow.getTime() - AI_RATE_MINUTE_MS), dayFrom: periodStart('DAY', dbNow) };
}

export type RateVerdict = 'OK' | 'RATE_LIMITED_MINUTE' | 'RATE_LIMITED_DAY';

export function decideRate(counts: { minute: number; day: number }): RateVerdict {
  if (counts.minute >= AI_MAX_RUNS_PER_EMPLOYEE_PER_MINUTE) return 'RATE_LIMITED_MINUTE';
  if (counts.day >= AI_MAX_RUNS_PER_EMPLOYEE_PER_DAY) return 'RATE_LIMITED_DAY';
  return 'OK';
}
