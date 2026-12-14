import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, ParseUUIDPipe, Patch, Post, Put, Query, Res, StreamableFile, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import type { RequestCtx } from '../../common/auth/actor';
import { CurrentCtx } from '../../common/auth/actor.decorator';
import { ActorGuard } from '../../common/auth/actor.guard';
import { QueryQuoteDefaultsDto, QueryQuotesDto, QueryTemplatesDto } from './dto/query-quotes.dto';
import { CreateQuoteDto, CreateTemplateDto, DeleteQuoteDto, MyDefaultsDto, MyTemplateDefaultsDto, QuoteVersionRefDto, RejectQuoteDto, SaveQuoteDraftDto, SendQuoteDto, UpdateQuoteDto, UpdateTemplateDto } from './dto/write-quotes.dto';
import { QuotesExportService } from './quotes.export.service';
import { QuotesService } from './quotes.service';
import { QuotesSetupService } from './quotes.setup.service';
import { QuotesWriteService } from './quotes.write.service';

// Báo giá Q4 (đọc) + Q5a (ghi) — docs/QUOTES_DESIGN.md mục 9. Tập route ghim trong quotes.read.spec.ts.
// MỌI phản hồi (kể cả lỗi) của các đường dưới đây mang Cache-Control: no-store — đặt bằng middleware ở QuotesModule (mục 7.2, ca C15).
// CSRF / Origin là guard toàn cục như các module khác.
@Controller('opportunities/:opportunityId/quotes')
@UseGuards(ActorGuard)
export class OpportunityQuotesController {
  constructor(private readonly service: QuotesService, private readonly writes: QuotesWriteService) {}

  @Get()
  async list(@CurrentCtx() ctx: RequestCtx, @Param('opportunityId', new ParseUUIDPipe()) opportunityId: string) {
    return { data: await this.service.listByOpportunity(ctx, opportunityId) };
  }

  // Giá trị điền sẵn khi lập báo giá mới.
  @Get('defaults')
  async defaults(@CurrentCtx() ctx: RequestCtx, @Param('opportunityId', new ParseUUIDPipe()) opportunityId: string, @Query() q: QueryQuoteDefaultsDto) {
    return { data: await this.service.defaults(ctx, opportunityId, q.templateId) };
  }

  // Q5a: lập báo giá mới (phiên bản 1, nháp).
  @Post()
  async create(@CurrentCtx() ctx: RequestCtx, @Param('opportunityId', new ParseUUIDPipe()) opportunityId: string, @Body() dto: CreateQuoteDto) {
    return { data: await this.writes.create(ctx, opportunityId, dto) };
  }
}

@Controller('quotes')
@UseGuards(ActorGuard)
export class QuotesController {
  constructor(private readonly service: QuotesService, private readonly writes: QuotesWriteService, private readonly setup: QuotesSetupService, private readonly exports: QuotesExportService) {}

  @Get()
  async list(@CurrentCtx() ctx: RequestCtx, @Query() q: QueryQuotesDto) {
    return { data: await this.service.list(ctx, q) };
  }

  // ĐƯỜNG TĨNH: phải khai báo TRƯỚC ':id' (static-guards.spec ghim thứ tự).
  @Get('templates')
  async templates(@CurrentCtx() ctx: RequestCtx, @Query() q: QueryTemplatesDto) {
    return { data: await this.service.templates(ctx, q.all === '1') };
  }

  @Get('my-defaults')
  async myDefaults(@CurrentCtx() ctx: RequestCtx) {
    return { data: await this.service.myDefaults(ctx) };
  }

  // Mục 30: con dấu công ty cho bản in — ĐƯỜNG TĨNH, khai báo trước ':id'. Ảnh nằm trên máy chủ, không nằm trong mã nguồn.
  @Get('company-seal')
  async companySeal(@CurrentCtx() ctx: RequestCtx) {
    return { data: await this.service.companySeal(ctx) };
  }

  // ───── Q6: loại báo giá (chỉ Quản trị CRM) + mặc định cá nhân — ĐƯỜNG TĨNH, khai báo trước ':id' ─────
  @Post('templates')
  async createTemplate(@CurrentCtx() ctx: RequestCtx, @Body() dto: CreateTemplateDto) {
    return { data: await this.setup.createTemplate(ctx, dto) };
  }

  @Patch('templates/:templateId')
  async updateTemplate(@CurrentCtx() ctx: RequestCtx, @Param('templateId', new ParseUUIDPipe()) templateId: string, @Body() dto: UpdateTemplateDto) {
    return { data: await this.setup.updateTemplate(ctx, templateId, dto) };
  }

  @Put('my-defaults')
  async putMyDefaults(@CurrentCtx() ctx: RequestCtx, @Body() dto: MyDefaultsDto) {
    return { data: await this.setup.putMyDefaults(ctx, dto) };
  }

