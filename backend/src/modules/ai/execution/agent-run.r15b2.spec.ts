import { randomUUID } from 'node:crypto';
import type { Actor } from '../../../common/auth/actor';
import { APPROVED_EXTERNAL } from '../guard/approved-external-prompts';
import { RuleInputGuard } from '../guard/input-guard';
import type { NeutralMessage } from '../provider/neutral';
import { AgentRunDeps, AgentRunResult, canViewStored, runAgentTurn } from './agent-run';
import type { BudgetRule, RunStatus } from './budget';
import type { DataClass, SourceRef } from './data-policy';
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
    // Lớp hợp lệ để gửi ra ngoài (PR290-R1-SEC-01): tin bị từ chối vì NGUỒN GỐC, không phải vì lớp rỗng.
    s.w.classifyInput = () => ({ dataClasses: ['PUBLIC_KNOWLEDGE'] });
    expect((await s.ask(Q)).status).toBe('SUCCEEDED'); // trả lời bởi adapter trong tiến trình
    expect(s.w.messages.map((m) => m.dataClasses)).toEqual([['PUBLIC_KNOWLEDGE'], ['PUBLIC_KNOWLEDGE']]);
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

  it('PR290-R1-SEC-01 — adapter giả đã bị tắt khỏi danh sách nhà cung cấp: lịch sử do nó sinh ra KHÔNG được coi là của bên ngoài', async () => {
    const s = setup({ approved: approvedSet() });
    // Lớp hợp lệ để gửi ra ngoài: bài này chỉ kiểm NGUỒN GỐC, không để tin bị loại vì lớp rỗng.
    s.w.classifyInput = () => ({ dataClasses: ['PUBLIC_KNOWLEDGE'] });
    expect((await s.ask(Q)).status).toBe('SUCCEEDED'); // lượt 1: adapter trong tiến trình 'local' trả lời
    // Lượt 2: cấu hình chuyển sang nhà cung cấp bên ngoài và 'local' không còn được đăng ký => khoá 'local' không tra được.
    s.useVersion(extVersion());
    s.deps.providers = registryOf(s.ext, s.ext2);
    expect(await s.ask(Q)).toEqual({ status: 'REJECTED', reason: 'EGRESS_HISTORY' });
    expect(s.ext.requests).toHaveLength(0);
  });

  it('PR290-R1-SEC-01 — chuyển dự phòng từ bên ngoài sang adapter giả: lượt ghi nhà cung cấp THỰC TẾ trả lời; lượt sau không gửi ra ngoài', async () => {
    const s = setup({ approved: approvedSet(), ext: [{ fail: 'UNAVAILABLE' }] });
    s.useVersion(extVersion({ fallbackModel: modelRef({ providerKey: 'local', modelId: 'model-local' }) }));
    expect((await s.ask(Q)).status).toBe('SUCCEEDED');
    // Model chính là 'ext' nhưng câu trả lời do 'local' sinh ra: dòng lượt ghi 'local', không ghi 'ext'.
    expect(s.w.onlyRun()).toMatchObject({ status: 'SUCCEEDED', closedBy: 'WORKER', providerKey: 'local', modelIdText: 'model-local', servedModels: ['model-local'] });
    s.useVersion(extVersion());
    expect(await s.ask(Q)).toEqual({ status: 'REJECTED', reason: 'EGRESS_HISTORY' });
    expect(s.ext.requests).toHaveLength(1); // chỉ lần gửi thất bại của lượt 1
  });

  it('PR290-R1-SEC-01 — chuyển dự phòng từ adapter giả sang bên ngoài (adapter giả hỏng trước khi trả lời): câu trả lời là của bên ngoài, lượt sau gửi được', async () => {
    const s = setup({ approved: approvedSet(), local: [{ fail: 'UNAVAILABLE' }] });
    s.useVersion(agentVersion({ model: modelRef({ providerKey: 'local' }), fallbackModel: modelRef({ providerKey: 'ext', modelId: 'model-b' }) }));
    expect((await s.ask(Q)).status).toBe('SUCCEEDED');
    expect(s.w.onlyRun()).toMatchObject({ providerKey: 'ext', modelIdText: 'model-b', servedModels: ['model-b'] });
    s.useVersion(agentVersion({ model: modelRef({ providerKey: 'ext', modelId: 'model-b' }) }));
    expect((await s.ask(Q)).status).toBe('SUCCEEDED');
    expect(texts(sentHistory(s.ext, 1))).toEqual([Q, 'xong']);
  });
});

