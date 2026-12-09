import type { Prisma, PrismaClient } from '../../../generated/prisma/client';
import type { RunStatus } from '../execution/budget';

// Đối soát chi phí AI (R1-5b-1; docs/SISCOM_AI_R1_DB_PLAN.md mục 3.6a). Hàm dịch vụ, CHƯA có API/màn hình (R1-7).
// Người đối soát đọc số thật trên trang quản trị của nhà cung cấp (theo provider_request_id) rồi ghi vào đây. Mỗi lượt chỉ ghi
// MỘT lần (trigger fn_ai_run_guard): ghi sai thì phải xử lý bằng quy trình riêng, không sửa đè.
// Chỉ đối soát lượt CẦN đối soát: đã kết thúc và chi phí chưa chắc (cost_uncertain), hoặc hết thời gian / bị bỏ dở. Lượt có chi
// phí chắc chắn không cho ghi đè số khác — tránh dùng đối soát để "nhả" hạn mức tuỳ ý.
// Đủ bằng chứng (PR286-R1-COST-02; Owner quyết 09/12/2026): một lượt có thể gửi nhiều yêu cầu (lời gọi công cụ, model dự
// phòng, adapter tự gửi lại) nhưng ai_run chỉ lưu MỘT provider_request_id. Đối soát một yêu cầu KHÔNG được coi là đối soát cả
// lượt. Vì vậy chỉ ghi (và nhả hạn mức) khi: tiến trình tự đóng lượt (closed_by WORKER), số lần gửi CHẮC CHẮN (attempts_exact)
// và bằng đúng 1, lượt có provider_request_id, người đối soát nhập lại ĐÚNG mã đó và xác nhận nhà cung cấp chỉ ghi nhận 1 yêu
// cầu cho lượt. Mọi lượt khác trả INSUFFICIENT_EVIDENCE và vẫn giữ phần giữ chỗ trong hạn mức, tới khi có chỗ lưu từng lần
// gửi (bảng chi tiết — trình Owner ở PR sau).
// Quyền gọi do lớp API kiểm trước (mã quyền cho việc đối soát CHƯA chốt — để Owner quyết ở R1-7; không tự thêm mã mới ở đây);
// hàm này chỉ nhận mã người làm để ghi nhật ký.

type Db = Pick<PrismaClient, '$transaction' | 'aiRun'>;

export const RECONCILE_NOTE_MAX = 500;
const INT4_MAX = 2_147_483_647;
const COST_MAX = 9_223_372_036_854_775_807n;

export interface ReconcileInput {
  runId: string;
  actorEmployeeId: string;
  inputTokens: number;
  outputTokens: number;
  costMicroUsd: bigint;
  note: string;
  at: Date;
  requestId?: string | null;
  // Bằng chứng: mã yêu cầu người đối soát đã tra trên trang nhà cung cấp, và số yêu cầu nhà cung cấp ghi nhận cho lượt.
  providerRequestId: string;
  providerRequestCount: number;
}

export type ReconcileResult = { ok: true } | { ok: false; reason: 'INVALID_INPUT' | 'NOT_FOUND' | 'STILL_RUNNING' | 'NOT_NEEDED' | 'ALREADY_RECONCILED' | 'INSUFFICIENT_EVIDENCE' };

export interface EvidenceView {
  closedBy: string | null;
  attempts: number;
  attemptsExact: boolean;
  providerRequestId: string | null;
}

// Lượt này có thể đối soát (và nhả hạn mức) bằng một mã yêu cầu duy nhất không.
export const reconcilableByOneRequest = (r: EvidenceView): boolean => r.closedBy === 'WORKER' && r.attemptsExact && r.attempts === 1 && r.providerRequestId !== null;

export const needsReconcile = (r: { status: RunStatus; costUncertain: boolean }): boolean =>
  r.status !== 'RUNNING' && r.status !== 'REFUSED_BUDGET' && (r.costUncertain || r.status === 'TIMED_OUT' || r.status === 'ABANDONED');

const isCount = (n: number): boolean => Number.isInteger(n) && n >= 0 && n <= INT4_MAX;

export function validateReconcileInput(input: ReconcileInput): boolean {
  const note = input.note.trim();
  const reqId = typeof input.providerRequestId === 'string' ? input.providerRequestId.trim() : '';
  return reqId.length >= 1 && reqId.length <= 120 && Number.isInteger(input.providerRequestCount) && input.providerRequestCount >= 0 && isCount(input.inputTokens) && isCount(input.outputTokens) && input.costMicroUsd >= 0n && input.costMicroUsd <= COST_MAX && note.length >= 1 && note.length <= RECONCILE_NOTE_MAX && !Number.isNaN(input.at.getTime());
}

