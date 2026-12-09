import { NEUTRAL_CONTENT_VERSION, NeutralMessage, NeutralRole } from '../provider/neutral';
import { Provenance, SourceRef, normalizeClasses, normalizeSourceRefs } from '../execution/data-policy';

// Ánh xạ thuần giữa kiểu của lõi Agent (execution/ports.ts) và dòng của các bảng ai_* (R1-2 + R1-5b-1). Không chạm CSDL.

export type DbMessageRole = 'USER' | 'ASSISTANT' | 'TOOL';

const ROLE_TO_DB: Readonly<Record<NeutralRole, DbMessageRole>> = { user: 'USER', assistant: 'ASSISTANT', tool: 'TOOL' };
const ROLE_FROM_DB: Readonly<Record<DbMessageRole, NeutralRole>> = { USER: 'user', ASSISTANT: 'assistant', TOOL: 'tool' };

export const toDbRole = (role: NeutralRole): DbMessageRole => ROLE_TO_DB[role];
export const fromDbRole = (role: DbMessageRole): NeutralRole => ROLE_FROM_DB[role];

// Cột ai_message.content: phần thân của tin nhắn trung lập (vai trò nằm ở cột role riêng). Dạng đối tượng JSON (ck_aimsg_content).
export const MESSAGE_CONTENT_VERSION = NEUTRAL_CONTENT_VERSION;
export const toMessageContent = (m: NeutralMessage): { parts: NeutralMessage['parts'] } => ({ parts: m.parts });

// Đọc ngược. Phiên bản lạ hoặc nội dung sai dạng KHÔNG được sửa hộ: trả về như đã lưu để bộ chạy (validateNeutralMessages)
// loại cả lượt đó khỏi ngữ cảnh — không bao giờ gửi ra nhà cung cấp một tin nhắn mà SISCOM không hiểu.
export function fromMessageContent(role: DbMessageRole, content: unknown, contentVersion: number): NeutralMessage {
  const parts = contentVersion === MESSAGE_CONTENT_VERSION && typeof content === 'object' && content !== null && !Array.isArray(content) ? (content as { parts?: unknown }).parts : undefined;
  return { role: fromDbRole(role), parts: parts as NeutralMessage['parts'] };
}

// Nguồn gốc đọc từ DB. Cột đã có CHECK, nhưng lớp này vẫn kiểm: sai dạng thì coi như không có nguồn và KHÔNG tái dùng
// (fail-closed — thà thiếu ngữ cảnh còn hơn nạp lại nội dung không rõ nguồn).
export function provenanceFromDb(dataClasses: unknown, sourceRefs: unknown, isReusable: boolean): Provenance {
  const classes = normalizeClasses(dataClasses);
  const refs = normalizeSourceRefs(sourceRefs);
  if (classes === null || refs === null) return { dataClasses: classes ?? [], sourceRefs: [], isReusable: false };
  return { dataClasses: classes, sourceRefs: refs, isReusable };
}

export const sourceRefsToJson = (refs: readonly SourceRef[]): { type: string; id: string }[] => refs.map((r) => ({ type: r.type, id: r.id }));

// Giới hạn của cột ai_run.served_models (fn_ai_served_models_ok): tối đa 10 phần tử, mỗi phần tử 1..120 ký tự, không khoảng
// trắng đầu/cuối, không trùng.
export const MAX_SERVED_MODELS = 10;
export const MAX_SERVED_MODEL_LENGTH = 120;

// Chuẩn hoá danh sách model thực tế trước khi ghi. Giá trị nào không ghi được (sai dạng, quá dài, vượt số phần tử) thì BỎ và
// đánh dấu "chưa biết" — không cắt, không sửa, không bao giờ thay bằng model đã yêu cầu (PR284-R1-AUDIT-01). Nhờ vậy việc
// đóng lượt không thể hỏng chỉ vì nhà cung cấp báo một chuỗi lạ.
export function normalizeServedModels(served: readonly unknown[], unknown: boolean): { servedModels: string[]; servedModelUnknown: boolean } {
  const out: string[] = [];
  let lost = unknown;
  for (const v of served) {
    const ok = typeof v === 'string' && v.length >= 1 && v.length <= MAX_SERVED_MODEL_LENGTH && v.trim() === v;
    if (!ok) {
      lost = true;
      continue;
    }
    if (out.includes(v)) continue;
    if (out.length >= MAX_SERVED_MODELS) {
      lost = true;
      continue;
    }
    out.push(v);
  }
  return { servedModels: out, servedModelUnknown: lost };
}

// ai_run.provider_request_id: VARCHAR(120). Mã dài hơn thì không ghi (null) thay vì cắt — mã bị cắt không đối soát được và
// có thể trùng mã của lượt khác.
export const MAX_PROVIDER_REQUEST_ID_LENGTH = 120;
export const providerRequestIdForDb = (id: string | null): string | null => (id !== null && id.length >= 1 && id.length <= MAX_PROVIDER_REQUEST_ID_LENGTH ? id : null);

// Hợp tập lớp dữ liệu, giữ thứ tự (dùng khi cộng dồn lớp vào ai_conversation.data_classes — tập chỉ được thêm).
export function unionInOrder(base: readonly string[], extra: readonly string[]): string[] {
  const out = [...base];
  for (const c of extra) if (!out.includes(c)) out.push(c);
  return out;
}
