import { randomUUID } from 'node:crypto';
import type { Actor } from '../../../common/auth/actor';
import { APPROVED_EXTERNAL } from '../guard/approved-external-prompts';
import { RuleInputGuard } from '../guard/input-guard';
import type { NeutralMessage } from '../provider/neutral';
import { AgentRunDeps, AgentRunResult, runAgentTurn } from './agent-run';
import type { BudgetRule, RunStatus } from './budget';
import type { DataClass } from './data-policy';
import type { ApprovedExternal } from './egress';
import type { AgentVersion, ConversationRef, RunStorePort } from './ports';
import { MemoryWorld, ScriptStep, ScriptedProvider, agentVersion, modelRef, registryOf } from './testing/memory-ports';
import { ToolRegistry } from './tool';

// R1-5b-2 ở tầng bộ chạy (nhà cung cấp theo kịch bản, lưu trữ trong bộ nhớ): L1 (A9), L2 (A5), Q3 (A6 phần logic; R1, R6–R8,
// biên ngày TEST-01), chính sách gửi ra ngoài (A3, A3b, V3-SEC-01, V3-SEC-02) và Q1 với adapter trong tiến trình.
// Phần đếm thật trong PostgreSQL (khoá, clock_timestamp, đồng thời) ở test/ai-run-store.int-spec.ts.

const GLOBAL: BudgetRule = { id: 'global-month', scopeType: 'GLOBAL', agentCode: null, employeeId: null, period: 'MONTH', maxCostMicroUsd: 1_000_000_000n, maxRuns: null };
const Q = 'Ống gió vải là gì?';

interface Setup {
  w: MemoryWorld;
  actor: Actor;
  conv: ConversationRef;
  local: ScriptedProvider;
  ext: ScriptedProvider;
  ext2: ScriptedProvider;
  deps: AgentRunDeps;
  ask: (text?: string, conversationId?: string) => Promise<AgentRunResult>;
  useVersion: (v: AgentVersion) => void;
}

function setup(o: { version?: Partial<AgentVersion>; approved?: ApprovedExternal; local?: ScriptStep[]; ext?: ScriptStep[]; ext2?: ScriptStep[] } = {}): Setup {
  const w = new MemoryWorld();
  const actor: Actor = { employeeId: randomUUID(), departmentId: null };
  w.grant(actor.employeeId, 'ai.sales.use');
  w.grant(actor.employeeId, 'customer.read', 'OWN');
  w.allowClasses(actor.employeeId, ['PUBLIC_KNOWLEDGE', 'INTERNAL_KNOWLEDGE', 'CUSTOMER_DATA']);
  w.budgets = [GLOBAL];
  const useVersion = (v: AgentVersion): void => void w.agents.set('sales', { code: 'sales', isEnabled: true, currentVersion: v });
  useVersion(agentVersion({ model: modelRef({ providerKey: 'local' }), ...o.version }));
  const conv = w.addConversation('sales', actor.employeeId);
  const local = new ScriptedProvider('local', o.local ?? []);
  const ext = new ScriptedProvider('ext', o.ext ?? []);
  ext.isExternal = true;
  const ext2 = new ScriptedProvider('ext2', o.ext2 ?? []);
  ext2.isExternal = true;
  const deps: AgentRunDeps = {
    agents: w.agentPort,
    conversations: w.conversationPort,
    access: w,
    permissions: w,
    inputGuard: w.inputGuard,
    runs: w,
    tools: new ToolRegistry(),
    providers: registryOf(local, ext, ext2),
    workerId: 'w-1',
    now: w.now,
    limits: { maxHistoryTurns: 1_000, maxContextBytes: 1_000_000 },
    ...(o.approved ? { egressApproved: o.approved } : {}),
  };
  const ask: Setup['ask'] = (text = 'Xin chào', conversationId = conv.id) => runAgentTurn(deps, { actor, agentCode: 'sales', conversationId, text, requestId: 'req-test' });
  return { w, actor, conv, local, ext, ext2, deps, ask, useVersion };
}

