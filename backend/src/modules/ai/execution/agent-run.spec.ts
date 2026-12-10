import { randomUUID } from 'node:crypto';
import type { Actor } from '../../../common/auth/actor';
import type { AiProvider } from '../provider/ai-provider';
import { AgentRunDeps, AgentRunResult, RunLimits, runAgentTurn } from './agent-run';
import { costMicroUsd, reserveMicroUsd } from './budget';
import { DataClass, SourceRef } from './data-policy';
import { AgentVersion, ConversationRef } from './ports';
import { sweepOnce } from './sweeper';
import { MemoryWorld, PRICE, ScriptStep, ScriptedProvider, agentVersion, modelRef, registryOf } from './testing/memory-ports';
import { AgentTool, TOOL_TEXT, ToolRegistry, ToolResult } from './tool';

// Các bài T5, T11, T12, T14 (phần logic), T15 (phần logic) và một phần T1–T3 của docs/SISCOM_AI_R1_DB_PLAN.md mục 7.1,
// cùng các điểm của docs/SISCOM_AI_ARCHITECTURE_R0.md mục 14. Tất cả chạy với nhà cung cấp theo kịch bản và lớp lưu trữ
// trong bộ nhớ: không gọi mạng, không cần khoá, không tốn tiền.

const GLOBAL = { id: 'global-month', scopeType: 'GLOBAL' as const, agentCode: null, employeeId: null, period: 'MONTH' as const, maxCostMicroUsd: 1_000_000_000n, maxRuns: null };

type Args = { q: string };
const searchTool = (execute: AgentTool<Args>['execute'], over: Partial<AgentTool<Args>> = {}): AgentTool<Args> => ({
  code: 'crm.customer_search',
  description: 'Tìm khách hàng',
  inputSchema: { type: 'object', properties: { q: { type: 'string' } } },
  permissionCode: 'customer.read',
  dataClasses: ['CUSTOMER_DATA'],
  hasSideEffects: false,
  parseArgs: (input) => (typeof input.q === 'string' ? { q: input.q } : null),
  execute,
  ...over,
});

interface Setup {
  w: MemoryWorld;
  actor: Actor;
  conv: ConversationRef;
  provider: ScriptedProvider;
  version: AgentVersion;
  deps: AgentRunDeps;
  ask: (text?: string, over?: Partial<{ actor: Actor; conversationId: string; agentCode: 'sales' | 'knowledge' }>) => Promise<AgentRunResult>;
}

function setup(o: { script?: ScriptStep[]; version?: Partial<AgentVersion>; tools?: AgentTool<Args>[]; limits?: Partial<RunLimits>; extraProviders?: AiProvider[]; classes?: DataClass[] } = {}): Setup {
  const w = new MemoryWorld();
  const actor: Actor = { employeeId: randomUUID(), departmentId: null };
  w.grant(actor.employeeId, 'ai.sales.use');
  w.grant(actor.employeeId, 'customer.read', 'OWN');
  // Người dùng được Agent luôn xem được INTERNAL_KNOWLEDGE ở cổng thật (ai.*.use); tin chưa phân loại xem như lớp này (PR290-R1-SEC-03).
  w.allowClasses(actor.employeeId, o.classes ?? ['PUBLIC_KNOWLEDGE', 'INTERNAL_KNOWLEDGE', 'CUSTOMER_DATA', 'SELLING_PRICE']);
  w.budgets = [GLOBAL];
  const version = agentVersion(o.version);
  w.agents.set('sales', { code: 'sales', isEnabled: true, currentVersion: version });
  const conv = w.addConversation('sales', actor.employeeId);
  const provider = new ScriptedProvider('script', o.script ?? []);
  const tools = new ToolRegistry();
  for (const t of o.tools ?? []) tools.register(t);
  const deps: AgentRunDeps = { agents: w.agentPort, conversations: w.conversationPort, access: w, permissions: w, inputGuard: w.inputGuard, runs: w, tools, providers: registryOf(provider, ...(o.extraProviders ?? [])), workerId: 'w-1', now: w.now, limits: o.limits };
  const ask: Setup['ask'] = (text = 'Xin chào', over = {}) => runAgentTurn(deps, { actor: over.actor ?? actor, agentCode: over.agentCode ?? 'sales', conversationId: over.conversationId ?? conv.id, text, requestId: 'req-test' });
  return { w, actor, conv, provider, version, deps, ask };
}

const texts = (provider: ScriptedProvider, i: number): string => JSON.stringify(provider.requests[i].messages);

describe('các phép kiểm trước khi tạo lượt', () => {
  it.each([
    ['câu hỏi rỗng', (s: Setup) => s.ask('   '), 'EMPTY_INPUT'],
    ['câu hỏi quá dài', (s: Setup) => s.ask('a'.repeat(8_001)), 'INPUT_TOO_LONG'],
    ['cuộc trò chuyện không tồn tại', (s: Setup) => s.ask('x', { conversationId: randomUUID() }), 'CONVERSATION_NOT_FOUND'],
  ])('%s: từ chối, không tạo lượt, không gọi nhà cung cấp', async (_n, act, reason) => {
    const s = setup();
    expect(await act(s)).toEqual({ status: 'REJECTED', reason });
    expect(s.w.runsById.size).toBe(0);
    expect(s.w.messages).toHaveLength(0);
    expect(s.provider.requests).toHaveLength(0);
  });

  it('không có quyền dùng Agent: từ chối; quyền của Agent khác không dùng thay được', async () => {
    const s = setup();
    s.w.revoke(s.actor.employeeId, 'ai.sales.use');
    s.w.grant(s.actor.employeeId, 'ai.knowledge.use');
    expect(await s.ask()).toEqual({ status: 'REJECTED', reason: 'FORBIDDEN' });
    expect(s.provider.requests).toHaveLength(0);
    expect(s.w.runsById.size).toBe(0);
  });

  it('cuộc trò chuyện của người khác, hoặc của Agent khác, được trả lời y như không tồn tại', async () => {
    const s = setup();
    const other: Actor = { employeeId: randomUUID(), departmentId: null };
    s.w.grant(other.employeeId, 'ai.sales.use');
    expect(await s.ask('x', { actor: other })).toEqual({ status: 'REJECTED', reason: 'CONVERSATION_NOT_FOUND' });
    s.w.grant(s.actor.employeeId, 'ai.knowledge.use');
    s.w.agents.set('knowledge', { code: 'knowledge', isEnabled: true, currentVersion: agentVersion() });
    expect(await s.ask('x', { agentCode: 'knowledge' })).toEqual({ status: 'REJECTED', reason: 'CONVERSATION_NOT_FOUND' });
    expect(s.provider.requests).toHaveLength(0);
  });

  it('Agent bị tắt, chưa có phiên bản, hoặc model bị tắt: không chạy', async () => {
    const s = setup();
    s.w.agents.set('sales', { code: 'sales', isEnabled: false, currentVersion: s.version });
    expect(await s.ask()).toEqual({ status: 'REJECTED', reason: 'AGENT_UNAVAILABLE' });
    s.w.agents.set('sales', { code: 'sales', isEnabled: true, currentVersion: null });
    expect(await s.ask()).toEqual({ status: 'REJECTED', reason: 'AGENT_UNAVAILABLE' });
    s.w.agents.set('sales', { code: 'sales', isEnabled: true, currentVersion: agentVersion({ model: modelRef({ isEnabled: false }) }) });
    expect(await s.ask()).toEqual({ status: 'REJECTED', reason: 'AGENT_UNAVAILABLE' });
    s.w.agents.delete('sales');
    expect(await s.ask()).toEqual({ status: 'REJECTED', reason: 'AGENT_UNAVAILABLE' });
  });

  it('nhà cung cấp của model chưa được cấu hình: không chạy', async () => {
    const s = setup({ version: { model: modelRef({ providerKey: 'chua-co' }) } });
    expect(await s.ask()).toEqual({ status: 'REJECTED', reason: 'PROVIDER_NOT_CONFIGURED' });
    expect(s.w.runsById.size).toBe(0);
  });

  it('T14 (logic) — cuộc trò chuyện đang có lượt chạy: lượt thứ hai bị từ chối, không tạo lượt', async () => {
    let second: AgentRunResult | null = null;
    const s = setup({ script: [{ text: 'trả lời', before: async () => { second = await s.ask('câu thứ hai'); } }] });
    const first = await s.ask('câu thứ nhất');
    expect(second).toEqual({ status: 'REJECTED', reason: 'CONVERSATION_BUSY' });
    expect(first.status).toBe('SUCCEEDED');
    expect(s.w.runsById.size).toBe(1);
    expect(s.provider.requests).toHaveLength(1);
  });
});

