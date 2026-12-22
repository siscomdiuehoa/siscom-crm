import type { AiProvider } from '../provider/ai-provider';
import type { NeutralRequest } from '../provider/neutral';
import type { DataClass } from './data-policy';
import type { RunOrigin } from './ports';

// Chính sách dữ liệu đi ra nhà cung cấp BÊN NGOÀI (kế hoạch R1-5b-2 bản 3, SEC-02; ghi chú R15B2-V3-SEC-01 / V3-SEC-02).
// Áp lên ĐÚNG yêu cầu cuối cùng sẽ gửi (NeutralRequest), không lên một bản dựng trước: bộ chạy gọi lại hàm này ngay trước MỖI
// lần gửi, kể cả lần chuyển sang model dự phòng, nên mọi thay đổi cấu hình hay lịch sử sau lần kiểm đầu đều được kiểm lại.
// Nhà cung cấp trong tiến trình (isExternal === false, ví dụ adapter giả) không bị chính sách này chặn — nhưng cổng kiểm
// câu hỏi (InputGuard, Q1) vẫn áp cho mọi nhà cung cấp, không có ngoại lệ.

export const AI_EGRESS_ALLOWED_CLASSES: readonly DataClass[] = ['PUBLIC_KNOWLEDGE', 'INTERNAL_KNOWLEDGE'];

export interface ApprovedExternalPrompt {
  text: string;
  // Lớp dữ liệu Owner khai cho câu này. Câu trả lời của lượt mang đúng lớp này.
  dataClass: DataClass;
}
export interface ApprovedExternal {
  prompts: readonly ApprovedExternalPrompt[];
  // Lời dẫn hệ thống (ai_agent_version.system_prompt) được phép gửi, cũng kèm lớp khai báo (bảng không có cột lớp).
  systemPrompts: readonly ApprovedExternalPrompt[];
  // T1 (Owner chốt Q4 ngày 10/12/2026): CHỈ bản thử cục bộ. Đặt thì câu của người dùng NGOÀI bộ đã duyệt được coi là lớp này
  // (phải thuộc AI_EGRESS_ALLOWED_CLASSES, không thì vô tác dụng). Mọi chốt chặn khác giữ nguyên: lời dẫn phải đã duyệt, lớp
  // InputGuard nhận diện phải được phép, lịch sử phải chắc do nhà cung cấp bên ngoài sinh ra, không có công cụ. Chỉ
  // buildApprovedExternal (guard/approved-external-prompts.ts) đặt trường này, và không bao giờ ở production.
  freeTextClass?: DataClass;
  // Owner chốt 22/12/2026 ("Phần ảnh thì viết cho AI đọc"): cho phép gửi ẢNH yêu cầu báo giá của khách tới nhà cung cấp bên
  // ngoài. Ảnh KHÔNG quét được bằng bộ chặn chữ (không che được điện thoại, email, không nhận ra số tiền), nên đây là ngoại lệ
  // có chủ đích của chính sách "dữ liệu khách hàng không đi ra", bật bằng công tắc riêng AI_FILE_IMAGE_ENABLED và người dùng
  // phải xác nhận từng ảnh. Chỉ đúng boolean true mới mở. Chỉ buildApprovedExternal đặt trường này.
  imageInput?: boolean;
}

export type EgressOrigin = 'history' | 'input' | 'produced';
// Thông tin đi kèm TỪNG tin nhắn của yêu cầu (cùng thứ tự, cùng độ dài với req.messages).
export interface EgressMeta {
  origin: EgressOrigin;
  dataClasses: readonly DataClass[];
  // Dấu vết của lượt đã sinh ra tin (chỉ có nghĩa với tin lịch sử; null = không thuộc lượt nào).
  runOrigin: RunOrigin | null;
}

export const EGRESS_CODES = ['INPUT_NOT_APPROVED_FOR_EXTERNAL', 'INPUT_NOT_ALLOWED_FOR_PROVIDER', 'EGRESS_SYSTEM_PROMPT', 'EGRESS_HISTORY', 'EGRESS_INPUT', 'EGRESS_TOOLS', 'EGRESS_IMAGE'] as const;
export type EgressCode = (typeof EGRESS_CODES)[number];
export type EgressVerdict = { ok: true } | { ok: false; code: EgressCode };

// So khớp nguyên văn sau khi chuẩn hoá NFC, bỏ khoảng trắng hai đầu, gộp khoảng trắng liên tiếp. Không chuẩn hoá gì khác:
// đổi một chữ là một câu khác.
export function normalizePromptText(text: string): string {
  return text.normalize('NFC').trim().replace(/\s+/gu, ' ');
}

