import type { PrismaClient } from '../../../generated/prisma/client';
import { RUN_STATUSES, RunStatus } from '../execution/budget';
import { AGENT_CODES, AgentCode, AgentConfig, AgentConfigPort, ConversationPort, ConversationRef, ModelRef, RunOrigin, StoredMessage } from '../execution/ports';
import { AI_HISTORY_MESSAGE_WINDOW } from '../execution/limits';
import { DbMessageRole, fromMessageContent, provenanceFromDb } from './store-mapping';

// Hiện thực bằng Prisma của AgentConfigPort và ConversationPort (R1-5b-1). Chỉ ĐỌC. Cấu hình Agent và cuộc trò chuyện
// do API quản trị / API trò chuyện (R1-5b-2, R1-7) tạo; lớp này không tạo, không sửa.

type Db = Pick<PrismaClient, 'aiAgent' | 'aiConversation' | 'aiMessage'>;

const isAgentCode = (v: string): v is AgentCode => (AGENT_CODES as readonly string[]).includes(v);

interface ModelRow {
  providerKey: string;
  modelId: string;
  supportsTools: boolean;
  isEnabled: boolean;
  inputPriceMicroUsdPerMtok: bigint;
  outputPriceMicroUsdPerMtok: bigint;
}

const MODEL_SELECT = { providerKey: true, modelId: true, supportsTools: true, isEnabled: true, inputPriceMicroUsdPerMtok: true, outputPriceMicroUsdPerMtok: true } as const;

// PR290-R1-SEC-01: nguồn gốc của tin lịch sử = dấu vết của CHÍNH lượt đã sinh ra nó (xem RunOrigin trong ports.ts).
const RUN_ORIGIN_SELECT = { status: true, closedBy: true, providerKey: true, modelIdText: true, servedModels: true, servedModelUnknown: true, toolRounds: true } as const;
interface RunOriginRow {
  status: string;
  closedBy: string | null;
  providerKey: string;
  modelIdText: string;
  servedModels: string[];
  servedModelUnknown: boolean;
  toolRounds: number;
}
// Giá trị lạ (không thể có theo ràng buộc CSDL) được đọc về dạng "không chắc": trạng thái RUNNING, người đóng null.
const runOriginFromDb = (r: RunOriginRow): RunOrigin => ({
  status: (RUN_STATUSES as readonly string[]).includes(r.status) ? (r.status as RunStatus) : 'RUNNING',
  closedBy: r.closedBy === 'WORKER' || r.closedBy === 'SWEEPER' ? r.closedBy : null,
  providerKey: r.providerKey,
  modelIdText: r.modelIdText,
  servedModels: [...r.servedModels],
  servedModelUnknown: r.servedModelUnknown,
  toolRounds: r.toolRounds,
});

const toModelRef = (m: ModelRow): ModelRef => ({
  providerKey: m.providerKey,
  modelId: m.modelId,
  supportsTools: m.supportsTools,
  isEnabled: m.isEnabled,
  price: { inputMicroUsdPerMtok: m.inputPriceMicroUsdPerMtok, outputMicroUsdPerMtok: m.outputPriceMicroUsdPerMtok },
});

export class PrismaAgentConfigStore implements AgentConfigPort {
  constructor(private readonly db: Db) {}

  async get(code: AgentCode): Promise<AgentConfig | null> {
    if (!isAgentCode(code)) return null;
    const row = await this.db.aiAgent.findUnique({
      where: { code },
      select: {
        isEnabled: true,
        currentVersion: {
          select: {
            id: true,
            versionNo: true,
            systemPrompt: true,
            toolCodes: true,
            maxToolRounds: true,
            maxOutputTokens: true,
            timeoutSeconds: true,
            model: { select: MODEL_SELECT },
            fallbackModel: { select: MODEL_SELECT },
          },
        },
      },
    });
    if (!row) return null;
    const v = row.currentVersion;
    return {
      code,
      isEnabled: row.isEnabled,
      currentVersion: v
        ? {
            id: v.id,
            versionNo: v.versionNo,
            model: toModelRef(v.model),
            fallbackModel: v.fallbackModel ? toModelRef(v.fallbackModel) : null,
            systemPrompt: v.systemPrompt,
            toolCodes: [...v.toolCodes],
            maxToolRounds: v.maxToolRounds,
            maxOutputTokens: v.maxOutputTokens,
            timeoutSeconds: v.timeoutSeconds,
          }
        : null,
    };
  }
}

export class PrismaConversationStore implements ConversationPort {
  constructor(private readonly db: Db) {}

  async get(conversationId: string): Promise<ConversationRef | null> {
    const row = await this.db.aiConversation.findUnique({ where: { id: conversationId }, select: { id: true, employeeId: true, agent: { select: { code: true } } } });
    if (!row || !isAgentCode(row.agent.code)) return null;
    return { id: row.id, agentCode: row.agent.code, employeeId: row.employeeId };
  }

  // L1 (BIZ-01): đọc theo seq GIẢM dần + take, rồi đảo lại. Tin cũ hơn cửa sổ không được đọc.
  async listRecentMessages(conversationId: string, limit: number): Promise<StoredMessage[]> {
    const take = Math.max(0, Math.min(Math.floor(limit), AI_HISTORY_MESSAGE_WINDOW));
    if (take === 0) return [];
    const rows = await this.db.aiMessage.findMany({
      where: { conversationId },
      orderBy: { seq: 'desc' },
      take,
      select: { seq: true, runId: true, role: true, content: true, contentVersion: true, dataClasses: true, sourceRefs: true, isReusable: true, run: { select: RUN_ORIGIN_SELECT } },
    });
    return rows.reverse().map((r) => ({
      seq: r.seq,
      runId: r.runId,
      message: fromMessageContent(r.role as DbMessageRole, r.content, r.contentVersion),
      ...provenanceFromDb(r.dataClasses, r.sourceRefs, r.isReusable),
      runOrigin: r.run ? runOriginFromDb(r.run) : null,
    }));
  }
}