  // ───── Mục 29: mặc định theo LOẠI báo giá của chính người gọi — ĐƯỜNG TĨNH, khai báo trước ':id' ─────
  @Get('my-template-defaults/:templateId')
  async myTemplateDefaults(@CurrentCtx() ctx: RequestCtx, @Param('templateId', new ParseUUIDPipe()) templateId: string) {
    return { data: await this.service.myTemplateDefaults(ctx, templateId) };
  }

  @Put('my-template-defaults/:templateId')
  async putMyTemplateDefaults(@CurrentCtx() ctx: RequestCtx, @Param('templateId', new ParseUUIDPipe()) templateId: string, @Body() dto: MyTemplateDefaultsDto) {
    return { data: await this.setup.putMyTemplateDefaults(ctx, templateId, dto) };
  }

  @Get(':id')
  async detail(@CurrentCtx() ctx: RequestCtx, @Param('id', new ParseUUIDPipe()) id: string) {
    return { data: await this.service.detail(ctx, id) };
  }

  // Q9 / Q10 (mục 35): tải PDF / Excel của MỘT phiên bản đã lưu. Tên tệp chỉ gồm A–Z a–z 0–9 _ - . (suggestedFileName) nên đặt thẳng vào tiêu đề.
  // Cache-Control: no-store do middleware của module đặt cho mọi phản hồi.
  @Get(':id/versions/:no/export')
  async exportVersion(
    @CurrentCtx() ctx: RequestCtx, @Param('id', new ParseUUIDPipe()) id: string, @Param('no', new ParseIntPipe()) no: number, @Query('format') format: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const f = await this.exports.export(ctx, id, no, String(format ?? ''));
    res.set({ 'Content-Type': f.contentType, 'Content-Disposition': 'attachment; filename="' + f.fileName + '"', 'X-Content-Type-Options': 'nosniff', 'Content-Length': String(f.buffer.length) });
    return new StreamableFile(f.buffer);
  }

  // ───── Q5a: ghi ─────
  @Patch(':id')
  async updateItem(@CurrentCtx() ctx: RequestCtx, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdateQuoteDto) {
    return { data: await this.writes.updateItem(ctx, id, dto) };
  }

  @Delete(':id')
  async remove(@CurrentCtx() ctx: RequestCtx, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: DeleteQuoteDto) {
    return { data: await this.writes.deleteQuote(ctx, id, dto) };
  }

  // Tạo bản mới từ phiên bản mới nhất.
  @Post(':id/versions')
  async newVersion(@CurrentCtx() ctx: RequestCtx, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: QuoteVersionRefDto) {
    return { data: await this.writes.newVersion(ctx, id, dto) };
  }

  // Lưu cả bản nháp.
  @Put(':id/versions/:no')
  async saveDraft(@CurrentCtx() ctx: RequestCtx, @Param('id', new ParseUUIDPipe()) id: string, @Param('no', new ParseIntPipe()) no: number, @Body() dto: SaveQuoteDraftDto) {
    return { data: await this.writes.saveDraft(ctx, id, no, dto) };
  }

  // Xoá bản nháp.
  @Delete(':id/versions/:no')
  async deleteVersion(@CurrentCtx() ctx: RequestCtx, @Param('id', new ParseUUIDPipe()) id: string, @Param('no', new ParseIntPipe()) no: number, @Body() dto: QuoteVersionRefDto) {
    return { data: await this.writes.deleteVersion(ctx, id, no, dto) };
  }

  // ───── Q5b: gửi / kết quả / đang theo đuổi ─────
  @Post(':id/primary') @HttpCode(200)
  async setPrimary(@CurrentCtx() ctx: RequestCtx, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: QuoteVersionRefDto) {
    return { data: await this.writes.setPrimary(ctx, id, dto) };
  }

  @Post(':id/versions/:no/send') @HttpCode(200)
  async send(@CurrentCtx() ctx: RequestCtx, @Param('id', new ParseUUIDPipe()) id: string, @Param('no', new ParseIntPipe()) no: number, @Body() dto: SendQuoteDto) {
    return { data: await this.writes.send(ctx, id, no, dto) };
  }

  @Post(':id/versions/:no/accept') @HttpCode(200)
  async accept(@CurrentCtx() ctx: RequestCtx, @Param('id', new ParseUUIDPipe()) id: string, @Param('no', new ParseIntPipe()) no: number, @Body() dto: QuoteVersionRefDto) {
    return { data: await this.writes.accept(ctx, id, no, dto) };
  }

  @Post(':id/versions/:no/reject') @HttpCode(200)
  async reject(@CurrentCtx() ctx: RequestCtx, @Param('id', new ParseUUIDPipe()) id: string, @Param('no', new ParseIntPipe()) no: number, @Body() dto: RejectQuoteDto) {
    return { data: await this.writes.reject(ctx, id, no, dto) };
  }
}