export async function reconcileRun(db: Db, input: ReconcileInput): Promise<ReconcileResult> {
  if (!validateReconcileInput(input)) return { ok: false, reason: 'INVALID_INPUT' };
  return db.$transaction(async (tx: Prisma.TransactionClient) => {
    const rows = await tx.$queryRaw<
      { status: RunStatus; cost_uncertain: boolean; reconciled_at: Date | null; cost_micro_usd: bigint; reserved_cost_micro_usd: bigint; closed_by: string | null; attempts: number; attempts_exact: boolean; provider_request_id: string | null }[]
    >`
      SELECT status::text AS status, cost_uncertain, reconciled_at, cost_micro_usd, reserved_cost_micro_usd, closed_by::text AS closed_by, attempts, attempts_exact, provider_request_id
        FROM public.ai_run WHERE id = ${input.runId}::uuid FOR UPDATE`;
    if (rows.length === 0) return { ok: false, reason: 'NOT_FOUND' } as const;
    const run = rows[0];
    if (run.status === 'RUNNING') return { ok: false, reason: 'STILL_RUNNING' } as const;
    if (run.reconciled_at !== null) return { ok: false, reason: 'ALREADY_RECONCILED' } as const;
    if (!needsReconcile({ status: run.status, costUncertain: run.cost_uncertain })) return { ok: false, reason: 'NOT_NEEDED' } as const;
    const evidence = { closedBy: run.closed_by, attempts: run.attempts, attemptsExact: run.attempts_exact, providerRequestId: run.provider_request_id };
    if (!reconcilableByOneRequest(evidence) || input.providerRequestId.trim() !== run.provider_request_id || input.providerRequestCount !== 1) {
      return { ok: false, reason: 'INSUFFICIENT_EVIDENCE' } as const;
    }

    const note = input.note.trim();
    await tx.aiRun.update({
      where: { id: input.runId },
      data: { reconciledAt: input.at, reconciledInputTokens: input.inputTokens, reconciledOutputTokens: input.outputTokens, reconciledCostMicroUsd: input.costMicroUsd, reconcileNote: note },
    });
    await tx.auditLog.create({
      data: {
        actorType: 'USER',
        actorId: input.actorEmployeeId,
        action: 'ai.run.reconcile',
        entityType: 'ai_run',
        entityId: input.runId,
        summary: 'Doi soat chi phi luot AI',
        changes: {
          status: run.status,
          costUncertain: run.cost_uncertain,
          costMicroUsd: run.cost_micro_usd.toString(),
          reservedCostMicroUsd: run.reserved_cost_micro_usd.toString(),
          reconciledInputTokens: input.inputTokens,
          reconciledOutputTokens: input.outputTokens,
          reconciledCostMicroUsd: input.costMicroUsd.toString(),
          evidence: { providerRequestId: run.provider_request_id, providerRequestCount: input.providerRequestCount, attempts: run.attempts, attemptsExact: run.attempts_exact },
        },
        requestId: input.requestId ?? null,
      },
    });
    return { ok: true } as const;
  }, { isolationLevel: 'ReadCommitted' });
}

export interface RunToReconcile {
  id: string;
  status: RunStatus;
  employeeId: string;
  providerKey: string;
  modelIdText: string;
  servedModels: string[];
  servedModelUnknown: boolean;
  providerRequestId: string | null;
  attempts: number;
  attemptsExact: boolean;
  closedBy: string | null;
  // false = chưa đủ bằng chứng để đối soát bằng một mã yêu cầu; phần giữ chỗ tiếp tục bị tính vào hạn mức.
  reconcilable: boolean;
  inputTokens: number;
  outputTokens: number;
  costMicroUsd: bigint;
  reservedCostMicroUsd: bigint;
  costUncertain: boolean;
  startedAt: Date;
  finishedAt: Date | null;
}

// Danh sách lượt còn chờ đối soát, cũ nhất trước (để màn hình R1-7 hiện; phần giữ chỗ của chúng vẫn đang bị tính vào hạn mức).
export async function listRunsToReconcile(db: Db, opts: { limit: number }): Promise<RunToReconcile[]> {
  const limit = Math.max(1, Math.min(200, Math.trunc(opts.limit)));
  const rows = await db.aiRun.findMany({
    where: {
      reconciledAt: null,
      status: { notIn: ['RUNNING', 'REFUSED_BUDGET'] },
      OR: [{ costUncertain: true }, { status: { in: ['TIMED_OUT', 'ABANDONED'] } }],
    },
    orderBy: { startedAt: 'asc' },
    take: limit,
    select: {
      id: true,
      status: true,
      employeeId: true,
      providerKey: true,
      modelIdText: true,
      servedModels: true,
      servedModelUnknown: true,
      providerRequestId: true,
      attempts: true,
      attemptsExact: true,
      closedBy: true,
      inputTokens: true,
      outputTokens: true,
      costMicroUsd: true,
      reservedCostMicroUsd: true,
      costUncertain: true,
      startedAt: true,
      finishedAt: true,
    },
  });
  return rows.map((r) => ({ ...r, reconcilable: reconcilableByOneRequest(r) }));
}
