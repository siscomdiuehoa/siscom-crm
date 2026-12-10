import type { Actor } from '../../../common/auth/actor';
import type { NeutralMessage } from '../provider/neutral';
import type { BudgetRule, ModelPrice, RunStatus } from './budget';
import type { DataClass, Provenance, SourceRef } from './data-policy';
import type { ToolCallLog } from './tool';

// Các cổng (port) mà bộ chạy Agent cần từ bên ngoài. Hiện thực bằng Prisma ở ../store/ (R1-5b-1); bài kiểm đơn vị dùng hiện
// thực trong bộ nhớ ở thư mục testing/.
// Tên trường bám theo docs/SISCOM_AI_R1_DB_PLAN.md mục 3 để lớp lưu trữ về sau chỉ là phép ánh xạ.

export const AGENT_CODES = ['sales', 'knowledge'] as const;
export type AgentCode = (typeof AGENT_CODES)[number];

// Mỗi Agent một mã quyền dùng riêng; không có mã chung (PR279-R1-DOC-01).
export const AGENT_USE_PERMISSION: Readonly<Record<AgentCode, string>> = { sales: 'ai.sales.use', knowledge: 'ai.knowledge.use' };

export interface ModelRef {
  providerKey: string;
  modelId: string;
  supportsTools: boolean;
  isEnabled: boolean;
  price: ModelPrice;
}

// Một dòng ai_agent_version (bất biến).
export interface AgentVersion {
  id: string;
  versionNo: number;
  model: ModelRef;
  fallbackModel: ModelRef | null;
  systemPrompt: string;
  toolCodes: string[];
  maxToolRounds: number;
  maxOutputTokens: number;
  timeoutSeconds: number;
}

export interface AgentConfig {
  code: AgentCode;
  isEnabled: boolean;
  currentVersion: AgentVersion | null;
}

export interface AgentConfigPort {
  get(code: AgentCode): Promise<AgentConfig | null>;
}

export interface ConversationRef {
  id: string;
  agentCode: AgentCode;
  // Chủ cuộc trò chuyện, bất biến. Cuộc trò chuyện luôn là của riêng một người.
  employeeId: string;
}

// Dấu vết của lượt đã sinh ra một tin, đọc từ CHÍNH dòng ai_run (PR290-R1-SEC-01). Không suy từ cấu hình Agent hay từ model
// chính: providerKey / modelIdText là của lời gọi CUỐI do tiến trình chạy lượt ghi khi đóng (begin ghi model chính, close ghi
// đè bằng nhà cung cấp thực tế đã trả lời). Lượt do bộ quét đóng vẫn giữ giá trị lúc tạo lượt => không dùng làm nguồn gốc.
export interface RunOrigin {
  status: RunStatus;
  closedBy: 'WORKER' | 'SWEEPER' | null;
  providerKey: string;
  modelIdText: string;
  servedModels: string[];
  servedModelUnknown: boolean;
  toolRounds: number;
}

// Một dòng ai_message đã lưu.
export interface StoredMessage extends Provenance {
  seq: number;
  runId: string | null;
  message: NeutralMessage;
  // Nguồn gốc theo lượt đã sinh ra tin. Chính sách dữ liệu đi ra dùng nó để KHÔNG gửi cho nhà cung cấp bên ngoài những tin
  // không chắc chắn do chính nhà cung cấp bên ngoài sinh ra (R15B2-V3-SEC-02, PR290-R1-SEC-01). null = không thuộc lượt nào.
  runOrigin: RunOrigin | null;
}

export interface ConversationPort {
  get(conversationId: string): Promise<ConversationRef | null>;
  // L1: `limit` tin GẦN NHẤT (theo seq), trả về theo seq TĂNG dần. Không bao giờ đọc cả cuộc trò chuyện.
  listRecentMessages(conversationId: string, limit: number): Promise<StoredMessage[]>;
}

// Luật truy cập theo ĐỐI TƯỢNG của module sở hữu (cùng hàm mà API của module đó dùng); module AI không viết lại luật phạm vi.
export interface SourceAccessPort {
  canRead(actor: Actor, ref: SourceRef): Promise<boolean>;
}

