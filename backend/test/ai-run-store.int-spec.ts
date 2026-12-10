import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client';
import { pgPoolConfig } from '../src/prisma/pg-config';
import type { PrismaService } from '../src/prisma/prisma.service';
import type { BeginRunInput, CloseRunInput } from '../src/modules/ai/execution/ports';
import type { ToolCallLog } from '../src/modules/ai/execution/tool';
import { DEFAULT_SWEEP_CONFIG, sweepOnce } from '../src/modules/ai/execution/sweeper';
import { PrismaAgentConfigStore, PrismaConversationStore } from '../src/modules/ai/store/config-store';
import { AI_RUN_BEGIN_LOCK_KEY, PrismaRunStore } from '../src/modules/ai/store/run-store';
import { periodStart } from '../src/modules/ai/execution/budget';
import { listRunsToReconcile, reconcileRun } from '../src/modules/ai/store/reconcile';
import { assertTestConnection, createTestPrisma, testDatabase } from './helpers/test-db';
import { ensureFixtures, Fixtures, makeEmployee, uniq } from './helpers/fixtures';

// AI R1-5b-1: lớp lưu trữ PostgreSQL của lõi Agent. Chạy bằng siscom_app (TEST_DATABASE_URL) — đúng quyền của tiến trình
// backend thật: chứng minh quyền APP_GRANTS_V5 mục 2f là ĐỦ cho mọi thao tác của lớp lưu trữ, và trigger/CHECK của R1-2 +
// 20261210000000_ai_run_served_model vẫn chặn ghi sai ngay cả với chính tiến trình đó.
// Dữ liệu thử: nhân viên giả (is_demo), model 'fake', không gọi nhà cung cấp nào. Bảng ai_* không xoá được: mỗi lần chạy dùng
// nhân viên / cuộc trò chuyện mới; hạn mức của từng kịch bản đặt theo nhân viên (EMPLOYEE) để không đụng nhau.

const ROUNDS = Number(process.env.AI_STORE_ROUNDS ?? process.env.CONCURRENCY_ROUNDS ?? 5);
const RESERVE = 50_000n;

let prisma: PrismaService;
let prisma2: PrismaService; // tiến trình backend thứ hai (pool riêng)
// PR286-R1-COST-01: hai "tiến trình" mà MỌI phiên mặc định REPEATABLE READ (như khi DB hoặc vai trò bị đặt
// default_transaction_isolation khác) — lớp lưu trữ phải tự đặt READ COMMITTED, không dựa vào mặc định.
let rrA: PrismaClient;
let rrB: PrismaClient;
let fx: Fixtures;
let store: PrismaRunStore;
let store2: PrismaRunStore;
let salesAgentId: string;
let versionId: string;
let modelId: string;
let globalBudgetId: string;

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const assistant = (text: string) => ({ role: 'assistant' as const, parts: [{ type: 'text' as const, text }] });

async function newEmployee(): Promise<string> {
  return (await makeEmployee({ fullName: `TEST AI ${uniq()}`, departmentId: fx.d1 })).id;
}
async function newConversation(employeeId: string): Promise<string> {
  return (await prisma.aiConversation.create({ data: { agentId: salesAgentId, employeeId }, select: { id: true } })).id;
}
async function employeeBudget(employeeId: string, o: { maxRuns?: number; maxCostMicroUsd?: bigint }): Promise<void> {
  await prisma.aiBudget.create({ data: { scopeType: 'EMPLOYEE', employeeId, period: 'MONTH', maxRuns: o.maxRuns ?? null, maxCostMicroUsd: o.maxCostMicroUsd ?? null } });
}
function beginInput(conversationId: string, employeeId: string, o: Partial<BeginRunInput> = {}): BeginRunInput {
  return {
    conversationId,
    agentCode: 'sales',
    agentVersionId: versionId,
    employeeId,
    providerKey: 'fake',
    modelIdText: 'fake-model-a',
    reservedCostMicroUsd: RESERVE,
    timeoutMs: 120_000,
    maxProducedMessages: 1,
    workerId: 'w-int-1',
    requestId: null,
    userMessage: { role: 'user', parts: [{ type: 'text', text: 'Câu hỏi thử' }] },
    userMessageDataClasses: [],
    ...o,
  };
}
function closeInput(o: Partial<CloseRunInput> = {}): CloseRunInput {
  return {
    status: 'SUCCEEDED',
    finishedAt: new Date(),
    providerKey: 'fake',
    requestedModelIdText: 'fake-model-a',
    servedModels: ['fake-model-a'],
    servedModelUnknown: false,
    costUncertain: false,
    attempts: 1,
    attemptsExact: true,
    inputTokens: 100,
    outputTokens: 20,
    costMicroUsd: 400n,
    toolRounds: 0,
    dataClasses: [],
    providerRequestId: 'req-fake-1',
    errorCode: null,
    messages: [{ message: assistant('Trả lời thử'), dataClasses: [], sourceRefs: [], isReusable: true }],
    ...o,
  };
}
const toolLog = (o: Partial<ToolCallLog> = {}): ToolCallLog => ({
  toolCode: 'crm.customer.search',
  permissionCode: 'customer.read',
  scope: 'OWN',
  allowed: true,
  outcome: 'OK',
  argsRedacted: { q: '[an]' },
  dataClasses: [],
  sourceRefs: [],
  isReusable: true,
  rowCount: 0,
  durationMs: 3,
  ...o,
});
async function begun(employeeId: string, s: PrismaRunStore = store, o: Partial<BeginRunInput> = {}): Promise<{ conv: string; runId: string }> {
  const conv = await newConversation(employeeId);
  const r = await s.begin(beginInput(conv, employeeId, o));
  if (!r.ok) throw new Error('begin không thành công: ' + r.reason);
  return { conv, runId: r.runId };
}
const runRow = (id: string) => prisma.aiRun.findUniqueOrThrow({ where: { id } });