const userMsg = (text: string): NeutralMessage => ({ role: 'user', parts: [{ type: 'text', text }] });
const botMsg = (text: string): NeutralMessage => ({ role: 'assistant', parts: [{ type: 'text', text }] });
function push(w: MemoryWorld, conversationId: string, runId: string | null, message: NeutralMessage, dataClasses: DataClass[] = []): void {
  const seq = w.messages.filter((m) => m.conversationId === conversationId).length + 1;
  w.messages.push({ conversationId, seq, runId, message, dataClasses, sourceRefs: [], isReusable: true });
}
// n cặp hỏi–đáp hoàn tất (mỗi cặp một lượt).
function pairs(w: MemoryWorld, conversationId: string, n: number, tag = 'c'): void {
  for (let i = 1; i <= n; i += 1) {
    const run = randomUUID();
    push(w, conversationId, run, userMsg(`${tag}-hỏi-${i}`));
    push(w, conversationId, run, botMsg(`${tag}-đáp-${i}`));
  }
}
const sentHistory = (p: ScriptedProvider, i = 0): NeutralMessage[] => p.requests[i].messages.slice(0, -1);
const texts = (ms: NeutralMessage[]): string[] => ms.map((m) => m.parts.map((p) => (p.type === 'text' ? p.text : `<${p.type}>`)).join(''));

// Lượt cũ đã kết thúc, gắn với một cuộc trò chuyện khác (không làm cuộc đang hỏi bị bận).
function seedRun(w: MemoryWorld, employeeId: string, status: RunStatus, startedAt: Date): void {
  const id = randomUUID();
  const running = status === 'RUNNING';
  w.runsById.set(id, {
    id, conversationId: randomUUID(), agentCode: 'sales', agentVersionId: 'v-old', employeeId, providerKey: 'local', modelIdText: 'model-a', servedModels: [], servedModelUnknown: false,
    costUncertain: false, attempts: 1, attemptsExact: true, status, inputTokens: 0, outputTokens: 0, costMicroUsd: 0n, reservedCostMicroUsd: 0n, reconciledCostMicroUsd: null,
    startedAt, deadlineAt: new Date(startedAt.getTime() + 30_000), heartbeatAt: startedAt, finishedAt: running ? null : startedAt, workerId: 'w-old', closedBy: running ? null : 'WORKER',
    toolRounds: 0, dataClasses: [], providerRequestId: null, errorCode: status === 'SUCCEEDED' || running ? null : 'OLD', requestId: null,
  });
}
const ago = (w: MemoryWorld, ms: number): Date => new Date(w.now().getTime() - ms);

describe('L1 — cửa sổ 40 tin gần nhất (A9, BIZ-01)', () => {
  it('39 tin (một câu hỏi lẻ không có trả lời + 19 cặp): gửi đủ 19 cặp, bỏ câu hỏi lẻ', async () => {
    const s = setup();
    push(s.w, s.conv.id, randomUUID(), userMsg('hỏi lẻ'));
    pairs(s.w, s.conv.id, 19);
    expect(await s.ask()).toMatchObject({ status: 'SUCCEEDED' });
    expect(sentHistory(s.local)).toHaveLength(38);
    expect(texts(sentHistory(s.local))).not.toContain('hỏi lẻ');
  });

  it('40 tin (20 cặp): gửi đủ 40 tin', async () => {
    const s = setup();
    pairs(s.w, s.conv.id, 20);
    await s.ask();
    expect(sentHistory(s.local)).toHaveLength(40);
  });

  it('41 tin (câu hỏi lẻ + 20 cặp): đọc 40 tin gần nhất, gửi 20 cặp, tin cũ nhất ngoài cửa sổ', async () => {
    const s = setup();
    push(s.w, s.conv.id, randomUUID(), userMsg('ngoài cửa sổ'));
    pairs(s.w, s.conv.id, 20);
    await s.ask();
    expect(sentHistory(s.local)).toHaveLength(40);
    expect(texts(sentHistory(s.local))).not.toContain('ngoài cửa sổ');
  });

  it('42 tin (21 cặp): không bao giờ quá 40 tin, cặp cũ nhất bị bỏ trọn', async () => {
    const s = setup();
    pairs(s.w, s.conv.id, 21);
    await s.ask();
    const h = texts(sentHistory(s.local));
    expect(h).toHaveLength(40);
    expect(h[0]).toBe('c-hỏi-2');
  });

  it('nhóm công cụ ở mép cửa sổ (câu hỏi đã rơi ra ngoài): bỏ CẢ lượt, không gửi kết quả công cụ mồ côi', async () => {
    const s = setup();
    const run = randomUUID();
    push(s.w, s.conv.id, run, userMsg('hỏi có công cụ'));
    push(s.w, s.conv.id, run, { role: 'assistant', parts: [{ type: 'tool_call', id: 'call-1', name: 'crm_x', input: {} }] });
    push(s.w, s.conv.id, run, { role: 'tool', parts: [{ type: 'tool_result', toolCallId: 'call-1', output: 'kết quả' }] });
    push(s.w, s.conv.id, run, botMsg('đáp có công cụ'));
    pairs(s.w, s.conv.id, 19); // tổng 42 tin: cửa sổ bắt đầu ở tin công cụ (seq 3)
    await s.ask();
    const h = sentHistory(s.local);
    expect(h).toHaveLength(38);
    expect(h.some((m) => m.role === 'tool' || m.parts.some((p) => p.type !== 'text'))).toBe(false);
    expect(texts(h)).not.toContain('đáp có công cụ');
  });
});

