import type { Actor } from '../../../common/auth/actor';
import type { NeutralMessage } from '../provider/neutral';
import type { BudgetRule, ModelPrice, RunStatus } from './budget';
import type { DataClass, Provenance, SourceRef } from './data-policy';
import type { ToolCallLog } from './tool';

// Các cổng (port) mà bộ chạy Agent cần từ bên ngoài. PR này KHÔNG có hiện thực nào chạm cơ sở dữ liệu: hiện thực bằng Prisma
// được viết sau khi migration nhóm AI nền (R1-2) có trên main. Bài kiểm dùng hiện thực trong bộ nhớ ở thư mục testing/.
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

// Một dòng ai_message đã lưu.
export interface StoredMessage extends Provenance {
  seq: number;
  runId: string | null;
  message: NeutralMessage;
}

export interface ConversationPort {
  get(conversationId: string): Promise<ConversationRef | null>;
  // Theo thứ tự seq tăng dần.
  listMessages(conversationId: string): Promise<StoredMessage[]>;
}

// Luật truy cập theo ĐỐI TƯỢNG của module sở hữu (cùng hàm mà API của module đó dùng); module AI không viết lại luật phạm vi.
export interface SourceAccessPort {
  canRead(actor: Actor, ref: SourceRef): Promise<boolean>;
}

export interface BeginRunInput {
  conversationId: string;
  agentCode: AgentCode;
  agentVersionId: string;
  employeeId: string;
  providerKey: string;
  modelIdText: string;
  reservedCostMicroUsd: bigint;
  startedAt: Date;
  deadlineAt: Date;
  workerId: string;
  requestId: string | null;
  userMessage: NeutralMessage;
}

export type BeginRunResult =
  | { ok: true; runId: string }
  // Bị từ chối vì hạn mức: lớp lưu trữ vẫn ghi một lượt REFUSED_BUDGET (runId) để có nhật ký; không ghi tin nhắn.
  | { ok: false; reason: 'NO_GLOBAL_BUDGET' | 'BUDGET_EXCEEDED'; runId: string | null }
  // Cuộc trò chuyện đang có một lượt RUNNING: không tạo lượt nào.
  | { ok: false; reason: 'CONVERSATION_BUSY'; runId: null };

export interface CloseRunInput {
  status: Exclude<RunStatus, 'RUNNING' | 'REFUSED_BUDGET' | 'ABANDONED'>;
  finishedAt: Date;
  // Nhà cung cấp và model THỰC TẾ của lời gọi cuối (PR283-R1-AUDIT-01): khác cấu hình khi đã rơi về model dự phòng của
  // SISCOM hoặc khi nhà cung cấp tự chuyển model.
  providerKey: string;
  modelIdText: string;
  // Mọi model đã trả lời trong lượt, theo thứ tự xuất hiện, không trùng.
  servedModels: string[];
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

export interface RunStorePort {
  // Trong MỘT giao dịch: kiểm hạn mức (decideBudget, có tính phần giữ chỗ của các lượt đang chạy), kiểm cuộc trò chuyện
  // không có lượt RUNNING, tạo lượt RUNNING, ghi tin nhắn của người dùng.
  begin(input: BeginRunInput): Promise<BeginRunResult>;
  // false = lượt không còn RUNNING hoặc không còn do tiến trình này giữ.
  heartbeat(runId: string, workerId: string, at: Date): Promise<boolean>;
  appendToolCall(runId: string, seq: number, log: ToolCallLog, occurredAt: Date): Promise<void>;
  // Cập nhật có điều kiện `status = RUNNING` và đúng tiến trình giữ lượt. false = đã có bên khác đóng trước (bộ quét):
  // KHÔNG được ghi đè và KHÔNG ghi tin nhắn nào.
  close(runId: string, workerId: string, input: CloseRunInput): Promise<boolean>;
}

export interface RunningRunView {
  id: string;
  deadlineAt: Date;
  heartbeatAt: Date;
}

export interface SweepStorePort {
  listRunning(): Promise<RunningRunView[]>;
  // Cập nhật có điều kiện `status = RUNNING`; closed_by = SWEEPER; ghi audit_log trong cùng giao dịch. false = đã đóng trước.
  closeBySweeper(runId: string, status: 'TIMED_OUT' | 'ABANDONED', errorCode: string, at: Date): Promise<boolean>;
}

export type { BudgetRule };
