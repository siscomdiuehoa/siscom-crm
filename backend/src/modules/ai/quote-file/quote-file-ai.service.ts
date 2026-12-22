import { Injectable, Logger } from '@nestjs/common';
import type { RequestCtx } from '../../../common/auth/actor';
import { DomainException } from '../../../common/errors/domain.exception';
import { QuoteFileService } from '../../quote-file';
import { AiChatService } from '../ai-chat.service';
import { IMAGE_MESSAGES, checkImage, imagePrompt, suggestionFromImage } from './image';
import { buildSendPlan, parseSelection, type PlanCounts, type PlanError } from './gate';
import { buildPrompts, parseContext, type PromptContext } from './prompt';
import { mergeReplies, parseReply, type AiReply, type Suggestion } from './reply';
import type { SendUnit } from './gate';

// "AI đọc tệp trong trang Tạo báo giá" — phần 2 (Owner "Theo đề xuất" 10/12/2026; chỉ bản thử). Bản trích lấy từ module đọc tệp
// (của chính người gọi), qua cổng kiểm Phần C, chia thành các tin, mỗi tin hỏi Agent bán hàng trong MỘT cuộc trò chuyện mới qua
// AiChatService.sendMessage — tức là đi qua đủ bộ chạy Agent (quyền, bộ chặn đầu vào, cổng gửi ra ngoài, hạn mức, nhật ký lượt).
// Không lưu gì của tệp ngoài những gì bộ chạy Agent vốn lưu cho một lượt hỏi. Log chỉ ghi số đếm.

const PLAN_MESSAGES: Record<PlanError, string> = {
  NOT_CONFIRMED: 'Hãy xác nhận đây là tệp yêu cầu báo giá của khách trước khi gửi cho AI.',
  INTERNAL_DOCUMENT: 'Tệp có dấu hiệu tài liệu nội bộ ("nội bộ", "không phổ biến", "confidential"…) nên không được gửi cho AI.',
  LOCKED_COLUMN: 'Có cột không được phép gửi cho AI (cột giá, cột ẩn hoặc cột nhạy cảm).',
  UNKNOWN_ITEM: 'Lựa chọn không khớp với tệp đã đọc. Hãy đọc lại tệp.',
  NOTHING_TO_SEND: 'Không còn nội dung nào được phép gửi cho AI. Hãy chọn thêm đoạn chữ hoặc cột.',
};
const badRequest = () => new DomainException(400, 'BAD_REQUEST', 'Dữ liệu gửi lên không đúng dạng.');

export interface PreviewResult {
  units: { no: number; section: string; kind: SendUnit['kind']; text: string }[];
  counts: PlanCounts;
  messages: number;
  truncated: boolean;
}
export type SuggestResult = Suggestion & { counts: PlanCounts; messages: number; failedMessages: number; truncated: boolean };
// Gợi ý đọc từ ẢNH: cùng khuôn với gợi ý từ tệp có chữ để trang điền bằng một đường; fromImage báo cho trang biết các dòng
// KHÔNG được đối chiếu với nguồn (phải nhắc người lập kiểm lại từng dòng).
export type ImageSuggestResult = Suggestion & { fromImage: true; image: { width: number; height: number; bytes: number }; messages: 1; failedMessages: 0; truncated: false };
export interface UploadedImageLike {
  buffer: Buffer;
  size: number;
}
const MAX_CONTEXT_FIELD_CHARS = 20_000;

@Injectable()
export class QuoteFileAiService {
  private readonly log = new Logger('QuoteFileAi');
  private readonly busy = new Set<string>();

  constructor(
    private readonly files: QuoteFileService,
    private readonly chat: AiChatService,
  ) {}

  private prepare(ctx: RequestCtx, body: unknown, preview: boolean) {
    const b = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
    const sel = parseSelection(b?.selection);
    const pctx: PromptContext | null = parseContext(b?.context ?? {});
    // Cùng điều kiện với nút AI trên trang (chế độ + quyền; production tuần đầu chỉ Quản trị CRM). Không đủ thì như chưa có tính năng.
    if (!this.files.aiAllowed(ctx)) throw new DomainException(404, 'NOT_FOUND', 'Không tìm thấy.');
    if (!b || !sel || !pctx) throw badRequest();
    const ex = this.files.extractFor(ctx, b.readId);
    // Xem trước bỏ qua bước xác nhận (chỉ để người dùng thấy đúng phần sẽ gửi); gửi thật thì bắt buộc.
    const plan = buildSendPlan(ex, preview ? { ...sel, confirmRfq: true } : sel);
    if (!plan.ok) throw new DomainException(422, `QUOTE_FILE_${plan.code}`, PLAN_MESSAGES[plan.code]);
    return { plan, prompts: buildPrompts(plan.units, pctx), pctx };
  }

  preview(ctx: RequestCtx, body: unknown): PreviewResult {
    const { plan, prompts } = this.prepare(ctx, body, true);
    const units = prompts.messages.flatMap((m) => m.units).map((u) => ({ no: u.no, section: u.section, kind: u.kind, text: u.text }));
    return { units, counts: plan.counts, messages: prompts.messages.length, truncated: prompts.truncated };
  }