// PR290-R1-SEC-02 / SEC-03: một luật xem tin đã lưu, dùng CHUNG cho màn hình lịch sử (getConversation) và ngữ cảnh model
// (loadHistory). Kiểm bằng quyền HIỆN TẠI ở mỗi lần đọc; không nhớ kết quả giữa các lần đọc.
describe('canViewStored — quyền xem tin đã lưu (PR290-R1-SEC-02, SEC-03)', () => {
  const custA: SourceRef = { type: 'customer', id: '11111111-1111-4111-8111-111111111111' };
  const custB: SourceRef = { type: 'customer', id: '22222222-2222-4222-8222-222222222222' };
  const view = (w: MemoryWorld, actor: Actor, dataClasses: DataClass[], sourceRefs: SourceRef[] = []) => canViewStored(actor, { dataClasses, sourceRefs }, w, w);
  const world = (classes: DataClass[]): { w: MemoryWorld; actor: Actor } => {
    const w = new MemoryWorld();
    const actor: Actor = { employeeId: randomUUID(), departmentId: null };
    w.allowClasses(actor.employeeId, classes);
    return { w, actor };
  };

  it('SEC-03 — chưa phân loại (lớp rỗng, không đối tượng nguồn) được xem như INTERNAL_KNOWLEDGE', async () => {
    const { w, actor } = world(['INTERNAL_KNOWLEDGE']);
    expect(await view(w, actor, [])).toBe(true);
    w.allowClasses(actor.employeeId, ['PUBLIC_KNOWLEDGE', 'CUSTOMER_DATA']); // mất quyền xem kiến thức nội bộ
    expect(await view(w, actor, [])).toBe(false);
  });

  it('SEC-03 — chưa phân loại nhưng gắn đối tượng nguồn: vẫn phải qua kiểm quyền theo đối tượng', async () => {
    const { w, actor } = world(['INTERNAL_KNOWLEDGE']);
    expect(await view(w, actor, [], [custA])).toBe(false);
    w.setReaders(custA, [actor.employeeId]);
    expect(await view(w, actor, [], [custA])).toBe(true);
  });

  it('SEC-02 — CUSTOMER_DATA không gắn khách cụ thể nào: không kiểm được quyền theo đối tượng => ẩn, dù được xem lớp', async () => {
    const { w, actor } = world(['INTERNAL_KNOWLEDGE', 'CUSTOMER_DATA']);
    expect(await view(w, actor, ['CUSTOMER_DATA'])).toBe(false);
  });

  it('SEC-02 — thu hồi quyền với MỘT khách cụ thể: tin về khách đó bị ẩn ở lần đọc kế tiếp, tin về khách khác vẫn hiện', async () => {
    const { w, actor } = world(['INTERNAL_KNOWLEDGE', 'CUSTOMER_DATA']);
    w.setReaders(custA, [actor.employeeId]);
    w.setReaders(custB, [actor.employeeId]);
    expect(await view(w, actor, ['CUSTOMER_DATA'], [custA])).toBe(true);
    expect(await view(w, actor, ['CUSTOMER_DATA'], [custA, custB])).toBe(true);
    w.setReaders(custA, []); // thu hồi quyền với khách A
    expect(await view(w, actor, ['CUSTOMER_DATA'], [custA])).toBe(false);
    expect(await view(w, actor, ['CUSTOMER_DATA'], [custA, custB])).toBe(false); // một nguồn không đọc được là ẩn cả tin
    expect(await view(w, actor, ['CUSTOMER_DATA'], [custB])).toBe(true);
  });

  it('SEC-02 — mất quyền xem lớp CUSTOMER_DATA: ẩn dù vẫn đọc được từng khách', async () => {
    const { w, actor } = world(['INTERNAL_KNOWLEDGE']);
    w.setReaders(custA, [actor.employeeId]);
    expect(await view(w, actor, ['CUSTOMER_DATA'], [custA])).toBe(false);
  });

  it('lớp Restricted không bao giờ hiện; lớp không được xem thì ẩn', async () => {
    const { w, actor } = world(['INTERNAL_KNOWLEDGE', 'PURCHASE_PRICE', 'GROSS_MARGIN', 'FINANCIAL_DATA']);
    for (const c of ['PURCHASE_PRICE', 'GROSS_MARGIN', 'FINANCIAL_DATA'] as const) expect(await view(w, actor, [c])).toBe(false);
    expect(await view(w, actor, ['SELLING_PRICE'])).toBe(false);
  });

  it('cổng truy cập ném lỗi hoặc trả giá trị không phải true => ẩn', async () => {
    const { w, actor } = world(['INTERNAL_KNOWLEDGE', 'CUSTOMER_DATA']);
    const throwing = { canRead: async (): Promise<boolean> => { throw new Error('hỏng'); } };
    expect(await canViewStored(actor, { dataClasses: ['CUSTOMER_DATA'], sourceRefs: [custA] }, w, throwing)).toBe(false);
    const odd = { canRead: async (): Promise<boolean> => 'yes' as unknown as boolean };
    expect(await canViewStored(actor, { dataClasses: ['CUSTOMER_DATA'], sourceRefs: [custA] }, w, odd)).toBe(false);
  });
});

