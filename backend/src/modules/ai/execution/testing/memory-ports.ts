import { createHash, randomUUID } from 'node:crypto';
import type { Actor, Scope } from '../../../../common/auth/actor';
import { AiProvider, AiProviderError, AiProviderErrorKind, AiProviderRegistry } from '../../provider/ai-provider';
import { JsonObject, NeutralFinishReason, NeutralRequest, NeutralResponse, newToolCallId } from '../../provider/neutral';
import { BudgetRule, BudgetUsage, RunStatus, chargeableMicroUsd, countsAsRun, decideBudget, periodStart } from '../budget';
import { DataClass, SourceRef, sealProvenance, sourceRefKey } from '../data-policy';
import { AI_MAX_MESSAGES_PER_CONVERSATION, conversationHasRoom, decideRate, rateWindow } from '../limits';
import { AgentCode, AgentConfig, AgentConfigPort, AgentVersion, BeginRunInput, BeginRunResult, CloseRunInput, CloseRunOutcome, CONVERSATION_FULL, ConversationPort, ConversationRef, InputGuardPort, ModelRef, RunOrigin, RunStorePort, RunningRunView, SourceAccessPort, StoredMessage, SweepStorePort } from '../ports';
import { PermissionGate, ToolCallLog } from '../tool';

// CHỈ DÙNG TRONG BÀI KIỂM. Hiện thực trong bộ nhớ của các cổng ở ports.ts, giữ đúng các luật mà lớp lưu trữ thật phải giữ
// (docs/SISCOM_AI_R1_DB_PLAN.md mục 3.6, 3.6a): mỗi cuộc trò chuyện một lượt RUNNING, đóng lượt có điều kiện, lượt đã đóng
// không sửa được, tin nhắn trả lời chỉ ghi khi đóng SUCCEEDED, hạn mức tính cả phần giữ chỗ.

export interface MemRun {
  id: string;
  conversationId: string;
  agentCode: AgentCode;
  agentVersionId: string;
  employeeId: string;
  providerKey: string;
  // Model SISCOM đã yêu cầu (lúc tạo lượt là model cấu hình; khi đóng là model của lời gọi cuối).
  modelIdText: string;
  servedModels: string[];
  servedModelUnknown: boolean;
  costUncertain: boolean;
  attempts: number;
  attemptsExact: boolean;
  status: RunStatus;
  inputTokens: number;
  outputTokens: number;
  costMicroUsd: bigint;
  reservedCostMicroUsd: bigint;
  reconciledCostMicroUsd: bigint | null;
  startedAt: Date;
  deadlineAt: Date;
  heartbeatAt: Date;
  finishedAt: Date | null;
  workerId: string;
  closedBy: 'WORKER' | 'SWEEPER' | null;
  toolRounds: number;
  dataClasses: DataClass[];
  providerRequestId: string | null;
  errorCode: string | null;
  requestId: string | null;
}

// Sao chép qua JSON, đúng như dữ liệu đi qua cột JSONB: thứ đọc ra luôn là đối tượng thuần, tách khỏi bản đang giữ trong bộ nhớ.
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

type MemMessage = Omit<StoredMessage, 'runOrigin'> & { conversationId: string };

export class MemoryWorld implements SourceAccessPort, RunStorePort, SweepStorePort, PermissionGate {
  readonly agents = new Map<AgentCode, AgentConfig>();
  readonly conversationsById = new Map<string, ConversationRef>();
  readonly messages: MemMessage[] = [];
  readonly runsById = new Map<string, MemRun>();
  readonly toolCalls: (ToolCallLog & { runId: string; seq: number })[] = [];
  readonly auditLog: { action: string; runId: string; reason: string }[] = [];
  budgets: BudgetRule[] = [];
  // employeeId → mã quyền → phạm vi.
  readonly grants = new Map<string, Map<string, Scope>>();
  readonly visibleClasses = new Map<string, Set<DataClass>>();
  // Đối tượng nguồn (type:id) → tập nhân viên được đọc.
  readonly readers = new Map<string, Set<string>>();
  clock = new Date('2026-12-08T03:00:00.000Z');
  failAppendToolCall = false;

  // Cổng kiểm câu hỏi dùng trong bài kiểm: mặc định không nhận diện lớp nào; bài kiểm thay bằng hàm khác khi cần.
  classifyInput: (text: string) => { dataClasses: DataClass[] } | Promise<{ dataClasses: DataClass[] }> = () => ({ dataClasses: [] });
  readonly inputGuard: InputGuardPort = { classify: async (_actor, text) => this.classifyInput(text) };
  readonly agentPort: AgentConfigPort = { get: async (code) => this.agents.get(code) ?? null };
  readonly conversationPort: ConversationPort = {
    get: async (id) => this.conversationsById.get(id) ?? null,
    listRecentMessages: async (id, limit) =>
      this.messages
        .filter((m) => m.conversationId === id)
        .sort((a, b) => a.seq - b.seq)
        .slice(-Math.max(0, limit))
        .map((m) => ({ ...clone(m), runOrigin: this.originOf(m.runId) })),
  };

