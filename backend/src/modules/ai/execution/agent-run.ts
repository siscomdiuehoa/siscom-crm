import type { Actor } from '../../../common/auth/actor';
import { AiProvider, AiProviderError, AiProviderErrorKind, AiProviderRegistry, generateChecked } from '../provider/ai-provider';
import { NeutralMessage, NeutralPart, NeutralRequest, NeutralResponse, validateNeutralMessages } from '../provider/neutral';
import { ModelPrice, costMicroUsd, maxBillableAttempts, reserveMicroUsd } from './budget';
import { DataClass, Provenance, SourceRef, emptyProvenance, isRestricted, mergeProvenance, normalizeClasses, sealProvenance, sourceRefKey } from './data-policy';
import { AGENT_USE_PERMISSION, AgentCode, AgentConfigPort, AgentVersion, CloseRunInput, ConversationPort, InputGuardPort, ModelRef, RunStorePort, SourceAccessPort, StoredMessage } from './ports';
import { OfferedTool, PermissionGate, ToolRegistry, offerTools, runToolCall } from './tool';

// Agent Execution (docs/SISCOM_AI_ARCHITECTURE_R0.md mục 4.1, 5.3, 5.3a, 13; docs/SISCOM_AI_R1_DB_PLAN.md mục 3.6, 3.6a, 3.11).
// Một lần gọi runAgentTurn = một lượt chạy (một câu hỏi của nhân viên). Bộ chạy:
//   - luôn chạy bằng Actor của nhân viên đang hỏi; Agent không phải một tài khoản;
//   - kiểm quyền dùng Agent, kiểm lớp dữ liệu của câu hỏi và hạn mức TRƯỚC khi gọi nhà cung cấp;
//   - dựng lại ngữ cảnh từ lịch sử đã lưu của SISCOM ở mỗi lượt, và kiểm lại quyền với từng tin nhắn cũ;
//   - không gửi ra ngoài nội dung mang lớp Restricted;
//   - chỉ ghi câu trả lời khi đóng lượt thành công, và không bao giờ ghi đè một lượt đã bị bên khác đóng.
// Tệp này không đọc cơ sở dữ liệu: mọi thứ đi qua các cổng ở ports.ts.

export interface RunLimits {
  maxInputChars: number;
  // Trần kích thước một yêu cầu gửi model, tính bằng byte UTF-8. Dùng luôn làm số token vào khi giữ chỗ hạn mức: một token
  // không ngắn hơn một byte, nên con số này cao hơn số token thật của phần nội dung (chưa kể vài trăm token nhà cung cấp tự
  // thêm quanh lời dẫn và công cụ). Chi phí ghi nhận khi đóng lượt luôn là số token nhà cung cấp báo, không phải số này.
  maxContextBytes: number;
  maxHistoryTurns: number;
  maxToolOutputChars: number;
  heartbeatMs: number;
}

export const DEFAULT_RUN_LIMITS: RunLimits = { maxInputChars: 8_000, maxContextBytes: 64_000, maxHistoryTurns: 20, maxToolOutputChars: 12_000, heartbeatMs: 5_000 };

export interface AgentRunDeps {
  agents: AgentConfigPort;
  conversations: ConversationPort;
  access: SourceAccessPort;
  permissions: PermissionGate;
  // Cổng kiểm câu hỏi (bắt buộc): không có cổng thì không câu hỏi nào được gửi đi.
  inputGuard: InputGuardPort;
  runs: RunStorePort;
  tools: ToolRegistry;
  providers: AiProviderRegistry;
  // Mã của tiến trình backend đang chạy (sinh ngẫu nhiên lúc khởi động).
  workerId: string;
  now?: () => Date;
  limits?: Partial<RunLimits>;
}

export interface AgentRunInput {
  actor: Actor;
  agentCode: AgentCode;
  conversationId: string;
  text: string;
  requestId: string | null;
}

export const RUN_REJECT_REASONS = ['EMPTY_INPUT', 'INPUT_TOO_LONG', 'AGENT_UNAVAILABLE', 'FORBIDDEN', 'CONVERSATION_NOT_FOUND', 'CONVERSATION_BUSY', 'PROVIDER_NOT_CONFIGURED', 'INPUT_RESTRICTED', 'INPUT_CHECK_FAILED'] as const;
export type RunRejectReason = (typeof RUN_REJECT_REASONS)[number];

