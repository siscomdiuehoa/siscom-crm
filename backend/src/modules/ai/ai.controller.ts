import { Body, CanActivate, Controller, Get, HttpCode, Inject, Injectable, NotFoundException, Optional, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { RequestCtx } from '../../common/auth/actor';
import { CurrentCtx } from '../../common/auth/actor.decorator';
import { ActorGuard } from '../../common/auth/actor.guard';
import { AiChatService } from './ai-chat.service';
import { CreateConversationDto, ListConversationsDto, SendMessageDto } from './dto/ai-chat.dto';

// Chế độ AI đọc tệp trên production (Owner chốt 21/12/2026, Q1: đọc tệp trước): trang trò chuyện / gõ tự do CHƯA mở, nên mọi
// đường /api/v1/ai/* trả 404 như khi module tắt. Chỉ các đường /quote-file/preview, /quote-file/suggest (QuoteFileAiController) chạy.
@Injectable()
export class ChatOpenGuard implements CanActivate {
  constructor(@Optional() @Inject(ConfigService) private readonly config: ConfigService | undefined) {}
  canActivate(): boolean {
    if (this.config?.get<unknown>('AI_PRODUCTION_FILE_READER') === true) throw new NotFoundException();
    return true;
  }
}

// API trò chuyện AI (R1-5b-2). Chỉ được nạp khi AI_CHAT_ENABLED=true; tắt thì mọi đường /api/v1/ai/* là 404.
// Phiên đăng nhập (ActorGuard) + CSRF / Origin (guard toàn cục). Mọi phản hồi mang Cache-Control: no-store (middleware ở AiModule).
@Controller('ai')
@UseGuards(ChatOpenGuard, ActorGuard)
export class AiController {
  constructor(private readonly chat: AiChatService) {}

  @Get('agents')
  async agents(@CurrentCtx() ctx: RequestCtx) {
    return { data: await this.chat.listAgents(ctx) };
  }

  @Get('conversations')
  async list(@CurrentCtx() ctx: RequestCtx, @Query() q: ListConversationsDto) {
    return { data: await this.chat.listConversations(ctx, q.agentCode) };
  }

  @Post('conversations')
  async create(@CurrentCtx() ctx: RequestCtx, @Body() dto: CreateConversationDto) {
    return { data: await this.chat.createConversation(ctx, dto.agentCode) };
  }

  @Get('conversations/:id')
  async get(@CurrentCtx() ctx: RequestCtx, @Param('id', new ParseUUIDPipe()) id: string) {
    return { data: await this.chat.getConversation(ctx, id) };
  }

  @Post('conversations/:id/messages')
  @HttpCode(200)
  async send(@CurrentCtx() ctx: RequestCtx, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: SendMessageDto) {
    return { data: await this.chat.sendMessage(ctx, id, dto.text) };
  }
}