// T1 (kế hoạch AI theo tab bản 2, Owner chốt Q4 ngày 10/12/2026): gõ tự do tới AI thật CHỈ trên bản thử. Ở tầng bộ chạy: câu
// ngoài bộ đã duyệt đi được tới nhà cung cấp bên ngoài khi bộ câu có freeTextClass; mọi chốt chặn khác vẫn áp.
describe('T1 — gõ tự do trên bản thử (freeTextClass) ở tầng bộ chạy', () => {
  const FREE_Q = 'Điều hòa 2HP dùng cho phòng bao nhiêu mét vuông?';
  const free = (): ApprovedExternal => ({ prompts: [], systemPrompts: [{ text: agentVersion().systemPrompt, dataClass: 'INTERNAL_KNOWLEDGE' }], freeTextClass: 'INTERNAL_KNOWLEDGE' });
  const extV = (): AgentVersion => agentVersion({ model: modelRef({ providerKey: 'ext' }) });

  it('câu tự do: gửi được, tin hỏi và tin trả lời mang lớp INTERNAL_KNOWLEDGE; lượt sau gửi kèm lịch sử', async () => {
    const s = setup({ approved: free() });
    s.useVersion(extV());
    expect(await s.ask(FREE_Q)).toMatchObject({ status: 'SUCCEEDED', dataClasses: ['INTERNAL_KNOWLEDGE'] });
    expect(s.w.messages.map((m) => m.dataClasses)).toEqual([['INTERNAL_KNOWLEDGE'], ['INTERNAL_KNOWLEDGE']]);
    expect((await s.ask('Còn máy 3HP thì sao?')).status).toBe('SUCCEEDED');
    expect(s.ext.requests).toHaveLength(2);
    expect(texts(sentHistory(s.ext, 1))).toEqual([FREE_Q, 'xong']);
  });

  it('câu hỏi giá đầu vào: InputGuard thật từ chối INPUT_RESTRICTED, không gọi nhà cung cấp, không ghi gì', async () => {
    const s = setup({ approved: free() });
    s.useVersion(extV());
    const deps: AgentRunDeps = { ...s.deps, inputGuard: new RuleInputGuard() };
    const r = await runAgentTurn(deps, { actor: s.actor, agentCode: 'sales', conversationId: s.conv.id, text: 'Đơn giá đầu vào của ống gió vải là bao nhiêu?', requestId: 'req-t1' });
    expect(r).toEqual({ status: 'REJECTED', reason: 'INPUT_RESTRICTED' });
    expect(s.ext.requests).toHaveLength(0);
    expect(s.w.messages).toHaveLength(0);
  });

  it('câu tự do có dữ liệu khách hàng: vẫn từ chối INPUT_NOT_ALLOWED_FOR_PROVIDER', async () => {
    const s = setup({ approved: free() });
    s.useVersion(extV());
    s.w.classifyInput = () => ({ dataClasses: ['CUSTOMER_DATA'] });
    expect(await s.ask(FREE_Q)).toEqual({ status: 'REJECTED', reason: 'INPUT_NOT_ALLOWED_FOR_PROVIDER' });
    expect(s.ext.requests).toHaveLength(0);
  });

  it('lời dẫn của phiên bản Agent không nằm trong bộ: vẫn từ chối EGRESS_SYSTEM_PROMPT', async () => {
    const s = setup({ approved: free() });
    s.useVersion(agentVersion({ model: modelRef({ providerKey: 'ext' }), systemPrompt: 'Lời dẫn khác chưa duyệt' }));
    expect(await s.ask(FREE_Q)).toEqual({ status: 'REJECTED', reason: 'EGRESS_SYSTEM_PROMPT' });
    expect(s.ext.requests).toHaveLength(0);
  });
});