beforeAll(async () => {
  const c = createTestPrisma();
  prisma = c.prisma;
  await assertTestConnection(prisma, c.name);
  prisma2 = createTestPrisma().prisma;
  const rrClient = (): PrismaClient => {
    const cfg = pgPoolConfig(testDatabase().url, 'TEST_DATABASE_URL');
    return new PrismaClient({ adapter: new PrismaPg({ ...cfg, options: cfg.options + ' -c default_transaction_isolation=repeatable\\ read' }) });
  };
  rrA = rrClient();
  rrB = rrClient();
  fx = await ensureFixtures(prisma);
  store = new PrismaRunStore(prisma);
  store2 = new PrismaRunStore(prisma2);

  salesAgentId = (await prisma.aiAgent.findUniqueOrThrow({ where: { code: 'sales' }, select: { id: true } })).id;
  modelId = (await prisma.aiModel.create({ data: { providerKey: 'fake', modelId: `fake-int-${uniq()}`, displayName: 'Model giả (bài kiểm)', inputPriceMicroUsdPerMtok: 2_000_000n, outputPriceMicroUsdPerMtok: 10_000_000n, supportsTools: true }, select: { id: true } })).id;
  const last = await prisma.aiAgentVersion.aggregate({ where: { agentId: salesAgentId }, _max: { versionNo: true } });
  versionId = (
    await prisma.aiAgentVersion.create({
      data: { agentId: salesAgentId, versionNo: (last._max.versionNo ?? 0) + 1, modelId, systemPrompt: 'Trợ lý thử nghiệm.', maxToolRounds: 3, maxOutputTokens: 500, timeoutSeconds: 30, createdById: fx.empA },
      select: { id: true },
    })
  ).id;
  // Trần toàn hệ thống rất lớn (chỉ để có dòng GLOBAL — R1-QĐ-05); trần thật của từng kịch bản đặt theo nhân viên.
  await prisma.aiBudget.updateMany({ where: { scopeType: 'GLOBAL', isActive: true }, data: { isActive: false } });
  globalBudgetId = (await prisma.aiBudget.create({ data: { scopeType: 'GLOBAL', period: 'MONTH', maxCostMicroUsd: 1_000_000_000_000_000n }, select: { id: true } })).id;
}, 60000);
afterAll(async () => {
  await prisma.$disconnect();
  await prisma2.$disconnect();
  await rrA.$disconnect();
  await rrB.$disconnect();
});

describe('AI R1-5b-1 — tạo lượt (begin)', () => {
  it('tạo lượt RUNNING + tin nhắn người dùng trong cùng giao dịch; cộng lớp dữ liệu vào cuộc trò chuyện', async () => {
    const emp = await newEmployee();
    const conv = await newConversation(emp);
    const r = await store.begin(beginInput(conv, emp, { userMessageDataClasses: ['SELLING_PRICE'] }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const run = await runRow(r.runId);
    expect(run).toMatchObject({ status: 'RUNNING', reservedCostMicroUsd: RESERVE, servedModels: [], servedModelUnknown: false, attempts: 0, closedBy: null, finishedAt: null });
    const msgs = await prisma.aiMessage.findMany({ where: { conversationId: conv }, orderBy: { seq: 'asc' } });
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toMatchObject({ seq: 1, runId: r.runId, role: 'USER', contentVersion: 1, dataClasses: ['SELLING_PRICE'], isReusable: true });
    expect((await prisma.aiConversation.findUniqueOrThrow({ where: { id: conv } })).dataClasses).toEqual(['SELLING_PRICE']);
  });

  it('T6 cuộc trò chuyện đang có lượt RUNNING: báo bận, không tạo lượt hay tin nhắn nào', async () => {
    const emp = await newEmployee();
    const { conv } = await begun(emp);
    expect(await store.begin(beginInput(conv, emp))).toEqual({ ok: false, reason: 'CONVERSATION_BUSY', runId: null });
    expect(await prisma.aiRun.count({ where: { conversationId: conv } })).toBe(1);
    expect(await prisma.aiMessage.count({ where: { conversationId: conv } })).toBe(1);
  });

  it('hết hạn mức: ghi lượt REFUSED_BUDGET (WORKER, không giữ chỗ, không tin nhắn); lượt bị từ chối không tính vào số lượt', async () => {
    const emp = await newEmployee();
    await employeeBudget(emp, { maxRuns: 1 });
    await begun(emp);
    const conv = await newConversation(emp);
    const r = await store.begin(beginInput(conv, emp));
    expect(r).toMatchObject({ ok: false, reason: 'BUDGET_EXCEEDED' });
    if (r.ok || r.runId === null) throw new Error('mong đợi lượt REFUSED_BUDGET');
    expect(await runRow(r.runId)).toMatchObject({ status: 'REFUSED_BUDGET', closedBy: 'WORKER', reservedCostMicroUsd: 0n, errorCode: 'BUDGET_EXCEEDED' });
    expect(await prisma.aiMessage.count({ where: { conversationId: conv } })).toBe(0);
    // Lượt bị từ chối không chiếm hạn mức: vẫn đúng 1 lượt tính, lượt thứ hai vẫn bị từ chối vì lượt RUNNING đầu.
    expect((await store.begin(beginInput(conv, emp))).ok).toBe(false);
  });

  it('không có dòng hạn mức toàn hệ thống: từ chối NO_GLOBAL_BUDGET', async () => {
    const emp = await newEmployee();
    const conv = await newConversation(emp);
    await prisma.aiBudget.update({ where: { id: globalBudgetId }, data: { isActive: false } });
    try {
      const r = await store.begin(beginInput(conv, emp));
      expect(r).toMatchObject({ ok: false, reason: 'NO_GLOBAL_BUDGET' });
    } finally {
      await prisma.aiBudget.update({ where: { id: globalBudgetId }, data: { isActive: true } });
    }
  });

  it(`ĐỒNG THỜI (${ROUNDS} vòng, 2 tiến trình): nhiều lượt cùng tranh một trần chi phí — tổng phần giữ chỗ KHÔNG BAO GIỜ vượt trần`, async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const emp = await newEmployee();
      await employeeBudget(emp, { maxCostMicroUsd: RESERVE * 3n });
      const convs = await Promise.all(Array.from({ length: 10 }, () => newConversation(emp)));
      const rs = await Promise.all(convs.map((c, k) => (k % 2 ? store2 : store).begin(beginInput(c, emp))));
      expect(rs.filter((r) => r.ok)).toHaveLength(3);
      for (const r of rs.filter((x) => !x.ok)) expect(r).toMatchObject({ reason: 'BUDGET_EXCEEDED' });
      const running = await prisma.aiRun.findMany({ where: { employeeId: emp, status: 'RUNNING' }, select: { reservedCostMicroUsd: true } });
      expect(running.reduce((a, r) => a + r.reservedCostMicroUsd, 0n)).toBeLessThanOrEqual(RESERVE * 3n);
      expect(await prisma.aiRun.count({ where: { employeeId: emp, status: 'REFUSED_BUDGET' } })).toBe(7);
    }
  }, 120000);

  it(`PR286-R1-COST-01 ĐỒNG THỜI (${ROUNDS} vòng): phiên mặc định REPEATABLE READ — vẫn không vượt trần (giao dịch tự đặt READ COMMITTED)`, async () => {
    const shown = await rrA.$queryRaw<{ d: string }[]>`SELECT current_setting('default_transaction_isolation') AS d`;
    expect(shown[0].d).toBe('repeatable read');
    const sA = new PrismaRunStore(rrA);
    const sB = new PrismaRunStore(rrB);
    for (let i = 0; i < ROUNDS; i++) {
      const emp = await newEmployee();
      await employeeBudget(emp, { maxCostMicroUsd: RESERVE * 3n });
      const convs = await Promise.all(Array.from({ length: 10 }, () => newConversation(emp)));
      const rs = await Promise.all(convs.map((c, k) => (k % 2 ? sB : sA).begin(beginInput(c, emp))));
      expect(rs.filter((r) => r.ok)).toHaveLength(3);
      const running = await prisma.aiRun.findMany({ where: { employeeId: emp, status: 'RUNNING' }, select: { reservedCostMicroUsd: true } });
      expect(running.reduce((a, r) => a + r.reservedCostMicroUsd, 0n)).toBeLessThanOrEqual(RESERVE * 3n);
    }
  }, 120000);

  it(`ĐỒNG THỜI (${ROUNDS} vòng): nhiều lượt cùng một cuộc trò chuyện — đúng một lượt RUNNING, còn lại báo bận`, async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const emp = await newEmployee();
      const conv = await newConversation(emp);
      const rs = await Promise.all(Array.from({ length: 8 }, (_v, k) => (k % 2 ? store2 : store).begin(beginInput(conv, emp))));
      expect(rs.filter((r) => r.ok)).toHaveLength(1);
      for (const r of rs.filter((x) => !x.ok)) expect(r).toEqual({ ok: false, reason: 'CONVERSATION_BUSY', runId: null });
      expect(await prisma.aiRun.count({ where: { conversationId: conv } })).toBe(1);
      expect(await prisma.aiMessage.count({ where: { conversationId: conv } })).toBe(1);
    }
  }, 120000);
});

