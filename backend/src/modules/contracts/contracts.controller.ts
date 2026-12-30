import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import type { RequestCtx } from '../../common/auth/actor';
import { CurrentCtx } from '../../common/auth/actor.decorator';
import { ActorGuard } from '../../common/auth/actor.guard';
import { ContractsService } from './contracts.service';
import { CancelContractDto, CreateContractDto, QueryContractsDto, QueryPrefillDto, RecordPaymentDto, UpdateContractDto, VoidPaymentDto } from './dto/contract.dto';

// Hợp đồng đợt 1 (đặc tả DAC-TA_HOP-DONG_2026-12-23). CSRF/Origin là guard toàn cục như các module khác.
@Controller('contracts')
@UseGuards(ActorGuard)
export class ContractsController {
  constructor(private readonly service: ContractsService) {}

  @Get()
  async list(@CurrentCtx() ctx: RequestCtx, @Query() q: QueryContractsDto) {
    return { data: await this.service.list(ctx, q) };
  }

  // ĐƯỜNG TĨNH: phải khai báo TRƯỚC ':id'.
  @Get('prefill')
  async prefill(@CurrentCtx() ctx: RequestCtx, @Query() q: QueryPrefillDto) {
    return { data: await this.service.prefill(ctx, q.quoteId, q.versionNo) };
  }

  @Post()
  async create(@CurrentCtx() ctx: RequestCtx, @Body() dto: CreateContractDto) {
    return { data: await this.service.create(ctx, dto) };
  }

  @Get(':id')
  async detail(@CurrentCtx() ctx: RequestCtx, @Param('id', new ParseUUIDPipe()) id: string) {
    return { data: await this.service.detail(ctx, id) };
  }

  @Patch(':id')
  async update(@CurrentCtx() ctx: RequestCtx, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdateContractDto) {
    return { data: await this.service.update(ctx, id, dto) };
  }

  @Post(':id/cancel') @HttpCode(200)
  async cancel(@CurrentCtx() ctx: RequestCtx, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: CancelContractDto) {
    return { data: await this.service.cancel(ctx, id, dto) };
  }

  @Post(':id/payments')
  async recordPayment(@CurrentCtx() ctx: RequestCtx, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: RecordPaymentDto) {
    return { data: await this.service.recordPayment(ctx, id, dto) };
  }

  @Post(':id/payments/:paymentId/void') @HttpCode(200)
  async voidPayment(@CurrentCtx() ctx: RequestCtx, @Param('id', new ParseUUIDPipe()) id: string, @Param('paymentId', new ParseUUIDPipe()) paymentId: string, @Body() dto: VoidPaymentDto) {
    return { data: await this.service.voidPayment(ctx, id, paymentId, dto) };
  }
}
