import type { Prisma, PrismaClient } from '../../../generated/prisma/client';
import { BudgetRule, BudgetUsage, RunStatus, applicableBudgets, chargeableMicroUsd, countsAsRun, decideBudget, periodStart } from '../execution/budget';
import { sealProvenance } from '../execution/data-policy';
import { CONVERSATION_FULL, type BeginRunInput, type BeginRunResult, type CloseRunInput, type CloseRunOutcome, type RunStorePort, type RunningRunView, type SweepStorePort } from '../execution/ports';
import { AI_MAX_MESSAGES_PER_CONVERSATION, conversationHasRoom, decideRate, rateWindow } from '../execution/limits';
import type { ToolCallLog } from '../execution/tool';
import { MESSAGE_CONTENT_VERSION, normalizeServedModels, providerRequestIdForDb, sourceRefsToJson, toDbRole, toMessageContent, unionInOrder } from './store-mapping';

// Hiện thực bằng Prisma của RunStorePort và SweepStorePort (R1-5b-1; docs/SISCOM_AI_R1_DB_PLAN.md mục 3.6, 3.6a).
// Ngữ nghĩa bám đúng bản tham chiếu trong bộ nhớ (execution/testing/memory-ports.ts); bài kiểm trên PostgreSQL
// (test/ai-run-store.int-spec.ts) chạy cùng các kịch bản.
//
// Đồng thời:
//   - begin: khoá tư vấn theo giao dịch (pg_advisory_xact_lock) xếp hàng MỌI lần tạo lượt. Hạn mức toàn hệ thống áp cho mọi
//     lượt, nên hai lượt bất kỳ đều có thể tranh cùng một trần: phải xếp hàng toàn bộ thì phép "đọc mức đã dùng → kiểm → ghi
//     phần giữ chỗ" mới không bị hai giao dịch cùng vượt trần. Điều này CHỈ đúng ở READ COMMITTED: mỗi câu lệnh sau khi lấy
//     khoá lấy ảnh dữ liệu mới, thấy phần giữ chỗ của giao dịch trước đã commit. Ở REPEATABLE READ / SERIALIZABLE ảnh dữ liệu
//     được chụp ở câu lệnh ĐẦU TIÊN (chính câu lấy khoá, trước khi phải chờ) nên sẽ không thấy => có thể vượt trần
//     (PR286-R1-COST-01). Vì vậy mọi giao dịch ở đây đặt RÕ mức cô lập READ COMMITTED (không dựa vào cấu hình mặc định của DB
//     hay của vai trò), và begin còn tự kiểm lại mức cô lập thực tế ngay sau khi lấy khoá — sai thì dừng, không ghi gì.
//   - close / appendToolCall: khoá dòng ai_run (FOR UPDATE / FOR SHARE) rồi mới kiểm `RUNNING + đúng tiến trình`, nên bộ quét
//     (UPDATE … WHERE status = 'RUNNING') hoặc chờ, hoặc thắng trước — không bao giờ cả hai cùng ghi.
//   - close SUCCEEDED: ghi tin nhắn TRƯỚC, đổi trạng thái SAU, trong một giao dịch (trigger fn_ai_run_child_ins chỉ cho gắn
//     tin nhắn vào lượt đang RUNNING).

type Tx = Prisma.TransactionClient;
type Db = Pick<PrismaClient, '$transaction' | 'aiRun'>;

export const AI_RUN_BEGIN_LOCK_KEY = 'siscom.ai.run.begin';
export const AI_TX_ISOLATION = 'ReadCommitted' as const;

export interface RunStoreOptions {
  // Trần thời gian của mỗi giao dịch (ms).
  txTimeoutMs: number;
  // Thời gian tối đa chờ lấy kết nối để mở giao dịch (ms).
  txMaxWaitMs: number;
}
const DEFAULTS: RunStoreOptions = { txTimeoutMs: 10_000, txMaxWaitMs: 5_000 };

const BUSY: BeginRunResult = { ok: false, reason: 'CONVERSATION_BUSY', runId: null };
const FULL: BeginRunResult = { ok: false, reason: 'CONVERSATION_FULL', runId: null };

const isUniqueViolation = (e: unknown): boolean => typeof e === 'object' && e !== null && (e as { code?: unknown }).code === 'P2002';