// Cổng kiểm câu hỏi của nhân viên TRƯỚC khi nó được lưu hay gửi ra nhà cung cấp AI (PR284-R1-SEC-01).
// Hiện thực thật (luật nhận diện giá mua, biên lợi nhuận, số liệu tài chính…) thuộc PR sau; ở đây chỉ có hợp đồng.
// Bộ chạy xử lý theo hướng fail-closed: cổng ném lỗi, trả sai dạng, trả lớp Restricted hoặc lớp người hỏi không được xem
// thì câu hỏi bị từ chối và không đi đâu cả.
export interface InputVerdict {
  // Mọi lớp dữ liệu nhận diện được trong câu hỏi. Rỗng = không nhận diện được lớp nào.
  dataClasses: DataClass[];
}
export interface InputGuardPort {
  classify(actor: Actor, text: string): Promise<InputVerdict>;
}

export interface BeginRunInput {
  conversationId: string;
  agentCode: AgentCode;
  agentVersionId: string;
  employeeId: string;
  providerKey: string;
  modelIdText: string;
  reservedCostMicroUsd: bigint;
  // Thời gian tối đa của lượt (ms). Giờ bắt đầu và hạn chót do lớp lưu trữ lấy từ đồng hồ CSDL ngay sau khi giữ khoá
  // (R1-5b-2, RATE-01 / TEST-01): không dùng đồng hồ của tiến trình, để thời gian chờ khoá không làm lệch cửa sổ đếm.
  timeoutMs: number;
  // Số tin nhắn tối đa lượt này có thể ghi thêm SAU tin của người hỏi (1 câu trả lời + 2 tin cho mỗi vòng công cụ). Dùng để
  // giữ chỗ trong trần L2 của cuộc trò chuyện.
  maxProducedMessages: number;
  workerId: string;
  requestId: string | null;
  userMessage: NeutralMessage;
  // Lớp dữ liệu của câu hỏi, do cổng kiểm đầu vào xác định (không bao giờ có lớp Restricted: câu hỏi đó đã bị từ chối).
  userMessageDataClasses: DataClass[];
}

export type BeginRunResult =
  // startedAt / deadlineAt: giá trị THẬT đã ghi vào ai_run (đồng hồ CSDL).
  | { ok: true; runId: string; startedAt: Date; deadlineAt: Date }
  // Bị từ chối vì hạn mức: lớp lưu trữ vẫn ghi một lượt REFUSED_BUDGET (runId) để có nhật ký; không ghi tin nhắn.
  | { ok: false; reason: 'NO_GLOBAL_BUDGET' | 'BUDGET_EXCEEDED'; runId: string | null }
  // Cuộc trò chuyện đang có một lượt RUNNING: không tạo lượt nào.
  | { ok: false; reason: 'CONVERSATION_BUSY'; runId: null }
  // L2: cuộc trò chuyện không còn đủ chỗ cho lượt này (kể cả phần giữ chỗ cho các vòng công cụ). Không tạo lượt nào.
  | { ok: false; reason: 'CONVERSATION_FULL'; runId: null }
  // Q3: người hỏi đã dùng hết số lượt cho phép trong một phút / trong ngày (giờ Việt Nam). Không tạo lượt nào.
  | { ok: false; reason: 'RATE_LIMITED_MINUTE' | 'RATE_LIMITED_DAY'; runId: null };

