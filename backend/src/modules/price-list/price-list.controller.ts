import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Res, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { ArrayMaxSize, IsArray, IsOptional, IsString, IsUUID, Matches } from 'class-validator';
import type { RequestCtx } from '../../common/auth/actor';
import { CurrentCtx } from '../../common/auth/actor.decorator';
import { ActorGuard } from '../../common/auth/actor.guard';
import { LIMITS } from '../file-reader';
import { PriceListService, type UploadedPriceFile } from './price-list.service';

const CODE = /^[A-Z0-9_]{2,30}$/;
class SetFactorDto {
  @IsString() @Matches(/^(ALL|[NI]:[0-9a-f]{64})$/, { message: 'targetKey không hợp lệ' })
  targetKey!: string;
  @IsOptional() @IsString() @Matches(/^\d{1,5}(\.\d{1,4})?$/, { message: 'Hệ số phải là số, tối đa 4 chữ số thập phân' })
  factor?: string | null;
}
class CodeParam { @Matches(CODE) code!: string }
// Tuyến có cả :code và :id: @Param() toàn bộ phải khai đủ hai khoá (forbidNonWhitelisted).
class VersionParam { @Matches(CODE) code!: string; @IsUUID() id!: string }
class PositionsDto {
  @IsUUID() templateId!: string;
  @IsArray() @ArrayMaxSize(500) @Matches(/^[0-9a-f]{64}$/, { each: true }) keys!: string[];
}

// Bảng giá (docs/PRICE_LIST_DESIGN.md).
//   Người lập báo giá (quote.create): GET /price-lists/templates, GET /price-lists/search — chỉ GIÁ BÁN; POST /price-lists/positions — số hàng.
//   Quản trị (quote.cost): GET /price-lists, GET /price-lists/:code/versions/:id, POST upload (multipart "file", ≤ 10 MB, giữ trong bộ nhớ,
//   tệp gốc không lưu), POST apply, PUT factors, GET factor-log.
@Controller('price-lists')
@UseGuards(ActorGuard)
export class PriceListController {
  constructor(private readonly service: PriceListService) {}

  @Get('templates')
  async templates(@CurrentCtx() ctx: RequestCtx) { return { data: await this.service.forTemplates(ctx) }; }

  @Get('search')
  async search(@CurrentCtx() ctx: RequestCtx, @Query('templateId', new ParseUUIDPipe()) templateId: string, @Query('q') q: string | undefined) {
    return { data: await this.service.search(ctx, templateId, String(q ?? '').slice(0, 100)) };
  }

  // Quy tắc hàng đi kèm của bảng giá đang dùng (Owner 11/12/2026).
  @Get('accessories')
  async accessories(@CurrentCtx() ctx: RequestCtx, @Query('templateId', new ParseUUIDPipe()) templateId: string) {
    return { data: await this.service.accessories(ctx, templateId) };
  }

  @Post('positions')
  @HttpCode(200)
  async positions(@CurrentCtx() ctx: RequestCtx, @Body() dto: PositionsDto) { return { data: await this.service.positions(ctx, dto.templateId, dto.keys) }; }

  @Get()
  async overview(@CurrentCtx() ctx: RequestCtx) { return { data: await this.service.overview(ctx) }; }

  @Get(':code/versions/:id')
  async version(@CurrentCtx() ctx: RequestCtx, @Param() p: VersionParam) {
    return { data: await this.service.version(ctx, p.code, p.id) };
  }

  @Post(':code/upload')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: LIMITS.maxFileBytes, files: 1, fields: 0, parts: 1 } }))
  async upload(@CurrentCtx() ctx: RequestCtx, @Param() p: CodeParam, @UploadedFile() file: UploadedPriceFile | undefined, @Res({ passthrough: true }) res: Response) {
    const ac = new AbortController();
    res.on('close', () => { if (!res.writableFinished) ac.abort(); });
    return { data: await this.service.upload(ctx, p.code, file, ac.signal) };
  }

  @Post(':code/versions/:id/apply')
  @HttpCode(200)
  async apply(@CurrentCtx() ctx: RequestCtx, @Param() p: VersionParam) {
    return { data: await this.service.apply(ctx, p.code, p.id) };
  }

  @Put(':code/factors')
  async setFactor(@CurrentCtx() ctx: RequestCtx, @Param() p: CodeParam, @Body() dto: SetFactorDto) {
    return { data: await this.service.setFactor(ctx, p.code, dto.targetKey, dto.factor ?? null) };
  }

  @Get(':code/factor-log')
  async factorLog(@CurrentCtx() ctx: RequestCtx, @Param() p: CodeParam) { return { data: await this.service.factorLog(ctx, p.code) }; }
}