describe('hạn mức', () => {
  it('không có dòng hạn mức toàn hệ thống: từ chối, nhà cung cấp không được gọi, không ghi tin nhắn', async () => {
    const s = setup();
    s.w.budgets = [];
    const r = await s.ask();
    expect(r).toMatchObject({ status: 'REFUSED_BUDGET', reason: 'NO_GLOBAL_BUDGET' });
    expect(s.provider.requests).toHaveLength(0);
    expect(s.w.messages).toHaveLength(0);
    expect(s.w.onlyRun()).toMatchObject({ status: 'REFUSED_BUDGET', costMicroUsd: 0n, reservedCostMicroUsd: 0n, errorCode: 'NO_GLOBAL_BUDGET' });
  });

  it('T5 — vượt hạn mức: từ chối TRƯỚC khi gọi nhà cung cấp; lượt bị từ chối không tính tiền, không tính số lượt', async () => {
    const s = setup();
    const reserve = reserveMicroUsd([PRICE], { maxCalls: s.version.maxToolRounds + 1, maxInputTokensPerCall: 64_000, maxOutputTokensPerCall: s.version.maxOutputTokens });
    // Trần vừa đủ một lượt giữ chỗ.
    s.w.budgets = [{ ...GLOBAL, maxCostMicroUsd: reserve, maxRuns: 2 }];
    expect((await s.ask('một')).status).toBe('SUCCEEDED');
    // Lượt một đã đóng: chỉ còn chiếm chi phí thật (nhỏ hơn phần giữ chỗ nhiều), nên lượt hai bị chặn vì không đủ chỗ giữ.
    const refused = await s.ask('hai');
    expect(refused).toMatchObject({ status: 'REFUSED_BUDGET', reason: 'BUDGET_EXCEEDED' });
    expect(s.provider.requests).toHaveLength(1);
    // Mở rộng trần chi phí: lượt bị từ chối không chiếm suất, nên còn đúng một lượt nữa theo trần số lượt.
    s.w.budgets = [{ ...GLOBAL, maxCostMicroUsd: reserve * 10n, maxRuns: 2 }];
    expect((await s.ask('ba')).status).toBe('SUCCEEDED');
    expect(await s.ask('bốn')).toMatchObject({ status: 'REFUSED_BUDGET', reason: 'BUDGET_EXCEEDED' });
    expect(s.provider.requests).toHaveLength(2);
    expect([...s.w.runsById.values()].map((r) => r.status)).toEqual(['SUCCEEDED', 'REFUSED_BUDGET', 'SUCCEEDED', 'REFUSED_BUDGET']);
  });

  it('T15 (logic) — lượt đang chạy giữ chỗ hạn mức: yêu cầu song song của cuộc trò chuyện khác bị từ chối', async () => {
    let parallel: AgentRunResult | null = null;
    const s = setup({ script: [{ text: 'xong', before: async () => { parallel = await s.ask('song song', { conversationId: other.id }); } }] });
    const other = s.w.addConversation('sales', s.actor.employeeId);
    const reserve = reserveMicroUsd([PRICE], { maxCalls: s.version.maxToolRounds + 1, maxInputTokensPerCall: 64_000, maxOutputTokensPerCall: s.version.maxOutputTokens });
    s.w.budgets = [{ ...GLOBAL, maxCostMicroUsd: reserve + reserve / 2n }];
    expect((await s.ask('trước')).status).toBe('SUCCEEDED');
    expect(parallel).toMatchObject({ status: 'REFUSED_BUDGET', reason: 'BUDGET_EXCEEDED' });
    expect(s.provider.requests).toHaveLength(1);
  });

  it('phần giữ chỗ tính cả model dự phòng đắt hơn', async () => {
    const pricey = { inputMicroUsdPerMtok: 20_000_000n, outputMicroUsdPerMtok: 100_000_000n };
    const s = setup({ version: { fallbackModel: modelRef({ modelId: 'model-b', price: pricey }) } });
    let reserved = 0n;
    s.provider['script'].push({ text: 'xong', before: () => { reserved = s.w.onlyRun().reservedCostMicroUsd; } });
    await s.ask();
    // 3 vòng công cụ + 1 câu trả lời cuối + 1 lần chuyển model dự phòng.
    expect(reserved).toBe(reserveMicroUsd([pricey], { maxCalls: 5, maxInputTokensPerCall: 64_000, maxOutputTokensPerCall: 500 }));
  });
});