describe('AI R1-5b-1 — đóng lượt, nhịp báo, nhật ký công cụ', () => {
  it('đóng SUCCEEDED: tin nhắn trả lời ghi cùng giao dịch, đọc lại y nguyên; model thực tế, số lần gửi, chi phí chưa chắc được lưu', async () => {
    const emp = await newEmployee();
    const { conv, runId } = await begun(emp);
    const customer = { type: 'customer' as const, id: '6c000000-0000-4000-8000-000000000031' };
    const input = closeInput({
      servedModels: ['fake-model-a', 'fake-model-b'],
      servedModelUnknown: true,
      costUncertain: true,
      attempts: 3,
      dataClasses: ['CUSTOMER_DATA'],
      messages: [
        { message: { role: 'assistant', parts: [{ type: 'tool_call', id: 'tc_1', name: 'crm_customer_search', input: { q: 'A' } }] }, dataClasses: [], sourceRefs: [], isReusable: true },
        { message: { role: 'tool', parts: [{ type: 'tool_result', toolCallId: 'tc_1', output: 'Khách giả A' }] }, dataClasses: ['CUSTOMER_DATA'], sourceRefs: [customer], isReusable: true },
        // CUSTOMER_DATA không có đối tượng nguồn: lớp lưu trữ niêm phong lại => không tái dùng (khớp ck_aimsg_provenance)
        { message: assistant('Khách A có 1 cơ hội.'), dataClasses: ['CUSTOMER_DATA'], sourceRefs: [], isReusable: true },
      ],
    });
    expect(await store.close(runId, 'w-int-1', input)).toBe(true);
    expect(await runRow(runId)).toMatchObject({ status: 'SUCCEEDED', closedBy: 'WORKER', servedModels: ['fake-model-a', 'fake-model-b'], servedModelUnknown: true, costUncertain: true, attempts: 3, costMicroUsd: 400n, dataClasses: ['CUSTOMER_DATA'], providerRequestId: 'req-fake-1' });

    const listed = await new PrismaConversationStore(prisma).listRecentMessages(conv, 40);
    expect(listed.map((m) => m.seq)).toEqual([1, 2, 3, 4]);
    expect(listed.slice(1).map((m) => m.message)).toEqual(input.messages.map((m) => m.message));
    expect(listed[2]).toMatchObject({ dataClasses: ['CUSTOMER_DATA'], sourceRefs: [customer], isReusable: true });
    expect(listed[3]).toMatchObject({ dataClasses: ['CUSTOMER_DATA'], sourceRefs: [], isReusable: false });
    expect((await prisma.aiConversation.findUniqueOrThrow({ where: { id: conv } })).dataClasses).toEqual(['CUSTOMER_DATA']);
  });

  it('model thực tế sai dạng / quá dài: bỏ giá trị đó và đánh dấu "chưa biết" — không bao giờ điền model đã yêu cầu thay vào', async () => {
    const emp = await newEmployee();
    const { runId } = await begun(emp);
    expect(await store.close(runId, 'w-int-1', closeInput({ servedModels: ['fake-model-a', ' fake-model-b', 'x'.repeat(121), 'fake-model-a'], servedModelUnknown: false }))).toBe(true);
    expect(await runRow(runId)).toMatchObject({ servedModels: ['fake-model-a'], servedModelUnknown: true, modelIdText: 'fake-model-a' });
  });

  it('đóng có điều kiện: sai tiến trình => false; đóng lần hai => false, không ghi tin nhắn; nhịp báo sau khi đóng => false', async () => {
    const emp = await newEmployee();
    const { conv, runId } = await begun(emp);
    expect(await store.heartbeat(runId, 'w-int-1', new Date())).toBe(true);
    expect(await store.close(runId, 'w-khac', closeInput())).toBe(false);
    expect(await store.close(runId, 'w-int-1', closeInput({ status: 'FAILED', errorCode: 'PROVIDER_TIMEOUT', messages: [] }))).toBe(true);
    expect(await store.close(runId, 'w-int-1', closeInput())).toBe(false);
    expect(await store.heartbeat(runId, 'w-int-1', new Date())).toBe(false);
    expect(await prisma.aiMessage.count({ where: { conversationId: conv } })).toBe(1);
    expect(await runRow(runId)).toMatchObject({ status: 'FAILED', errorCode: 'PROVIDER_TIMEOUT' });
  });

  it('tiến trình backend không sửa được lịch sử: cập nhật lượt đã đóng bằng chính quyền siscom_app => AI_RUN_CLOSED', async () => {
    const emp = await newEmployee();
    const { runId } = await begun(emp);
    expect(await store.close(runId, 'w-int-1', closeInput())).toBe(true);
    await expect(prisma.aiRun.update({ where: { id: runId }, data: { servedModels: ['fake-model-z'] } })).rejects.toThrow(/AI_RUN_CLOSED/);
    await expect(prisma.aiRun.update({ where: { id: runId }, data: { attempts: 0 } })).rejects.toThrow(/AI_RUN_CLOSED/);
  });

  it('nhật ký công cụ: ghi khi lượt đang chạy (kèm outcome); lượt đã đóng => false, không ghi dòng nào', async () => {
    const emp = await newEmployee();
    const { runId } = await begun(emp);
    expect(await store.appendToolCall(runId, 'w-int-1', 1, toolLog(), new Date())).toBe(true);
    expect(await store.appendToolCall(runId, 'w-int-1', 2, toolLog({ allowed: false, outcome: 'DENIED', scope: null }), new Date())).toBe(true);
    expect(await store.appendToolCall(runId, 'w-khac', 3, toolLog(), new Date())).toBe(false);
    expect(await store.close(runId, 'w-int-1', closeInput())).toBe(true);
    expect(await store.appendToolCall(runId, 'w-int-1', 3, toolLog(), new Date())).toBe(false);
    const rows = await prisma.aiToolCall.findMany({ where: { runId }, orderBy: { seq: 'asc' } });
    expect(rows.map((r) => [r.seq, r.allowed, r.outcome])).toEqual([
      [1, true, 'OK'],
      [2, false, 'DENIED'],
    ]);
  });

  it(`T3 ĐỒNG THỜI (${ROUNDS * 2} vòng): tiến trình đóng lượt đua với bộ quét — đúng một bên thắng; bộ quét thắng thì không có tin nhắn muộn và có audit_log`, async () => {
    let workerWins = 0;
    let sweeperWins = 0;
    for (let i = 0; i < ROUNDS * 2; i++) {
      const emp = await newEmployee();
      // R1-5b-2: giờ bắt đầu do CSDL đặt; lượt "đã quá hạn" = thời hạn 1 ms rồi chờ qua hạn.
      const { conv, runId } = await begun(emp, store, { timeoutMs: 1 });
      await pause(5);
      const [w, s] = await Promise.all([store.close(runId, 'w-int-1', closeInput()), store2.closeBySweeper(runId, 'TIMED_OUT', 'SWEEP_DEADLINE', new Date(), new Date(0))]);
      expect(w !== s).toBe(true);
      const run = await runRow(runId);
      const audits = await prisma.auditLog.count({ where: { entityType: 'ai_run', entityId: runId, action: 'ai.run.sweep' } });
      if (w) {
        workerWins += 1;
        expect(run).toMatchObject({ status: 'SUCCEEDED', closedBy: 'WORKER' });
        expect(await prisma.aiMessage.count({ where: { conversationId: conv } })).toBe(2);
        expect(audits).toBe(0);
      } else {
        sweeperWins += 1;
        expect(run).toMatchObject({ status: 'TIMED_OUT', closedBy: 'SWEEPER', errorCode: 'SWEEP_DEADLINE', servedModels: [] });
        expect(await prisma.aiMessage.count({ where: { conversationId: conv } })).toBe(1);
        expect(audits).toBe(1);
      }
    }
    expect(workerWins + sweeperWins).toBe(ROUNDS * 2);
  }, 120000);

  it(`ĐỒNG THỜI (${ROUNDS * 2} vòng): ghi nhật ký công cụ đua với bộ quét — hoặc ghi được trước khi đóng, hoặc không ghi gì`, async () => {
    for (let i = 0; i < ROUNDS * 2; i++) {
      const emp = await newEmployee();
      const { runId } = await begun(emp);
      const [a, s] = await Promise.all([store.appendToolCall(runId, 'w-int-1', 1, toolLog(), new Date()), store2.closeBySweeper(runId, 'ABANDONED', 'SWEEP_NO_HEARTBEAT', new Date(), new Date(Date.now() + 60_000))]);
      expect(s).toBe(true);
      expect(await prisma.aiToolCall.count({ where: { runId } })).toBe(a ? 1 : 0);
    }
  }, 120000);

  it('bộ quét (sweepOnce) trên CSDL thật: lượt quá hạn chót => TIMED_OUT, nhật ký SYSTEM; lượt còn sống không bị đụng', async () => {
    const emp = await newEmployee();
    const dead = await begun(emp, store, { timeoutMs: 1 });
    await pause(5);
    const alive = await begun(emp);
    const report = await sweepOnce(store, new Date());
    expect(report.timedOut).toContain(dead.runId);
    expect(report.timedOut).not.toContain(alive.runId);
    expect(report.abandoned).not.toContain(alive.runId);
    expect((await runRow(alive.runId)).status).toBe('RUNNING');
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { entityType: 'ai_run', entityId: dead.runId, action: 'ai.run.sweep' } });
    expect(audit).toMatchObject({ actorType: 'SYSTEM', actorId: null });
  });

  it('đồng hồ bộ quét chậm hơn tiến trình tạo lượt: vẫn đóng được, finished_at không sớm hơn started_at', async () => {
    const emp = await newEmployee();
    const { runId } = await begun(emp);
    const started = (await runRow(runId)).startedAt;
    expect(await store.closeBySweeper(runId, 'ABANDONED', 'SWEEP_NO_HEARTBEAT', new Date(started.getTime() - 5_000), new Date(Date.now() + 60_000))).toBe(true);
    const run = await runRow(runId);
    expect(run).toMatchObject({ status: 'ABANDONED', closedBy: 'SWEEPER' });
    expect(run.finishedAt?.getTime()).toBe(started.getTime());
  });

  it('PR286-R1-STATE-01: nhịp báo mới đến SAU khi bộ quét đọc danh sách => bộ quét thua, không audit_log; hạn chót chưa qua => không đóng TIMED_OUT', async () => {
    const emp = await newEmployee();
    // Hạn chót 20 phút; bộ quét chạy với đồng hồ đi trước 10 phút => thấy mất nhịp nhưng chưa quá hạn.
    const { runId } = await begun(emp, store, { timeoutMs: 20 * 60_000 });
    const now = new Date(Date.now() + 10 * 60_000);
    const listed = (await store2.listRunning()).filter((r) => r.id === runId);
    expect(listed).toHaveLength(1);
    // Bộ quét đã đọc thấy mất nhịp; tiến trình báo nhịp ngay sau đó (cùng đồng hồ với bộ quét).
    expect(await store.heartbeat(runId, 'w-int-1', now)).toBe(true);
    const report = await sweepOnce({ listRunning: async () => listed, closeBySweeper: (...a) => store2.closeBySweeper(...a) }, now);
    expect(report).toMatchObject({ abandoned: [], timedOut: [], lostRace: [runId] });
    expect(await store2.closeBySweeper(runId, 'TIMED_OUT', 'SWEEP_DEADLINE', now, new Date(now.getTime() - DEFAULT_SWEEP_CONFIG.heartbeatStaleMs))).toBe(false);
    expect((await runRow(runId)).status).toBe('RUNNING');
    expect(await prisma.auditLog.count({ where: { entityType: 'ai_run', entityId: runId, action: 'ai.run.sweep' } })).toBe(0);
  });
});