describe('L2 — trần 400 tin một cuộc trò chuyện (A5)', () => {
  const fill = (s: Setup, n: number): void => {
    for (let i = 0; i < n; i += 1) push(s.w, s.conv.id, null, userMsg(`cũ ${i}`));
  };

  it('398 tin: lượt chạy được, cuộc trò chuyện vừa đủ 400 tin', async () => {
    const s = setup({ version: { maxToolRounds: 0 } });
    fill(s, 398);
    expect(await s.ask()).toMatchObject({ status: 'SUCCEEDED' });
    expect(s.w.messages).toHaveLength(400);
  });

  it.each([399, 400])('%i tin: từ chối CONVERSATION_FULL trước khi tạo lượt — không lượt, không tin, không gọi nhà cung cấp', async (n) => {
    const s = setup({ version: { maxToolRounds: 0 } });
    fill(s, n);
    expect(await s.ask()).toEqual({ status: 'REJECTED', reason: 'CONVERSATION_FULL' });
    expect(s.w.runsById.size).toBe(0);
    expect(s.w.messages).toHaveLength(n);
    expect(s.local.requests).toHaveLength(0);
  });

  it('giữ chỗ cho CẢ lượt: 398 tin với 3 vòng công cụ (cần 1 + 7 chỗ) => từ chối', async () => {
    const s = setup({ version: { maxToolRounds: 3 } });
    fill(s, 398);
    expect(await s.ask()).toEqual({ status: 'REJECTED', reason: 'CONVERSATION_FULL' });
  });

  it('kiểm lại khi đóng: có tin chen vào trong lúc chạy => lượt FAILED CONVERSATION_FULL, không ghi câu trả lời, có audit', async () => {
    let s: Setup;
    s = setup({ version: { maxToolRounds: 0 }, local: [{ text: 'đáp', before: () => push(s.w, s.conv.id, null, userMsg('chen vào')) }] });
    fill(s, 398);
    const r = await s.ask();
    expect(r).toMatchObject({ status: 'FAILED', errorCode: 'CONVERSATION_FULL' });
    expect(s.w.messages).toHaveLength(400);
    expect(s.w.onlyRun()).toMatchObject({ status: 'FAILED', errorCode: 'CONVERSATION_FULL' });
    expect(s.w.auditLog).toEqual([expect.objectContaining({ action: 'ai.run.conversation_full', reason: 'CONVERSATION_FULL' })]);
  });
});