describe('lượt chạy thành công', () => {
  it('ghi câu hỏi và câu trả lời; chi phí và token khớp số nhà cung cấp báo; lưu model thực tế đã trả lời', async () => {
    const s = setup({ script: [{ text: 'Chào anh.', usage: { inputTokens: 1_253, outputTokens: 292 } }] });
    const r = await s.ask('Xin chào');
    expect(r).toMatchObject({ status: 'SUCCEEDED', text: 'Chào anh.', truncated: false, inputTokens: 1_253, outputTokens: 292, costMicroUsd: costMicroUsd(PRICE, 1_253, 292), costUncertain: false, servedModel: 'model-a', dataClasses: [], sourceRefs: [], isReusable: true });
    const run = s.w.onlyRun();
    expect(run).toMatchObject({ status: 'SUCCEEDED', closedBy: 'WORKER', inputTokens: 1_253, outputTokens: 292, costMicroUsd: 5_426n, providerKey: 'script', modelIdText: 'model-a', servedModels: ['model-a'], servedModelUnknown: false, costUncertain: false, toolRounds: 0, errorCode: null, providerRequestId: 'req-1', requestId: 'req-test', agentVersionId: s.version.id, employeeId: s.actor.employeeId });
    expect(s.w.messages.map((m) => [m.seq, m.message.role, m.runId === run.id])).toEqual([[1, 'user', true], [2, 'assistant', true]]);
    const req = s.provider.requests[0];
    expect(req).toMatchObject({ model: 'model-a', system: s.version.systemPrompt, maxOutputTokens: 500, tools: [], requestId: `${run.id}:1` });
    expect(req.messages).toEqual([{ role: 'user', parts: [{ type: 'text', text: 'Xin chào' }] }]);
  });

  it('PR284-R2-AUDIT-01 — tên có hậu tố phiên bản của model đã yêu cầu KHÔNG được suy ra là cùng đơn giá: ghi tên thực tế, tính theo đơn giá cao nhất, chi phí chưa xác định', async () => {
    const pricey = { inputMicroUsdPerMtok: 20_000_000n, outputMicroUsdPerMtok: 100_000_000n };
    const s = setup({ script: [{ text: 'ok', servedModel: 'model-a-20261201' }], version: { fallbackModel: modelRef({ modelId: 'model-b', price: pricey }) } });
    const r = await s.ask();
    expect(r).toMatchObject({ status: 'SUCCEEDED', servedModel: 'model-a-20261201', costUncertain: true, costMicroUsd: costMicroUsd(pricey, 100, 20) });
    expect(s.w.onlyRun()).toMatchObject({ modelIdText: 'model-a', servedModels: ['model-a-20261201'], servedModelUnknown: false, costUncertain: true });
  });

  it('PR284-R2-AUDIT-01 — adapter khai ánh xạ đã xác minh cho đúng model đã yêu cầu: tính theo đơn giá của model đó, chi phí xác định', async () => {
    const s = setup({ script: [{ text: 'ok', servedModel: 'model-a-20261201' }, { text: 'ok', servedModel: 'model-a-20270101' }] });
    (s.provider as { verifiedServedModels?: unknown }).verifiedServedModels = { 'model-a': ['model-a-20261201'], 'model-khac': ['model-a-20270101'] };
    expect(await s.ask('một')).toMatchObject({ status: 'SUCCEEDED', servedModel: 'model-a-20261201', costUncertain: false, costMicroUsd: costMicroUsd(PRICE, 100, 20) });
    // Mã chỉ được xác minh cho một model KHÁC thì không áp dụng.
    expect(await s.ask('hai')).toMatchObject({ status: 'SUCCEEDED', servedModel: 'model-a-20270101', costUncertain: true });
  });

  it('PR284-R2-AUDIT-01 — ánh xạ khai sai dạng thì không khớp gì (không ném lỗi, không coi là cùng giá)', async () => {
    for (const bad of [null, 'model-a-20261201', { 'model-a': 'model-a-20261201' }, { 'model-a': null }]) {
      const s = setup({ script: [{ text: 'ok', servedModel: 'model-a-20261201' }] });
      (s.provider as { verifiedServedModels?: unknown }).verifiedServedModels = bad;
      expect(await s.ask()).toMatchObject({ status: 'SUCCEEDED', costUncertain: true });
    }
  });

  it('PR284-R1-AUDIT-01 — nhà cung cấp không báo model: KHÔNG coi model đã yêu cầu là model thực tế; chi phí chưa xác định', async () => {
    const pricey = { inputMicroUsdPerMtok: 20_000_000n, outputMicroUsdPerMtok: 100_000_000n };
    const s = setup({ script: [{ text: 'ok', servedModel: null }], version: { fallbackModel: modelRef({ modelId: 'model-b', price: pricey }) } });
    const r = await s.ask();
    expect(r).toMatchObject({ status: 'SUCCEEDED', servedModel: null, costUncertain: true, costMicroUsd: costMicroUsd(pricey, 100, 20) });
    expect(s.w.onlyRun()).toMatchObject({ modelIdText: 'model-a', servedModels: [], servedModelUnknown: true, costUncertain: true });
  });

  it('PR284-R1-AUDIT-01 — nhà cung cấp tự chuyển sang model khác: ghi model thực tế, tính theo đơn giá cao nhất của cấu hình, giữ phần giữ chỗ', async () => {
    const pricey = { inputMicroUsdPerMtok: 20_000_000n, outputMicroUsdPerMtok: 100_000_000n };
    const s = setup({ script: [{ text: 'ok', servedModel: 'model-du-phong-cua-nha-cung-cap' }], version: { fallbackModel: modelRef({ modelId: 'model-b', price: pricey }) } });
    const r = await s.ask();
    expect(r).toMatchObject({ status: 'SUCCEEDED', servedModel: 'model-du-phong-cua-nha-cung-cap', costUncertain: true, costMicroUsd: costMicroUsd(pricey, 100, 20) });
    const run = s.w.onlyRun();
    expect(run).toMatchObject({ modelIdText: 'model-a', servedModels: ['model-du-phong-cua-nha-cung-cap'], servedModelUnknown: false, costUncertain: true });
    // Tên chỉ giống phần đầu thì không coi là khớp.
    const s2 = setup({ script: [{ text: 'ok', servedModel: 'model-ab' }] });
    expect(await s2.ask()).toMatchObject({ status: 'SUCCEEDED', costUncertain: true });
  });

  it('câu trả lời bị cắt vì hết token vẫn được lưu và đánh dấu', async () => {
    const s = setup({ script: [{ text: 'dở dang', finishReason: 'max_tokens' }] });
    expect(await s.ask()).toMatchObject({ status: 'SUCCEEDED', truncated: true, text: 'dở dang' });
  });

  it('lượt sau nhìn thấy lượt trước qua lịch sử đã lưu của SISCOM', async () => {
    const s = setup({ script: [{ text: 'Trả lời một' }, { text: 'Trả lời hai' }] });
    await s.ask('Câu một');
    await s.ask('Câu hai');
    expect(s.provider.requests[1].messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(texts(s.provider, 1)).toContain('Trả lời một');
  });

  it('lịch sử vượt số lượt tối đa: bỏ lượt cũ nhất trước', async () => {
    const s = setup({ limits: { maxHistoryTurns: 2 } });
    for (const q of ['một', 'hai', 'ba', 'bốn']) await s.ask(`câu ${q}`);
    const sent = texts(s.provider, 3);
    expect(sent).not.toContain('câu một');
    expect(sent).toContain('câu hai');
    expect(sent).toContain('câu ba');
    expect(s.provider.requests[3].messages).toHaveLength(5);
  });
});

describe('công cụ trong lượt chạy', () => {
  const ref: SourceRef = { type: 'customer', id: randomUUID() };
  const found = async (): Promise<ToolResult> => ({ output: 'Công ty Thử Nghiệm A', dataClasses: ['CUSTOMER_DATA'], sourceRefs: [ref], rowCount: 1 });

  it('không có quyền thì model không hề được đưa công cụ', async () => {
    const s = setup({ tools: [searchTool(found)], version: { toolCodes: ['crm.customer_search'] } });
    s.w.revoke(s.actor.employeeId, 'customer.read');
    await s.ask();
    expect(s.provider.requests[0].tools).toEqual([]);
  });

  it('model không dùng được công cụ thì không đưa công cụ nào', async () => {
    const s = setup({ tools: [searchTool(found)], version: { toolCodes: ['crm.customer_search'], model: modelRef({ supportsTools: false }) } });
    await s.ask();
    expect(s.provider.requests[0].tools).toEqual([]);
  });

  it('một vòng công cụ: kết quả quay lại model, nhật ký công cụ được ghi, câu trả lời thừa hưởng lớp dữ liệu và nguồn', async () => {
    const s = setup({ tools: [searchTool(found)], version: { toolCodes: ['crm.customer_search'] }, script: [{ toolCalls: [{ name: 'crm_customer_search', input: { q: 'Thử Nghiệm' } }] }, { text: 'Tìm thấy một khách.' }] });
    s.w.setReaders(ref, [s.actor.employeeId]);
    const r = await s.ask('Tìm khách Thử Nghiệm');
    expect(r).toMatchObject({ status: 'SUCCEEDED', dataClasses: ['CUSTOMER_DATA'], sourceRefs: [ref], isReusable: true });
    expect(s.provider.requests[0].tools.map((t) => t.name)).toEqual(['crm_customer_search']);
    expect(s.provider.requests[1].messages.map((m) => m.role)).toEqual(['user', 'assistant', 'tool']);
    expect(texts(s.provider, 1)).toContain('Công ty Thử Nghiệm A');
    const run = s.w.onlyRun();
    expect(run).toMatchObject({ toolRounds: 1, dataClasses: ['CUSTOMER_DATA'], inputTokens: 200, outputTokens: 40 });
    expect(s.w.toolCalls).toHaveLength(1);
    expect(s.w.toolCalls[0]).toMatchObject({ runId: run.id, seq: 1, toolCode: 'crm.customer_search', scope: 'OWN', allowed: true, outcome: 'OK', rowCount: 1, argsRedacted: { argCount: 1 } });
    // Mọi tin nhắn sinh ra trong lượt (lời gọi công cụ, kết quả, câu trả lời) mang cùng nguồn; câu hỏi của người dùng thì không.
    expect(s.w.messages.map((m) => [m.message.role, m.dataClasses, m.sourceRefs.length])).toEqual([['user', [], 0], ['assistant', ['CUSTOMER_DATA'], 1], ['tool', ['CUSTOMER_DATA'], 1], ['assistant', ['CUSTOMER_DATA'], 1]]);
  });

  it('quyền bị thu hồi giữa lượt: công cụ không chạy, model nhận lời từ chối, nhật ký ghi lần bị từ chối', async () => {
    const execute = jest.fn(found);
    const s = setup({ tools: [searchTool(execute)], version: { toolCodes: ['crm.customer_search'] } });
    s.provider['script'].push({ toolCalls: [{ name: 'crm_customer_search', input: { q: 'x' } }], before: () => s.w.revoke(s.actor.employeeId, 'customer.read') }, { text: 'Em không tra được.' });
    const r = await s.ask();
    expect(r.status).toBe('SUCCEEDED');
    expect(execute).not.toHaveBeenCalled();
    expect(texts(s.provider, 1)).toContain(TOOL_TEXT.DENIED);
    expect(s.w.toolCalls[0]).toMatchObject({ allowed: false, outcome: 'DENIED', scope: null });
  });

  it('giới hạn cứng số vòng công cụ: model không tự kéo dài lượt được', async () => {
    const execute = jest.fn(found);
    const loop: ScriptStep = { toolCalls: [{ name: 'crm_customer_search', input: { q: 'x' } }] };
    const s = setup({ tools: [searchTool(execute)], version: { toolCodes: ['crm.customer_search'], maxToolRounds: 2 }, script: [loop, loop, loop, loop] });
    const r = await s.ask();
    expect(r).toMatchObject({ status: 'FAILED', errorCode: 'TOOL_ROUNDS_EXCEEDED' });
    expect(execute).toHaveBeenCalledTimes(2);
    expect(s.provider.requests).toHaveLength(3);
    const run = s.w.onlyRun();
    expect(run).toMatchObject({ status: 'FAILED', toolRounds: 2, inputTokens: 300, outputTokens: 60, costMicroUsd: costMicroUsd(PRICE, 100, 20) * 3n });
    // Lượt hỏng không để lại tin nhắn nào của Agent.
    expect(s.w.messages.map((m) => m.message.role)).toEqual(['user']);
  });

  it('nhiều lời gọi trong một vòng: chạy lần lượt, đánh số nhật ký liên tục', async () => {
    const s = setup({ tools: [searchTool(found)], version: { toolCodes: ['crm.customer_search'] }, script: [{ toolCalls: [{ name: 'crm_customer_search', input: { q: 'a' } }, { name: 'crm_customer_search', input: { q: 5 as unknown as string } }] }, { text: 'xong' }] });
    await s.ask();
    expect(s.w.toolCalls.map((c) => [c.seq, c.outcome])).toEqual([[1, 'OK'], [2, 'BAD_ARGS']]);
    expect(s.provider.requests[1].messages[2].parts).toHaveLength(2);
  });

  it('kết quả mang lớp Restricted không bao giờ được gửi ra nhà cung cấp, và lượt đó không được nạp lại', async () => {
    const quote: SourceRef = { type: 'quote', id: randomUUID() };
    const cost = searchTool(async () => ({ output: 'giá mua 987654321', dataClasses: ['PURCHASE_PRICE'], sourceRefs: [quote], rowCount: 1 }), { code: 'quote.cost_lookup', permissionCode: 'quote.cost', dataClasses: ['PURCHASE_PRICE'] });
    const s = setup({ tools: [cost], version: { toolCodes: ['quote.cost_lookup'] }, classes: ['CUSTOMER_DATA', 'PURCHASE_PRICE'], script: [{ toolCalls: [{ name: 'quote_cost_lookup', input: { q: 'x' } }] }, { text: 'Anh xem giá mua trực tiếp trên CRM.' }, { text: 'Lượt sau.' }] });
    s.w.grant(s.actor.employeeId, 'quote.cost');
    s.w.setReaders(quote, [s.actor.employeeId]);
    const r = await s.ask('Giá mua bao nhiêu?');
    expect(r).toMatchObject({ status: 'SUCCEEDED', dataClasses: ['PURCHASE_PRICE'] });
    await s.ask('Câu tiếp');
    const everything = JSON.stringify(s.provider.requests);
    expect(everything).not.toContain('987654321');
    expect(texts(s.provider, 1)).toContain(TOOL_TEXT.RESTRICTED);
    // Lượt có dấu vết Restricted bị bỏ khỏi ngữ cảnh của lượt sau.
    expect(s.provider.requests[2].messages).toEqual([{ role: 'user', parts: [{ type: 'text', text: 'Câu tiếp' }] }]);
    expect(JSON.stringify(s.w.messages)).not.toContain('987654321');
  });

  it('lớp lưu trữ ném lỗi khi ghi nhật ký công cụ: lượt đóng FAILED với mã cố định, thông điệp gốc không lọt ra', async () => {
    const s = setup({ tools: [searchTool(found)], version: { toolCodes: ['crm.customer_search'] }, script: [{ toolCalls: [{ name: 'crm_customer_search', input: { q: 'x' } }] }] });
    s.w.failAppendToolCall = true;
    const r = await s.ask();
    expect(r).toEqual({ status: 'FAILED', runId: s.w.onlyRun().id, errorCode: 'INTERNAL' });
    expect(JSON.stringify(r)).not.toContain('lỗi lưu trữ giả');
    expect(s.w.onlyRun()).toMatchObject({ status: 'FAILED', errorCode: 'INTERNAL', costMicroUsd: costMicroUsd(PRICE, 100, 20) });
  });
});

describe('kiểm lại quyền với lịch sử (mục 5.3a)', () => {
  const ref: SourceRef = { type: 'customer', id: randomUUID() };
  const turnWithCustomer = (sourceRefs: SourceRef[] | null): Setup => {
    const s = setup({
      tools: [searchTool(async () => ({ output: 'Chi tiết khách Bí Mật Kinh Doanh', dataClasses: ['CUSTOMER_DATA'], sourceRefs, rowCount: 1 }))],
      version: { toolCodes: ['crm.customer_search'] },
      script: [{ toolCalls: [{ name: 'crm_customer_search', input: { q: 'x' } }] }, { text: 'Khách này là Bí Mật Kinh Doanh.' }, { text: 'Lượt hai.' }, { text: 'Lượt ba.' }],
    });
    s.w.setReaders(ref, [s.actor.employeeId]);
    return s;
  };

  it('còn quyền với mọi nguồn: lượt cũ được nạp lại nguyên vẹn, và lượt mới thừa hưởng nguồn của nó', async () => {
    const s = turnWithCustomer([ref]);
    await s.ask('Câu một');
    const r = await s.ask('Câu hai');
    expect(s.provider.requests[2].messages.map((m) => m.role)).toEqual(['user', 'assistant', 'tool', 'assistant', 'user']);
    expect(texts(s.provider, 2)).toContain('Bí Mật Kinh Doanh');
    expect(r).toMatchObject({ status: 'SUCCEEDED', dataClasses: ['CUSTOMER_DATA'], sourceRefs: [ref], isReusable: true });
  });

  it('T11 — khách đổi người phụ trách: nội dung cũ không còn được nạp, dù vẫn nằm trong cuộc trò chuyện của người hỏi', async () => {
    const s = turnWithCustomer([ref]);
    await s.ask('Câu một');
    const stored = s.w.messages.length;
    s.w.setReaders(ref, [randomUUID()]);
    const r = await s.ask('Câu hai');
    expect(s.provider.requests[2].messages).toEqual([{ role: 'user', parts: [{ type: 'text', text: 'Câu hai' }] }]);
    expect(texts(s.provider, 2)).not.toContain('Bí Mật');
    expect(r).toMatchObject({ status: 'SUCCEEDED', dataClasses: [], sourceRefs: [] });
    // Lịch sử đã lưu không bị xoá hay sửa: chỉ không được gửi đi.
    expect(s.w.messages.length).toBe(stored + 2);
    // Được cấp lại quyền thì nội dung cũ dùng lại được (kiểm ở MỖI lượt, không ghi nhớ kết quả cũ).
    s.w.setReaders(ref, [s.actor.employeeId]);
    await s.ask('Câu ba');
    expect(texts(s.provider, 3)).toContain('Bí Mật Kinh Doanh');
    expect(texts(s.provider, 3)).toContain('Câu hai');
  });

  it('mất quyền xem lớp dữ liệu: lượt cũ mang lớp đó không còn được nạp', async () => {
    const s = turnWithCustomer([ref]);
    await s.ask('Câu một');
    s.w.allowClasses(s.actor.employeeId, ['PUBLIC_KNOWLEDGE']);
    s.w.revoke(s.actor.employeeId, 'customer.read');
    await s.ask('Câu hai');
    expect(texts(s.provider, 2)).not.toContain('Bí Mật');
  });

  it('T12 — công cụ không liệt kê được nguồn: lượt đó không tái dùng, lượt sau không nhìn thấy', async () => {
    const s = turnWithCustomer(null);
    const r = await s.ask('Câu một');
    expect(r).toMatchObject({ status: 'SUCCEEDED', isReusable: false, sourceRefs: [] });
    expect(s.w.messages.filter((m) => m.message.role !== 'user').every((m) => !m.isReusable)).toBe(true);
    await s.ask('Câu hai');
    expect(s.provider.requests[2].messages).toHaveLength(1);
    expect(texts(s.provider, 2)).not.toContain('Bí Mật');
  });

  it('lượt hỏng hoặc dở dang (chỉ có câu hỏi) không được nạp lại', async () => {
    const s = setup({ script: [{ fail: 'AUTH' }, { text: 'ổn' }] });
    expect((await s.ask('Câu hỏng')).status).toBe('FAILED');
    await s.ask('Câu sau');
    expect(texts(s.provider, 1)).not.toContain('Câu hỏng');
  });
});

describe('lỗi nhà cung cấp, model dự phòng, hạn thời gian', () => {
  it('lỗi không tạm thời: đóng FAILED với mã theo loại lỗi, không thử model dự phòng', async () => {
    const s = setup({ script: [{ fail: 'AUTH' }], version: { fallbackModel: modelRef({ modelId: 'model-b' }) } });
    expect(await s.ask()).toMatchObject({ status: 'FAILED', errorCode: 'PROVIDER_AUTH' });
    expect(s.provider.requests).toHaveLength(1);
    expect(s.w.onlyRun()).toMatchObject({ status: 'FAILED', errorCode: 'PROVIDER_AUTH', costMicroUsd: 0n, modelIdText: 'model-a', servedModels: [], costUncertain: false });
    expect(s.w.messages.map((m) => m.message.role)).toEqual(['user']);
  });

  it('lỗi tạm thời, không có model dự phòng: đóng FAILED', async () => {
    const s = setup({ script: [{ fail: 'RATE_LIMITED' }] });
    expect(await s.ask()).toMatchObject({ status: 'FAILED', errorCode: 'PROVIDER_RATE_LIMITED' });
  });

  it('lỗi tạm thời, có model dự phòng: thử đúng một lần; chi phí tính theo giá model dự phòng; ghi model thực tế', async () => {
    const cheap = { inputMicroUsdPerMtok: 1_000_000n, outputMicroUsdPerMtok: 1_000_000n };
    const backup = new ScriptedProvider('backup', [{ text: 'Trả lời từ model dự phòng.', usage: { inputTokens: 1_000, outputTokens: 1_000 } }]);
    const s = setup({ script: [{ fail: 'UNAVAILABLE' }], extraProviders: [backup], version: { fallbackModel: modelRef({ providerKey: 'backup', modelId: 'model-b', price: cheap }) } });
    const r = await s.ask();
    // Lời gọi tới model chính hỏng vì mất kết nối: có thể đã bị tính tiền => chi phí của cả lượt chưa xác định.
    expect(r).toMatchObject({ status: 'SUCCEEDED', servedModel: 'model-b', costMicroUsd: 2_000n, costUncertain: true });
    expect(backup.requests).toHaveLength(1);
    expect(backup.requests[0].model).toBe('model-b');
    expect(s.w.onlyRun()).toMatchObject({ providerKey: 'backup', modelIdText: 'model-b', servedModels: ['model-b'], costMicroUsd: 2_000n, costUncertain: true });
  });

  it('model dự phòng cũng lỗi: không thử lần ba', async () => {
    const backup = new ScriptedProvider('backup', [{ fail: 'UNAVAILABLE' }, { text: 'không được tới đây' }]);
    const s = setup({ script: [{ fail: 'TIMEOUT' }, { text: 'không được tới đây' }], extraProviders: [backup], version: { fallbackModel: modelRef({ providerKey: 'backup', modelId: 'model-b' }) } });
    expect(await s.ask()).toMatchObject({ status: 'FAILED', errorCode: 'PROVIDER_UNAVAILABLE' });
    expect(s.provider.requests).toHaveLength(1);
    expect(backup.requests).toHaveLength(1);
  });

  it('model dự phòng bị tắt hoặc nhà cung cấp của nó chưa cấu hình: coi như không có', async () => {
    const s = setup({ script: [{ fail: 'UNAVAILABLE' }], version: { fallbackModel: modelRef({ providerKey: 'chua-co', modelId: 'model-b' }) } });
    expect(await s.ask()).toMatchObject({ status: 'FAILED', errorCode: 'PROVIDER_UNAVAILABLE' });
    const s2 = setup({ script: [{ fail: 'UNAVAILABLE' }, { text: 'không tới' }], version: { fallbackModel: modelRef({ modelId: 'model-b', isEnabled: false }) } });
    expect(await s2.ask()).toMatchObject({ status: 'FAILED' });
    expect(s2.provider.requests).toHaveLength(1);
  });

  it('nhà cung cấp từ chối trả lời: FAILED, vẫn ghi chi phí của lời gọi đó', async () => {
    const s = setup({ script: [{ text: '', finishReason: 'refused' }] });
    expect(await s.ask()).toMatchObject({ status: 'FAILED', errorCode: 'PROVIDER_REFUSED' });
    expect(s.w.onlyRun().costMicroUsd).toBe(costMicroUsd(PRICE, 100, 20));
  });

  it('câu trả lời rỗng: FAILED', async () => {
    const s = setup({ script: [{ text: '  ' }] });
    expect(await s.ask()).toMatchObject({ status: 'FAILED', errorCode: 'EMPTY_ANSWER' });
    const s2 = setup({ script: [{ text: '', finishReason: 'max_tokens' }] });
    expect(await s2.ask()).toMatchObject({ status: 'FAILED', errorCode: 'OUTPUT_TRUNCATED' });
  });

  it('ngữ cảnh vượt trần kích thước: dừng trước khi gọi nhà cung cấp', async () => {
    const s = setup({ limits: { maxContextBytes: 300 } });
    expect(await s.ask('a'.repeat(400))).toMatchObject({ status: 'FAILED', errorCode: 'CONTEXT_TOO_LARGE' });
    expect(s.provider.requests).toHaveLength(0);
  });

  it('quá hạn chót giữa các vòng: đóng TIMED_OUT, không gọi nhà cung cấp thêm', async () => {
    const s = setup({ tools: [searchTool(async () => ({ output: 'x', dataClasses: [], sourceRefs: [], rowCount: 0 }))], version: { toolCodes: ['crm.customer_search'], timeoutSeconds: 30 } });
    s.provider['script'].push({ toolCalls: [{ name: 'crm_customer_search', input: { q: 'x' } }], before: () => s.w.advance(31_000) }, { text: 'không được tới đây' });
    const r = await s.ask();
    expect(r).toMatchObject({ status: 'TIMED_OUT', errorCode: 'DEADLINE' });
    expect(s.provider.requests).toHaveLength(1);
    // Hết giờ thì công cụ cũng không được chạy.
    expect(s.w.toolCalls[0]).toMatchObject({ outcome: 'TIMEOUT' });
    expect(s.w.onlyRun()).toMatchObject({ status: 'TIMED_OUT', closedBy: 'WORKER' });
    expect(s.w.messages.map((m) => m.message.role)).toEqual(['user']);
  });
});

describe('lượt bị bộ quét đóng trong lúc đang xử lý (T3)', () => {
  it('bộ quét đóng trước: câu trả lời đến muộn bị bỏ, không ghi tin nhắn, không ghi đè trạng thái', async () => {
    const s = setup({ version: { timeoutSeconds: 30 } });
    s.provider['script'].push({ text: 'Câu trả lời đến muộn.', before: async () => { s.w.advance(31_000); await sweepOnce(s.w, s.w.now()); } });
    const r = await s.ask();
    expect(r).toEqual({ status: 'CLOSED_EXTERNALLY', runId: s.w.onlyRun().id });
    expect(s.w.onlyRun()).toMatchObject({ status: 'TIMED_OUT', closedBy: 'SWEEPER', errorCode: 'SWEEP_DEADLINE', costMicroUsd: 0n });
    expect(s.w.messages.map((m) => m.message.role)).toEqual(['user']);
    expect(JSON.stringify(s.w.messages)).not.toContain('đến muộn');
  });

  it('bộ quét đóng giữa hai vòng công cụ: bộ chạy dừng, không gọi nhà cung cấp lần nữa', async () => {
    const s = setup({ tools: [searchTool(async () => ({ output: 'x', dataClasses: [], sourceRefs: [], rowCount: 0 }))], version: { toolCodes: ['crm.customer_search'], timeoutSeconds: 300 } });
    s.provider['script'].push({ toolCalls: [{ name: 'crm_customer_search', input: { q: 'x' } }], before: async () => { s.w.advance(90_000); await sweepOnce(s.w, s.w.now()); } }, { text: 'không được tới đây' });
    const r = await s.ask();
    expect(r.status).toBe('CLOSED_EXTERNALLY');
    expect(s.provider.requests).toHaveLength(1);
    expect(s.w.onlyRun()).toMatchObject({ status: 'ABANDONED', closedBy: 'SWEEPER' });
  });

  it('sau khi lượt treo được đóng, cuộc trò chuyện dùng lại được', async () => {
    const s = setup({ version: { timeoutSeconds: 30 } });
    s.provider['script'].push({ text: 'muộn', before: async () => { s.w.advance(31_000); await sweepOnce(s.w, s.w.now()); } }, { text: 'Lượt mới.' });
    await s.ask('một');
    expect(await s.ask('hai')).toMatchObject({ status: 'SUCCEEDED', text: 'Lượt mới.' });
  });
});

describe('PR284-R1-COST-01 — giữ chỗ hạn mức cho mọi lần gửi có thể bị tính tiền', () => {
  const reservedOf = async (s: Setup): Promise<bigint> => {
    let reserved = 0n;
    s.provider['script'].push({ text: 'xong', before: () => { reserved = s.w.onlyRun().reservedCostMicroUsd; } });
    await s.ask();
    return reserved;
  };
  const size = { maxInputTokensPerCall: 64_000, maxOutputTokensPerCall: 500 };

  it('adapter tự gửi lại tối đa 3 lần mỗi lời gọi: giữ chỗ gấp 3', async () => {
    const s = setup();
    (s.provider as { maxAttemptsPerCall?: number }).maxAttemptsPerCall = 3;
    expect(await reservedOf(s)).toBe(reserveMicroUsd([PRICE], { maxCalls: 12, ...size }));
  });

  it('có model dự phòng ở nhà cung cấp khác, adapter của nó gửi lại nhiều hơn: lấy số lớn hơn và giá cao hơn', async () => {
    const pricey = { inputMicroUsdPerMtok: 20_000_000n, outputMicroUsdPerMtok: 100_000_000n };
    const backup = new ScriptedProvider('backup', [], 3);
    const s = setup({ extraProviders: [backup], version: { maxToolRounds: 2, fallbackModel: modelRef({ providerKey: 'backup', modelId: 'model-b', price: pricey }) } });
    // (2 vòng công cụ + 1 câu trả lời + 1 lần chuyển model) × 3 lần gửi.
    expect(await reservedOf(s)).toBe(reserveMicroUsd([pricey], { maxCalls: 12, ...size }));
  });

  it('adapter khai số lần gửi sai dạng: giữ chỗ theo trần 10 lần (thà giữ dư)', async () => {
    const s = setup({ version: { maxToolRounds: 0 } });
    (s.provider as { maxAttemptsPerCall?: number }).maxAttemptsPerCall = 0;
    expect(await reservedOf(s)).toBe(reserveMicroUsd([PRICE], { maxCalls: 10, ...size }));
  });

  it('hạn mức đủ cho cách tính cũ nhưng không đủ cho số lần gửi thật: từ chối trước khi gọi nhà cung cấp', async () => {
    const s = setup();
    (s.provider as { maxAttemptsPerCall?: number }).maxAttemptsPerCall = 3;
    s.w.budgets = [{ ...GLOBAL, maxCostMicroUsd: reserveMicroUsd([PRICE], { maxCalls: 4, ...size }) }];
    expect(await s.ask()).toMatchObject({ status: 'REFUSED_BUDGET', reason: 'BUDGET_EXCEEDED' });
    expect(s.provider.requests).toHaveLength(0);
  });
});

describe('PR284-R1-COST-02 — lượt hỏng mà chi phí chưa xác định không nhả phần giữ chỗ', () => {
  const size = { maxCalls: 4, maxInputTokensPerCall: 64_000, maxOutputTokensPerCall: 500 };
  const reserve = reserveMicroUsd([PRICE], size);

  it.each(['TIMEOUT', 'UNAVAILABLE', 'RATE_LIMITED', 'BAD_RESPONSE'] as const)('lỗi %s: có thể đã bị tính tiền => giữ nguyên phần giữ chỗ, lượt sau bị chặn', async (kind) => {
    const s = setup({ script: [{ fail: kind }, { text: 'không được tới đây' }] });
    s.w.budgets = [{ ...GLOBAL, maxCostMicroUsd: reserve + reserve / 2n }];
    expect(await s.ask('một')).toMatchObject({ status: 'FAILED', errorCode: `PROVIDER_${kind}` });
    expect(s.w.onlyRun()).toMatchObject({ status: 'FAILED', costMicroUsd: 0n, costUncertain: true, reservedCostMicroUsd: reserve });
    expect(await s.ask('hai')).toMatchObject({ status: 'REFUSED_BUDGET', reason: 'BUDGET_EXCEEDED' });
    expect(s.provider.requests).toHaveLength(1);
  });

  it('lỗi AUTH: yêu cầu chắc chắn chưa được xử lý => nhả phần giữ chỗ, lượt sau chạy được', async () => {
    const s = setup({ script: [{ fail: 'AUTH' }, { text: 'ổn' }] });
    s.w.budgets = [{ ...GLOBAL, maxCostMicroUsd: reserve + reserve / 2n }];
    expect(await s.ask('một')).toMatchObject({ status: 'FAILED', errorCode: 'PROVIDER_AUTH' });
    expect(await s.ask('hai')).toMatchObject({ status: 'SUCCEEDED', costUncertain: false });
  });

  it('lượt hỏng vì lý do của SISCOM sau khi mọi lời gọi đã có số token (quá số vòng công cụ): chi phí xác định', async () => {
    const loop: ScriptStep = { toolCalls: [{ name: 'crm_customer_search', input: { q: 'x' } }] };
    const s = setup({ tools: [searchTool(async () => ({ output: 'x', dataClasses: ['CUSTOMER_DATA'], sourceRefs: null, rowCount: 0 }))], version: { toolCodes: ['crm.customer_search'], maxToolRounds: 1 }, script: [loop, loop] });
    expect(await s.ask()).toMatchObject({ status: 'FAILED', errorCode: 'TOOL_ROUNDS_EXCEEDED' });
    expect(s.w.onlyRun()).toMatchObject({ costUncertain: false, costMicroUsd: costMicroUsd(PRICE, 100, 20) * 2n });
  });

  it('model chính hỏng không rõ chi phí rồi model dự phòng cũng hỏng: vẫn đánh dấu chưa xác định', async () => {
    const backup = new ScriptedProvider('backup', [{ fail: 'AUTH' }]);
    const s = setup({ script: [{ fail: 'TIMEOUT' }], extraProviders: [backup], version: { fallbackModel: modelRef({ providerKey: 'backup', modelId: 'model-b' }) } });
    expect(await s.ask()).toMatchObject({ status: 'FAILED', errorCode: 'PROVIDER_AUTH' });
    expect(s.w.onlyRun()).toMatchObject({ costUncertain: true });
  });
});

describe('PR284-R2-COST-02 — adapter tự gửi lại rồi thành công: lần gửi trước có thể đã bị tính tiền', () => {
  // Adapter gửi tối đa 3 lần mỗi lời gọi => giữ chỗ cho (3 vòng công cụ + 1 câu trả lời) × 3 lần gửi.
  const reserve = reserveMicroUsd([PRICE], { maxCalls: 12, maxInputTokensPerCall: 64_000, maxOutputTokensPerCall: 500 });
  const retrying = (script: ScriptStep[]): Setup => {
    const s = setup({ script });
    (s.provider as { maxAttemptsPerCall?: number }).maxAttemptsPerCall = 3;
    s.w.budgets = [{ ...GLOBAL, maxCostMicroUsd: reserve + reserve / 2n }];
    return s;
  };

  it('lần gửi đầu mất phản hồi, lần sau thành công: lượt SUCCEEDED nhưng chi phí chưa xác định, phần giữ chỗ KHÔNG được nhả, lượt sau bị chặn', async () => {
    const s = retrying([{ text: 'trả lời sau khi gửi lại', attempts: 2 }, { text: 'không được tới đây' }]);
    const r = await s.ask('một');
    expect(r).toMatchObject({ status: 'SUCCEEDED', text: 'trả lời sau khi gửi lại', costUncertain: true, costMicroUsd: costMicroUsd(PRICE, 100, 20) });
    expect(s.w.onlyRun()).toMatchObject({ status: 'SUCCEEDED', costUncertain: true, reservedCostMicroUsd: reserve });
    expect(await s.ask('hai')).toMatchObject({ status: 'REFUSED_BUDGET', reason: 'BUDGET_EXCEEDED' });
    expect(s.provider.requests).toHaveLength(1);
  });

  it('adapter báo chỉ gửi đúng một lần: chi phí xác định, phần giữ chỗ được nhả, lượt sau chạy được', async () => {
    const s = retrying([{ text: 'một', attempts: 1 }, { text: 'hai', attempts: 1 }]);
    expect(await s.ask('một')).toMatchObject({ status: 'SUCCEEDED', costUncertain: false });
    expect(await s.ask('hai')).toMatchObject({ status: 'SUCCEEDED', costUncertain: false });
  });

  it('adapter có thể tự gửi lại mà KHÔNG báo số lần đã gửi: coi là chưa xác định (thà giữ dư)', async () => {
    const s = retrying([{ text: 'ok' }, { text: 'không được tới đây' }]);
    expect(await s.ask('một')).toMatchObject({ status: 'SUCCEEDED', costUncertain: true });
    expect(await s.ask('hai')).toMatchObject({ status: 'REFUSED_BUDGET' });
  });

  it('gửi lại xảy ra ở một vòng công cụ giữa lượt: cả lượt vẫn bị đánh dấu', async () => {
    const s = setup({
      tools: [searchTool(async () => ({ output: 'x', dataClasses: ['CUSTOMER_DATA'], sourceRefs: null, rowCount: 0 }))],
      version: { toolCodes: ['crm.customer_search'] },
      script: [{ toolCalls: [{ name: 'crm_customer_search', input: { q: 'x' } }], attempts: 3 }, { text: 'xong', attempts: 1 }],
    });
    (s.provider as { maxAttemptsPerCall?: number }).maxAttemptsPerCall = 3;
    expect(await s.ask()).toMatchObject({ status: 'SUCCEEDED', costUncertain: true });
  });

  it('adapter có tự gửi lại mà lỗi cuối là AUTH: không còn chắc là chưa bị tính tiền => giữ phần giữ chỗ', async () => {
    const s = retrying([{ fail: 'AUTH' }, { text: 'không được tới đây' }]);
    expect(await s.ask('một')).toMatchObject({ status: 'FAILED', errorCode: 'PROVIDER_AUTH' });
    expect(s.w.onlyRun()).toMatchObject({ costUncertain: true, reservedCostMicroUsd: reserve });
    expect(await s.ask('hai')).toMatchObject({ status: 'REFUSED_BUDGET' });
  });

  it('adapter báo số lần gửi sai dạng: câu trả lời bị từ chối như một phản hồi hỏng, chi phí chưa xác định', async () => {
    for (const attempts of [0, 1.5, 11, -1]) {
      const s = retrying([{ text: 'ok', attempts }]);
      expect(await s.ask()).toMatchObject({ status: 'FAILED', errorCode: 'PROVIDER_BAD_RESPONSE' });
      expect(s.w.onlyRun()).toMatchObject({ costUncertain: true });
    }
  });
});

describe('PR284-R1-SEC-01 — kiểm lớp dữ liệu của câu hỏi trước khi lưu và gửi', () => {
  const nothingHappened = (s: Setup): void => {
    expect(s.provider.requests).toHaveLength(0);
    expect(s.w.runsById.size).toBe(0);
    expect(s.w.messages).toHaveLength(0);
  };

  it.each(['PURCHASE_PRICE', 'GROSS_MARGIN', 'FINANCIAL_DATA'] as const)('câu hỏi có lớp Restricted %s: từ chối, kể cả khi người hỏi được xem lớp đó', async (cls) => {
    const s = setup({ classes: ['CUSTOMER_DATA', cls] });
    s.w.classifyInput = () => ({ dataClasses: ['CUSTOMER_DATA', cls] });
    expect(await s.ask('Giá mua lô này là 987654321, tính giúp biên lợi nhuận')).toEqual({ status: 'REJECTED', reason: 'INPUT_RESTRICTED' });
    nothingHappened(s);
  });

  it.each([
    ['cổng ném lỗi', (): never => { throw new Error('lỗi của cổng — không được lọt ra'); }],
    ['cổng trả sai dạng', () => null as never],
    ['cổng trả lớp không tồn tại', () => ({ dataClasses: ['SECRET'] }) as never],
    ['cổng không trả danh sách lớp', () => ({}) as never],
  ])('%s: từ chối (fail-closed)', async (_n, classify) => {
    const s = setup();
    s.w.classifyInput = classify;
    const r = await s.ask('câu hỏi bất kỳ');
    expect(r).toEqual({ status: 'REJECTED', reason: 'INPUT_CHECK_FAILED' });
    expect(JSON.stringify(r)).not.toContain('lỗi của cổng');
    nothingHappened(s);
  });

  it('câu hỏi có lớp dữ liệu người hỏi không được xem: từ chối', async () => {
    const s = setup({ classes: ['PUBLIC_KNOWLEDGE'] });
    s.w.classifyInput = () => ({ dataClasses: ['SELLING_PRICE'] });
    expect(await s.ask('Giá bán là bao nhiêu')).toEqual({ status: 'REJECTED', reason: 'INPUT_CHECK_FAILED' });
    nothingHappened(s);
  });

  it('cổng được hỏi bằng đúng Actor và nguyên văn câu hỏi, trước khi tạo lượt', async () => {
    const s = setup();
    const seen: string[] = [];
    s.w.classifyInput = (text) => { seen.push(`${text}|${s.w.runsById.size}`); return { dataClasses: [] }; };
    await s.ask('Xin chào');
    expect(seen).toEqual(['Xin chào|0']);
  });

  it('câu hỏi có dữ liệu khách hàng (không gắn đối tượng nguồn): được gửi, nhưng cả lượt không tái dùng và lượt sau không nạp lại', async () => {
    const s = setup({ script: [{ text: 'Đã ghi nhận.' }, { text: 'Lượt sau.' }] });
    s.w.classifyInput = (text) => ({ dataClasses: text.includes('Khách') ? ['CUSTOMER_DATA'] : [] });
    const r = await s.ask('Khách Thử Nghiệm B vừa gọi');
    expect(r).toMatchObject({ status: 'SUCCEEDED', dataClasses: ['CUSTOMER_DATA'], sourceRefs: [], isReusable: false });
    expect(s.w.messages.map((m) => [m.message.role, m.dataClasses, m.isReusable])).toEqual([['user', ['CUSTOMER_DATA'], false], ['assistant', ['CUSTOMER_DATA'], false]]);
    await s.ask('Câu tiếp');
    expect(texts(s.provider, 1)).not.toContain('Thử Nghiệm B');
  });
});

describe('PR284-R1-STATE-01 — nhật ký công cụ không được ghi sau khi lượt đã bị đóng', () => {
  it('bộ quét đóng lượt trong lúc công cụ đang chạy: không ghi dòng nhật ký nào, không gọi nhà cung cấp nữa', async () => {
    const s = setup({ version: { toolCodes: ['crm.customer_search'], timeoutSeconds: 300 }, script: [{ toolCalls: [{ name: 'crm_customer_search', input: { q: 'a' } }, { name: 'crm_customer_search', input: { q: 'b' } }] }, { text: 'không được tới đây' }], tools: [] });
    const execute = jest.fn(async (): Promise<ToolResult> => { s.w.advance(90_000); await sweepOnce(s.w, s.w.now()); return { output: 'kết quả đến muộn', dataClasses: ['CUSTOMER_DATA'], sourceRefs: null, rowCount: 1 }; });
    s.deps.tools.register(searchTool(execute));
    const r = await s.ask();
    expect(r).toEqual({ status: 'CLOSED_EXTERNALLY', runId: s.w.onlyRun().id });
    expect(s.w.toolCalls).toHaveLength(0);
    // Lời gọi công cụ thứ hai của cùng vòng cũng không được chạy.
    expect(execute).toHaveBeenCalledTimes(1);
    expect(s.provider.requests).toHaveLength(1);
    expect(s.w.onlyRun()).toMatchObject({ status: 'ABANDONED', closedBy: 'SWEEPER' });
    expect(s.w.messages.map((m) => m.message.role)).toEqual(['user']);
  });

  it('lớp lưu trữ từ chối ghi cho tiến trình không giữ lượt', async () => {
    const s = setup({ script: [{ text: 'chờ', before: async () => {
      const run = s.w.onlyRun();
      const log = { toolCode: 'x.y', permissionCode: 'x.y', scope: null, allowed: false, outcome: 'DENIED' as const, argsRedacted: {}, dataClasses: [], sourceRefs: [], isReusable: true, rowCount: 0, durationMs: 0 };
      expect(await s.w.appendToolCall(run.id, 'w-khac', 1, log)).toBe(false);
      expect(await s.w.appendToolCall(run.id, 'w-1', 1, log)).toBe(true);
    } }] });
    await s.ask();
    expect(s.w.toolCalls).toHaveLength(1);
    // Lượt đã đóng: không ghi thêm được.
    expect(await s.w.appendToolCall(s.w.onlyRun().id, 'w-1', 2, s.w.toolCalls[0])).toBe(false);
    expect(s.w.toolCalls).toHaveLength(1);
  });
});

describe('PR284-R1-SEC-03 — kết quả công cụ không khai lớp dữ liệu không được gửi ra nhà cung cấp', () => {
  it('nội dung không rõ lớp bị giữ lại: model chỉ nhận câu cố định, lượt không mang nội dung đó', async () => {
    const s = setup({ tools: [searchTool(async () => ({ output: 'Nội dung không rõ lớp 13579', dataClasses: [], sourceRefs: [], rowCount: 1 }))], version: { toolCodes: ['crm.customer_search'] }, script: [{ toolCalls: [{ name: 'crm_customer_search', input: { q: 'x' } }] }, { text: 'Em không tra được.' }] });
    expect((await s.ask()).status).toBe('SUCCEEDED');
    expect(JSON.stringify(s.provider.requests)).not.toContain('13579');
    expect(texts(s.provider, 1)).toContain(TOOL_TEXT.WITHHELD);
    expect(s.w.toolCalls[0]).toMatchObject({ outcome: 'WITHHELD', dataClasses: [] });
    expect(JSON.stringify(s.w.messages)).not.toContain('13579');
  });
});

describe('R1-5b-1 — số lần gửi yêu cầu tới nhà cung cấp (ai_run.attempts)', () => {
  it('một lời gọi, adapter không tự gửi lại: attempts = 1', async () => {
    const s = setup({ script: [{ text: 'ok' }] });
    expect(await s.ask()).toMatchObject({ status: 'SUCCEEDED' });
    expect(s.w.onlyRun()).toMatchObject({ attempts: 1, attemptsExact: true });
  });

  it('model chính lỗi, model dự phòng trả lời: tính cả lời gọi lỗi => attempts = 2', async () => {
    const backup = new ScriptedProvider('backup', [{ text: 'dự phòng' }]);
    const s = setup({ script: [{ fail: 'UNAVAILABLE' }], extraProviders: [backup], version: { fallbackModel: modelRef({ providerKey: 'backup', modelId: 'model-b' }) } });
    expect(await s.ask()).toMatchObject({ status: 'SUCCEEDED' });
    // Lời gọi tới model chính lỗi sau khi có thể đã gửi: không biết đã gửi 0 hay 1 lần => số lần không chắc chắn.
    expect(s.w.onlyRun()).toMatchObject({ attempts: 2, attemptsExact: false });
  });

  it('vòng công cụ: adapter báo đã gửi 3 lần ở lời gọi đầu, 1 lần ở lời gọi sau => attempts = 4', async () => {
    const s = setup({
      tools: [searchTool(async () => ({ output: 'x', dataClasses: [], sourceRefs: [], rowCount: 0 }))],
      version: { toolCodes: ['crm.customer_search'] },
      script: [{ toolCalls: [{ name: 'crm_customer_search', input: { q: 'x' } }], attempts: 3 }, { text: 'xong', attempts: 1 }],
    });
    (s.provider as { maxAttemptsPerCall?: number }).maxAttemptsPerCall = 3;
    expect(await s.ask()).toMatchObject({ status: 'SUCCEEDED' });
    expect(s.w.onlyRun()).toMatchObject({ attempts: 4, attemptsExact: true });
  });

  it('lời gọi hỏng ngay (không có model dự phòng): vẫn đếm lần gửi đó => attempts = 1', async () => {
    const s = setup({ script: [{ fail: 'TIMEOUT' }] });
    expect(await s.ask()).toMatchObject({ status: 'FAILED' });
    expect(s.w.onlyRun()).toMatchObject({ attempts: 1, attemptsExact: false });
  });

  it('PR286-R1-AUDIT-01: adapter có thể tự gửi lại rồi ném lỗi => số lần chỉ là cận dưới, không chắc chắn', async () => {
    const s = setup({ script: [{ fail: 'UNAVAILABLE' }] });
    (s.provider as { maxAttemptsPerCall?: number }).maxAttemptsPerCall = 3;
    expect(await s.ask()).toMatchObject({ status: 'FAILED' });
    expect(s.w.onlyRun()).toMatchObject({ attempts: 1, attemptsExact: false, costUncertain: true });
  });

  it('PR286-R1-AUDIT-01: adapter có thể tự gửi lại mà không báo số lần => không chắc chắn', async () => {
    const s = setup({ script: [{ text: 'ok' }] });
    (s.provider as { maxAttemptsPerCall?: number }).maxAttemptsPerCall = 3;
    expect(await s.ask()).toMatchObject({ status: 'SUCCEEDED' });
    expect(s.w.onlyRun()).toMatchObject({ attempts: 1, attemptsExact: false });
  });

  it('PR286-R1-AUDIT-01: yêu cầu bị chặn TRƯỚC khi gửi (kiểm hợp lệ ở lớp bọc) => không tính là một lần gửi, vẫn chắc chắn', async () => {
    const s = setup({ version: { maxOutputTokens: 300_000 }, script: [{ text: 'không được tới đây' }] });
    expect(await s.ask()).toMatchObject({ status: 'FAILED' });
    expect(s.w.onlyRun()).toMatchObject({ attempts: 0, attemptsExact: true, costUncertain: false, errorCode: 'PROVIDER_INVALID_REQUEST' });
  });

  it('PR286-R1-AUDIT-01: adapter tự ném INVALID_REQUEST (có thể đã gửi) => lớp bọc coi là UNAVAILABLE, số lần không chắc chắn', async () => {
    const s = setup({ script: [{ fail: 'INVALID_REQUEST' }] });
    expect(await s.ask()).toMatchObject({ status: 'FAILED' });
    expect(s.w.onlyRun()).toMatchObject({ attempts: 1, attemptsExact: false, errorCode: 'PROVIDER_UNAVAILABLE' });
  });
});