  // Như config-store: dấu vết đọc từ dòng lượt (PR290-R1-SEC-01). Tin của lượt không tồn tại => null.
  originOf(runId: string | null): RunOrigin | null {
    const r = runId ? this.runsById.get(runId) : undefined;
    if (!r) return null;
    return { status: r.status, closedBy: r.closedBy, providerKey: r.providerKey, modelIdText: r.modelIdText, servedModels: [...r.servedModels], servedModelUnknown: r.servedModelUnknown, toolRounds: r.toolRounds };
  }

  now = (): Date => new Date(this.clock.getTime());
  advance(ms: number): void {
    this.clock = new Date(this.clock.getTime() + ms);
  }

  // ── Dựng dữ liệu thử ──
  grant(employeeId: string, permissionCode: string, scope: Scope = 'ALL'): void {
    if (!this.grants.has(employeeId)) this.grants.set(employeeId, new Map());
    this.grants.get(employeeId)?.set(permissionCode, scope);
  }
  revoke(employeeId: string, permissionCode: string): void {
    this.grants.get(employeeId)?.delete(permissionCode);
  }
  allowClasses(employeeId: string, classes: DataClass[]): void {
    this.visibleClasses.set(employeeId, new Set(classes));
  }
  setReaders(ref: SourceRef, employeeIds: string[]): void {
    this.readers.set(sourceRefKey(ref), new Set(employeeIds));
  }
  addConversation(agentCode: AgentCode, employeeId: string): ConversationRef {
    const c: ConversationRef = { id: randomUUID(), agentCode, employeeId };
    this.conversationsById.set(c.id, c);
    return c;
  }

  // ── PermissionGate ──
  scopeFor(actor: Actor, permissionCode: string): Scope | null {
    return this.grants.get(actor.employeeId)?.get(permissionCode) ?? null;
  }
  canSeeClass(actor: Actor, dataClass: DataClass): boolean {
    return this.visibleClasses.get(actor.employeeId)?.has(dataClass) ?? false;
  }

  // ── SourceAccessPort ──
  async canRead(actor: Actor, ref: SourceRef): Promise<boolean> {
    return this.readers.get(sourceRefKey(ref))?.has(actor.employeeId) ?? false;
  }

  private usage(rule: BudgetRule, employeeId: string, at: Date): BudgetUsage {
    const from = periodStart(rule.period, at).getTime();
    // Dòng mặc định của nhân viên chỉ tính lượt của chính người đang hỏi.
    const onlyEmployee = rule.scopeType === 'EMPLOYEE' ? rule.employeeId : rule.scopeType === 'EMPLOYEE_DEFAULT' ? employeeId : null;
    let cost = 0n;
    let runs = 0;
    for (const r of this.runsById.values()) {
      if (r.startedAt.getTime() < from) continue;
      if (rule.scopeType === 'AGENT' && r.agentCode !== rule.agentCode) continue;
      if (onlyEmployee !== null && r.employeeId !== onlyEmployee) continue;
      cost += chargeableMicroUsd(r);
      if (countsAsRun(r.status)) runs += 1;
    }
    return { costMicroUsd: cost, runs };
  }

  private nextSeq(conversationId: string): number {
    return this.messages.filter((m) => m.conversationId === conversationId).length + 1;
  }
  private newRun(input: BeginRunInput, status: RunStatus, startedAt: Date): MemRun {
    const running = status === 'RUNNING';
    const run: MemRun = {
      id: randomUUID(),
      conversationId: input.conversationId,
      agentCode: input.agentCode,
      agentVersionId: input.agentVersionId,
      employeeId: input.employeeId,
      providerKey: input.providerKey,
      modelIdText: input.modelIdText,
      servedModels: [],
      servedModelUnknown: false,
      costUncertain: false,
      attempts: 0,
      attemptsExact: false,
      status,
      inputTokens: 0,
      outputTokens: 0,
      costMicroUsd: 0n,
      reservedCostMicroUsd: running ? input.reservedCostMicroUsd : 0n,
      reconciledCostMicroUsd: null,
      startedAt,
      deadlineAt: new Date(startedAt.getTime() + input.timeoutMs),
      heartbeatAt: startedAt,
      finishedAt: running ? null : startedAt,
      workerId: input.workerId,
      closedBy: running ? null : 'WORKER',
      toolRounds: 0,
      dataClasses: [],
      providerRequestId: null,
      errorCode: null,
      requestId: input.requestId,
    };
    this.runsById.set(run.id, run);
    return run;
  }

