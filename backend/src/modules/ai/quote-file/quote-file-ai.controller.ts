import { Body, Controller, HttpCode, Post, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { RequestCtx } from '../../../common/auth/actor';
import { CurrentCtx } from '../../../common/auth/actor.decorator';
import { ActorGuard } from '../../../common/auth/actor.guard';
import { IMAGE_LIMITS } from './image';
import { QuoteFileAiService, type UploadedImageLike } from './quote-file-ai.service';

// AI đọc tệp trong trang Tạo báo giá — phần 2 (chỉ bản thử). Nằm trong module AI nên chỉ có khi AI_CHAT_ENABLED=true; tắt thì 404.
// Phiên đăng nhập (ActorGuard) + CSRF / Origin (guard toàn cục). Phản hồi mang Cache-Control: no-store (AiModule).
// Thân request kiểm dạng trong dịch vụ (parseSelection / parseContext), không tin dữ liệu trình duyệt.
@Controller('quote-file')
@UseGuards(ActorGuard)
export class QuoteFileAiController {
  constructor(private readonly svc: QuoteFileAiService) {}

  @Post('preview')
  @HttpCode(200)
  preview(@CurrentCtx() ctx: RequestCtx, @Body() body: unknown) {
    return { data: this.svc.preview(ctx, body) };
  }

  @Post('suggest')
  @HttpCode(200)
  async suggest(@CurrentCtx() ctx: RequestCtx, @Body() body: unknown) {
    return { data: await this.svc.suggest(ctx, body) };
  }

  // AI đọc ẢNH yêu cầu báo giá (Owner chốt 22/12/2026). multipart: một tệp "file" (ảnh đã thu nhỏ ở trình duyệt, tối đa 3 MB)
  // và hai trường chữ confirm, context. Multer giữ ảnh trong BỘ NHỚ; không ghi đĩa. Công tắc AI_FILE_IMAGE_ENABLED tắt => 404.
  @Post('image-suggest')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: IMAGE_LIMITS.maxBytes, files: 1, fields: 2, fieldSize: 20_000, parts: 3 } }))
  async imageSuggest(@CurrentCtx() ctx: RequestCtx, @UploadedFile() file: UploadedImageLike | undefined, @Body() fields: unknown) {
    return { data: await this.svc.suggestFromImage(ctx, file, fields) };
  }
}