interface UsageRow {
  status: RunStatus;
  employeeId: string;
  agentCode: string;
  startedAt: Date;
  costMicroUsd: bigint;
  reservedCostMicroUsd: bigint;
  reconciledCostMicroUsd: bigint | null;
  costUncertain: boolean;
}

// Mức đã dùng của một dòng hạn mức — cùng công thức với MemoryWorld.usage (chargeableMicroUsd, countsAsRun).
export function usageFor(rule: BudgetRule, rows: readonly UsageRow[], who: { employeeId: string }, at: Date): BudgetUsage {
  const from = periodStart(rule.period, at).getTime();
  const onlyEmployee = rule.scopeType === 'EMPLOYEE' ? rule.employeeId : rule.scopeType === 'EMPLOYEE_DEFAULT' ? who.employeeId : null;
  let cost = 0n;
  let runs = 0;
  for (const r of rows) {
    if (r.startedAt.getTime() < from) continue;
    if (rule.scopeType === 'AGENT' && r.agentCode !== rule.agentCode) continue;
    if (onlyEmployee !== null && r.employeeId !== onlyEmployee) continue;
    cost += chargeableMicroUsd(r);
    if (countsAsRun(r.status)) runs += 1;
  }
  return { costMicroUsd: cost, runs };
}

async function loadBudgetRules(tx: Tx): Promise<BudgetRule[]> {
  const rows = await tx.aiBudget.findMany({
    where: { isActive: true },
    select: { id: true, scopeType: true, period: true, maxCostMicroUsd: true, maxRuns: true, employeeId: true, agent: { select: { code: true } } },
  });
  return rows.map((r) => ({ id: r.id, scopeType: r.scopeType, agentCode: r.agent?.code ?? null, employeeId: r.employeeId, period: r.period, maxCostMicroUsd: r.maxCostMicroUsd, maxRuns: r.maxRuns }));
}

async function loadUsageRows(tx: Tx, since: Date): Promise<UsageRow[]> {
  const rows = await tx.aiRun.findMany({
    where: { startedAt: { gte: since } },
    select: { status: true, employeeId: true, startedAt: true, costMicroUsd: true, reservedCostMicroUsd: true, reconciledCostMicroUsd: true, costUncertain: true, agentVersion: { select: { agent: { select: { code: true } } } } },
  });
  return rows.map((r) => ({ status: r.status, employeeId: r.employeeId, agentCode: r.agentVersion.agent.code, startedAt: r.startedAt, costMicroUsd: r.costMicroUsd, reservedCostMicroUsd: r.reservedCostMicroUsd, reconciledCostMicroUsd: r.reconciledCostMicroUsd, costUncertain: r.costUncertain }));
}

async function nextMessageSeq(tx: Tx, conversationId: string): Promise<number> {
  const agg = await tx.aiMessage.aggregate({ where: { conversationId }, _max: { seq: true } });
  return (agg._max.seq ?? 0) + 1;
}

// Cộng lớp dữ liệu mới vào cuộc trò chuyện (chỉ thêm) và đẩy thời điểm tin cuối (không lùi) — đúng luật của fn_ai_conversation_guard.
async function touchConversation(tx: Tx, conversationId: string, classes: readonly string[], at: Date): Promise<void> {
  const conv = await tx.aiConversation.findUnique({ where: { id: conversationId }, select: { dataClasses: true, lastMessageAt: true } });
  if (!conv) throw new Error('AI_CONVERSATION_MISSING');
  await tx.aiConversation.update({
    where: { id: conversationId },
    data: { dataClasses: unionInOrder(conv.dataClasses, classes), lastMessageAt: at.getTime() > conv.lastMessageAt.getTime() ? at : conv.lastMessageAt },
  });
}

export class PrismaRunStore implements RunStorePort, SweepStorePort {
  private readonly opts: RunStoreOptions;

  constructor(private readonly db: Db, opts: Partial<RunStoreOptions> = {}) {
    this.opts = { ...DEFAULTS, ...opts };
  }

