import type { Actor } from '../../../common/auth/actor';
import { AiProvider, AiProviderError, AiProviderErrorKind, AiProviderRegistry, generateChecked } from '../provider/ai-provider';
import { NeutralImage, NeutralMessage, NeutralPart, NeutralRequest, NeutralResponse, validateNeutralImages, validateNeutralMessages } from '../provider/neutral';
import { ModelPrice, costMicroUsd, maxBillableAttempts, reserveMicroUsd } from './budget';
import { DataClass, Provenance, SourceRef, emptyProvenance, isRestricted, mergeProvenance, normalizeClasses, sealProvenance, sourceRefKey } from './data-policy';
import { AI_EGRESS_ALLOWED_CLASSES, ApprovedExternal, EGRESS_CODES, EgressCode, EgressMeta, approvedPromptClass, checkEgress, isInProcess } from './egress';
import { AI_HISTORY_MESSAGE_WINDOW, maxProducedMessages } from './limits';
import { AGENT_USE_PERMISSION, CONVERSATION_FULL, AgentCode, AgentConfigPort, AgentVersion, CloseRunInput, CloseRunOutcome, ConversationPort, InputGuardPort, ModelRef, RunOrigin, RunStorePort, SourceAccessPort, StoredMessage } from './ports';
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
  // Danh sách câu được phép gửi ra nhà cung cấp bên ngoài (service truyền danh sách trong guard/approved-external-prompts.ts).
  // Không truyền = không câu nào được phép (fail-closed).
  egressApproved?: ApprovedExternal;
}

export interface AgentRunInput {
  actor: Actor;
  agentCode: AgentCode;
  conversationId: string;
  text: string;
  requestId: string | null;
  // Ảnh đính kèm câu hỏi (AI đọc ảnh yêu cầu báo giá, Owner chốt 22/12/2026). Lượt có ảnh là lượt MỘT LẦN: không nạp lịch
  // sử, không đưa công cụ, ảnh không được lưu ở bất kỳ đâu (chỉ chữ của câu hỏi được lưu), và lượt mang lớp CUSTOMER_DATA
  // không gắn nguồn nên không bao giờ được nạp lại hay hiện lại.
  images?: readonly NeutralImage[];
}

// Số "token vào" giữ chỗ cho MỘT ảnh khi tính kích thước ngữ cảnh và hạn mức, thay cho số byte của ảnh (ảnh tính tiền theo
// điểm ảnh, không theo byte). Đặt cao hơn hẳn mức một ảnh cạnh dài 1.600 điểm ảnh thường tốn; chi phí ghi nhận khi đóng lượt
// luôn là số token nhà cung cấp báo.
export const IMAGE_TOKEN_RESERVE = 8_000;

export const RUN_REJECT_REASONS = [
  'EMPTY_INPUT',
  'INPUT_TOO_LONG',
  'AGENT_UNAVAILABLE',
  'FORBIDDEN',
  'CONVERSATION_NOT_FOUND',
  'CONVERSATION_BUSY',
  'PROVIDER_NOT_CONFIGURED',
  'INPUT_RESTRICTED',
  'INPUT_CHECK_FAILED',
  // R1-5b-2: L2 và Q3 (do lớp lưu trữ quyết trong giao dịch begin), chính sách dữ liệu đi ra (SEC-02).
  CONVERSATION_FULL,
  'RATE_LIMITED_MINUTE',
  'RATE_LIMITED_DAY',
  'IMAGE_INVALID',
  ...EGRESS_CODES,
] as const;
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
const NOTHING_APPROVED: ApprovedExternal = Object.freeze({ prompts: [], systemPrompts: [] });
// Đứng thay cho một nhà cung cấp không lấy được khi kiểm chính sách đi ra: coi là bên ngoài; không bao giờ được gọi.
const EXTERNAL_PLACEHOLDER: AiProvider = { key: 'unknown', isExternal: true, generate: () => Promise.reject(new Error('AI_EGRESS_PLACEHOLDER')) };
const size = (v: unknown): number => Buffer.byteLength(JSON.stringify(v), 'utf8');
// Kích thước một yêu cầu: phần chữ tính theo byte, mỗi ảnh tính theo mức giữ chỗ cố định.
const requestSize = (req: NeutralRequest): number => size({ ...req, images: undefined }) + (req.images?.length ?? 0) * IMAGE_TOKEN_RESERVE;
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

