import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { ACTOR_PROVIDER, ActorProvider, Permission, RequestCtx } from '../../common/auth/actor';
import { DomainException } from '../../common/errors/domain.exception';
import { PrismaService } from '../../prisma/prisma.service';
import { AgentRunResult, RunRejectReason, canViewStored, runAgentTurn } from './execution/agent-run';
import { DataClass } from './execution/data-policy';
import { AI_HISTORY_MESSAGE_WINDOW } from './execution/limits';
import { AGENT_CODES, AGENT_USE_PERMISSION, AgentCode, SourceAccessPort } from './execution/ports';
import { ToolRegistry } from './execution/tool';
import type { NeutralImage } from './provider/neutral';
import { APPROVED_EXTERNAL } from './guard/approved-external-prompts';
import type { ApprovedExternal } from './execution/egress';
import { RuleInputGuard } from './guard/input-guard';
import { ActorPermissionGate } from './guard/permission-gate';
import { INPUT_GUARD_RULES_VERSION, classifyText } from './guard/rules';
import { AiProviderRegistry } from './provider/ai-provider';
import { PrismaAgentConfigStore, PrismaConversationStore } from './store/config-store';
import { PrismaRunStore } from './store/run-store';

export const AI_PROVIDER_REGISTRY = Symbol('AI_PROVIDER_REGISTRY');
// T1: bộ câu được gửi ra nhà cung cấp bên ngoài (module dựng bằng egressApprovedFromConfig). Không cấp = bộ đã duyệt hiện hành.
export const AI_EGRESS_APPROVED = Symbol('AI_EGRESS_APPROVED');

// Lớp chặn phụ TRONG TIẾN TRÌNH cho các yêu cầu BỊ TỪ CHỐI (không tạo dòng ai_run nên Q3 không đếm được): tối đa 30 lần bị
// từ chối mỗi phút cho mỗi nhân viên, mỗi tiến trình. Đây KHÔNG phải Q3 (trần Q3 đếm trong CSDL, xem execution/limits.ts):
// nó chỉ chặn việc gửi dồn câu hỏi bị từ chối, mất khi khởi động lại, không dùng chung giữa các tiến trình.
export const AI_MAX_REJECTED_PER_EMPLOYEE_PER_MINUTE = 30;
// Trần số nhân viên được nhớ cùng lúc (kế hoạch bản 2 mục 4: Map có giới hạn kích thước). Vượt trần thì dọn khoá hết hạn
// trước, còn thiếu chỗ mới bỏ khoá cũ nhất — bộ nhớ của lớp này không bao giờ tăng theo số nhân viên lạ gửi tới.
export const AI_REJECTION_LIMITER_MAX_KEYS = 10_000;
export class RejectionLimiter {
  private readonly hits = new Map<string, number[]>();
  constructor(
    private readonly max = AI_MAX_REJECTED_PER_EMPLOYEE_PER_MINUTE,
    private readonly windowMs = 60_000,
    private readonly maxKeys = AI_REJECTION_LIMITER_MAX_KEYS,
  ) {}
  blocked(employeeId: string, at: number): boolean {
    return this.recent(employeeId, at).length >= this.max;
  }
  record(employeeId: string, at: number): void {
    const list = this.recent(employeeId, at);
    list.push(at);
    // Chỉ cần giữ `max` mốc gần nhất để biết đã chạm trần hay chưa.
    if (list.length > this.max) list.splice(0, list.length - this.max);
    if (!this.hits.has(employeeId)) this.makeRoom(at);
    this.hits.set(employeeId, list);
  }
  size(): number {
    return this.hits.size;
  }
  timestamps(employeeId: string): number {
    return this.hits.get(employeeId)?.length ?? 0;
  }
  private recent(employeeId: string, at: number): number[] {
    const list = (this.hits.get(employeeId) ?? []).filter((t) => t > at - this.windowMs);
    if (list.length) this.hits.set(employeeId, list);
    else this.hits.delete(employeeId);
    return list;
  }
  private makeRoom(at: number): void {
    if (this.hits.size < this.maxKeys) return;
    for (const [k, list] of this.hits) if (list[list.length - 1] <= at - this.windowMs) this.hits.delete(k);
    // Map giữ thứ tự thêm vào: khoá đầu tiên là khoá cũ nhất.
    while (this.hits.size >= this.maxKeys) {
      const oldest = this.hits.keys().next().value;
      if (oldest === undefined) break;
      this.hits.delete(oldest);
    }
  }
}