export type AgentRunResult =
  // Không tạo lượt chạy nào.
  | { status: 'REJECTED'; reason: RunRejectReason }
  | { status: 'REFUSED_BUDGET'; runId: string | null; reason: 'NO_GLOBAL_BUDGET' | 'BUDGET_EXCEEDED' }
  | { status: 'SUCCEEDED'; runId: string; text: string; truncated: boolean; dataClasses: DataClass[]; sourceRefs: SourceRef[]; isReusable: boolean; inputTokens: number; outputTokens: number; costMicroUsd: bigint; costUncertain: boolean; servedModel: string | null }
  | { status: 'FAILED' | 'TIMED_OUT'; runId: string; errorCode: string }
  // Lượt đã bị bên khác đóng (bộ quét) trong lúc đang xử lý: kết quả bị bỏ, không ghi gì thêm.
  | { status: 'CLOSED_EXTERNALLY'; runId: string };

const MAX_PROVIDER_TIMEOUT_MS = 300_000;
const size = (v: unknown): number => Buffer.byteLength(JSON.stringify(v), 'utf8');
const textPart = (text: string): NeutralPart => ({ type: 'text', text });

interface Turn {
  messages: StoredMessage[];
}

// Gom tin nhắn đã lưu thành từng LƯỢT (theo run_id). Lịch sử được nạp theo cả lượt hoặc bỏ cả lượt, để ngữ cảnh gửi model
// luôn đúng thứ tự (câu hỏi → lời gọi công cụ → kết quả → câu trả lời) và không có lời gọi công cụ mồ côi.
function groupTurns(stored: readonly StoredMessage[]): Turn[] {
  const byRun = new Map<string, Turn>();
  const out: Turn[] = [];
  for (const m of [...stored].sort((a, b) => a.seq - b.seq)) {
    if (m.runId === null) continue;
    let turn = byRun.get(m.runId);
    if (!turn) {
      turn = { messages: [] };
      byRun.set(m.runId, turn);
      out.push(turn);
    }
    turn.messages.push(m);
  }
  return out;
}

// Một lượt cũ chỉ được nạp lại khi: đã hoàn tất (kết thúc bằng câu trả lời dạng chữ), mọi tin nhắn đều được phép tái dùng,
// không mang lớp Restricted, người đang hỏi được xem mọi lớp dữ liệu VÀ qua được luật truy cập của mọi đối tượng nguồn.
// Kiểm lại ở MỖI lượt bằng Actor hiện tại: quyền có thể đã đổi sau khi nội dung được lưu.
async function usableTurn(turn: Turn, actor: Actor, deps: AgentRunDeps, accessCache: Map<string, boolean>): Promise<boolean> {
  const last = turn.messages[turn.messages.length - 1];
  if (!last || last.message.role !== 'assistant' || !last.message.parts.every((p) => p.type === 'text')) return false;
  if (validateNeutralMessages(turn.messages.map((m) => m.message)).length > 0) return false;
  for (const m of turn.messages) {
    if (!m.isReusable) return false;
    for (const c of m.dataClasses) if (isRestricted(c) || !deps.permissions.canSeeClass(actor, c)) return false;
    for (const ref of m.sourceRefs) {
      const key = sourceRefKey(ref);
      let ok = accessCache.get(key);
      if (ok === undefined) {
        ok = (await deps.access.canRead(actor, ref)) === true;
        accessCache.set(key, ok);
      }
      if (!ok) return false;
    }
  }
  return true;
}

