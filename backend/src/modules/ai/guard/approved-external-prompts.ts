import type { ApprovedExternal, ApprovedExternalPrompt } from '../execution/egress';

// Danh sách câu hỏi và lời dẫn (system prompt) ĐƯỢC PHÉP gửi tới nhà cung cấp AI bên ngoài (kế hoạch R1-5b-2 bản 3, SEC-02).
// Cả hai RỖNG trong PR này: không câu nào được gửi ra ngoài. Thêm một câu = một PR riêng, Owner duyệt nguyên văn từng câu,
// và chỉ sau khi đủ điều kiện dữ liệu D1–D7. Không đọc từ CSDL hay biến môi trường.
export const APPROVED_EXTERNAL_TEST_PROMPTS: readonly ApprovedExternalPrompt[] = Object.freeze([]);
export const APPROVED_EXTERNAL_SYSTEM_PROMPTS: readonly ApprovedExternalPrompt[] = Object.freeze([]);

export const APPROVED_EXTERNAL: ApprovedExternal = Object.freeze({ prompts: APPROVED_EXTERNAL_TEST_PROMPTS, systemPrompts: APPROVED_EXTERNAL_SYSTEM_PROMPTS });
