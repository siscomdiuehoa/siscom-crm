import { randomUUID } from 'node:crypto';
import { DEFAULT_SWEEP_CONFIG, classifyStalled, sweepOnce } from './sweeper';
import { MemoryWorld } from './testing/memory-ports';

// Bài T1–T3 của docs/SISCOM_AI_R1_DB_PLAN.md mục 7.1, ở mức logic với lớp lưu trữ trong bộ nhớ.
// Bản chạy trên PostgreSQL thật (hai kết nối, trigger) thuộc PR lớp lưu trữ, sau migration R1-2.

const begin = async (w: MemoryWorld, o: { timeoutMs?: number } = {}): Promise<string> => {
  const conv = w.addConversation('sales', randomUUID());
  w.budgets = [{ id: 'g', scopeType: 'GLOBAL', agentCode: null, employeeId: null, period: 'MONTH', maxCostMicroUsd: 1_000_000_000n, maxRuns: null }];
  const r = await w.begin({
    conversationId: conv.id,
    agentCode: 'sales',
    agentVersionId: randomUUID(),
    employeeId: conv.employeeId,
    providerKey: 'script',
    modelIdText: 'model-a',
    reservedCostMicroUsd: 1_000n,
    startedAt: w.now(),
    deadlineAt: new Date(w.now().getTime() + (o.timeoutMs ?? 30_000)),
    workerId: 'w-1',
    requestId: null,
    userMessage: { role: 'user', parts: [{ type: 'text', text: 'câu hỏi' }] },
    userMessageDataClasses: [],
  });
  if (!r.ok) throw new Error('không tạo được lượt');
  return r.runId;
};