// Ánh xạ kết quả của bộ chạy sang HTTP. Thông báo cố định, không bao giờ chứa câu hỏi hay câu trả lời.
const REJECT_HTTP: Record<RunRejectReason, [number, string]> = {
  EMPTY_INPUT: [400, 'Câu hỏi đang trống.'],
  INPUT_TOO_LONG: [400, 'Câu hỏi quá dài.'],
  AGENT_UNAVAILABLE: [503, 'Agent đang tắt.'],
  FORBIDDEN: [403, 'Bạn không có quyền dùng Agent này.'],
  CONVERSATION_NOT_FOUND: [404, 'Không tìm thấy cuộc trò chuyện.'],
  CONVERSATION_BUSY: [409, 'Câu hỏi trước trong cuộc trò chuyện này vẫn đang được xử lý.'],
  PROVIDER_NOT_CONFIGURED: [503, 'Nhà cung cấp AI chưa được cấu hình.'],
  INPUT_RESTRICTED: [422, 'Câu hỏi có nội dung về giá nhập, lợi nhuận hoặc số liệu tài chính. AI không được xử lý loại dữ liệu này.'],
  INPUT_CHECK_FAILED: [422, 'Câu hỏi có loại dữ liệu bạn không được phép gửi cho AI.'],
  CONVERSATION_FULL: [409, 'Cuộc trò chuyện đã đầy. Hãy mở cuộc trò chuyện mới.'],
  RATE_LIMITED_MINUTE: [429, 'Bạn đã hỏi quá nhiều trong một phút. Hãy thử lại sau.'],
  RATE_LIMITED_DAY: [429, 'Bạn đã dùng hết số lượt hỏi AI của hôm nay.'],
  INPUT_NOT_APPROVED_FOR_EXTERNAL: [422, 'Câu hỏi này chưa được phép gửi tới nhà cung cấp AI bên ngoài.'],
  INPUT_NOT_ALLOWED_FOR_PROVIDER: [422, 'Câu hỏi có loại dữ liệu không được gửi tới nhà cung cấp AI bên ngoài.'],
  EGRESS_SYSTEM_PROMPT: [422, 'Cấu hình Agent chưa được phép gửi tới nhà cung cấp AI bên ngoài.'],
  EGRESS_HISTORY: [422, 'Lịch sử cuộc trò chuyện không được gửi tới nhà cung cấp AI bên ngoài. Hãy mở cuộc trò chuyện mới.'],
  EGRESS_INPUT: [422, 'Câu hỏi không được gửi tới nhà cung cấp AI bên ngoài.'],
  EGRESS_TOOLS: [422, 'Công cụ không được dùng với nhà cung cấp AI bên ngoài.'],
  EGRESS_IMAGE: [422, 'Tính năng AI đọc ảnh chưa được bật.'],
  IMAGE_INVALID: [400, 'Ảnh gửi kèm không đúng dạng.'],
};
// Lý do từ chối liên quan tới NỘI DUNG câu hỏi: ghi nhật ký (không có câu hỏi) để theo dõi.
const CONTENT_REASONS: readonly RunRejectReason[] = ['INPUT_RESTRICTED', 'INPUT_CHECK_FAILED', 'INPUT_NOT_APPROVED_FOR_EXTERNAL', 'INPUT_NOT_ALLOWED_FOR_PROVIDER', 'EGRESS_SYSTEM_PROMPT', 'EGRESS_HISTORY', 'EGRESS_INPUT', 'EGRESS_TOOLS'];

const fail = (status: number, reason: string, message: string): DomainException => new DomainException(status, `AI_${reason}`, message);
const notFound = (): DomainException => fail(404, 'CONVERSATION_NOT_FOUND', 'Không tìm thấy cuộc trò chuyện.');
const isAgentCode = (v: string): v is AgentCode => (AGENT_CODES as readonly string[]).includes(v);

export interface ChatMessageView {
  seq: number;
  role: 'user' | 'assistant';
  // null = người xem không còn được xem lớp dữ liệu của tin này.
  text: string | null;
  hidden: boolean;
}

// API trò chuyện AI (R1-5b-2). Mọi request đều kiểm quyền lại từ đầu bằng Actor của request (SEC-03); không có bộ nhớ đệm quyền.
@Injectable()
export class AiChatService {
  private readonly log = new Logger('AiChat');
  // Mã tiến trình: sinh ngẫu nhiên mỗi lần khởi động (ghi vào ai_run.worker_id).
  readonly workerId = `w-${randomUUID()}`;
  private readonly gate: ActorPermissionGate;
  private readonly runs: PrismaRunStore;
  private readonly agents: PrismaAgentConfigStore;
  private readonly conversations: PrismaConversationStore;
  private readonly inputGuard = new RuleInputGuard();
  // R1-5b-2: chưa có luật truy cập theo đối tượng nào được nối (chưa có công cụ CRM): từ chối hết.
  private readonly access: SourceAccessPort = { canRead: async () => false };
  private readonly tools = new ToolRegistry();
  readonly rejections = new RejectionLimiter();

