import { Body, Controller, HttpCode, Post, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import type { RequestCtx } from '../../common/auth/actor';
import { CurrentCtx } from '../../common/auth/actor.decorator';
import { ActorGuard } from '../../common/auth/actor.guard';
import { QuickQuoteDto } from './dto/quick-quote.dto';
import { QuickQuoteService } from './quick-quote.service';

// BIZ-02 — POST /quotes/quick (docs/QUOTES_DESIGN.md mục 34). Lần đầu: 201 { data, replayed: false }. Gửi lại đúng khoá: 200 { data, replayed: true }.
// Controller riêng (không thêm vào QuotesController): QuotesController không có POST ':id' nên 'quick' không bị bắt nhầm làm id.
@Controller('quotes')
@UseGuards(ActorGuard)
export class QuickQuoteController {
  constructor(private readonly service: QuickQuoteService) {}

  @Post('quick')
  @HttpCode(201)
  async quick(@CurrentCtx() ctx: RequestCtx, @Body() dto: QuickQuoteDto, @Res({ passthrough: true }) res: Response) {
    const r = await this.service.create(ctx, dto);
    if (r.replayed) res.status(200);
    return { data: r.data, replayed: r.replayed };
  }
}