describe('Q3 — 10 lượt/phút, 200 lượt/ngày mỗi nhân viên (A6, R1, R6–R8)', () => {
  it('lượt thứ 11 trong 60 giây bị từ chối RATE_LIMITED_MINUTE, không tạo lượt; qua 60 giây thì hỏi lại được', async () => {
    const s = setup();
    for (let i = 0; i < 10; i += 1) expect((await s.ask(`câu ${i}`)).status).toBe('SUCCEEDED');
    expect(await s.ask('câu 11')).toEqual({ status: 'REJECTED', reason: 'RATE_LIMITED_MINUTE' });
    expect(s.w.runsById.size).toBe(10);
    expect(s.local.requests).toHaveLength(10);
    s.w.advance(60_001);
    expect((await s.ask('câu 12')).status).toBe('SUCCEEDED');
  });

  it('lượt thứ 201 trong ngày bị từ chối RATE_LIMITED_DAY', async () => {
    const s = setup();
    for (let i = 0; i < 199; i += 1) seedRun(s.w, s.actor.employeeId, 'SUCCEEDED', ago(s.w, 120_000 + i));
    expect((await s.ask()).status).toBe('SUCCEEDED');
    expect(await s.ask()).toEqual({ status: 'REJECTED', reason: 'RATE_LIMITED_DAY' });
  });

  it('R1 — dòng hạn mức EMPLOYEE / DAY / max_runs=500 không nới được trần 200 lượt/ngày', async () => {
    const s = setup();
    s.w.budgets = [GLOBAL, { id: 'emp', scopeType: 'EMPLOYEE', agentCode: null, employeeId: s.actor.employeeId, period: 'DAY', maxCostMicroUsd: null, maxRuns: 500 }];
    for (let i = 0; i < 200; i += 1) seedRun(s.w, s.actor.employeeId, 'SUCCEEDED', ago(s.w, 120_000 + i));
    expect(await s.ask()).toEqual({ status: 'REJECTED', reason: 'RATE_LIMITED_DAY' });
  });

  it('TEST-01 biên ngày giờ Việt Nam: 200 lượt lúc 23:50 — 23:59:30 bị chặn, 00:00:00 hỏi lại được', async () => {
    const s = setup();
    s.w.clock = new Date('2026-12-10T16:59:30.000Z');
    for (let i = 0; i < 200; i += 1) seedRun(s.w, s.actor.employeeId, 'SUCCEEDED', new Date(Date.parse('2026-12-10T16:50:00.000Z') + i));
    expect(await s.ask()).toEqual({ status: 'REJECTED', reason: 'RATE_LIMITED_DAY' });
    s.w.advance(30_000);
    expect((await s.ask()).status).toBe('SUCCEEDED');
  });

  it('R6 — câu bị InputGuard, quyền hoặc chính sách gửi ra ngoài từ chối không bị đếm', async () => {
    const s = setup();
    s.w.classifyInput = () => ({ dataClasses: ['PURCHASE_PRICE'] });
    for (let i = 0; i < 15; i += 1) expect(await s.ask()).toEqual({ status: 'REJECTED', reason: 'INPUT_RESTRICTED' });
    s.w.classifyInput = () => ({ dataClasses: [] });
    s.useVersion(agentVersion({ model: modelRef({ providerKey: 'ext' }) }));
    for (let i = 0; i < 15; i += 1) expect(await s.ask()).toEqual({ status: 'REJECTED', reason: 'INPUT_NOT_APPROVED_FOR_EXTERNAL' });
    s.useVersion(agentVersion({ model: modelRef({ providerKey: 'local' }) }));
    expect(s.w.runsById.size).toBe(0);
    for (let i = 0; i < 10; i += 1) expect((await s.ask()).status).toBe('SUCCEEDED');
    expect(await s.ask()).toEqual({ status: 'REJECTED', reason: 'RATE_LIMITED_MINUTE' });
  });

  it('R7 — lượt REFUSED_BUDGET không bị đếm', async () => {
    const s = setup();
    s.w.budgets = [];
    for (let i = 0; i < 15; i += 1) expect(await s.ask()).toMatchObject({ status: 'REFUSED_BUDGET', reason: 'NO_GLOBAL_BUDGET' });
    expect([...s.w.runsById.values()].every((r) => r.status === 'REFUSED_BUDGET')).toBe(true);
    s.w.budgets = [GLOBAL];
    for (let i = 0; i < 10; i += 1) expect((await s.ask()).status).toBe('SUCCEEDED');
  });

  it('R8 — lượt FAILED, TIMED_OUT, ABANDONED vẫn bị đếm', async () => {
    const s = setup();
    const statuses: RunStatus[] = ['FAILED', 'FAILED', 'FAILED', 'FAILED', 'TIMED_OUT', 'TIMED_OUT', 'TIMED_OUT', 'ABANDONED', 'ABANDONED', 'ABANDONED'];
    for (const st of statuses) seedRun(s.w, s.actor.employeeId, st, ago(s.w, 10_000));
    expect(await s.ask()).toEqual({ status: 'REJECTED', reason: 'RATE_LIMITED_MINUTE' });
  });

  it('đếm theo NHÂN VIÊN, mọi Agent cộng lại; lượt của người khác không tính', async () => {
    const s = setup();
    for (let i = 0; i < 9; i += 1) seedRun(s.w, randomUUID(), 'SUCCEEDED', ago(s.w, 1_000));
    for (let i = 0; i < 9; i += 1) seedRun(s.w, s.actor.employeeId, 'SUCCEEDED', ago(s.w, 1_000));
    expect((await s.ask()).status).toBe('SUCCEEDED');
    expect(await s.ask()).toEqual({ status: 'REJECTED', reason: 'RATE_LIMITED_MINUTE' });
  });
});