  private readonly egressApproved: ApprovedExternal;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(ACTOR_PROVIDER) actors: ActorProvider,
    @Inject(AI_PROVIDER_REGISTRY) private readonly providers: AiProviderRegistry,
    @Optional() @Inject(AI_EGRESS_APPROVED) egressApproved?: ApprovedExternal,
  ) {
    this.egressApproved = egressApproved ?? APPROVED_EXTERNAL;
    this.gate = new ActorPermissionGate(actors);
    this.runs = new PrismaRunStore(prisma);
    this.agents = new PrismaAgentConfigStore(prisma);
    this.conversations = new PrismaConversationStore(prisma);
  }

  private canUse(ctx: RequestCtx, code: AgentCode): boolean {
    return this.gate.scopeFor(ctx.actor, AGENT_USE_PERMISSION[code] as Permission) !== null;
  }

  // Các Agent người gọi được dùng (kể cả Agent đang tắt: giao diện hiện trạng thái, không cho gửi).
  async listAgents(ctx: RequestCtx): Promise<{ code: AgentCode; name: string; isEnabled: boolean }[]> {
    const allowed = AGENT_CODES.filter((c) => this.canUse(ctx, c));
    if (allowed.length === 0) return [];
    const rows = await this.prisma.aiAgent.findMany({ where: { code: { in: [...allowed] } }, select: { code: true, name: true, isEnabled: true }, orderBy: { code: 'asc' } });
    return rows.filter((r) => isAgentCode(r.code)).map((r) => ({ code: r.code as AgentCode, name: r.name, isEnabled: r.isEnabled }));
  }

  async createConversation(ctx: RequestCtx, agentCode: AgentCode): Promise<{ id: string; agentCode: AgentCode; createdAt: Date }> {
    if (!this.canUse(ctx, agentCode)) throw fail(403, 'FORBIDDEN', 'Bạn không có quyền dùng Agent này.');
    const agent = await this.prisma.aiAgent.findUnique({ where: { code: agentCode }, select: { id: true } });
    if (!agent) throw fail(404, 'AGENT_NOT_FOUND', 'Không tìm thấy Agent.');
    const row = await this.prisma.aiConversation.create({ data: { agentId: agent.id, employeeId: ctx.actor.employeeId }, select: { id: true, createdAt: true } });
    return { id: row.id, agentCode, createdAt: row.createdAt };
  }

  // Chỉ cuộc trò chuyện CỦA người gọi, và chỉ của Agent người gọi còn quyền dùng.
  async listConversations(ctx: RequestCtx, agentCode?: AgentCode): Promise<{ id: string; agentCode: AgentCode; title: string | null; createdAt: Date; lastMessageAt: Date }[]> {
    const codes = AGENT_CODES.filter((c) => this.canUse(ctx, c) && (agentCode === undefined || c === agentCode));
    if (codes.length === 0) return [];
    const rows = await this.prisma.aiConversation.findMany({
      where: { employeeId: ctx.actor.employeeId, agent: { code: { in: [...codes] } } },
      orderBy: { lastMessageAt: 'desc' },
      take: 50,
      select: { id: true, title: true, createdAt: true, lastMessageAt: true, agent: { select: { code: true } } },
    });
    return rows.filter((r) => isAgentCode(r.agent.code)).map((r) => ({ id: r.id, agentCode: r.agent.code as AgentCode, title: r.title, createdAt: r.createdAt, lastMessageAt: r.lastMessageAt }));
  }

  // Cuộc trò chuyện của người khác, hoặc của Agent người gọi đã mất quyền: 404 (như không tồn tại).
  private async ownConversation(ctx: RequestCtx, id: string): Promise<{ id: string; agentCode: AgentCode; title: string | null; createdAt: Date; lastMessageAt: Date }> {
    const row = await this.prisma.aiConversation.findUnique({ where: { id }, select: { id: true, employeeId: true, title: true, createdAt: true, lastMessageAt: true, agent: { select: { code: true } } } });
    if (!row || row.employeeId !== ctx.actor.employeeId || !isAgentCode(row.agent.code)) throw notFound();
    return { id: row.id, agentCode: row.agent.code, title: row.title, createdAt: row.createdAt, lastMessageAt: row.lastMessageAt };
  }

  async getConversation(ctx: RequestCtx, id: string): Promise<{ id: string; agentCode: AgentCode; title: string | null; createdAt: Date; lastMessageAt: Date; messages: ChatMessageView[] }> {
    const conv = await this.ownConversation(ctx, id);
    if (!this.canUse(ctx, conv.agentCode)) throw notFound();
    // L1: chỉ đọc cửa sổ tin gần nhất.
    const stored = await this.conversations.listRecentMessages(conv.id, AI_HISTORY_MESSAGE_WINDOW);
    const messages: ChatMessageView[] = [];
    // Cùng luật với ngữ cảnh gửi model (canViewStored, PR290-R1-SEC-02 / SEC-03): kiểm lớp, kiểm quyền theo từng đối tượng
    // nguồn qua SourceAccessPort, tin chưa phân loại xem như INTERNAL_KNOWLEDGE. Kết quả kiểm đối tượng chỉ nhớ trong request này.
    const accessCache = new Map<string, boolean>();
    for (const m of stored) {
      if (m.message.role !== 'user' && m.message.role !== 'assistant') continue;
      const text = m.message.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('');
      if (!text) continue;
      const visible = await canViewStored(ctx.actor, m, this.gate, this.access, accessCache);
      messages.push({ seq: m.seq, role: m.message.role, text: visible ? text : null, hidden: !visible });
    }
    return { ...conv, messages };
  }

  // images: ảnh đính kèm của riêng lượt này (AI đọc ảnh yêu cầu báo giá); không được lưu, xem AgentRunInput.images.
  async sendMessage(ctx: RequestCtx, id: string, text: string, images?: readonly NeutralImage[]): Promise<{ runId: string; text: string; truncated: boolean; dataClasses: DataClass[] }> {
    const conv = await this.ownConversation(ctx, id);
    if (!this.canUse(ctx, conv.agentCode)) throw fail(403, 'FORBIDDEN', 'Bạn không có quyền dùng Agent này.');
    const at = Date.now();
    if (this.rejections.blocked(ctx.actor.employeeId, at)) throw fail(429, 'TOO_MANY_REJECTED', 'Bạn đã gửi quá nhiều câu hỏi bị từ chối. Hãy thử lại sau.');

    const result: AgentRunResult = await runAgentTurn(
      { agents: this.agents, conversations: this.conversations, access: this.access, permissions: this.gate, inputGuard: this.inputGuard, runs: this.runs, tools: this.tools, providers: this.providers, workerId: this.workerId, egressApproved: this.egressApproved },
      { actor: ctx.actor, agentCode: conv.agentCode, conversationId: conv.id, text, requestId: typeof ctx.requestId === 'string' ? ctx.requestId.slice(0, 64) : null, ...(images === undefined ? {} : { images }) },
    );

    switch (result.status) {
      case 'SUCCEEDED':
        return { runId: result.runId, text: result.text, truncated: result.truncated, dataClasses: result.dataClasses };
      case 'REJECTED': {
        this.rejections.record(ctx.actor.employeeId, at);
        if (CONTENT_REASONS.includes(result.reason)) this.logRejected(ctx, result.reason, text);
        const [status, message] = REJECT_HTTP[result.reason];
        throw fail(status, result.reason, message);
      }
      case 'REFUSED_BUDGET':
        throw result.reason === 'BUDGET_EXCEEDED' ? fail(429, 'BUDGET_EXCEEDED', 'Đã hết hạn mức dùng AI.') : fail(503, 'NO_GLOBAL_BUDGET', 'Hạn mức AI của hệ thống chưa được thiết lập.');
      case 'FAILED':
        if (result.errorCode === 'CONVERSATION_FULL') throw fail(409, 'CONVERSATION_FULL', REJECT_HTTP.CONVERSATION_FULL[1]);
        throw fail(502, 'RUN_FAILED', 'AI không trả lời được câu hỏi này.');
      case 'TIMED_OUT':
        throw fail(504, 'RUN_TIMED_OUT', 'AI không trả lời kịp.');
      case 'CLOSED_EXTERNALLY':
        throw fail(504, 'RUN_CLOSED', 'Lượt hỏi đã bị dừng.');
    }
  }

  // Nhật ký từ chối: CHỈ mã lý do, phiên bản bộ luật, lớp dữ liệu nhận diện được, mã nhân viên, thời điểm. KHÔNG có câu hỏi.
  private logRejected(ctx: RequestCtx, reason: RunRejectReason, text: string): void {
    let classes: DataClass[] = [];
    try {
      classes = classifyText(text);
    } catch {
      classes = [];
    }
    this.log.warn(JSON.stringify({ event: 'ai.input.rejected', reason, rulesVersion: INPUT_GUARD_RULES_VERSION, classes, employeeId: ctx.actor.employeeId, at: new Date().toISOString() }));
  }
}
