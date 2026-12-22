import { MiddlewareConsumer, Module, NestModule, type Type } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NextFunction, Request, Response } from 'express';
import { AuthModule } from '../../common/auth/auth.module';
import { PrismaModule } from '../../prisma/prisma.module';
import { PrismaService } from '../../prisma/prisma.service';
import { AI_EGRESS_APPROVED, AI_PROVIDER_REGISTRY, AiChatService } from './ai-chat.service';
import { AiController, ChatOpenGuard } from './ai.controller';
import { osMemoryGuard, type OsGuardResult } from '../../config/os-memory-guard';
import { QuoteFileModule } from '../quote-file';
import { QuoteFileAiController } from './quote-file/quote-file-ai.controller';
import { QuoteFileAiService } from './quote-file/quote-file-ai.service';
import type { ApprovedExternal } from './execution/egress';
import { APPROVED_EXTERNAL, buildApprovedExternal } from './guard/approved-external-prompts';
import { buildProviderRegistry } from './provider/adapters';
import { PrismaRunStore } from './store/run-store';
import { AI_SWEEPER_OPTIONS, AI_SWEEP_STORE, AiSweeperService, DEFAULT_AI_SWEEPER_OPTIONS } from './sweeper.service';

export function aiNoStore(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('Cache-Control', 'no-store');
  next();
}

const flag = (config: ConfigService, key: string, def: boolean): boolean => {
  const v = config.get<unknown>(key);
  return typeof v === 'boolean' ? v : def;
};

// T1: bộ câu được gửi ra nhà cung cấp bên ngoài cho tiến trình này. Cờ phải là boolean true (đã qua validateEnv); chuỗi
// "true" chưa qua kiểm không được tính. buildApprovedExternal tự kiểm lại production và tên database.
// Không có ConfigService (bộ kiểm tích hợp dựng AiModule riêng, không có ConfigModule): bộ đã duyệt hiện hành — không mở gõ tự do.
export function egressApprovedFromConfig(config?: ConfigService): ApprovedExternal {
  if (!config) return APPROVED_EXTERNAL;
  const url = config.get<unknown>('DATABASE_URL');
  return buildApprovedExternal({
    nodeEnv: String(config.get('NODE_ENV') ?? 'development'),
    trialFreeInput: flag(config, 'AI_TRIAL_FREE_INPUT_ENABLED', false),
    productionFileReader: flag(config, 'AI_PRODUCTION_FILE_READER', false),
    imageInput: flag(config, 'AI_FILE_IMAGE_ENABLED', false),
    databaseUrl: typeof url === 'string' ? url : undefined,
  });
}

// Module AI (R1-5b-2): API trò chuyện + bộ quét. Sổ nhà cung cấp dựng từ biến môi trường bằng buildProviderRegistry — giữ
// NGUYÊN hai lớp chặn production của R1-3 / R1-4 (adapter giả và Anthropic không bao giờ được đăng ký khi NODE_ENV=production).
@Module({
  // QuoteFileModule: AI đọc tệp trong trang Tạo báo giá (chỉ bản thử, Owner 10/12/2026) — dùng qua giao diện công khai.
  imports: [AuthModule, PrismaModule, QuoteFileModule],
  controllers: [AiController, QuoteFileAiController],
  providers: [
    {
      provide: AI_PROVIDER_REGISTRY,
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        buildProviderRegistry({
          NODE_ENV: String(config.get('NODE_ENV') ?? 'development'),
          AI_FAKE_PROVIDER_ENABLED: flag(config, 'AI_FAKE_PROVIDER_ENABLED', false),
          AI_ANTHROPIC_ENABLED: flag(config, 'AI_ANTHROPIC_ENABLED', false),
          ANTHROPIC_API_KEY: typeof config.get('ANTHROPIC_API_KEY') === 'string' ? (config.get('ANTHROPIC_API_KEY') as string) : undefined,
          AI_PRODUCTION_FILE_READER: flag(config, 'AI_PRODUCTION_FILE_READER', false),
        }),
    },
    { provide: AI_EGRESS_APPROVED, inject: [{ token: ConfigService, optional: true }], useFactory: egressApprovedFromConfig },
    { provide: AI_SWEEP_STORE, inject: [PrismaService], useFactory: (prisma: PrismaService) => new PrismaRunStore(prisma) },
    { provide: AI_SWEEPER_OPTIONS, inject: [ConfigService], useFactory: (config: ConfigService) => ({ ...DEFAULT_AI_SWEEPER_OPTIONS, enabled: flag(config, 'AI_SWEEPER_ENABLED', true) }) },
    ChatOpenGuard,
    AiChatService,
    AiSweeperService,
    QuoteFileAiService,
  ],
})
export class AiModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(aiNoStore).forRoutes(AiController, QuoteFileAiController);
  }
}

// Module AI chỉ được nạp khi AI_CHAT_ENABLED=true (đọc sau khi ConfigModule đã nạp .env). Giá trị sai dạng đã bị validateEnv
// chặn lúc khởi động; ở đây chỉ "true" nguyên văn mới bật.
export function aiModulesFromEnv(env: NodeJS.ProcessEnv = process.env, osGuard: () => OsGuardResult = () => osMemoryGuard()): Type[] {
  // Lớp chặn thứ hai: ở production chỉ nạp khi công tắc AI đọc tệp bật (Owner chốt 21/12/2026) VÀ đạt K7 — tự kiểm lại ở đây,
  // không dựa vào validateEnv.
  if (String(env.NODE_ENV ?? '').trim() === 'production') {
    if (String(env.AI_PRODUCTION_FILE_READER ?? '').trim().toLowerCase() !== 'true') return [];
    if (!osGuard().ok) return [];
  }
  return String(env.AI_CHAT_ENABLED ?? '').trim().toLowerCase() === 'true' ? [AiModule] : [];
}