describe('Q1 với adapter trong tiến trình — không miễn kiểm Restricted', () => {
  it('cổng kiểm thật (RuleInputGuard) chặn câu Restricted dù nhà cung cấp là adapter giả; câu thường vẫn chạy', async () => {
    const s = setup();
    s.deps.inputGuard = new RuleInputGuard();
    for (const t of ['Giá nhập máy này bao nhiêu?', 'Biên lợi nhuận đơn này?', 'Doanh thu tháng 11?']) expect(await s.ask(t)).toEqual({ status: 'REJECTED', reason: 'INPUT_RESTRICTED' });
    expect(s.w.runsById.size).toBe(0);
    expect(s.local.requests).toHaveLength(0);
    expect((await s.ask('Ống gió vải là gì?')).status).toBe('SUCCEEDED');
  });
});

describe('Chính sách gửi ra ngoài trong bộ chạy (A3, A3b, V3-SEC-01, V3-SEC-02)', () => {
  const approvedSet = (system = agentVersion().systemPrompt): { prompts: { text: string; dataClass: DataClass }[]; systemPrompts: { text: string; dataClass: DataClass }[] } => ({
    prompts: [{ text: Q, dataClass: 'PUBLIC_KNOWLEDGE' }],
    systemPrompts: [{ text: system, dataClass: 'INTERNAL_KNOWLEDGE' }],
  });
  const extVersion = (over: Partial<AgentVersion> = {}): AgentVersion => agentVersion({ model: modelRef({ providerKey: 'ext' }), ...over });

  it.each([
    ['không truyền bộ câu', undefined],
    ['bộ câu thật của PR (rỗng)', APPROVED_EXTERNAL],
  ])('A3 — %s: mọi câu tới nhà cung cấp bên ngoài bị từ chối, kể cả câu không có từ khoá; không ghi gì', async (_n, approved) => {
    const s = setup({ approved });
    s.useVersion(extVersion());
    for (const t of [Q, 'Xin chào']) expect(await s.ask(t)).toEqual({ status: 'REJECTED', reason: 'INPUT_NOT_APPROVED_FOR_EXTERNAL' });
    expect(APPROVED_EXTERNAL.prompts).toHaveLength(0);
    expect(APPROVED_EXTERNAL.systemPrompts).toHaveLength(0);
    expect(s.w.runsById.size).toBe(0);
    expect(s.w.messages).toHaveLength(0);
    expect(s.ext.requests).toHaveLength(0);
  });

  it('model dự phòng là nhà cung cấp bên ngoài cũng kích hoạt chính sách (dù model chính trong tiến trình)', async () => {
    const s = setup();
    s.useVersion(agentVersion({ model: modelRef({ providerKey: 'local' }), fallbackModel: modelRef({ providerKey: 'ext', modelId: 'model-b' }) }));
    expect(await s.ask('Xin chào')).toEqual({ status: 'REJECTED', reason: 'INPUT_NOT_APPROVED_FOR_EXTERNAL' });
    expect(s.local.requests).toHaveLength(0);
  });

  it('câu trong bộ câu thử: gửi được; tin hỏi và tin trả lời mang lớp khai báo', async () => {
    const s = setup({ approved: approvedSet() });
    s.useVersion(extVersion());
    expect(await s.ask(Q)).toMatchObject({ status: 'SUCCEEDED', dataClasses: ['PUBLIC_KNOWLEDGE'] });
    expect(s.w.messages.map((m) => m.dataClasses)).toEqual([['PUBLIC_KNOWLEDGE'], ['PUBLIC_KNOWLEDGE']]);
    expect(s.ext.requests).toHaveLength(1);
    // Lượt sau trong cùng cuộc: lịch sử do nhà cung cấp bên ngoài sinh ra, câu trong bộ => gửi được, kèm lịch sử.
    expect((await s.ask(Q)).status).toBe('SUCCEEDED');
    expect(texts(sentHistory(s.ext, 1))).toEqual([Q, 'xong']);
  });

  it('A3 — câu trong bộ nhưng InputGuard nhận ra dữ liệu khách hàng => INPUT_NOT_ALLOWED_FOR_PROVIDER', async () => {
    const s = setup({ approved: approvedSet() });
    s.useVersion(extVersion());
    s.w.classifyInput = () => ({ dataClasses: ['CUSTOMER_DATA'] });
    expect(await s.ask(Q)).toEqual({ status: 'REJECTED', reason: 'INPUT_NOT_ALLOWED_FOR_PROVIDER' });
    expect(s.ext.requests).toHaveLength(0);
  });

  it('A3b — lời dẫn hệ thống chưa được duyệt => EGRESS_SYSTEM_PROMPT, không tạo lượt', async () => {
    const s = setup({ approved: approvedSet('Lời dẫn khác') });
    s.useVersion(extVersion());
    expect(await s.ask(Q)).toEqual({ status: 'REJECTED', reason: 'EGRESS_SYSTEM_PROMPT' });
    expect(s.w.runsById.size).toBe(0);
  });

  it('V3-SEC-02 — cuộc trò chuyện đã có câu trả lời của adapter giả: không gửi ra ngoài (EGRESS_HISTORY); cuộc trò chuyện SẠCH thì gửi được', async () => {
    const s = setup({ approved: approvedSet() });
    expect((await s.ask(Q)).status).toBe('SUCCEEDED'); // trả lời bởi adapter trong tiến trình
    s.useVersion(extVersion());
    expect(await s.ask(Q)).toEqual({ status: 'REJECTED', reason: 'EGRESS_HISTORY' });
    expect(s.ext.requests).toHaveLength(0);
    const clean = s.w.addConversation('sales', s.actor.employeeId);
    expect((await s.ask(Q, clean.id)).status).toBe('SUCCEEDED');
    expect(s.ext.requests).toHaveLength(1);
    expect(sentHistory(s.ext)).toEqual([]);
  });

  it('V3-SEC-01 — kiểm lại ĐÚNG yêu cầu ngay trước khi gửi: bộ câu đổi sau lần kiểm đầu => không gửi, lượt FAILED', async () => {
    const approved = approvedSet();
    const s = setup({ approved });
    s.useVersion(extVersion());
    const w = s.w;
    const runs: RunStorePort = Object.assign(Object.create(w) as RunStorePort, {
      begin: async (i: Parameters<RunStorePort['begin']>[0]) => {
        const r = await w.begin(i);
        approved.prompts.length = 0; // đổi sau lần kiểm trước khi tạo lượt
        return r;
      },
    });
    s.deps.runs = runs;
    expect(await s.ask(Q)).toMatchObject({ status: 'FAILED', errorCode: 'INPUT_NOT_APPROVED_FOR_EXTERNAL' });
    expect(s.ext.requests).toHaveLength(0);
    expect(w.onlyRun().status).toBe('FAILED');
  });

  it('V3-SEC-01 — chuyển sang model dự phòng: yêu cầu mới được kiểm lại trước khi gửi', async () => {
    const approved = approvedSet();
    const s = setup({ approved, ext: [{ fail: 'UNAVAILABLE', before: () => void (approved.systemPrompts.length = 0) }] });
    s.useVersion(extVersion({ fallbackModel: modelRef({ providerKey: 'ext2', modelId: 'model-b' }) }));
    expect(await s.ask(Q)).toMatchObject({ status: 'FAILED', errorCode: 'EGRESS_SYSTEM_PROMPT' });
    expect(s.ext.requests).toHaveLength(1);
    expect(s.ext2.requests).toHaveLength(0);
  });
});