  async suggest(ctx: RequestCtx, body: unknown): Promise<SuggestResult> {
    const me = ctx.actor.employeeId;
    if (this.busy.has(me)) throw new DomainException(429, 'QUOTE_FILE_AI_IN_PROGRESS', 'AI đang đọc tệp trước. Chờ xong rồi thử lại.');
    this.busy.add(me);
    try {
      const { plan, prompts, pctx } = this.prepare(ctx, body, false);
      const parts: { units: SendUnit[]; reply: AiReply }[] = [];
      let failed = 0;
      for (const m of prompts.messages) {
        let text: string;
        try {
          const conv = await this.chat.createConversation(ctx, 'sales');
          text = (await this.chat.sendMessage(ctx, conv.id, m.text)).text;
        } catch (e) {
          // Phần đầu lỗi: trả đúng lỗi của bộ chạy Agent (quyền, hạn mức, quá nhiều lượt…). Phần sau lỗi: dừng, trả phần đã có.
          if (!parts.length) throw e;
          failed = prompts.messages.length - parts.length;
          break;
        }
        const reply = parseReply(text);
        if (reply) parts.push({ units: m.units, reply });
        else failed++;
      }
      if (!parts.length) throw new DomainException(502, 'AI_REPLY_INVALID', 'AI trả lời không đúng dạng. Hãy thử lại.');
      const s = mergeReplies(parts, pctx);
      this.log.log(`gợi ý từ tệp: tin=${prompts.messages.length} lỗi=${failed} hàng=${plan.counts.rows} đoạn=${plan.counts.texts} dòng=${s.lines.length} cảnh_báo=${s.issues.length} req=${ctx.requestId ?? '-'}`);
      return { ...s, counts: plan.counts, messages: prompts.messages.length, failedMessages: failed, truncated: prompts.truncated };
    } finally {
      this.busy.delete(me);
    }
  }

  // AI đọc ẢNH yêu cầu báo giá (Owner chốt 22/12/2026). fields là các trường chữ của form: confirm ("true" = người dùng đã xác
  // nhận đây là ảnh yêu cầu báo giá của khách và đồng ý gửi cho AI), context (JSON như aiContext của trang). Ảnh chỉ nằm trong
  // bộ nhớ của yêu cầu này; không lưu, không ghi log nội dung. Mọi chốt của bộ chạy Agent (quyền, hạn mức, cổng ra) vẫn áp.
  async suggestFromImage(ctx: RequestCtx, file: UploadedImageLike | undefined, fields: unknown): Promise<ImageSuggestResult> {
    if (!this.files.imageAllowed(ctx)) throw new DomainException(404, 'NOT_FOUND', 'Không tìm thấy.');
    const f = fields && typeof fields === 'object' && !Array.isArray(fields) ? (fields as Record<string, unknown>) : {};
    if (!file || !Buffer.isBuffer(file.buffer)) throw new DomainException(400, 'FILE_MISSING', 'Chưa chọn ảnh.');
    let rawContext: unknown = {};
    if (f.context !== undefined) {
      if (typeof f.context !== 'string' || f.context.length > MAX_CONTEXT_FIELD_CHARS) throw badRequest();
      try { rawContext = JSON.parse(f.context); } catch { throw badRequest(); }
    }
    const pctx = parseContext(rawContext);
    if (!pctx) throw badRequest();
    if (f.confirm !== 'true') throw new DomainException(422, 'QUOTE_FILE_NOT_CONFIRMED', 'Hãy xác nhận đây là ảnh yêu cầu báo giá của khách và đồng ý gửi ảnh cho AI trước khi gửi.');
    const checked = checkImage(file.buffer);
    if (!checked.ok) throw new DomainException(422, checked.code, IMAGE_MESSAGES[checked.code]);

    const me = ctx.actor.employeeId;
    if (this.busy.has(me)) throw new DomainException(429, 'QUOTE_FILE_AI_IN_PROGRESS', 'AI đang đọc tệp trước. Chờ xong rồi thử lại.');
    this.busy.add(me);
    try {
      const conv = await this.chat.createConversation(ctx, 'sales');
      const answer = await this.chat.sendMessage(ctx, conv.id, imagePrompt(pctx), [{ mediaType: checked.image.mediaType, data: file.buffer.toString('base64') }]);
      const reply = parseReply(answer.text);
      if (!reply) throw new DomainException(502, 'AI_REPLY_INVALID', 'AI trả lời không đúng dạng. Hãy thử lại.');
      const s = suggestionFromImage(reply, pctx);
      this.log.log(`gợi ý từ ảnh: ${checked.image.width}x${checked.image.height} bytes=${file.buffer.length} dòng=${s.lines.length} cảnh_báo=${s.issues.length} req=${ctx.requestId ?? '-'}`);
      return { ...s, fromImage: true, image: { width: checked.image.width, height: checked.image.height, bytes: file.buffer.length }, messages: 1, failedMessages: 0, truncated: false };
    } finally {
      this.busy.delete(me);
    }
  }
}