describe('AI R1-5b-1 — chi phí chưa chắc và đối soát', () => {
  it('lượt đóng với chi phí chưa chắc vẫn giữ phần giữ chỗ trong hạn mức; đối soát xong mới nhả', async () => {
    const emp = await newEmployee();
    await employeeBudget(emp, { maxCostMicroUsd: RESERVE + 1_000n });
    const { runId } = await begun(emp);
    expect(await store.close(runId, 'w-int-1', closeInput({ costUncertain: true, costMicroUsd: 400n }))).toBe(true);

    const conv2 = await newConversation(emp);
    expect(await store.begin(beginInput(conv2, emp))).toMatchObject({ ok: false, reason: 'BUDGET_EXCEEDED' });

    expect(await reconcileRun(prisma, { runId, actorEmployeeId: fx.empA, inputTokens: 100, outputTokens: 20, costMicroUsd: 400n, note: 'Đối soát thử theo trang nhà cung cấp', at: new Date(), providerRequestId: 'req-fake-1', providerRequestCount: 1 })).toEqual({ ok: true });
    const conv3 = await newConversation(emp);
    expect((await store.begin(beginInput(conv3, emp))).ok).toBe(true);
  });

  it('reconcileRun: từ chối lượt đang chạy, lượt có chi phí chắc chắn, dữ liệu sai; ghi một lần + audit_log; lần hai bị từ chối', async () => {
    const emp = await newEmployee();
    const running = await begun(emp);
    const sure = await begun(emp);
    const unsure = await begun(emp);
    expect(await store.close(sure.runId, 'w-int-1', closeInput())).toBe(true);
    expect(await store.close(unsure.runId, 'w-int-1', closeInput({ costUncertain: true }))).toBe(true);
    const ok = { actorEmployeeId: fx.empA, inputTokens: 120, outputTokens: 30, costMicroUsd: 540n, note: 'Đối soát thử', at: new Date(), requestId: `req-${uniq()}`, providerRequestId: 'req-fake-1', providerRequestCount: 1 };

    expect(await reconcileRun(prisma, { ...ok, runId: running.runId })).toEqual({ ok: false, reason: 'STILL_RUNNING' });
    expect(await reconcileRun(prisma, { ...ok, runId: sure.runId })).toEqual({ ok: false, reason: 'NOT_NEEDED' });
    expect(await reconcileRun(prisma, { ...ok, runId: '6c000000-0000-4000-8000-0000000000ff' })).toEqual({ ok: false, reason: 'NOT_FOUND' });
    expect(await reconcileRun(prisma, { ...ok, runId: unsure.runId, note: '   ' })).toEqual({ ok: false, reason: 'INVALID_INPUT' });
    expect(await reconcileRun(prisma, { ...ok, runId: unsure.runId, inputTokens: -1 })).toEqual({ ok: false, reason: 'INVALID_INPUT' });
    expect(await reconcileRun(prisma, { ...ok, runId: unsure.runId, costMicroUsd: -1n })).toEqual({ ok: false, reason: 'INVALID_INPUT' });

    const pending = await listRunsToReconcile(prisma, { limit: 200 });
    expect(pending.map((r) => r.id)).toContain(unsure.runId);
    expect(pending.map((r) => r.id)).not.toContain(sure.runId);

    expect(await reconcileRun(prisma, { ...ok, runId: unsure.runId })).toEqual({ ok: true });
    expect(await runRow(unsure.runId)).toMatchObject({ reconciledInputTokens: 120, reconciledOutputTokens: 30, reconciledCostMicroUsd: 540n, reconcileNote: 'Đối soát thử', costMicroUsd: 400n, costUncertain: true });
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { requestId: ok.requestId } });
    expect(audit).toMatchObject({ actorType: 'USER', actorId: fx.empA, action: 'ai.run.reconcile', entityType: 'ai_run', entityId: unsure.runId });
    expect(await reconcileRun(prisma, { ...ok, runId: unsure.runId })).toEqual({ ok: false, reason: 'ALREADY_RECONCILED' });
    expect((await listRunsToReconcile(prisma, { limit: 200 })).map((r) => r.id)).not.toContain(unsure.runId);
  });

  it('PR286-R1-COST-02: thiếu bằng chứng => INSUFFICIENT_EVIDENCE, không ghi gì, phần giữ chỗ vẫn bị tính', async () => {
    const emp = await newEmployee();
    const ev = { actorEmployeeId: fx.empA, inputTokens: 1, outputTokens: 1, costMicroUsd: 1n, note: 'Đối soát thử', at: new Date(), providerRequestId: 'req-fake-1', providerRequestCount: 1 };
    const closedWith = async (o: Partial<CloseRunInput>): Promise<string> => {
      const { runId } = await begun(emp);
      expect(await store.close(runId, 'w-int-1', closeInput({ costUncertain: true, ...o }))).toBe(true);
      return runId;
    };
    const many = await closedWith({ attempts: 3 });
    const unsure = await closedWith({ attemptsExact: false });
    const noReq = await closedWith({ providerRequestId: null });
    const sure = await closedWith({});
    const swept = (await begun(emp)).runId;
    expect(await store.closeBySweeper(swept, 'ABANDONED', 'SWEEP_NO_HEARTBEAT', new Date(), new Date(Date.now() + 60_000))).toBe(true);
    for (const runId of [many, unsure, noReq, swept]) expect(await reconcileRun(prisma, { ...ev, runId })).toEqual({ ok: false, reason: 'INSUFFICIENT_EVIDENCE' });
    expect(await reconcileRun(prisma, { ...ev, runId: sure, providerRequestId: 'req-khac' })).toEqual({ ok: false, reason: 'INSUFFICIENT_EVIDENCE' });
    expect(await reconcileRun(prisma, { ...ev, runId: sure, providerRequestCount: 2 })).toEqual({ ok: false, reason: 'INSUFFICIENT_EVIDENCE' });
    for (const runId of [many, unsure, noReq, swept, sure]) expect((await runRow(runId)).reconciledAt).toBeNull();
    expect(await runRow(swept)).toMatchObject({ attempts: 0, attemptsExact: false });
    const pending = await listRunsToReconcile(prisma, { limit: 200 });
    const flag = (id: string) => pending.find((r) => r.id === id)?.reconcilable;
    expect([many, unsure, noReq, swept].map(flag)).toEqual([false, false, false, false]);
    expect(flag(sure)).toBe(true);
    expect(await reconcileRun(prisma, { ...ev, runId: sure })).toEqual({ ok: true });
  });

  it(`ĐỒNG THỜI (${ROUNDS} vòng): hai người đối soát cùng lúc một lượt — đúng một lần ghi`, async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const emp = await newEmployee();
      const { runId } = await begun(emp);
      expect(await store.close(runId, 'w-int-1', closeInput({ costUncertain: true }))).toBe(true);
      const rs = await Promise.all([prisma, prisma2].map((db, k) => reconcileRun(db, { runId, actorEmployeeId: fx.empA, inputTokens: 1, outputTokens: 1, costMicroUsd: BigInt(k + 1), note: `Đối soát ${k}`, at: new Date(), providerRequestId: 'req-fake-1', providerRequestCount: 1 })));
      expect(rs.filter((r) => r.ok)).toHaveLength(1);
      expect(rs.filter((r) => !r.ok)).toEqual([{ ok: false, reason: 'ALREADY_RECONCILED' }]);
      expect(await prisma.auditLog.count({ where: { entityId: runId, action: 'ai.run.reconcile' } })).toBe(1);
    }
  }, 120000);
});

