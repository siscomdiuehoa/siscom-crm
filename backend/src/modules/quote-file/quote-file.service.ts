import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ACTOR_PROVIDER, type ActorProvider, type RequestCtx } from '../../common/auth/actor';
import { DomainException } from '../../common/errors/domain.exception';
import type { Extract, ReadErrorCode, ReadOutcome } from '../file-reader';
import { extractContacts, type FoundContacts } from './contacts';
import { QuoteFileStore, READ_TTL_MS, ReadLimiter } from './quote-file.store';
import { textChoices, type TextChoice } from './text-choices';
import { toClientView, type FileView } from './quote-file.view';

// Đọc tệp báo giá — phần 1 (Owner chốt 10/12/2026 "Theo đề xuất": AI đọc tệp trong trang Tạo báo giá, chỉ bản thử).
// Đây là F-3 thu gọn: nhận tệp, đọc trong tiến trình con cô lập (FileReaderRunner của F-2), giữ bản trích trong bộ nhớ,
// trả bản xem + điện thoại / email tìm được. Công tắc QUOTE_FILE_READER_ENABLED mặc định TẮT ở mọi môi trường (C.2.4a):
// tắt thì trả mã cố định, KHÔNG sinh tiến trình con. Log chỉ ghi số đếm, không ghi tên tệp hay nội dung (C.1.5).

export const QUOTE_FILE_READER = Symbol('QUOTE_FILE_READER');
export interface FileReadPort {
  read(buf: Buffer, opts?: { signal?: AbortSignal }): Promise<ReadOutcome>;
}
export interface UploadedFileLike {
  buffer: Buffer;
  size: number;
}

const READ_MESSAGES: Record<ReadErrorCode, string> = {
  FILE_EMPTY: 'Tệp rỗng.',
  FILE_TOO_LARGE: 'Tệp lớn hơn 10 MB.',
  UNSUPPORTED_TYPE: 'Chỉ đọc được tệp Excel (.xlsx, .xls), Word (.docx) hoặc PDF có chữ. Tệp Word .doc cũ hãy lưu lại thành .docx.',
  PASSWORD_PROTECTED: 'Tệp có mật khẩu. Hãy bỏ mật khẩu rồi chọn lại.',
  FILE_CORRUPT: 'Tệp bị hỏng, không đọc được.',
  ARCHIVE_TOO_LARGE: 'Tệp quá lớn hoặc có cấu trúc không an toàn, không đọc được.',
  XML_NOT_ALLOWED: 'Tệp quá lớn hoặc có cấu trúc không an toàn, không đọc được.',
  CONTENT_TOO_LARGE: 'Tệp quá lớn hoặc có cấu trúc không an toàn, không đọc được.',
  OUTPUT_TOO_LARGE: 'Tệp quá lớn hoặc có cấu trúc không an toàn, không đọc được.',
  MEMORY_LIMIT: 'Tệp quá nặng, đọc quá giới hạn cho phép.',
  TIMEOUT: 'Tệp quá nặng, đọc quá thời gian cho phép.',
  OUTPUT_INVALID: 'Bộ đọc tệp gặp lỗi. Thử lại hoặc gửi tệp khác.',
  READER_CRASHED: 'Bộ đọc tệp gặp lỗi. Thử lại hoặc gửi tệp khác.',
  BUSY: 'Máy chủ đang đọc nhiều tệp. Thử lại sau ít giây.',
  CANCELLED: 'Đã huỷ đọc tệp.',
};

export const quoteFileErrors = {
  disabled: () => new DomainException(404, 'QUOTE_FILE_READER_DISABLED', 'Tính năng đọc tệp của khách chưa được bật.'),
  forbidden: () => new DomainException(403, 'FORBIDDEN', 'Không có quyền lập báo giá.'),
  noFile: () => new DomainException(400, 'FILE_MISSING', 'Chưa chọn tệp.'),
  inProgress: () => new DomainException(429, 'FILE_READ_IN_PROGRESS', 'Đang đọc một tệp khác. Chờ xong rồi thử lại.'),
  rateLimited: () => new DomainException(429, 'FILE_READ_RATE_LIMIT', 'Đã đọc 10 tệp trong 10 phút. Thử lại sau ít phút.'),
  read: (code: ReadErrorCode) => new DomainException(code === 'BUSY' ? 503 : 422, code, READ_MESSAGES[code] ?? 'Không đọc được tệp.'),
  expired: () => new DomainException(404, 'FILE_READ_EXPIRED', 'Bản đọc tệp đã hết hạn. Hãy chọn lại tệp.'),
};

export interface ReadResult {
  readId: string;
  expiresInSec: number;
  file: FileView;
  contacts: FoundContacts;
  // Đoạn chữ chọn gửi AI được (mã khớp cổng gửi AI; đã bỏ phần bên báo giá).
  texts: TextChoice[];
}

// Không có ConfigService (bộ kiểm tích hợp dựng AiModule riêng, không có ConfigModule): mọi công tắc coi là TẮT.
const on = (config: ConfigService | undefined, key: string): boolean => config?.get<unknown>(key) === true;