export interface CloseRunInput {
  status: Exclude<RunStatus, 'RUNNING' | 'REFUSED_BUDGET' | 'ABANDONED'>;
  finishedAt: Date;
  // Nhà cung cấp và model SISCOM ĐÃ YÊU CẦU ở lời gọi cuối (khác cấu hình chính khi đã rơi về model dự phòng của SISCOM).
  providerKey: string;
  requestedModelIdText: string;
  // Model THỰC TẾ do nhà cung cấp báo về (PR283-R1-AUDIT-01, PR284-R1-AUDIT-01), theo thứ tự xuất hiện, không trùng.
  // Chỉ chứa giá trị nhà cung cấp thật sự báo; KHÔNG BAO GIỜ điền model đã yêu cầu vào đây để thay cho giá trị thiếu.
  servedModels: string[];
  // true = có ít nhất một lời gọi mà nhà cung cấp không báo (hoặc báo sai dạng) model đã trả lời.
  servedModelUnknown: boolean;
  // true = chi phí ghi ở costMicroUsd chưa chắc đủ: phần giữ chỗ phải được giữ tới khi đối soát (PR284-R1-COST-02).
  costUncertain: boolean;
  // Số lần gửi yêu cầu tới nhà cung cấp trong lượt (ai_run.attempts, 0..1000).
  attempts: number;
  // attempts có CHẮC CHẮN đúng không (ai_run.attempts_exact; PR286-R1-AUDIT-01). false = attempts chỉ là cận dưới.
  attemptsExact: boolean;
  inputTokens: number;
  outputTokens: number;
  costMicroUsd: bigint;
  toolRounds: number;
  dataClasses: DataClass[];
  providerRequestId: string | null;
  errorCode: string | null;
  // Chỉ có khi SUCCEEDED: các tin nhắn của Agent trong lượt, ghi CÙNG GIAO DỊCH với việc đóng lượt.
  messages: (Provenance & { message: NeutralMessage })[];
}

export const CONVERSATION_FULL = 'CONVERSATION_FULL' as const;
export type CloseRunOutcome = boolean | typeof CONVERSATION_FULL;

export interface RunStorePort {
  // Trong MỘT giao dịch: kiểm hạn mức (decideBudget, có tính phần giữ chỗ của các lượt đang chạy), kiểm cuộc trò chuyện
  // không có lượt RUNNING, tạo lượt RUNNING, ghi tin nhắn của người dùng.
  begin(input: BeginRunInput): Promise<BeginRunResult>;
  // false = lượt không còn RUNNING hoặc không còn do tiến trình này giữ.
  heartbeat(runId: string, workerId: string, at: Date): Promise<boolean>;
  // Chỉ ghi khi lượt còn RUNNING và do đúng tiến trình này giữ (cùng điều kiện với close). false = lượt đã bị bên khác
  // đóng: KHÔNG ghi dòng nào (PR284-R1-STATE-01).
  appendToolCall(runId: string, workerId: string, seq: number, log: ToolCallLog, occurredAt: Date): Promise<boolean>;
  // Cập nhật có điều kiện `status = RUNNING` và đúng tiến trình giữ lượt. false = đã có bên khác đóng trước (bộ quét):
  // KHÔNG được ghi đè và KHÔNG ghi tin nhắn nào. CONVERSATION_FULL = lượt SUCCEEDED nhưng ghi câu trả lời sẽ vượt trần L2:
  // lượt đã được đóng FAILED / CONVERSATION_FULL (kèm nhật ký), KHÔNG tin nhắn nào được ghi.
  close(runId: string, workerId: string, input: CloseRunInput): Promise<CloseRunOutcome>;
}

export interface RunningRunView {
  id: string;
  deadlineAt: Date;
  heartbeatAt: Date;
}

export interface SweepStorePort {
  listRunning(): Promise<RunningRunView[]>;
  // Cập nhật có điều kiện `status = RUNNING` VÀ điều kiện treo còn đúng ngay lúc đóng (PR286-R1-STATE-01): TIMED_OUT cần
  // deadline_at < at; ABANDONED cần heartbeat_at < staleBefore (nhịp báo mới đến sau khi bộ quét đọc thì bộ quét thua).
  // closed_by = SWEEPER; ghi audit_log trong cùng giao dịch. false = đã đóng trước hoặc lượt không còn treo.
  closeBySweeper(runId: string, status: 'TIMED_OUT' | 'ABANDONED', errorCode: string, at: Date, staleBefore: Date): Promise<boolean>;
}

export type { BudgetRule };
