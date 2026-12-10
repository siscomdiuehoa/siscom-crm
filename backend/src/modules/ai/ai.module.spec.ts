import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AiModule, aiModulesFromEnv, aiNoStore } from './ai.module';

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