@Injectable()
export class QuoteFileService {
  private readonly logger = new Logger('QuoteFile');

  constructor(
    // @Inject(ConfigService) bắt buộc: kiểu `ConfigService | undefined` làm siêu dữ liệu thành Object, Nest không biết tiêm gì.
    @Optional() @Inject(ConfigService) private readonly config: ConfigService | undefined,
    @Inject(ACTOR_PROVIDER) private readonly actors: ActorProvider,
    @Inject(QUOTE_FILE_READER) private readonly reader: FileReadPort,
    private readonly store: QuoteFileStore,
    private readonly limiter: ReadLimiter,
  ) {}

  enabled(): boolean {
    return on(this.config, 'QUOTE_FILE_READER_ENABLED');
  }

  // Chế độ AI đọc tệp trên production (Owner chốt 21/12/2026, Q2): tuần đầu chỉ Quản trị CRM (người có ai.agent.manage) thấy và
  // dùng cả đọc tệp lẫn AI. Đặt AI_FILE_READER_ADMIN_ONLY=false để mở cho người có quyền tạo báo giá.
  private canUse(ctx: RequestCtx): boolean {
    if (this.actors.scopeFor(ctx.actor, 'quote.create') === null) return false;
    if (!on(this.config, 'AI_PRODUCTION_FILE_READER')) return true;
    if (this.config?.get<unknown>('AI_FILE_READER_ADMIN_ONLY') === false) return true;
    return this.actors.scopeFor(ctx.actor, 'ai.agent.manage') !== null;
  }

  // AI gợi ý ô và dòng: module AI được nạp VÀ (chế độ bản thử T1 hoặc chế độ production) VÀ người gọi được dùng.
  aiAllowed(ctx: RequestCtx): boolean {
    const mode = on(this.config, 'AI_TRIAL_FREE_INPUT_ENABLED') || on(this.config, 'AI_PRODUCTION_FILE_READER');
    return this.enabled() && on(this.config, 'AI_CHAT_ENABLED') && mode && this.canUse(ctx);
  }

  // AI đọc ẢNH yêu cầu báo giá (Owner chốt 22/12/2026): cùng điều kiện với nút AI, thêm công tắc riêng AI_FILE_IMAGE_ENABLED
  // (mặc định tắt). Ảnh không qua được cổng kiểm chữ nên có công tắc của riêng nó.
  imageAllowed(ctx: RequestCtx): boolean {
    return this.aiAllowed(ctx) && on(this.config, 'AI_FILE_IMAGE_ENABLED');
  }

  status(ctx: RequestCtx): { enabled: boolean; ai: boolean; image: boolean } {
    const enabled = this.enabled() && this.canUse(ctx);
    return { enabled, ai: enabled && this.aiAllowed(ctx), image: enabled && this.imageAllowed(ctx) };
  }

  async read(ctx: RequestCtx, file: UploadedFileLike | undefined, signal?: AbortSignal): Promise<ReadResult> {
    if (!this.enabled()) throw quoteFileErrors.disabled();
    const me = ctx.actor.employeeId;
    if (!this.canUse(ctx)) throw quoteFileErrors.forbidden();
    if (!file || !Buffer.isBuffer(file.buffer)) throw quoteFileErrors.noFile();
    const held = this.limiter.begin(me);
    if (held === 'busy') throw quoteFileErrors.inProgress();
    if (held === 'rate') throw quoteFileErrors.rateLimited();
    let outcome: ReadOutcome;
    try {
      outcome = await this.reader.read(file.buffer, { signal });
    } finally {
      this.limiter.end(me);
    }
    if (!outcome.ok) {
      this.logger.warn(`đọc tệp lỗi code=${outcome.code} bytes=${file.size} req=${ctx.requestId ?? '-'}`);
      throw quoteFileErrors.read(outcome.code);
    }
    const ex = outcome.extract;
    const readId = this.store.put(me, ex);
    this.logger.log(`đọc tệp xong kind=${ex.kind} blocks=${ex.blocks.length} warnings=${ex.warnings.length} bytes=${file.size} req=${ctx.requestId ?? '-'}`);
    return { readId, expiresInSec: READ_TTL_MS / 1000, file: toClientView(ex), contacts: extractContacts(ex), texts: textChoices(ex) };
  }

  // Phần 2 (module AI, qua index.ts): lấy lại bản trích CỦA người gọi để qua cổng kiểm. Kiểm lại công tắc + quyền mỗi lần.
  extractFor(ctx: RequestCtx, readId: unknown): Extract {
    if (!this.enabled()) throw quoteFileErrors.disabled();
    if (this.actors.scopeFor(ctx.actor, 'quote.create') === null) throw quoteFileErrors.forbidden();
    const ex = typeof readId === 'string' && readId.length <= 64 ? this.store.get(ctx.actor.employeeId, readId) : null;
    if (!ex) throw quoteFileErrors.expired();
    return ex;
  }
}
