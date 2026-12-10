import { DomainException } from '../../common/errors/domain.exception';
import { prismaCodeOf, sqlStateOf } from '../../common/errors/prisma-error.mapper';

// BIZ-02 (kế hoạch bản 3, mục 3.3.1): phân loại lỗi của MỘT lần thử POST /quotes/quick. Hàm THUẦN — không chạm DB, có bài kiểm riêng.
//   domain       lỗi nghiệp vụ do service ném (400 / 403 / 404 / 409 / 422) — kể cả lỗi trùng đã được service đổi sang lỗi nghiệp vụ
//   quote_pk     trùng KHOÁ CHÍNH báo giá: lần ghi đồng thời cùng clientQuoteId đã commit
//   unique       trùng ràng buộc duy nhất KHÁC (mã số thuế, người liên hệ chính…)
//   retry        xung đột tuần tự / khoá chết / tranh chấp "báo giá đang theo đuổi" — thử lại cả giao dịch
//   lock_timeout chờ khoá quá 5 giây — không thử lại (tránh chờ 3 × 5 giây), trả 503 cho trình duyệt gửi lại
//   other        mọi lỗi khác (mất kết nối, hết thời hạn giao dịch…) => 5xx, giao diện coi là "chưa rõ kết quả"
// Với MỌI loại trừ retry còn lượt, service luôn kiểm lại clientQuoteId trong giao dịch MỚI trước khi quyết định phản hồi (mục 3.3.1, bản 3) —
// nên phân loại sai giữa quote_pk và unique không bao giờ biến một lần gửi lại hợp lệ thành lỗi.
export type QuickErrorKind = 'domain' | 'quote_pk' | 'unique' | 'retry' | 'lock_timeout' | 'other';
export interface QuickErrorClass { kind: QuickErrorKind; constraint: string | null }

type Dict = Record<string, unknown>;
const dig = (v: unknown, ...path: string[]): unknown => path.reduce<unknown>((cur, k) => (typeof cur === 'object' && cur !== null ? (cur as Dict)[k] : undefined), v);

// Tên ràng buộc trong lỗi trùng (Prisma 7 + adapter pg đặt ở nhiều chỗ khác nhau). Chỉ để so khớp nội bộ, không bao giờ đưa ra phản hồi / log.
export function constraintOf(e: unknown): string | null {
  for (const p of [dig(e, 'meta', 'driverAdapterError', 'cause', 'constraint'), dig(e, 'meta', 'constraint'), dig(e, 'cause', 'constraint'), dig(e, 'constraint')]) {
    if (typeof p === 'string' && p !== '') return p;
    const idx = dig(p, 'index');
    if (typeof idx === 'string' && idx !== '') return idx;
  }
  for (const p of [dig(e, 'meta', 'driverAdapterError', 'cause', 'originalMessage'), dig(e, 'meta', 'message'), dig(e, 'message')]) {
    const m = typeof p === 'string' ? /unique constraint "([a-z0-9_]+)"/i.exec(p) : null;
    if (m) return m[1]!;
  }
  return null;
}

// Trùng khoá chính bảng quote: tên ràng buộc quote_pkey, HOẶC Prisma báo model Quote + đúng một trường id.
function isQuotePk(e: unknown, constraint: string | null): boolean {
  if (constraint === 'quote_pkey') return true;
  const model = dig(e, 'meta', 'modelName');
  const fields = dig(e, 'meta', 'driverAdapterError', 'cause', 'constraint', 'fields') ?? dig(e, 'meta', 'target');
  return model === 'Quote' && Array.isArray(fields) && fields.length === 1 && fields[0] === 'id';
}

export function classifyQuickError(e: unknown): QuickErrorClass {
  if (e instanceof DomainException) return { kind: 'domain', constraint: null };
  const pc = prismaCodeOf(e);
  const st = sqlStateOf(e);
  if (pc === 'P2034' || st === '40001' || st === '40P01') return { kind: 'retry', constraint: null };
  if (st === '55P03') return { kind: 'lock_timeout', constraint: null };
  if (pc === 'P2002' || st === '23505') {
    const c = constraintOf(e);
    if (isQuotePk(e, c)) return { kind: 'quote_pk', constraint: c };
    if (c === 'uq_quote_primary_per_opportunity') return { kind: 'retry', constraint: c };
    return { kind: 'unique', constraint: c };
  }
  return { kind: 'other', constraint: null };
}

// Chờ ngẫu nhiên 50–200 ms giữa hai lần thử (mục 3.3.1).
export const retryDelayMs = (rand: () => number = Math.random): number => 50 + Math.floor(rand() * 151);
export const MAX_ATTEMPTS = 3;