export function approvedPromptClass(text: string, approved: ApprovedExternal): DataClass | null {
  const key = normalizePromptText(text);
  const hit = approved.prompts.find((p) => normalizePromptText(p.text) === key);
  if (hit) return AI_EGRESS_ALLOWED_CLASSES.includes(hit.dataClass) ? hit.dataClass : null;
  const free = approved.freeTextClass;
  return free !== undefined && AI_EGRESS_ALLOWED_CLASSES.includes(free) ? free : null;
}

export function isSystemPromptApproved(system: string, approved: ApprovedExternal): boolean {
  const key = normalizePromptText(system);
  return approved.systemPrompts.some((s) => normalizePromptText(s.text) === key && AI_EGRESS_ALLOWED_CLASSES.includes(s.dataClass));
}

// Chỉ false nguyên văn mới là "trong tiến trình"; thiếu hoặc sai dạng đều coi là BÊN NGOÀI (fail-closed).
export const isInProcess = (provider: AiProvider): boolean => provider.isExternal === false;

const allowedClasses = (classes: readonly DataClass[]): boolean => classes.length > 0 && classes.every((c) => AI_EGRESS_ALLOWED_CLASSES.includes(c));

// isCertainExternalOrigin: true CHỈ KHI chắc chắn tin lịch sử do một nhà cung cấp bên ngoài sinh ra (bộ chạy truyền vào
// isCertainExternalOrigin của agent-run.ts, tra theo danh sách nhà cung cấp đang đăng ký). Không chắc = từ chối.
export function checkEgress(req: NeutralRequest, meta: readonly EgressMeta[], provider: AiProvider, approved: ApprovedExternal, isCertainExternalOrigin: (origin: RunOrigin) => boolean): EgressVerdict {
  if (isInProcess(provider)) return { ok: true };
  if (meta.length !== req.messages.length) return { ok: false, code: 'EGRESS_INPUT' };
  if (req.tools.length > 0) return { ok: false, code: 'EGRESS_TOOLS' };
  if (!isSystemPromptApproved(req.system, approved)) return { ok: false, code: 'EGRESS_SYSTEM_PROMPT' };
  // Ảnh: chỉ khi công tắc ảnh bật, và chỉ trong yêu cầu một tin là câu vừa hỏi (không lịch sử nào đi cùng ảnh).
  if (req.images !== undefined && (approved.imageInput !== true || meta.length !== 1 || meta[0].origin !== 'input')) return { ok: false, code: 'EGRESS_IMAGE' };
  for (let i = 0; i < req.messages.length; i += 1) {
    const m = req.messages[i];
    const info = meta[i];
    // Mọi tin sinh ra TRONG lượt trước câu trả lời cuối là lời gọi / kết quả công cụ: không được gửi ra ngoài.
    if (info.origin === 'produced') return { ok: false, code: 'EGRESS_TOOLS' };
    const bad: EgressCode = info.origin === 'history' ? 'EGRESS_HISTORY' : 'EGRESS_INPUT';
    if (m.role === 'tool' || !m.parts.every((p) => p.type === 'text')) return { ok: false, code: bad };
    // Câu của người dùng (mới hoặc trong lịch sử) phải khớp nguyên văn bộ câu đã duyệt. Lịch sử có câu ngoài bộ (ví dụ đã hỏi
    // khi dùng adapter giả) thì từ chối CẢ lượt, không âm thầm bỏ tin.
    if (m.role === 'user') {
      const text = m.parts.map((p) => (p.type === 'text' ? p.text : '')).join('');
      if (approvedPromptClass(text, approved) === null) return { ok: false, code: info.origin === 'history' ? 'EGRESS_HISTORY' : 'INPUT_NOT_APPROVED_FOR_EXTERNAL' };
    }
    if (!allowedClasses(info.dataClasses)) return { ok: false, code: info.origin === 'history' ? 'EGRESS_HISTORY' : 'INPUT_NOT_ALLOWED_FOR_PROVIDER' };
    // V3-SEC-02, PR290-R1-SEC-01: lịch sử chỉ được gửi lại cho nhà cung cấp bên ngoài khi CHẮC CHẮN nó do một nhà cung cấp
    // bên ngoài sinh ra. Câu trả lời của adapter giả, của lượt không rõ nguồn hay của lượt đã đổi nhà cung cấp giữa chừng không
    // bao giờ đi ra ngoài, dù data_classes của nó hợp lệ.
    if (info.origin === 'history' && (info.runOrigin === null || !isCertainExternalOrigin(info.runOrigin))) return { ok: false, code: 'EGRESS_HISTORY' };
  }
  return { ok: true };
}