describe('AI R1-5b-1 — đọc cấu hình và cuộc trò chuyện', () => {
  it('AgentConfigStore đọc phiên bản hiện hành kèm model và đơn giá; ConversationStore trả chủ và mã Agent', async () => {
    await prisma.aiAgent.update({ where: { id: salesAgentId }, data: { currentVersionId: versionId } });
    const cfg = await new PrismaAgentConfigStore(prisma).get('sales');
    expect(cfg).toMatchObject({ code: 'sales', isEnabled: false, currentVersion: { id: versionId, maxToolRounds: 3, model: { providerKey: 'fake', supportsTools: true, price: { inputMicroUsdPerMtok: 2_000_000n, outputMicroUsdPerMtok: 10_000_000n } }, fallbackModel: null } });
    const emp = await newEmployee();
    const conv = await newConversation(emp);
    expect(await new PrismaConversationStore(prisma).get(conv)).toEqual({ id: conv, agentCode: 'sales', employeeId: emp });
    expect(await new PrismaConversationStore(prisma).get('6c000000-0000-4000-8000-0000000000fe')).toBeNull();
  });
});

// ───────────────────────── R1-5b-2: Q3 (10 lượt/phút, 200 lượt/ngày) và L2 (400 tin) trong PostgreSQL ─────────────────────────
// Đếm trong CSDL, trong giao dịch tạo lượt, sau khoá tư vấn; đồng hồ = clock_timestamp() đọc NGAY SAU khi có khoá.
const Q3_ROUNDS = Number(process.env.AI_Q3_ROUNDS ?? 20);
type SeedStatus = 'FAILED' | 'SUCCEEDED' | 'TIMED_OUT' | 'ABANDONED' | 'REFUSED_BUDGET';

