import { CanActivate, Controller, Get, HttpCode, Inject, Injectable, Optional, Post, Res, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import type { RequestCtx } from '../../common/auth/actor';
import { CurrentCtx } from '../../common/auth/actor.decorator';
import { ActorGuard } from '../../common/auth/actor.guard';
import { LIMITS } from '../file-reader';
import { quoteFileErrors, QuoteFileService, type UploadedFileLike } from './quote-file.service';

// Công tắc tắt: chặn ngay ở lớp guard, TRƯỚC khi multer nhận nội dung tệp (guard chạy trước interceptor).
@Injectable()
export class QuoteFileEnabledGuard implements CanActivate {
  // @Inject(ConfigService) bắt buộc: kiểu `ConfigService | undefined` làm siêu dữ liệu thành Object, Nest không biết tiêm gì.
  constructor(@Optional() @Inject(ConfigService) private readonly config: ConfigService | undefined) {}
  canActivate(): boolean {
    // Không có ConfigService => coi là tắt.
    if (this.config?.get<unknown>('QUOTE_FILE_READER_ENABLED') !== true) throw quoteFileErrors.disabled();
    return true;
  }
}

// Đọc tệp báo giá — phần 1. GET /quote-file/status: trang Tạo báo giá hỏi có hiện khung "AI đọc tệp yêu cầu" không.
// POST /quote-file/read: multipart, đúng 1 trường tệp tên "file", tối đa 10 MB. Multer giữ tệp trong BỘ NHỚ (không cấu hình
// nơi lưu = không ghi đĩa); tệp gốc không được lưu ở đâu cả. Người dùng đóng kết nối giữa chừng thì huỷ tiến trình đọc.
@Controller('quote-file')
@UseGuards(ActorGuard)
export class QuoteFileController {
  constructor(private readonly service: QuoteFileService) {}

  @Get('status')
  status(@CurrentCtx() ctx: RequestCtx) {
    return { data: this.service.status(ctx) };
  }

  @Post('read')
  @HttpCode(200)
  @UseGuards(QuoteFileEnabledGuard)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: LIMITS.maxFileBytes, files: 1, fields: 0, parts: 1 } }))
  async read(@CurrentCtx() ctx: RequestCtx, @UploadedFile() file: UploadedFileLike | undefined, @Res({ passthrough: true }) res: Response) {
    const ac = new AbortController();
    res.on('close', () => {
      if (!res.writableFinished) ac.abort();
    });
    return { data: await this.service.read(ctx, file, ac.signal) };
  }
}