async function loadHistory(conversationId: string, actor: Actor, deps: AgentRunDeps, limits: RunLimits, budgetBytes: number): Promise<{ messages: NeutralMessage[]; provenance: Provenance }> {
  const turns = groupTurns(await deps.conversations.listMessages(conversationId));
  const accessCache = new Map<string, boolean>();
  const usable: Turn[] = [];
  for (const t of turns) if (await usableTurn(t, actor, deps, accessCache)) usable.push(t);

  // Lấy các lượt gần nhất, trong giới hạn số lượt và kích thước; lượt cũ nhất bị bỏ trước.
  const picked: Turn[] = [];
  let used = 0;
  for (let i = usable.length - 1; i >= 0 && picked.length < limits.maxHistoryTurns; i -= 1) {
    const cost = size(usable[i].messages.map((m) => m.message));
    if (used + cost > budgetBytes) break;
    used += cost;
    picked.unshift(usable[i]);
  }
  const all = picked.flatMap((t) => t.messages);
  return { messages: all.map((m) => m.message), provenance: mergeProvenance(all) };
}

const failKind = (e: unknown): AiProviderErrorKind => (e instanceof AiProviderError ? e.kind : 'UNAVAILABLE');

// Lỗi mà yêu cầu CHẮC CHẮN chưa được nhà cung cấp xử lý: không phát sinh phí. Mọi loại lỗi khác (hết thời gian, mất kết
// nối, bị giới hạn tần suất sau các lần gửi lại, câu trả lời sai dạng) đều có thể đã bị tính tiền mà SISCOM không nhận
// được số token => chi phí của lượt là CHƯA XÁC ĐỊNH (PR284-R1-COST-02).
//   - INVALID_REQUEST, UNKNOWN_PROVIDER: do tầng Provider Adapter báo TRƯỚC khi gọi adapter, chưa có gì rời tiến trình.
//   - AUTH: chỉ chắc chắn khi adapter gửi đúng một lần. Adapter có tự gửi lại thì lỗi cuối là AUTH không nói gì về các lần
//     gửi trước đó (PR284-R2-COST-02) => coi là chưa xác định.
const PRE_SEND_KINDS: readonly AiProviderErrorKind[] = ['INVALID_REQUEST', 'UNKNOWN_PROVIDER'];

// Số lần adapter có thể gửi yêu cầu cho một lời gọi. Khai báo thiếu = 1; khai báo sai dạng = trần 10 (thà giữ chỗ dư).
const MAX_DECLARED_ATTEMPTS = 10;
// Trần của cột ai_run.attempts (ck_air_counts: 0..1000).
const MAX_RECORDED_ATTEMPTS = 1000;
export function attemptsPerCall(provider: AiProvider): number {
  const n = provider.maxAttemptsPerCall;
  if (n === undefined) return 1;
  return Number.isInteger(n) && n >= 1 && n <= MAX_DECLARED_ATTEMPTS ? n : MAX_DECLARED_ATTEMPTS;
}

// Model nhà cung cấp báo về có CHẮC CHẮN cùng đơn giá với model đã yêu cầu không (PR284-R2-AUDIT-01): chỉ khi mã trùng
// khít, hoặc nằm trong ánh xạ đã xác minh mà adapter khai. Tên giống phần đầu (kể cả "tên + hậu tố ngày") KHÔNG đủ.
export function servedMatches(provider: AiProvider, requested: string, served: string): boolean {
  if (served === requested) return true;
  const map: unknown = provider.verifiedServedModels;
  if (typeof map !== 'object' || map === null || !Object.prototype.hasOwnProperty.call(map, requested)) return false;
  const list: unknown = (map as Record<string, unknown>)[requested];
  return Array.isArray(list) && list.includes(served);
}

