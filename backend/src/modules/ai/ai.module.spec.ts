import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { ACTOR_PROVIDER } from '../../common/auth/actor';
import { AuthPrismaService } from '../../prisma/auth-prisma.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AI_EGRESS_APPROVED, AI_PROVIDER_REGISTRY } from './ai-chat.service';
import { AiModule, aiModulesFromEnv, aiNoStore, egressApprovedFromConfig } from './ai.module';
import { APPROVED_EXTERNAL } from './guard/approved-external-prompts';
import { AI_SWEEPER_OPTIONS, DEFAULT_AI_SWEEPER_OPTIONS } from './sweeper.service';

// R1-5b-2 — cờ AI_CHAT_ENABLED: tắt (mặc định) thì module AI không được nạp => mọi đường dẫn /ai trả 404.
describe('aiModulesFromEnv (R1-5b-2)', () => {
  it('mặc định (không đặt) và mọi giá trị khác "true": không nạp', () => {
    for (const v of [undefined, '', 'false', '0', '1', 'yes', 'on', 'TRUE ']) {
      const env: NodeJS.ProcessEnv = { NODE_ENV: 'development' };
      if (v !== undefined) env.AI_CHAT_ENABLED = v;
      const got = aiModulesFromEnv(env);
      if (v === 'TRUE ') expect(got).toEqual([AiModule]);
      else expect(got).toEqual([]);
    }
  });

  it('AI_CHAT_ENABLED=true ngoài production: nạp AiModule', () => {
    expect(aiModulesFromEnv({ NODE_ENV: 'development', AI_CHAT_ENABLED: 'true' })).toEqual([AiModule]);
    expect(aiModulesFromEnv({ NODE_ENV: 'test', AI_CHAT_ENABLED: 'true' })).toEqual([AiModule]);
  });

  it('production: KHÔNG BAO GIỜ nạp, kể cả khi đặt AI_CHAT_ENABLED=true (lớp chặn thứ hai sau validateEnv)', () => {
    expect(aiModulesFromEnv({ NODE_ENV: 'production', AI_CHAT_ENABLED: 'true' })).toEqual([]);
    expect(aiModulesFromEnv({ NODE_ENV: ' production ', AI_CHAT_ENABLED: 'true' })).toEqual([]);
  });

  it('AppModule nạp module AI qua aiModulesFromEnv (không import AiModule trực tiếp)', () => {
    const src = readFileSync(join(__dirname, '..', '..', 'app.module.ts'), 'utf8');
    expect(src).toContain('...aiModulesFromEnv()');
    expect(src).not.toMatch(/imports:\s*\[[^\]]*\bAiModule\b/);
  });

  it('cờ tắt: ứng dụng dựng từ danh sách module rỗng trả 404 cho /api/v1/ai/*', async () => {
    const mod = await Test.createTestingModule({ imports: aiModulesFromEnv({ NODE_ENV: 'test' }) }).compile();
    const app: INestApplication = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
    try {
      for (const path of ['/api/v1/ai/agents', '/api/v1/ai/conversations']) expect((await request(app.getHttpServer()).get(path)).status).toBe(404);
      expect((await request(app.getHttpServer()).post('/api/v1/ai/conversations').send({ agentCode: 'sales' })).status).toBe(404);
    } finally {
      await app.close();
    }
  });

  it('aiNoStore đặt Cache-Control: no-store', () => {
    const headers: Record<string, string> = {};
    const next = jest.fn();
    aiNoStore({} as never, { setHeader: (k: string, v: string) => (headers[k] = v) } as never, next);
    expect(headers).toEqual({ 'Cache-Control': 'no-store' });
    expect(next).toHaveBeenCalledTimes(1);
  });
});

// T1: bộ câu được gửi ra ngoài dựng từ cấu hình. Gõ tự do chỉ bật trên bản thử (cờ + không production + database thử).
describe('egressApprovedFromConfig (T1)', () => {
  const TEST_DB = 'postgresql://siscom_app:unit-test-only@127.0.0.1:5432/siscom_crm_test_1?schema=public';
  const cfg = (o: Record<string, unknown>) => ({ get: (k: string) => o[k] }) as never;

  it('mặc định: bộ đã duyệt hiện hành', () => {
    expect(egressApprovedFromConfig(cfg({ NODE_ENV: 'development', DATABASE_URL: TEST_DB }))).toBe(APPROVED_EXTERNAL);
  });
  it('cờ bật trên bản thử: có gõ tự do', () => {
    expect(egressApprovedFromConfig(cfg({ NODE_ENV: 'development', DATABASE_URL: TEST_DB, AI_TRIAL_FREE_INPUT_ENABLED: true })).freeTextClass).toBe('INTERNAL_KNOWLEDGE');
  });
  it('cờ ở dạng chuỗi (chưa qua validateEnv) không được coi là bật', () => {
    expect(egressApprovedFromConfig(cfg({ NODE_ENV: 'development', DATABASE_URL: TEST_DB, AI_TRIAL_FREE_INPUT_ENABLED: 'true' }))).toBe(APPROVED_EXTERNAL);
  });
  it('production: không bật', () => {
    expect(egressApprovedFromConfig(cfg({ NODE_ENV: 'production', DATABASE_URL: TEST_DB, AI_TRIAL_FREE_INPUT_ENABLED: true }))).toBe(APPROVED_EXTERNAL);
  });
  // CI (Backend PostgreSQL): bộ kiểm tích hợp dựng AiModule riêng, KHÔNG có ConfigModule => module phải dựng được và dùng bộ an toàn.
  it('không có ConfigService: AiModule vẫn dựng được, dùng bộ đã duyệt hiện hành (không mở gõ tự do)', async () => {
    expect(egressApprovedFromConfig(undefined)).toBe(APPROVED_EXTERNAL);
    const mod = await Test.createTestingModule({ imports: [AiModule] })
      .overrideProvider(PrismaService).useValue({})
      .overrideProvider(AuthPrismaService).useValue({})
      .overrideProvider(ACTOR_PROVIDER).useValue({})
      .overrideProvider(AI_PROVIDER_REGISTRY).useValue({})
      .overrideProvider(AI_SWEEPER_OPTIONS).useValue({ ...DEFAULT_AI_SWEEPER_OPTIONS, enabled: false })
      .compile();
    expect(mod.get(AI_EGRESS_APPROVED)).toBe(APPROVED_EXTERNAL);
    await mod.close();
  });
  it('AiChatService dùng bộ câu do module cấp, không đọc thẳng hằng số', () => {
    const src = readFileSync(join(__dirname, 'ai-chat.service.ts'), 'utf8');
    expect(src).toContain('egressApproved: this.egressApproved');
    expect(src).not.toContain('egressApproved: APPROVED_EXTERNAL');
  });
});