// PR290-R1-SEC-02 / SEC-03: luật xem MỘT tin đã lưu, dùng CHUNG cho màn hình lịch sử (AiChatService.getConversation) và ngữ
// cảnh gửi model (loadHistory), kiểm bằng quyền HIỆN TẠI ở mỗi lần đọc. Không chắc là không xem.
//   - Lớp Restricted: không bao giờ.
//   - Chưa phân loại (lớp rỗng — InputGuard không thấy dấu hiệu nhạy cảm nào và lượt không dùng dữ liệu nguồn nào, vì mọi dữ
//     liệu nguồn đều mang lớp và được gộp vào câu trả lời): xem như INTERNAL_KNOWLEDGE, lớp hẹp nhất ngoài PUBLIC (SEC-03).
//   - CUSTOMER_DATA: phải gắn ít nhất một đối tượng nguồn để kiểm quyền theo TỪNG đối tượng; không gắn => không xem (SEC-02).
//   - Mọi đối tượng nguồn, bất kể lớp, phải đọc được qua SourceAccessPort (luật của module sở hữu). Cổng ném lỗi hoặc trả giá
//     trị khác true nguyên văn => không xem.
// accessCache chỉ sống trong MỘT lần đọc (một request); không giữ kết quả giữa các request, nên thu hồi quyền có hiệu lực ngay.
export const UNCLASSIFIED_VIEW_CLASS: DataClass = 'INTERNAL_KNOWLEDGE';
export async function canViewStored(actor: Actor, m: Pick<Provenance, 'dataClasses' | 'sourceRefs'>, gate: Pick<PermissionGate, 'canSeeClass'>, access: SourceAccessPort, accessCache: Map<string, boolean> = new Map()): Promise<boolean> {
  try {
    const classes = m.dataClasses.length > 0 ? m.dataClasses : [UNCLASSIFIED_VIEW_CLASS];
    for (const c of classes) if (isRestricted(c) || gate.canSeeClass(actor, c) !== true) return false;
    if (m.dataClasses.includes('CUSTOMER_DATA') && m.sourceRefs.length === 0) return false;
    for (const ref of m.sourceRefs) {
      const key = sourceRefKey(ref);
      let ok = accessCache.get(key);
      if (ok === undefined) {
        try {
          ok = (await access.canRead(actor, ref)) === true;
        } catch {
          ok = false;
        }
        accessCache.set(key, ok);
      }
      if (!ok) return false;
    }
    return true;
  } catch {
    return false;
  }
}

// Một lượt cũ chỉ được nạp lại khi: đã hoàn tất (kết thúc bằng câu trả lời dạng chữ), mọi tin nhắn đều được phép tái dùng,
// không mang lớp Restricted, người đang hỏi được xem mọi lớp dữ liệu VÀ qua được luật truy cập của mọi đối tượng nguồn
// (canViewStored).
// Kiểm lại ở MỖI lượt bằng Actor hiện tại: quyền có thể đã đổi sau khi nội dung được lưu.
async function usableTurn(turn: Turn, actor: Actor, deps: AgentRunDeps, accessCache: Map<string, boolean>): Promise<boolean> {
  const first = turn.messages[0];
  const last = turn.messages[turn.messages.length - 1];
  // Lượt bị cửa sổ L1 cắt mất phần đầu (không còn câu hỏi, có thể còn kết quả công cụ mồ côi) thì bỏ cả lượt (BIZ-01).
  if (!first || first.message.role !== 'user') return false;
  if (!last || last.message.role !== 'assistant' || !last.message.parts.every((p) => p.type === 'text')) return false;
  if (validateNeutralMessages(turn.messages.map((m) => m.message)).length > 0) return false;
  for (const m of turn.messages) {
    if (!m.isReusable) return false;
    if (!(await canViewStored(actor, m, deps.permissions, deps.access, accessCache))) return false;
  }
  return true;
}

interface LoadedHistory {
  items: StoredMessage[];
  messages: NeutralMessage[];
  provenance: Provenance;
}