async function dbNow(): Promise<Date> {
  return (await prisma.$queryRaw<{ at: Date }[]>`SELECT clock_timestamp() AS at`)[0].at;
}
// Lượt cũ đã kết thúc của một nhân viên, mỗi lượt một cuộc trò chuyện riêng (không làm cuộc nào bận). Ghi bằng chính quyền
// siscom_app: tạo RUNNING rồi đóng (trigger chỉ cho tạo RUNNING / REFUSED_BUDGET).
async function seedRuns(employeeId: string, startedAts: Date[], status: SeedStatus = 'FAILED'): Promise<void> {
  if (startedAts.length === 0) return;
  const convIds = startedAts.map(() => randomUUID());
  await prisma.aiConversation.createMany({ data: convIds.map((id) => ({ id, agentId: salesAgentId, employeeId })) });
  const base = (at: Date, i: number) => ({ conversationId: convIds[i], agentVersionId: versionId, employeeId, providerKey: 'fake', modelIdText: 'fake-model-a', deadlineAt: new Date(at.getTime() + 1_000), heartbeatAt: at, workerId: 'w-seed', startedAt: at });
  if (status === 'REFUSED_BUDGET') {
    await prisma.aiRun.createMany({ data: startedAts.map((at, i) => ({ ...base(at, i), status: 'REFUSED_BUDGET' as const, reservedCostMicroUsd: 0n, closedBy: 'WORKER', finishedAt: at, errorCode: 'BUDGET_EXCEEDED' })) });
    return;
  }
  const ids = startedAts.map(() => randomUUID());
  await prisma.aiRun.createMany({ data: startedAts.map((at, i) => ({ ...base(at, i), id: ids[i], reservedCostMicroUsd: 0n })) });
  const finishedAt = new Date(Math.max(...startedAts.map((d) => d.getTime())) + 1);
  await prisma.aiRun.updateMany({ where: { id: { in: ids } }, data: { status, finishedAt, closedBy: status === 'TIMED_OUT' || status === 'ABANDONED' ? 'SWEEPER' : 'WORKER', errorCode: status === 'SUCCEEDED' ? null : 'SEEDED' } });
}
const times = (n: number, at: Date): Date[] => Array.from({ length: n }, () => at);
// Một thời điểm thuộc NGÀY hiện tại (giờ Việt Nam) nhưng ngoài cửa sổ một phút. Vừa qua nửa đêm thì chờ cho đủ.
async function earlierToday(): Promise<{ at: Date; dayFrom: Date }> {
  let now = await dbNow();
  let dayFrom = periodStart('DAY', now);
  if (now.getTime() - dayFrom.getTime() < 75_000) {
    await pause(75_000 - (now.getTime() - dayFrom.getTime()));
    now = await dbNow();
    dayFrom = periodStart('DAY', now);
  }
  return { at: new Date(dayFrom.getTime() + 1), dayFrom };
}
const countedRuns = (employeeId: string, after: Date) => prisma.aiRun.count({ where: { employeeId, status: { not: 'REFUSED_BUDGET' }, startedAt: { gt: after } } });

