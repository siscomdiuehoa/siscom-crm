import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import type { RequestCtx } from '../../../common/auth/actor';
import { CurrentCtx } from '../../../common/auth/actor.decorator';
import { ActorGuard } from '../../../common/auth/actor.guard';
import { QuoteFileAiService } from './quote-file-ai.service';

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
}