  private tx<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.$transaction(fn, { timeout: this.opts.txTimeoutMs, maxWait: this.opts.txMaxWaitMs, isolationLevel: AI_TX_ISOLATION });
  }

  async begin(input: BeginRunInput): Promise<BeginRunResult> {
    try {
      return await this.tx(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${AI_RUN_BEGIN_LOCK_KEY}, 0))`;
        // Đồng hồ CSDL lấy NGAY SAU khi giữ khoá (R1-5b-2 RATE-01, TEST-01): mọi phép đếm, hạn mức và giờ ghi vào lượt dùng
        // CÙNG giá trị này. clock_timestamp() (không phải now()) để thời gian chờ khoá được tính: now() là giờ bắt đầu giao dịch.
        const clock = await tx.$queryRaw<{ iso: string; at: Date }[]>`SELECT current_setting('transaction_isolation') AS iso, clock_timestamp() AS at`;
        if (clock[0]?.iso !== 'read committed') throw new Error(`AI_RUN_BEGIN_ISOLATION: can READ COMMITTED, dang la ${clock[0]?.iso ?? '?'}`);
        const dbNow = clock[0].at;
        if (!(dbNow instanceof Date) || Number.isNaN(dbNow.getTime())) throw new Error('AI_RUN_BEGIN_CLOCK');
        const busy = await tx.aiRun.findFirst({ where: { conversationId: input.conversationId, status: 'RUNNING' }, select: { id: true } });
        if (busy) return BUSY;

        // Q3: trần số lượt của nhân viên, TRƯỚC và độc lập với hạn mức chi phí. Bị chặn ở đây thì không ghi dòng nào.
        const win = rateWindow(dbNow);
        const counted = { employeeId: input.employeeId, status: { not: 'REFUSED_BUDGET' as const } };
        const minute = await tx.aiRun.count({ where: { ...counted, startedAt: { gt: win.minuteAfter } } });
        const day = await tx.aiRun.count({ where: { ...counted, startedAt: { gte: win.dayFrom } } });
        const rate = decideRate({ minute, day });
        if (rate !== 'OK') return { ok: false, reason: rate, runId: null };

        // L2: cuộc trò chuyện phải còn chỗ cho tin của người hỏi + mọi tin lượt này có thể ghi.
        const existing = await tx.aiMessage.count({ where: { conversationId: input.conversationId } });
        if (!conversationHasRoom(existing, input.maxProducedMessages)) return FULL;

        const who = { agentCode: input.agentCode, employeeId: input.employeeId };
        const rules = await loadBudgetRules(tx);
        const applicable = applicableBudgets(rules, who);
        // Chỉ đọc các lượt từ đầu kỳ sớm nhất trong các dòng áp dụng (tháng hoặc ngày, giờ Việt Nam).
        const since = applicable === null || applicable.length === 0 ? dbNow : new Date(Math.min(...applicable.map((r) => periodStart(r.period, dbNow).getTime())));
        const rows = applicable === null ? [] : await loadUsageRows(tx, since);
        const decision = decideBudget(rules, who, (rule) => usageFor(rule, rows, who, dbNow), input.reservedCostMicroUsd);

        const deadlineAt = new Date(dbNow.getTime() + input.timeoutMs);
        const base = {
          conversationId: input.conversationId,
          agentVersionId: input.agentVersionId,
          employeeId: input.employeeId,
          providerKey: input.providerKey,
          modelIdText: input.modelIdText,
          startedAt: dbNow,
          deadlineAt,
          heartbeatAt: dbNow,
          workerId: input.workerId,
          requestId: input.requestId,
        };
        if (!decision.ok) {
          // Lượt bị từ chối vẫn được ghi (nhật ký); không giữ chỗ, không tin nhắn.
          const refused = await tx.aiRun.create({
            data: { ...base, status: 'REFUSED_BUDGET', reservedCostMicroUsd: 0n, closedBy: 'WORKER', finishedAt: dbNow, errorCode: decision.reason },
            select: { id: true },
          });
          return { ok: false, reason: decision.reason, runId: refused.id };
        }

        const run = await tx.aiRun.create({ data: { ...base, status: 'RUNNING', reservedCostMicroUsd: input.reservedCostMicroUsd }, select: { id: true } });
        const prov = sealProvenance({ dataClasses: [...input.userMessageDataClasses], sourceRefs: [], isReusable: true });
        await tx.aiMessage.create({
          data: {
            conversationId: input.conversationId,
            seq: await nextMessageSeq(tx, input.conversationId),
            runId: run.id,
            role: toDbRole(input.userMessage.role),
            content: toMessageContent(input.userMessage) as unknown as Prisma.InputJsonObject,
            contentVersion: MESSAGE_CONTENT_VERSION,
            dataClasses: prov.dataClasses,
            sourceRefs: sourceRefsToJson(prov.sourceRefs),
            isReusable: prov.isReusable,
          },
        });
        await touchConversation(tx, input.conversationId, prov.dataClasses, dbNow);
        return { ok: true, runId: run.id, startedAt: dbNow, deadlineAt };
      });
    } catch (e) {
      // Chỉ mục duy nhất uq_ai_run_one_running_per_conversation là chốt chặn cuối (ví dụ một đường ghi khác không qua khoá):
      // còn lượt RUNNING thật thì báo bận; lỗi trùng khác thì ném tiếp.
      if (isUniqueViolation(e) && (await this.db.aiRun.findFirst({ where: { conversationId: input.conversationId, status: 'RUNNING' }, select: { id: true } }))) return BUSY;
      throw e;
    }
  }

  async heartbeat(runId: string, workerId: string, at: Date): Promise<boolean> {
    const res = await this.db.aiRun.updateMany({ where: { id: runId, status: 'RUNNING', workerId }, data: { heartbeatAt: at } });
    return res.count === 1;
  }

  async appendToolCall(runId: string, workerId: string, seq: number, log: ToolCallLog, occurredAt: Date): Promise<boolean> {
    return this.tx(async (tx) => {
      const held = await tx.$queryRaw<{ id: string }[]>`SELECT id::text AS id FROM public.ai_run WHERE id = ${runId}::uuid AND status = 'RUNNING' AND worker_id = ${workerId} FOR SHARE`;
      if (held.length === 0) return false;
      await tx.aiToolCall.create({
        data: {
          runId,
          seq,
          toolCode: log.toolCode,
          permissionCode: log.permissionCode,
          scope: log.scope,
          allowed: log.allowed,
          outcome: log.outcome,
          argsRedacted: log.argsRedacted as Prisma.InputJsonObject,
          dataClasses: [...log.dataClasses],
          sourceRefs: sourceRefsToJson(log.sourceRefs),
          isReusable: log.isReusable,
          rowCount: log.rowCount,
          durationMs: log.durationMs,
          occurredAt,
        },
      });
      return true;
    });
  }

  async close(runId: string, workerId: string, input: CloseRunInput): Promise<CloseRunOutcome> {
    return this.tx(async (tx) => {
      const held = await tx.$queryRaw<{ conversation_id: string }[]>`SELECT conversation_id::text AS conversation_id FROM public.ai_run WHERE id = ${runId}::uuid AND status = 'RUNNING' AND worker_id = ${workerId} FOR UPDATE`;
      if (held.length === 0) return false;
      const conversationId = held[0].conversation_id;

      // L2 kiểm LẠI lúc ghi câu trả lời (lớp chặn thứ hai; begin đã giữ chỗ). Vượt trần thì KHÔNG ghi tin nào: lượt kết thúc
      // FAILED / CONVERSATION_FULL và có nhật ký. Khoá dòng cuộc trò chuyện để hai lần đóng không cùng đếm một con số cũ.
      if (input.status === 'SUCCEEDED' && input.messages.length > 0) {
        await tx.$queryRaw`SELECT id FROM public.ai_conversation WHERE id = ${conversationId}::uuid FOR UPDATE`;
        const existing = await tx.aiMessage.count({ where: { conversationId } });
        if (existing + input.messages.length > AI_MAX_MESSAGES_PER_CONVERSATION) {
          const served = normalizeServedModels(input.servedModels, input.servedModelUnknown);
          await tx.aiRun.update({
            where: { id: runId },
            data: {
              status: 'FAILED',
              finishedAt: input.finishedAt,
              closedBy: 'WORKER',
              providerKey: input.providerKey,
              modelIdText: input.requestedModelIdText,
              servedModels: served.servedModels,
              servedModelUnknown: served.servedModelUnknown,
              costUncertain: input.costUncertain,
              attempts: input.attempts,
              attemptsExact: input.attemptsExact,
              inputTokens: input.inputTokens,
              outputTokens: input.outputTokens,
              costMicroUsd: input.costMicroUsd,
              toolRounds: input.toolRounds,
              dataClasses: [...input.dataClasses],
              providerRequestId: providerRequestIdForDb(input.providerRequestId),
              errorCode: CONVERSATION_FULL,
            },
          });
          await tx.auditLog.create({
            data: { actorType: 'SYSTEM', action: 'ai.run.conversation_full', entityType: 'ai_run', entityId: runId, summary: 'Cuoc tro chuyen het cho (L2): khong ghi cau tra loi', changes: { status: 'FAILED', errorCode: CONVERSATION_FULL, existing, adding: input.messages.length } },
          });
          return CONVERSATION_FULL;
        }
      }

      if (input.status === 'SUCCEEDED' && input.messages.length > 0) {
        let seq = await nextMessageSeq(tx, conversationId);
        const classes: string[] = [];
        for (const m of input.messages) {
          const prov = sealProvenance({ dataClasses: [...m.dataClasses], sourceRefs: [...m.sourceRefs], isReusable: m.isReusable });
          await tx.aiMessage.create({
            data: {
              conversationId,
              seq,
              runId,
              role: toDbRole(m.message.role),
              content: toMessageContent(m.message) as unknown as Prisma.InputJsonObject,
              contentVersion: MESSAGE_CONTENT_VERSION,
              dataClasses: prov.dataClasses,
              sourceRefs: sourceRefsToJson(prov.sourceRefs),
              isReusable: prov.isReusable,
            },
          });
          seq += 1;
          for (const c of prov.dataClasses) if (!classes.includes(c)) classes.push(c);
        }
        await touchConversation(tx, conversationId, classes, input.finishedAt);
      }

      const served = normalizeServedModels(input.servedModels, input.servedModelUnknown);
      await tx.aiRun.update({
        where: { id: runId },
        data: {
          status: input.status,
          finishedAt: input.finishedAt,
          closedBy: 'WORKER',
          providerKey: input.providerKey,
          modelIdText: input.requestedModelIdText,
          servedModels: served.servedModels,
          servedModelUnknown: served.servedModelUnknown,
          costUncertain: input.costUncertain,
          attempts: input.attempts,
          attemptsExact: input.attemptsExact,
          inputTokens: input.inputTokens,
          outputTokens: input.outputTokens,
          costMicroUsd: input.costMicroUsd,
          toolRounds: input.toolRounds,
          dataClasses: [...input.dataClasses],
          providerRequestId: providerRequestIdForDb(input.providerRequestId),
          errorCode: input.errorCode,
        },
      });
      return true;
    });
  }

  async listRunning(): Promise<RunningRunView[]> {
    return this.db.aiRun.findMany({ where: { status: 'RUNNING' }, select: { id: true, deadlineAt: true, heartbeatAt: true }, orderBy: { startedAt: 'asc' } });
  }

  async closeBySweeper(runId: string, status: 'TIMED_OUT' | 'ABANDONED', errorCode: string, at: Date, staleBefore: Date): Promise<boolean> {
    return this.tx(async (tx) => {
      // finished_at không được sớm hơn started_at (ck_air_finished): đồng hồ của bộ quét có thể lệch so với tiến trình đã tạo
      // lượt, nên lấy giá trị muộn hơn — một lượt lệch giờ không được làm hỏng cả vòng quét.
      // Điều kiện treo được kiểm LẠI ngay trong câu cập nhật (PR286-R1-STATE-01): nhịp báo mới đến sau khi bộ quét đọc danh sách
      // thì lượt không còn "mất nhịp" và bộ quét thua; hạn chót chưa qua thì không được đóng TIMED_OUT.
      const n = await tx.$executeRaw`
        UPDATE public.ai_run SET status = ${status}::public.ai_run_status, finished_at = GREATEST(${at}::timestamptz, started_at), closed_by = 'SWEEPER', error_code = ${errorCode}
         WHERE id = ${runId}::uuid AND status = 'RUNNING'
           AND CASE WHEN ${status} = 'TIMED_OUT' THEN deadline_at < ${at}::timestamptz ELSE heartbeat_at < ${staleBefore}::timestamptz END`;
      if (n !== 1) return false;
      await tx.auditLog.create({
        data: { actorType: 'SYSTEM', action: 'ai.run.sweep', entityType: 'ai_run', entityId: runId, summary: `Bo quet dong luot AI: ${status}`, changes: { status, errorCode } },
      });
      return true;
    });
  }
}