describe('AI R1-5b-2 — Q3 đếm trong CSDL (R1–R8)', () => {
  it('R2 — chỉ có dòng GLOBAL: lượt thứ 11 trong 60 giây bị RATE_LIMITED_MINUTE, không tạo lượt; tiến trình mới (sau khởi động lại) vẫn thấy đúng số đếm', async () => {
    const emp = await newEmployee();
    expect(await prisma.aiBudget.count({ where: { isActive: true, OR: [{ employeeId: emp }, { scopeType: 'EMPLOYEE_DEFAULT' }] } })).toBe(0);
    await seedRuns(emp, times(9, new Date((await dbNow()).getTime() - 30_000)));
    const c10 = await newConversation(emp);
    expect((await store.begin(beginInput(c10, emp))).ok).toBe(true);
    const c11 = await newConversation(emp);
    const fresh = new PrismaRunStore(prisma2);
    expect(await fresh.begin(beginInput(c11, emp))).toEqual({ ok: false, reason: 'RATE_LIMITED_MINUTE', runId: null });
    expect(await prisma.aiRun.count({ where: { conversationId: c11 } })).toBe(0);
    expect(await prisma.aiMessage.count({ where: { conversationId: c11 } })).toBe(0);
  });

  it('R2 — lượt thứ 201 trong ngày bị RATE_LIMITED_DAY; lượt của HÔM QUA (giờ Việt Nam) không tính', async () => {
    const emp = await newEmployee();
    const { at, dayFrom } = await earlierToday();
    await seedRuns(emp, times(200, new Date(dayFrom.getTime() - 1)), 'SUCCEEDED');
    await seedRuns(emp, times(199, at), 'SUCCEEDED');
    expect((await store.begin(beginInput(await newConversation(emp), emp))).ok).toBe(true);
    expect(await store.begin(beginInput(await newConversation(emp), emp))).toEqual({ ok: false, reason: 'RATE_LIMITED_DAY', runId: null });
  }, 120000);

  it('R1 — dòng hạn mức EMPLOYEE / DAY / max_runs=500 không nới được Q3: lượt thứ 201 vẫn bị RATE_LIMITED_DAY', async () => {
    const emp = await newEmployee();
    await prisma.aiBudget.create({ data: { scopeType: 'EMPLOYEE', employeeId: emp, period: 'DAY', maxRuns: 500 } });
    const { at } = await earlierToday();
    await seedRuns(emp, times(200, at), 'SUCCEEDED');
    expect(await store.begin(beginInput(await newConversation(emp), emp))).toEqual({ ok: false, reason: 'RATE_LIMITED_DAY', runId: null });
  }, 120000);

  it(`R3 ĐỒNG THỜI (${Q3_ROUNDS} vòng, 2 tiến trình): đã có 9 lượt trong phút — đúng MỘT lượt được tạo, tổng không vượt 10`, async () => {
    for (let i = 0; i < Q3_ROUNDS; i++) {
      const emp = await newEmployee();
      const now = await dbNow();
      await seedRuns(emp, times(9, new Date(now.getTime() - 20_000)));
      const convs = await Promise.all(Array.from({ length: 4 }, () => newConversation(emp)));
      const rs = await Promise.all(convs.map((c, k) => (k % 2 ? store2 : store).begin(beginInput(c, emp))));
      expect(rs.filter((r) => r.ok)).toHaveLength(1);
      for (const r of rs.filter((x) => !x.ok)) expect(r).toEqual({ ok: false, reason: 'RATE_LIMITED_MINUTE', runId: null });
      expect(await countedRuns(emp, new Date(now.getTime() - 60_000))).toBe(10);
    }
  }, 180000);

  it(`R4 ĐỒNG THỜI (${Q3_ROUNDS} vòng, 2 tiến trình): đã có 199 lượt trong ngày — đúng MỘT lượt được tạo, tổng không vượt 200`, async () => {
    for (let i = 0; i < Q3_ROUNDS; i++) {
      const emp = await newEmployee();
      const { at, dayFrom } = await earlierToday();
      await seedRuns(emp, times(199, at), 'SUCCEEDED');
      const convs = await Promise.all(Array.from({ length: 4 }, () => newConversation(emp)));
      const rs = await Promise.all(convs.map((c, k) => (k % 2 ? store2 : store).begin(beginInput(c, emp))));
      expect(rs.filter((r) => r.ok)).toHaveLength(1);
      for (const r of rs.filter((x) => !x.ok)) expect(r).toEqual({ ok: false, reason: 'RATE_LIMITED_DAY', runId: null });
      expect(await prisma.aiRun.count({ where: { employeeId: emp, status: { not: 'REFUSED_BUDGET' }, startedAt: { gte: dayFrom } } })).toBe(200);
    }
  }, 300000);

  it('R5 / V3-TEST-01 — chờ khoá qua biên phút: đếm và started_at theo giờ SAU khi có khoá, không theo lúc bắt đầu chờ', async () => {
    const emp = await newEmployee();
    const t0 = await dbNow();
    // 10 lượt rơi khỏi cửa sổ một phút sau khoảng 1,5 giây.
    const seededAt = new Date(t0.getTime() - 60_000 + 1_500);
    await seedRuns(emp, times(10, seededAt));
    const conv = await newConversation(emp);
    // Giao dịch A (tiến trình khác) giữ khoá tạo lượt 3 giây.
    const holder: { end: Date | null } = { end: null };
    const a = prisma2.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${AI_RUN_BEGIN_LOCK_KEY}, 0))`;
        await tx.$executeRaw`SELECT pg_sleep(3)`;
        holder.end = (await tx.$queryRaw<{ at: Date }[]>`SELECT clock_timestamp() AS at`)[0].at;
      },
      { timeout: 20_000, maxWait: 10_000 },
    );
    for (let i = 0; i < 100; i++) {
      const held = await prisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND granted`;
      if (held[0].n > 0) break;
      await pause(20);
    }
    // B bắt đầu khi 10 lượt cũ còn TRONG cửa sổ (đếm lúc này thì bị chặn), phải chờ khoá, có khoá khi chúng đã ra ngoài.
    const bStart = await dbNow();
    expect(bStart.getTime()).toBeLessThan(seededAt.getTime() + 60_000);
    const r = await store.begin(beginInput(conv, emp));
    await a;
    if (!r.ok || holder.end === null) throw new Error('mong đợi lượt được tạo: ' + JSON.stringify(r));
    expect(r.startedAt.getTime()).toBeGreaterThanOrEqual(holder.end.getTime());
    expect((await runRow(r.runId)).startedAt.getTime()).toBe(r.startedAt.getTime());
    expect(r.deadlineAt.getTime() - r.startedAt.getTime()).toBe(120_000);
  }, 60000);

  it('R7 — lượt REFUSED_BUDGET không bị đếm', async () => {
    const emp = await newEmployee();
    await seedRuns(emp, times(25, new Date((await dbNow()).getTime() - 5_000)), 'REFUSED_BUDGET');
    for (let i = 0; i < 10; i++) expect((await store.begin(beginInput(await newConversation(emp), emp))).ok).toBe(true);
    expect(await store.begin(beginInput(await newConversation(emp), emp))).toMatchObject({ ok: false, reason: 'RATE_LIMITED_MINUTE' });
  });

  it('R8 — lượt FAILED, TIMED_OUT, ABANDONED vẫn bị đếm', async () => {
    const emp = await newEmployee();
    const at = new Date((await dbNow()).getTime() - 5_000);
    await seedRuns(emp, times(4, at), 'FAILED');
    await seedRuns(emp, times(3, at), 'TIMED_OUT');
    await seedRuns(emp, times(3, at), 'ABANDONED');
    expect(await store.begin(beginInput(await newConversation(emp), emp))).toEqual({ ok: false, reason: 'RATE_LIMITED_MINUTE', runId: null });
  });
});