  // ── RunStorePort ──
  // Cùng thứ tự kiểm với PrismaRunStore.begin: bận → Q3 → L2 → hạn mức. Đồng hồ của thế giới giả thay cho đồng hồ CSDL.
  async begin(input: BeginRunInput): Promise<BeginRunResult> {
    const at = this.now();
    if ([...this.runsById.values()].some((r) => r.conversationId === input.conversationId && r.status === 'RUNNING')) return { ok: false, reason: 'CONVERSATION_BUSY', runId: null };
    const win = rateWindow(at);
    const mine = [...this.runsById.values()].filter((r) => r.employeeId === input.employeeId && countsAsRun(r.status));
    const rate = decideRate({ minute: mine.filter((r) => r.startedAt.getTime() > win.minuteAfter.getTime()).length, day: mine.filter((r) => r.startedAt.getTime() >= win.dayFrom.getTime()).length });
    if (rate !== 'OK') return { ok: false, reason: rate, runId: null };
    if (!conversationHasRoom(this.nextSeq(input.conversationId) - 1, input.maxProducedMessages)) return { ok: false, reason: 'CONVERSATION_FULL', runId: null };
    const decision = decideBudget(this.budgets, { agentCode: input.agentCode, employeeId: input.employeeId }, (rule) => this.usage(rule, input.employeeId, at), input.reservedCostMicroUsd);
    if (!decision.ok) {
      const refused = this.newRun(input, 'REFUSED_BUDGET', at);
      refused.errorCode = decision.reason;
      return { ok: false, reason: decision.reason, runId: refused.id };
    }
    const run = this.newRun(input, 'RUNNING', at);
    this.messages.push({ conversationId: input.conversationId, seq: this.nextSeq(input.conversationId), runId: run.id, message: clone(input.userMessage), ...sealProvenance({ dataClasses: [...input.userMessageDataClasses], sourceRefs: [], isReusable: true }) });
    return { ok: true, runId: run.id, startedAt: at, deadlineAt: run.deadlineAt };
  }

  async heartbeat(runId: string, workerId: string, at: Date): Promise<boolean> {
    const run = this.runsById.get(runId);
    if (!run || run.status !== 'RUNNING' || run.workerId !== workerId) return false;
    run.heartbeatAt = at;
    return true;
  }

  async appendToolCall(runId: string, workerId: string, seq: number, log: ToolCallLog): Promise<boolean> {
    if (this.failAppendToolCall) throw new Error('lỗi lưu trữ giả — chuỗi này không được lọt ra ngoài');
    const run = this.runsById.get(runId);
    if (!run || run.status !== 'RUNNING' || run.workerId !== workerId) return false;
    this.toolCalls.push({ ...clone(log), runId, seq });
    return true;
  }

  async close(runId: string, workerId: string, input: CloseRunInput): Promise<CloseRunOutcome> {
    const run = this.runsById.get(runId);
    if (!run || run.status !== 'RUNNING' || run.workerId !== workerId) return false;
    const full = input.status === 'SUCCEEDED' && input.messages.length > 0 && this.nextSeq(run.conversationId) - 1 + input.messages.length > AI_MAX_MESSAGES_PER_CONVERSATION;
    Object.assign(run, {
      status: input.status,
      finishedAt: input.finishedAt,
      closedBy: 'WORKER',
      providerKey: input.providerKey,
      modelIdText: input.requestedModelIdText,
      servedModels: [...input.servedModels],
      servedModelUnknown: input.servedModelUnknown,
      costUncertain: input.costUncertain,
      attempts: input.attempts,
      attemptsExact: input.attemptsExact,
      inputTokens: input.inputTokens,
      outputTokens: input.outputTokens,
      costMicroUsd: input.costMicroUsd,
      toolRounds: input.toolRounds,
      dataClasses: [...input.dataClasses],
      providerRequestId: input.providerRequestId,
      errorCode: input.errorCode,
    });
    if (full) {
      Object.assign(run, { status: 'FAILED', errorCode: CONVERSATION_FULL });
      this.auditLog.push({ action: 'ai.run.conversation_full', runId, reason: CONVERSATION_FULL });
      return CONVERSATION_FULL;
    }
    if (input.status === 'SUCCEEDED') {
      for (const m of input.messages) this.messages.push({ conversationId: run.conversationId, seq: this.nextSeq(run.conversationId), runId, message: clone(m.message), dataClasses: [...m.dataClasses], sourceRefs: clone(m.sourceRefs), isReusable: m.isReusable });
    }
    return true;
  }