describe('bộ quét lượt chạy treo', () => {
  it('phân loại: quá hạn chót là TIMED_OUT, mất nhịp báo là ABANDONED, còn sống thì không đụng', () => {
    const now = new Date('2026-12-08T03:00:00.000Z');
    const at = (ms: number): Date => new Date(now.getTime() + ms);
    expect(classifyStalled({ id: 'a', deadlineAt: at(-1), heartbeatAt: at(-1) }, now)).toBe('TIMED_OUT');
    expect(classifyStalled({ id: 'a', deadlineAt: at(10_000), heartbeatAt: at(-DEFAULT_SWEEP_CONFIG.heartbeatStaleMs - 1) }, now)).toBe('ABANDONED');
    expect(classifyStalled({ id: 'a', deadlineAt: at(10_000), heartbeatAt: at(-DEFAULT_SWEEP_CONFIG.heartbeatStaleMs) }, now)).toBeNull();
    expect(classifyStalled({ id: 'a', deadlineAt: at(0), heartbeatAt: at(0) }, now)).toBeNull();
  });

  it('T1 — lượt quá hạn chót: thành TIMED_OUT do bộ quét đóng; tin nhắn của người dùng còn nguyên; có nhật ký', async () => {
    const w = new MemoryWorld();
    const runId = await begin(w, { timeoutMs: 30_000 });
    const before = w.messages.length;
    w.advance(30_001);
    const report = await sweepOnce(w, w.now());
    expect(report).toEqual({ examined: 1, timedOut: [runId], abandoned: [], lostRace: [] });
    expect(w.run(runId)).toMatchObject({ status: 'TIMED_OUT', closedBy: 'SWEEPER', errorCode: 'SWEEP_DEADLINE' });
    expect(w.run(runId).finishedAt).not.toBeNull();
    expect(w.messages).toHaveLength(before);
    expect(w.auditLog).toEqual([{ action: 'ai.run.sweep', runId, reason: 'SWEEP_DEADLINE' }]);
  });

  it('T2 — lượt mất nhịp báo nhưng chưa quá hạn: thành ABANDONED; lượt có nhịp báo mới không bị đụng', async () => {
    const w = new MemoryWorld();
    const dead = await begin(w, { timeoutMs: 300_000 });
    const alive = await begin(w, { timeoutMs: 300_000 });
    w.advance(90_000);
    expect(await w.heartbeat(alive, 'w-1', w.now())).toBe(true);
    const report = await sweepOnce(w, w.now());
    expect(report.abandoned).toEqual([dead]);
    expect(w.run(dead)).toMatchObject({ status: 'ABANDONED', closedBy: 'SWEEPER', errorCode: 'SWEEP_NO_HEARTBEAT' });
    expect(w.run(alive).status).toBe('RUNNING');
  });

  it('T3 — tiến trình và bộ quét cùng đóng một lượt: đúng một bên thắng, bên kia không ghi đè', async () => {
    const w = new MemoryWorld();
    const workerFirst = await begin(w);
    const sweeperFirst = await begin(w);
    const closeInput = { status: 'SUCCEEDED' as const, finishedAt: w.now(), providerKey: 'script', requestedModelIdText: 'model-a', servedModels: ['model-a'], servedModelUnknown: false, costUncertain: false, attempts: 1, attemptsExact: true, inputTokens: 1, outputTokens: 1, costMicroUsd: 1n, toolRounds: 0, dataClasses: [], providerRequestId: null, errorCode: null, messages: [{ message: { role: 'assistant' as const, parts: [{ type: 'text' as const, text: 'trả lời' }] }, dataClasses: [], sourceRefs: [], isReusable: true }] };

    // Tiến trình thắng: bộ quét thấy lượt đã đóng và không làm gì.
    expect(await w.close(workerFirst, 'w-1', closeInput)).toBe(true);
    expect(await w.closeBySweeper(workerFirst, 'TIMED_OUT', 'SWEEP_DEADLINE', w.now(), w.now())).toBe(false);
    expect(w.run(workerFirst)).toMatchObject({ status: 'SUCCEEDED', closedBy: 'WORKER' });

    // Bộ quét thắng: câu trả lời đến muộn bị bỏ, không thành tin nhắn.
    w.advance(40_000);
    const report = await sweepOnce(w, w.now());
    expect(report.timedOut).toEqual([sweeperFirst]);
    const before = w.messages.length;
    expect(await w.close(sweeperFirst, 'w-1', closeInput)).toBe(false);
    expect(w.messages).toHaveLength(before);
    expect(w.run(sweeperFirst)).toMatchObject({ status: 'TIMED_OUT', closedBy: 'SWEEPER', costMicroUsd: 0n });
  });

  it('lượt do tiến trình khác giữ thì tiến trình này không đóng và không báo nhịp được', async () => {
    const w = new MemoryWorld();
    const runId = await begin(w);
    expect(await w.heartbeat(runId, 'w-khac', w.now())).toBe(false);
    expect(w.run(runId).status).toBe('RUNNING');
  });

  it('bộ quét báo lượt mà bên khác đã kịp đóng giữa lúc liệt kê và lúc cập nhật', async () => {
    const w = new MemoryWorld();
    const runId = await begin(w);
    w.advance(40_000);
    const store = { listRunning: () => w.listRunning(), closeBySweeper: async (): Promise<boolean> => false };
    expect(await sweepOnce(store, w.now())).toEqual({ examined: 1, timedOut: [], abandoned: [], lostRace: [runId] });
  });
  it('PR286-R1-STATE-01: nhịp báo mới đến SAU khi bộ quét đọc danh sách => bộ quét thua, lượt vẫn chạy', async () => {
    const w = new MemoryWorld();
    const runId = await begin(w, { timeoutMs: 10 * 60_000 });
    w.advance(DEFAULT_SWEEP_CONFIG.heartbeatStaleMs + 1_000);
    const listed = await w.listRunning();
    expect(classifyStalled(listed[0], w.now())).toBe('ABANDONED');
    expect(await w.heartbeat(runId, 'w-1', w.now())).toBe(true);
    const store = { listRunning: async () => listed, closeBySweeper: w.closeBySweeper.bind(w) };
    expect(await sweepOnce(store, w.now())).toMatchObject({ abandoned: [], lostRace: [runId] });
    expect(w.run(runId).status).toBe('RUNNING');
  });

  it('PR286-R1-STATE-01: đóng TIMED_OUT khi hạn chót chưa qua => từ chối', async () => {
    const w = new MemoryWorld();
    const runId = await begin(w);
    expect(await w.closeBySweeper(runId, 'TIMED_OUT', 'SWEEP_DEADLINE', w.now(), new Date(0))).toBe(false);
    expect(await w.closeBySweeper(runId, 'ABANDONED', 'SWEEP_NO_HEARTBEAT', w.now(), new Date(0))).toBe(false);
    expect(w.run(runId).status).toBe('RUNNING');
  });
});