describe('AI R1-5b-2 — L2 trần 400 tin một cuộc trò chuyện', () => {
  async function filled(employeeId: string, n: number): Promise<string> {
    const conv = await newConversation(employeeId);
    await prisma.aiMessage.createMany({ data: Array.from({ length: n }, (_v, i) => ({ conversationId: conv, seq: i + 1, role: 'USER' as const, content: { role: 'user', parts: [{ type: 'text', text: 'cũ ' + String(i + 1) }] } })) });
    return conv;
  }

  it('398 tin: tạo được lượt (tin hỏi là tin 399); 399 và 400 tin: CONVERSATION_FULL, không lượt, không tin', async () => {
    const emp = await newEmployee();
    const ok = await filled(emp, 398);
    const r = await store.begin(beginInput(ok, emp));
    expect(r.ok).toBe(true);
    expect(await prisma.aiMessage.count({ where: { conversationId: ok } })).toBe(399);
    for (const n of [399, 400]) {
      const conv = await filled(emp, n);
      expect(await store.begin(beginInput(conv, emp))).toEqual({ ok: false, reason: 'CONVERSATION_FULL', runId: null });
      expect(await prisma.aiRun.count({ where: { conversationId: conv } })).toBe(0);
      expect(await prisma.aiMessage.count({ where: { conversationId: conv } })).toBe(n);
    }
  });

  it('giữ chỗ cho CẢ lượt: 398 tin với 7 tin có thể sinh => CONVERSATION_FULL', async () => {
    const emp = await newEmployee();
    const conv = await filled(emp, 398);
    expect(await store.begin(beginInput(conv, emp, { maxProducedMessages: 7 }))).toEqual({ ok: false, reason: 'CONVERSATION_FULL', runId: null });
  });

  it(`ĐỒNG THỜI (${ROUNDS} vòng, 2 tiến trình): cuộc trò chuyện 397 tin — đúng một lượt, số tin không bao giờ vượt 400`, async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const emp = await newEmployee();
      const conv = await filled(emp, 397);
      const rs = await Promise.all(Array.from({ length: 6 }, (_v, k) => (k % 2 ? store2 : store).begin(beginInput(conv, emp))));
      const won = rs.filter((r) => r.ok);
      expect(won).toHaveLength(1);
      const w = won[0];
      if (!w.ok) throw new Error('mong đợi một lượt');
      expect(await store.close(w.runId, 'w-int-1', closeInput())).toBe(true);
      expect(await prisma.aiMessage.count({ where: { conversationId: conv } })).toBe(399);
      expect(await store2.begin(beginInput(conv, emp))).toEqual({ ok: false, reason: 'CONVERSATION_FULL', runId: null });
      expect(await prisma.aiMessage.count({ where: { conversationId: conv } })).toBeLessThanOrEqual(400);
    }
  }, 120000);

  it('kiểm lại khi đóng: có tin chen vào trong lúc chạy => FAILED CONVERSATION_FULL, không ghi câu trả lời, có audit_log', async () => {
    const emp = await newEmployee();
    const conv = await filled(emp, 398);
    const r = await store.begin(beginInput(conv, emp));
    if (!r.ok) throw new Error('mong đợi lượt được tạo');
    await prisma.aiMessage.create({ data: { conversationId: conv, seq: 400, role: 'USER', content: { role: 'user', parts: [{ type: 'text', text: 'chen vào' }] } } });
    expect(await store.close(r.runId, 'w-int-1', closeInput())).toBe('CONVERSATION_FULL');
    expect(await runRow(r.runId)).toMatchObject({ status: 'FAILED', errorCode: 'CONVERSATION_FULL', closedBy: 'WORKER' });
    expect(await prisma.aiMessage.count({ where: { conversationId: conv } })).toBe(400);
    const audit = await prisma.auditLog.findMany({ where: { entityId: r.runId, action: 'ai.run.conversation_full' } });
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ actorType: 'SYSTEM', entityType: 'ai_run' });
  });

  it('L1 — đọc 40 tin GẦN NHẤT theo thứ tự tăng dần, kèm dấu vết của lượt sinh ra tin', async () => {
    const emp = await newEmployee();
    const conv = await filled(emp, 45);
    const r = await store.begin(beginInput(conv, emp));
    if (!r.ok) throw new Error('mong đợi lượt được tạo');
    const got = await new PrismaConversationStore(prisma).listRecentMessages(conv, 40);
    expect(got.map((m) => m.seq)).toEqual(Array.from({ length: 40 }, (_v, i) => i + 7));
    expect(got[got.length - 1]).toMatchObject({ seq: 46, runId: r.runId, runOrigin: { status: 'RUNNING', closedBy: null, providerKey: 'fake', modelIdText: 'fake-model-a', servedModels: [], servedModelUnknown: false, toolRounds: 0 } });
    expect(got[0].runOrigin).toBeNull();
    expect((await new PrismaConversationStore(prisma).listRecentMessages(conv, 1_000)).length).toBe(40);
  });

  it('PR290-R1-SEC-01 — nguồn gốc lấy từ dòng lượt SAU khi đóng: nhà cung cấp và model của lời gọi cuối, không phải model chính lúc tạo lượt', async () => {
    const emp = await newEmployee();
    const conv = await filled(emp, 0);
    const r = await store.begin(beginInput(conv, emp, { providerKey: 'ext-chinh', modelIdText: 'model-chinh' }));
    if (!r.ok) throw new Error('mong đợi lượt được tạo');
    // Model chính 'ext-chinh' hỏng, model dự phòng 'fake' trả lời: tiến trình chạy lượt đóng với nhà cung cấp thực tế.
    expect(await store.close(r.runId, 'w-int-1', closeInput({ providerKey: 'fake', requestedModelIdText: 'fake-model-b', servedModels: ['fake-model-b'] }))).toBe(true);
    const got = await new PrismaConversationStore(prisma).listRecentMessages(conv, 40);
    const origin = { status: 'SUCCEEDED', closedBy: 'WORKER', providerKey: 'fake', modelIdText: 'fake-model-b', servedModels: ['fake-model-b'], servedModelUnknown: false, toolRounds: 0 };
    expect(got.map((m) => [m.message.role, m.runOrigin])).toEqual([['user', origin], ['assistant', origin]]);
  });

  it('PR290-R1-SEC-01 — lượt do bộ quét đóng giữ nhà cung cấp lúc tạo lượt và được đánh dấu SWEEPER (bộ chạy coi là không chắc)', async () => {
    const emp = await newEmployee();
    const conv = await filled(emp, 0);
    const r = await store.begin(beginInput(conv, emp, { providerKey: 'ext-chinh', modelIdText: 'model-chinh' }));
    if (!r.ok) throw new Error('mong đợi lượt được tạo');
    expect(await store.closeBySweeper(r.runId, 'ABANDONED', 'SWEEP_NO_HEARTBEAT', new Date(), new Date(Date.now() + 60_000))).toBe(true);
    const [m] = await new PrismaConversationStore(prisma).listRecentMessages(conv, 40);
    expect(m.runOrigin).toEqual({ status: 'ABANDONED', closedBy: 'SWEEPER', providerKey: 'ext-chinh', modelIdText: 'model-chinh', servedModels: [], servedModelUnknown: false, toolRounds: 0 });
  });
});