export async function runAgentTurn(deps: AgentRunDeps, input: AgentRunInput): Promise<AgentRunResult> {
  const limits: RunLimits = { ...DEFAULT_RUN_LIMITS, ...deps.limits };
  const now = deps.now ?? ((): Date => new Date());
  const { actor } = input;

  // ── Các phép kiểm trước khi tạo lượt: không tốn tiền, không ghi gì. ──
  if (typeof input.text !== 'string' || !input.text.trim()) return { status: 'REJECTED', reason: 'EMPTY_INPUT' };
  if (input.text.length > limits.maxInputChars) return { status: 'REJECTED', reason: 'INPUT_TOO_LONG' };

  const usePermission = AGENT_USE_PERMISSION[input.agentCode];
  if (!usePermission || deps.permissions.scopeFor(actor, usePermission) === null) return { status: 'REJECTED', reason: 'FORBIDDEN' };

  // Câu hỏi của nhân viên cũng là dữ liệu đi ra nhà cung cấp (PR284-R1-SEC-01). Fail-closed: cổng lỗi hoặc trả sai dạng thì
  // từ chối; có lớp Restricted thì từ chối (kể cả khi người hỏi được xem lớp đó); có lớp người hỏi không được xem thì từ chối.
  // Bị từ chối ở đây thì câu hỏi KHÔNG được lưu và KHÔNG tạo lượt chạy.
  let inputClasses: DataClass[] | null;
  try {
    const verdict = await deps.inputGuard.classify(actor, input.text);
    inputClasses = verdict && typeof verdict === 'object' ? normalizeClasses(verdict.dataClasses) : null;
  } catch {
    inputClasses = null;
  }
  if (inputClasses === null) return { status: 'REJECTED', reason: 'INPUT_CHECK_FAILED' };
  if (inputClasses.some(isRestricted)) return { status: 'REJECTED', reason: 'INPUT_RESTRICTED' };
  if (!inputClasses.every((c) => deps.permissions.canSeeClass(actor, c))) return { status: 'REJECTED', reason: 'INPUT_CHECK_FAILED' };
  // Câu hỏi không gắn với đối tượng nguồn nào: có dữ liệu khách hàng thì lượt này không được tái dùng (mục 3.11).
  const inputProvenance = sealProvenance({ dataClasses: inputClasses, sourceRefs: [], isReusable: true });

  const agent = await deps.agents.get(input.agentCode);
  const version: AgentVersion | null = agent && agent.isEnabled ? agent.currentVersion : null;
  if (!version || !version.model.isEnabled) return { status: 'REJECTED', reason: 'AGENT_UNAVAILABLE' };

  // Cuộc trò chuyện của người khác, hoặc của Agent khác, được trả lời y như không tồn tại.
  const conversation = await deps.conversations.get(input.conversationId);
  if (!conversation || conversation.employeeId !== actor.employeeId || conversation.agentCode !== input.agentCode) return { status: 'REJECTED', reason: 'CONVERSATION_NOT_FOUND' };

  const registered = new Set(deps.providers.keys());
  if (!registered.has(version.model.providerKey)) return { status: 'REJECTED', reason: 'PROVIDER_NOT_CONFIGURED' };
  const fallback: ModelRef | null = version.fallbackModel && version.fallbackModel.isEnabled && registered.has(version.fallbackModel.providerKey) ? version.fallbackModel : null;

  // ── Giữ chỗ hạn mức và tạo lượt. Bị từ chối ở đây thì nhà cung cấp chưa hề được gọi. ──
  // Giữ chỗ cho MỌI lần gửi có thể bị tính tiền: các vòng công cụ, câu trả lời cuối, lần chuyển sang model dự phòng, và
  // các lần adapter tự gửi lại bên trong mỗi lời gọi (PR284-R1-COST-01). Tính theo lời gọi đắt nhất trong các model có thể dùng.
  const prices: ModelPrice[] = [version.model.price, ...(fallback ? [fallback.price] : [])];
  const attempts = Math.max(attemptsPerCall(deps.providers.get(version.model.providerKey)), fallback ? attemptsPerCall(deps.providers.get(fallback.providerKey)) : 1);
  const reserved = reserveMicroUsd(prices, {
    maxCalls: maxBillableAttempts({ maxToolRounds: version.maxToolRounds, hasFallback: fallback !== null, attemptsPerCall: attempts }),
    maxInputTokensPerCall: limits.maxContextBytes,
    maxOutputTokensPerCall: version.maxOutputTokens,
  });
  const startedAt = now();
  const deadlineMs = startedAt.getTime() + version.timeoutSeconds * 1000;
  const userMessage: NeutralMessage = { role: 'user', parts: [textPart(input.text)] };

  const begun = await deps.runs.begin({
    conversationId: conversation.id,
    agentCode: input.agentCode,
    agentVersionId: version.id,
    employeeId: actor.employeeId,
    providerKey: version.model.providerKey,
    modelIdText: version.model.modelId,
    reservedCostMicroUsd: reserved,
    startedAt,
    deadlineAt: new Date(deadlineMs),
    workerId: deps.workerId,
    requestId: input.requestId,
    userMessage,
    userMessageDataClasses: inputProvenance.dataClasses,
  });
  if (!begun.ok) {
    if (begun.reason === 'CONVERSATION_BUSY') return { status: 'REJECTED', reason: 'CONVERSATION_BUSY' };
    return { status: 'REFUSED_BUDGET', runId: begun.runId, reason: begun.reason };
  }
  const runId = begun.runId;

  // ── Trạng thái của lượt. ──
  let model: ModelRef = version.model;
  let switchedToFallback = false;
  let inputTokens = 0;
  let outputTokens = 0;
  let cost = 0n;
  let toolRounds = 0;
  let toolSeq = 0;
  let calls = 0;
  // Số lần SISCOM gửi yêu cầu tới nhà cung cấp trong lượt (ai_run.attempts): mọi lời gọi kể cả lời gọi lỗi và lời gọi sang
  // model dự phòng, cộng số lần adapter tự gửi lại mà adapter báo về. Không báo thì tính là 1 (cờ costUncertain lo phần thiếu).
  let sentAttempts = 0;
  // sentAttempts có CHẮC CHẮN đúng không (PR286-R1-AUDIT-01). Sai khi: một lời gọi lỗi sau khi có thể đã rời tiến trình (không
  // biết đã gửi 0 hay 1 lần, hay adapter đã tự gửi lại mấy lần), hoặc adapter có thể gửi lại mà không báo số lần. Khi đó
  // sentAttempts chỉ là cận dưới; đối soát không được dựa vào nó để nhả hạn mức.
  let attemptsExact = true;
  let providerRequestId: string | null = null;
  const servedModels: string[] = [];
  let lastServed: string | null = null;
  let servedModelUnknown = false;
  let costUncertain = false;
  let provenance: Provenance = emptyProvenance();
  const priciest = (inTok: number, outTok: number): bigint => prices.map((p) => costMicroUsd(p, inTok, outTok)).reduce((a, b) => (a > b ? a : b));
  const produced: NeutralMessage[] = [];
  const providerOf = (key: string): AiProvider | null => {
    try {
      return deps.providers.get(key);
    } catch {
      return null;
    }
  };
  // Lời gọi vừa ném lỗi: lỗi trước khi gửi thì không tính là một lần gửi; lỗi khác thì số lần gửi không còn chắc chắn.
  const countFailedSend = (e: unknown): void => {
    if (PRE_SEND_KINDS.includes(failKind(e))) sentAttempts -= 1;
    else attemptsExact = false;
  };
  const certainlyNotBilled = (e: unknown, providerKey: string): boolean => {
    const kind = failKind(e);
    if (PRE_SEND_KINDS.includes(kind)) return true;
    if (kind !== 'AUTH') return false;
    const p = providerOf(providerKey);
    return p !== null && attemptsPerCall(p) === 1;
  };

  const close = async (status: CloseRunInput['status'], errorCode: string | null, messages: CloseRunInput['messages']): Promise<boolean> =>
    deps.runs.close(runId, deps.workerId, {
      status,
      finishedAt: now(),
      providerKey: model.providerKey,
      requestedModelIdText: model.modelId,
      servedModels: [...servedModels],
      servedModelUnknown,
      costUncertain,
      attempts: Math.min(sentAttempts, MAX_RECORDED_ATTEMPTS),
      attemptsExact: attemptsExact && sentAttempts <= MAX_RECORDED_ATTEMPTS,
      inputTokens,
      outputTokens,
      costMicroUsd: cost,
      toolRounds,
      dataClasses: provenance.dataClasses,
      providerRequestId,
      errorCode,
      messages,
    });
  const stop = async (status: 'FAILED' | 'TIMED_OUT', errorCode: string): Promise<AgentRunResult> =>
    (await close(status, errorCode, [])) ? { status, runId, errorCode } : { status: 'CLOSED_EXTERNALLY', runId };

  // Nhịp báo trong lúc chờ nhà cung cấp hoặc công cụ, để bộ quét không coi lượt còn sống là bị bỏ dở.
  const beat = setInterval(() => {
    deps.runs.heartbeat(runId, deps.workerId, now()).catch(() => undefined);
  }, limits.heartbeatMs);
  beat.unref?.();

  try {
    // Danh sách công cụ theo quyền của người hỏi (lần kiểm thứ nhất). Model không dùng được công cụ thì không đưa công cụ nào.
    const offered: OfferedTool[] = model.supportsTools ? offerTools(deps.tools, version.toolCodes, actor, deps.permissions) : [];
    const tools = offered.map((t) => t.neutral);

    const fixedBytes = size({ system: version.systemPrompt, tools, user: userMessage });
    const history = await loadHistory(conversation.id, actor, deps, limits, limits.maxContextBytes - fixedBytes);
    provenance = mergeProvenance([history.provenance, inputProvenance]);

    for (;;) {
      const remaining = deadlineMs - now().getTime();
      if (remaining < 1) return await stop('TIMED_OUT', 'DEADLINE');
      if (!(await deps.runs.heartbeat(runId, deps.workerId, now()))) return { status: 'CLOSED_EXTERNALLY', runId };

      calls += 1;
      const req: NeutralRequest = {
        model: model.modelId,
        system: version.systemPrompt,
        messages: [...history.messages, userMessage, ...produced],
        tools: model.supportsTools ? tools : [],
        maxOutputTokens: version.maxOutputTokens,
        requestId: `${runId}:${calls}`,
      };
      if (size(req) > limits.maxContextBytes) return await stop('FAILED', 'CONTEXT_TOO_LARGE');

      let res: NeutralResponse;
      const timeoutMs = Math.min(remaining, MAX_PROVIDER_TIMEOUT_MS);
      try {
        sentAttempts += 1;
        res = await generateChecked(deps.providers.get(model.providerKey), req, { timeoutMs });
      } catch (e) {
        // Model dự phòng của SISCOM: chỉ thử MỘT lần cho cả lượt, chỉ với lỗi tạm thời, và chỉ khi còn thời gian.
        const retryable = e instanceof AiProviderError && e.retryable;
        countFailedSend(e);
        if (!certainlyNotBilled(e, model.providerKey)) costUncertain = true;
        const left = deadlineMs - now().getTime();
        if (!retryable || !fallback || switchedToFallback || left < 1 || (!fallback.supportsTools && (offered.length > 0 || produced.length > 0))) {
          return await stop(left < 1 ? 'TIMED_OUT' : 'FAILED', left < 1 ? 'DEADLINE' : `PROVIDER_${failKind(e)}`);
        }
        switchedToFallback = true;
        model = fallback;
        try {
          sentAttempts += 1;
          res = await generateChecked(deps.providers.get(model.providerKey), { ...req, model: model.modelId, tools: model.supportsTools ? tools : [] }, { timeoutMs: Math.min(left, MAX_PROVIDER_TIMEOUT_MS) });
        } catch (e2) {
          countFailedSend(e2);
          if (!certainlyNotBilled(e2, model.providerKey)) costUncertain = true;
          const left2 = deadlineMs - now().getTime();
          return await stop(left2 < 1 ? 'TIMED_OUT' : 'FAILED', left2 < 1 ? 'DEADLINE' : `PROVIDER_${failKind(e2)}`);
        }
      }

      inputTokens += res.usage.inputTokens;
      outputTokens += res.usage.outputTokens;
      providerRequestId = res.providerRequestId;
      // Model thực tế: chỉ ghi điều nhà cung cấp báo. Không báo thì là CHƯA BIẾT, không lấy model đã yêu cầu thế vào
      // (PR284-R1-AUDIT-01). Model trả lời không khớp model đã yêu cầu (nhà cung cấp tự chuyển model), hoặc không rõ, thì
      // đơn giá chưa chắc đúng: tính theo đơn giá CAO NHẤT trong các model của cấu hình và đánh dấu chi phí chưa xác định.
      lastServed = res.servedModel;
      if (res.servedModel === null) servedModelUnknown = true;
      else if (!servedModels.includes(res.servedModel)) servedModels.push(res.servedModel);
      // Adapter đã gửi hơn một lần cho lời gọi này (hoặc có thể đã gửi lại mà không báo): lần gửi trước có thể đã bị tính
      // tiền mà không có số token => chi phí chưa xác định, phần giữ chỗ không được nhả (PR284-R2-COST-02).
      const answeredBy = providerOf(model.providerKey);
      const sent = res.attempts ?? (answeredBy !== null && attemptsPerCall(answeredBy) === 1 ? 1 : null);
      if (sent !== 1) costUncertain = true;
      if (sent === null) attemptsExact = false;
      if (sent !== null && sent > 1) sentAttempts += Math.min(sent, MAX_DECLARED_ATTEMPTS) - 1;
      if (res.servedModel !== null && answeredBy !== null && servedMatches(answeredBy, model.modelId, res.servedModel)) {
        cost += costMicroUsd(model.price, res.usage.inputTokens, res.usage.outputTokens);
      } else {
        cost += priciest(res.usage.inputTokens, res.usage.outputTokens);
        costUncertain = true;
      }

      if (res.finishReason === 'refused') return await stop('FAILED', 'PROVIDER_REFUSED');

      if (res.finishReason === 'tool_calls') {
        // Giới hạn cứng số vòng công cụ: model không thể tự kéo dài lượt chạy.
        if (toolRounds >= version.maxToolRounds) return await stop('FAILED', 'TOOL_ROUNDS_EXCEEDED');
        toolRounds += 1;
        produced.push({ role: 'assistant', parts: [...(res.text.trim() ? [textPart(res.text)] : []), ...res.toolCalls.map((c): NeutralPart => ({ type: 'tool_call', id: c.id, name: c.name, input: c.input }))] });

        const results: NeutralPart[] = [];
        for (const call of res.toolCalls) {
          const left = deadlineMs - now().getTime();
          const outcome = await runToolCall({ offered, call, actor, gate: deps.permissions, timeoutMs: Math.max(0, Math.floor(left)), maxOutputChars: limits.maxToolOutputChars });
          toolSeq += 1;
          // Lượt đã bị bên khác đóng (bộ quét) trong lúc công cụ chạy: không ghi nhật ký, không gọi nhà cung cấp nữa (PR284-R1-STATE-01).
          if (!(await deps.runs.appendToolCall(runId, deps.workerId, toolSeq, outcome.log, now()))) return { status: 'CLOSED_EXTERNALLY', runId };
          provenance = mergeProvenance([provenance, outcome.provenance]);
          results.push(outcome.part);
        }
        produced.push({ role: 'tool', parts: results });
        continue;
      }

      // Kết thúc bằng chữ ('stop'), hoặc bị cắt vì hết token ('max_tokens').
      const truncated = res.finishReason === 'max_tokens';
      if (!res.text.trim()) return await stop('FAILED', truncated ? 'OUTPUT_TRUNCATED' : 'EMPTY_ANSWER');
      produced.push({ role: 'assistant', parts: [textPart(res.text)] });

      // Mọi tin nhắn sinh ra trong lượt thừa hưởng TOÀN BỘ nguồn của những gì đã đi vào ngữ cảnh của lượt.
      const sealed = mergeProvenance([provenance]);
      provenance = sealed;
      const won = await close('SUCCEEDED', null, produced.map((message) => ({ message, dataClasses: sealed.dataClasses, sourceRefs: sealed.sourceRefs, isReusable: sealed.isReusable })));
      if (!won) return { status: 'CLOSED_EXTERNALLY', runId };
      return {
        status: 'SUCCEEDED',
        runId,
        text: res.text,
        truncated,
        dataClasses: sealed.dataClasses,
        sourceRefs: sealed.sourceRefs,
        isReusable: sealed.isReusable,
        inputTokens,
        outputTokens,
        costMicroUsd: cost,
        costUncertain,
        servedModel: lastServed,
      };
    }
  } catch {
    // Lỗi ngoài dự kiến (ví dụ lớp lưu trữ ném): đóng lượt với mã cố định; thông điệp lỗi gốc không đi ra ngoài.
    try {
      return await stop('FAILED', 'INTERNAL');
    } catch {
      return { status: 'FAILED', runId, errorCode: 'INTERNAL' };
    }
  } finally {
    clearInterval(beat);
  }
}