  // ── SweepStorePort ──
  async listRunning(): Promise<RunningRunView[]> {
    return [...this.runsById.values()].filter((r) => r.status === 'RUNNING').map((r) => ({ id: r.id, deadlineAt: r.deadlineAt, heartbeatAt: r.heartbeatAt }));
  }
  async closeBySweeper(runId: string, status: 'TIMED_OUT' | 'ABANDONED', errorCode: string, at: Date, staleBefore: Date): Promise<boolean> {
    const run = this.runsById.get(runId);
    if (!run || run.status !== 'RUNNING') return false;
    if (status === 'TIMED_OUT' ? !(run.deadlineAt.getTime() < at.getTime()) : !(run.heartbeatAt.getTime() < staleBefore.getTime())) return false;
    Object.assign(run, { status, finishedAt: at, closedBy: 'SWEEPER', errorCode });
    this.auditLog.push({ action: 'ai.run.sweep', runId, reason: errorCode });
    return true;
  }

  // Mã băm của mọi tin nhắn đã lưu của một cuộc trò chuyện (để chứng minh "không đổi một byte").
  messageHashes(conversationId: string): string[] {
    return this.messages.filter((m) => m.conversationId === conversationId).map((m) => createHash('sha256').update(JSON.stringify(m)).digest('hex'));
  }
  run(runId: string): MemRun {
    const run = this.runsById.get(runId);
    if (!run) throw new Error('không có lượt chạy');
    return run;
  }
  onlyRun(): MemRun {
    const all = [...this.runsById.values()];
    if (all.length !== 1) throw new Error(`mong đợi đúng một lượt, có ${all.length}`);
    return all[0];
  }
}

export const PRICE = { inputMicroUsdPerMtok: 2_000_000n, outputMicroUsdPerMtok: 10_000_000n };

export const modelRef = (over: Partial<ModelRef> = {}): ModelRef => ({ providerKey: 'script', modelId: 'model-a', supportsTools: true, isEnabled: true, price: PRICE, ...over });

export const agentVersion = (over: Partial<AgentVersion> = {}): AgentVersion => ({
  id: randomUUID(),
  versionNo: 1,
  model: modelRef(),
  fallbackModel: null,
  systemPrompt: 'Bạn là trợ lý thử nghiệm.',
  toolCodes: [],
  maxToolRounds: 3,
  maxOutputTokens: 500,
  timeoutSeconds: 30,
  ...over,
});

export interface ScriptStep {
  text?: string;
  toolCalls?: { name: string; input: JsonObject }[];
  finishReason?: NeutralFinishReason;
  fail?: AiProviderErrorKind;
  servedModel?: string | null;
  // Số lần adapter báo đã gửi cho lời gọi này. Không đặt = không báo.
  attempts?: number;
  usage?: { inputTokens: number; outputTokens: number };
  // Chạy ngay trước khi trả lời: để bài kiểm đổi trạng thái giữa lượt (đổi quyền, đẩy đồng hồ, cho bộ quét chạy).
  before?: () => void | Promise<void>;
}

// Nhà cung cấp theo kịch bản, hiện thực thẳng giao diện AiProvider (bài kiểm ngoài thư mục adapters không được import
// adapter cụ thể — bài kiểm tĩnh T16).
export class ScriptedProvider implements AiProvider {
  readonly requests: NeutralRequest[] = [];
  private readonly script: ScriptStep[];
  // Mặc định là nhà cung cấp trong tiến trình (như adapter giả); bài kiểm chính sách dữ liệu đi ra đặt true.
  isExternal = false;
  // Mặc định không đọc ảnh (như adapter giả); bài kiểm ảnh đặt true.
  supportsImages?: boolean;

  constructor(readonly key: string, script: ScriptStep[] = [], readonly maxAttemptsPerCall?: number, readonly verifiedServedModels?: Readonly<Record<string, readonly string[]>>) {
    this.script = [...script];
  }

  async generate(req: NeutralRequest): Promise<NeutralResponse> {
    this.requests.push(clone(req));
    const step = this.script.shift() ?? { text: 'xong' };
    if (step.before) await step.before();
    if (step.fail) throw new AiProviderError(step.fail, this.key);
    const toolCalls = (step.toolCalls ?? []).map((c) => ({ id: newToolCallId(), name: c.name, input: c.input }));
    return {
      text: step.text ?? '',
      toolCalls,
      finishReason: step.finishReason ?? (toolCalls.length ? 'tool_calls' : 'stop'),
      usage: step.usage ?? { inputTokens: 100, outputTokens: 20 },
      providerRequestId: `req-${this.requests.length}`,
      servedModel: step.servedModel === undefined ? req.model : step.servedModel,
      ...(step.attempts === undefined ? {} : { attempts: step.attempts }),
    };
  }
}

export const registryOf = (...providers: AiProvider[]): AiProviderRegistry => {
  const registry = new AiProviderRegistry();
  for (const p of providers) registry.register(p);
  return registry;
};
