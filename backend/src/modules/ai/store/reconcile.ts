import type { Prisma, PrismaClient } from '../../../generated/prisma/client';
import type { RunStatus } from '../execution/budget';

// Đối soát chi phí AI (R1-5b-1; docs/SISCOM_AI_R1_DB_PLAN.md mục 3.6a). Hàm dịch vụ, CHƯA có API/màn hình (R1-7).
// Người đối soát đọc số thật trên trang quản trị của nhà cung cấp (theo provider_request_id) rồi ghi vào đây. Mỗi lượt chỉ ghi
// MỘT lần (trigger fn_ai_run_guard): ghi sai thì phải xử lý bằng quy trình riêng, không sửa đè.
// Chỉ đối soát lượt CẦN đối soát: đã kết thúc và chi phí chưa chắc (cost_uncertain), hoặc hết thời gian / bị bỏ dở. Lượt có chi
// phí chắc chắn không cho ghi đè số khác — tránh dùng đối soát để "nhả" hạn mức tuỳ ý.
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
}

export type ReconcileResult = { ok: true } | { ok: false; reason: 'INVALID_INPUT' | 'NOT_FOUND' | 'STILL_RUNNING' | 'NOT_NEEDED' | 'ALREADY_RECONCILED' };

export const needsReconcile = (r: { status: RunStatus; costUncertain: boolean }): boolean =>
  r.status !== 'RUNNING' && r.status !== 'REFUSED_BUDGET' && (r.costUncertain || r.status === 'TIMED_OUT' || r.status === 'ABANDONED');

const isCount = (n: number): boolean => Number.isInteger(n) && n >= 0 && n <= INT4_MAX;

export function validateReconcileInput(input: ReconcileInput): boolean {
  const note = input.note.trim();
  return isCount(input.inputTokens) && isCount(input.outputTokens) && input.costMicroUsd >= 0n && input.costMicroUsd <= COST_MAX && note.length >= 1 && note.length <= RECONCILE_NOTE_MAX && !Number.isNaN(input.at.getTime());
}

export async function reconcileRun(db: Db, input: ReconcileInput): Promise<ReconcileResult> {
  if (!validateReconcileInput(input)) return { ok: false, reason: 'INVALID_INPUT' };
  return db.$transaction(async (tx: Prisma.TransactionClient) => {
    const rows = await tx.$queryRaw<{ status: RunStatus; cost_uncertain: boolean; reconciled_at: Date | null; cost_micro_usd: bigint; reserved_cost_micro_usd: bigint }[]>`
      SELECT status::text AS status, cost_uncertain, reconciled_at, cost_micro_usd, reserved_cost_micro_usd
        FROM public.ai_run WHERE id = ${input.runId}::uuid FOR UPDATE`;
    if (rows.length === 0) return { ok: false, reason: 'NOT_FOUND' } as const;
    const run = rows[0];
    if (run.status === 'RUNNING') return { ok: false, reason: 'STILL_RUNNING' } as const;
    if (run.reconciled_at !== null) return { ok: false, reason: 'ALREADY_RECONCILED' } as const;
    if (!needsReconcile({ status: run.status, costUncertain: run.cost_uncertain })) return { ok: false, reason: 'NOT_NEEDED' } as const;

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
        },
        requestId: input.requestId ?? null,
      },
    });
    return { ok: true } as const;
  });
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
  return db.aiRun.findMany({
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
      inputTokens: true,
      outputTokens: true,
      costMicroUsd: true,
      reservedCostMicroUsd: true,
      costUncertain: true,
      startedAt: true,
      finishedAt: true,
    },
  });
}