async function loadHistory(conversationId: string, actor: Actor, deps: AgentRunDeps, limits: RunLimits, budgetBytes: number): Promise<LoadedHistory> {
  // L1: chỉ đọc AI_HISTORY_MESSAGE_WINDOW tin gần nhất; lượt bị cắt ở mép cửa sổ bị usableTurn loại.
  const turns = groupTurns(await deps.conversations.listRecentMessages(conversationId, AI_HISTORY_MESSAGE_WINDOW));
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
  return { items: all, messages: all.map((m) => m.message), provenance: mergeProvenance(all) };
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

// PR290-R1-SEC-01: tin lịch sử có CHẮC CHẮN do một nhà cung cấp bên ngoài sinh ra không. Chỉ dựa vào dòng ai_run của lượt đã
// sinh ra tin và danh sách nhà cung cấp đang đăng ký; mọi điều kiện phải cùng đúng, thiếu một là "không chắc" => không gửi lại.
//   - Lượt SUCCEEDED do chính tiến trình chạy lượt đóng: chỉ khi đó provider_key / model_id_text là của lời gọi cuối (lời gọi
//     đã sinh ra câu trả lời). Lượt do bộ quét đóng vẫn giữ model chính ghi lúc tạo lượt.
//   - Không có vòng công cụ: nhà cung cấp bên ngoài không bao giờ được nhận công cụ, nên lượt có vòng công cụ là lượt đã có
//     nhà cung cấp khác tham gia.
//   - Khoá nhà cung cấp tra được trong danh sách ĐANG đăng ký và khai isExternal === true nguyên văn. Khoá không còn đăng ký
//     (ví dụ adapter giả đã tắt) là KHÔNG RÕ, không phải "bên ngoài".
//   - Mọi model thực tế nhà cung cấp báo về đều khớp model đã yêu cầu ở lời gọi cuối (servedMatches); không báo model = không
//     chắc. Chỉ lời gọi CÓ trả lời mới ghi served_models, và chuyển sang model dự phòng chỉ xảy ra sau một lời gọi lỗi, nên lượt
//     không có vòng công cụ có đúng một câu trả lời; điều kiện này là lớp phòng thủ thêm cho dòng ai_run lệch.
export function isCertainExternalOrigin(origin: RunOrigin, providerOf: (key: string) => AiProvider | null): boolean {
  if (origin.status !== 'SUCCEEDED' || origin.closedBy !== 'WORKER') return false;
  if (origin.toolRounds !== 0) return false;
  const p = providerOf(origin.providerKey);
  if (p === null || p.isExternal !== true) return false;
  if (origin.servedModelUnknown || origin.servedModels.length === 0) return false;
  return origin.servedModels.every((s) => servedMatches(p, origin.modelIdText, s));
}

export async function runAgentTurn(deps: AgentRunDeps, input: AgentRunInput): Promise<AgentRunResult> {
  const limits: RunLimits = { ...DEFAULT_RUN_LIMITS, ...deps.limits };
  const now = deps.now ?? ((): Date => new Date());
  const { actor } = input;

  // ── Các phép kiểm trước khi tạo lượt: không tốn tiền, không ghi gì. ──
  if (typeof input.text !== 'string' || !input.text.trim()) return { status: 'REJECTED', reason: 'EMPTY_INPUT' };
  if (input.text.length > limits.maxInputChars) return { status: 'REJECTED', reason: 'INPUT_TOO_LONG' };
  // Ảnh sai dạng (số lượng, loại, không phải base64, quá lớn, có trường lạ): từ chối trước mọi việc khác.
  const images: NeutralImage[] | null = input.images === undefined ? null : input.images.map((i) => ({ ...i }));
  if (images !== null && validateNeutralImages(images).length > 0) return { status: 'REJECTED', reason: 'IMAGE_INVALID' };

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
  // Không ai đọc được nội dung ảnh trước khi gửi, nên ảnh được coi là dữ liệu khách hàng: người hỏi phải được xem lớp đó.
  if (images !== null && deps.permissions.canSeeClass(actor, 'CUSTOMER_DATA') !== true) return { status: 'REJECTED', reason: 'INPUT_CHECK_FAILED' };

  const agent = await deps.agents.get(input.agentCode);
  const version: AgentVersion | null = agent && agent.isEnabled ? agent.currentVersion : null;
  if (!version || !version.model.isEnabled) return { status: 'REJECTED', reason: 'AGENT_UNAVAILABLE' };

  // Cuộc trò chuyện của người khác, hoặc của Agent khác, được trả lời y như không tồn tại.
  const conversation = await deps.conversations.get(input.conversationId);
  if (!conversation || conversation.employeeId !== actor.employeeId || conversation.agentCode !== input.agentCode) return { status: 'REJECTED', reason: 'CONVERSATION_NOT_FOUND' };

  const registered = new Set(deps.providers.keys());
  if (!registered.has(version.model.providerKey)) return { status: 'REJECTED', reason: 'PROVIDER_NOT_CONFIGURED' };
  const fallback: ModelRef | null = version.fallbackModel && version.fallbackModel.isEnabled && registered.has(version.fallbackModel.providerKey) ? version.fallbackModel : null;
  const providerOf = (key: string): AiProvider | null => {
    try {
      return deps.providers.get(key);
    } catch {
      return null;
    }
  };

  // Lượt có ảnh: mọi model có thể được dùng đều phải thuộc adapter khai đọc được ảnh.
  if (images !== null && ![version.model, ...(fallback ? [fallback] : [])].every((m) => providerOf(m.providerKey)?.supportsImages === true)) return { status: 'REJECTED', reason: 'PROVIDER_NOT_CONFIGURED' };

  // ── Chính sách dữ liệu đi ra (SEC-02). Có model nào của cấu hình là nhà cung cấp bên ngoài thì câu hỏi phải nằm NGUYÊN VĂN
  // trong danh sách Owner đã duyệt, mang lớp Owner khai, và lớp đó phải nằm trong danh sách được phép đi ra. ──
  const approved = deps.egressApproved ?? NOTHING_APPROVED;
  const isExternalKey = (key: string): boolean => {
    const p = providerOf(key);
    return p === null || !isInProcess(p);
  };
  const candidates: ModelRef[] = [version.model, ...(fallback ? [fallback] : [])];
  let messageClasses: DataClass[] = inputClasses;
  if (candidates.some((m) => isExternalKey(m.providerKey))) {
    const declared = approvedPromptClass(input.text, approved);
    if (declared === null) return { status: 'REJECTED', reason: 'INPUT_NOT_APPROVED_FOR_EXTERNAL' };
    if (!inputClasses.every((c) => AI_EGRESS_ALLOWED_CLASSES.includes(c)) || !deps.permissions.canSeeClass(actor, declared)) return { status: 'REJECTED', reason: 'INPUT_NOT_ALLOWED_FOR_PROVIDER' };
    messageClasses = normalizeClasses([...inputClasses, declared]) ?? [declared];
  }
  // Câu hỏi không gắn với đối tượng nguồn nào: có dữ liệu khách hàng thì lượt này không được tái dùng (mục 3.11).
  // Lượt có ảnh: những gì được LƯU (câu hỏi, câu trả lời) mang thêm lớp CUSTOMER_DATA và không tái dùng. Lớp của phần CHỮ đi
  // ra (messageClasses) không đổi: ảnh qua cổng ra bằng công tắc riêng (EGRESS_IMAGE), không bằng lớp của chữ.
  const storedClasses: DataClass[] = images === null ? messageClasses : normalizeClasses([...messageClasses, 'CUSTOMER_DATA']) ?? ['CUSTOMER_DATA'];
  const inputProvenance = sealProvenance({ dataClasses: storedClasses, sourceRefs: [], isReusable: images === null });

  // ── Dựng ngữ cảnh TRƯỚC khi tạo lượt: bị chặn bởi chính sách đi ra thì không ghi gì cả. ──
  // Danh sách công cụ theo quyền của người hỏi (lần kiểm thứ nhất). Model không dùng được công cụ thì không đưa công cụ nào.
  const offered: OfferedTool[] = version.model.supportsTools && images === null ? offerTools(deps.tools, version.toolCodes, actor, deps.permissions) : [];
  const tools = offered.map((t) => t.neutral);
  const userMessage: NeutralMessage = { role: 'user', parts: [textPart(input.text)] };
  const fixedBytes = size({ system: version.systemPrompt, tools, user: userMessage });
  const history: LoadedHistory = images === null ? await loadHistory(conversation.id, actor, deps, limits, limits.maxContextBytes - fixedBytes) : { items: [], messages: [], provenance: emptyProvenance() };
  const produced: NeutralMessage[] = [];
  const buildRequest = (m: ModelRef, requestId: string): NeutralRequest => ({
    model: m.modelId,
    system: version.systemPrompt,
    messages: [...history.messages, userMessage, ...produced],
    tools: m.supportsTools ? tools : [],
    maxOutputTokens: version.maxOutputTokens,
    requestId,
    ...(images === null ? {} : { images }),
  });
  const egressMeta = (): EgressMeta[] => [
    ...history.items.map((m): EgressMeta => ({ origin: 'history', dataClasses: m.dataClasses, runOrigin: m.runOrigin })),
    { origin: 'input', dataClasses: messageClasses, runOrigin: null },
    ...produced.map((): EgressMeta => ({ origin: 'produced', dataClasses: [], runOrigin: null })),
  ];
  // Kiểm ĐÚNG yêu cầu sẽ gửi tới ĐÚNG nhà cung cấp (V3-SEC-01). Nhà cung cấp không lấy được thì coi là bên ngoài.
  const egressOf = (m: ModelRef, req: NeutralRequest): EgressCode | null => {
    const p = providerOf(m.providerKey);
    if (p !== null && isInProcess(p)) return null;
    const v = checkEgress(req, egressMeta(), p ?? EXTERNAL_PLACEHOLDER, approved, (o) => isCertainExternalOrigin(o, providerOf));
    return v.ok ? null : v.code;
  };
  for (const m of candidates) {
    const blocked = egressOf(m, buildRequest(m, 'precheck'));
    if (blocked !== null) return { status: 'REJECTED', reason: blocked };
  }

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
  const begun = await deps.runs.begin({
    conversationId: conversation.id,
    agentCode: input.agentCode,
    agentVersionId: version.id,
    employeeId: actor.employeeId,
    providerKey: version.model.providerKey,
    modelIdText: version.model.modelId,
    reservedCostMicroUsd: reserved,
    timeoutMs: version.timeoutSeconds * 1000,
    maxProducedMessages: maxProducedMessages(version.maxToolRounds),
    workerId: deps.workerId,
    requestId: input.requestId,
    userMessage,
    userMessageDataClasses: inputProvenance.dataClasses,
  });
  if (!begun.ok) {
    if (begun.reason === 'NO_GLOBAL_BUDGET' || begun.reason === 'BUDGET_EXCEEDED') return { status: 'REFUSED_BUDGET', runId: begun.runId, reason: begun.reason };
    return { status: 'REJECTED', reason: begun.reason };
  }
  const runId = begun.runId;
  // Hạn chót do lớp lưu trữ đặt theo đồng hồ CSDL (giá trị đã ghi vào ai_run.deadline_at).
  const deadlineMs = begun.deadlineAt.getTime();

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

  const close = async (status: CloseRunInput['status'], errorCode: string | null, messages: CloseRunInput['messages']): Promise<CloseRunOutcome> =>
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
    (await close(status, errorCode, [])) !== false ? { status, runId, errorCode } : { status: 'CLOSED_EXTERNALLY', runId };

  // Nhịp báo trong lúc chờ nhà cung cấp hoặc công cụ, để bộ quét không coi lượt còn sống là bị bỏ dở.
  const beat = setInterval(() => {
    deps.runs.heartbeat(runId, deps.workerId, now()).catch(() => undefined);
  }, limits.heartbeatMs);
  beat.unref?.();

  try {
    provenance = mergeProvenance([history.provenance, inputProvenance]);

    for (;;) {
      const remaining = deadlineMs - now().getTime();
      if (remaining < 1) return await stop('TIMED_OUT', 'DEADLINE');
      if (!(await deps.runs.heartbeat(runId, deps.workerId, now()))) return { status: 'CLOSED_EXTERNALLY', runId };

      calls += 1;
      const req = buildRequest(model, `${runId}:${calls}`);
      if (requestSize(req) > limits.maxContextBytes) return await stop('FAILED', 'CONTEXT_TOO_LARGE');
      const blocked = egressOf(model, req);
      if (blocked !== null) return await stop('FAILED', blocked);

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
        const fallbackReq: NeutralRequest = { ...req, model: model.modelId, tools: model.supportsTools ? tools : [] };
        const fallbackBlocked = egressOf(model, fallbackReq);
        if (fallbackBlocked !== null) return await stop('FAILED', fallbackBlocked);
        try {
          sentAttempts += 1;
          res = await generateChecked(deps.providers.get(model.providerKey), fallbackReq, { timeoutMs: Math.min(left, MAX_PROVIDER_TIMEOUT_MS) });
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
      if (won === false) return { status: 'CLOSED_EXTERNALLY', runId };
      // L2 kiểm lại lúc ghi: cuộc trò chuyện đã đầy, lượt bị đóng FAILED và câu trả lời KHÔNG được lưu hay trả về.
      if (won === CONVERSATION_FULL) return { status: 'FAILED', runId, errorCode: CONVERSATION_FULL };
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
