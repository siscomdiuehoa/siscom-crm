import { APPROVED_EXTERNAL, PRODUCTION_SYSTEM_PROMPTS, TRIAL_SYSTEM_PROMPTS, buildApprovedExternal } from '../guard/approved-external-prompts';
import { classifyText } from '../guard/rules';
import { AiModule, aiModulesFromEnv } from '../ai.module';
import { buildProviderRegistry } from '../provider/adapters';

// AI đọc tệp trên production (Owner chốt 21/12/2026 Q1–Q7 theo đề xuất). Các lớp chặn production chỉ mở qua công tắc riêng.
const PROD_DB = 'postgresql://siscom_app:unit-test-only@127.0.0.1:5432/siscom_crm_prod?schema=public';
const KEY = 'unit-test-only-key-aaaaaaaaaaaaaaaa';
const ok = () => ({ ok: true as const });
const bad = () => ({ ok: false as const, reason: 'SWAP_ALLOWED' as const });

describe('buildProviderRegistry — Anthropic ở production', () => {
  const base = { NODE_ENV: 'production', AI_FAKE_PROVIDER_ENABLED: false, AI_ANTHROPIC_ENABLED: true, ANTHROPIC_API_KEY: KEY };
  it('không có công tắc: vẫn không đăng ký', () => {
    expect(buildProviderRegistry(base).keys()).not.toContain('anthropic');
  });
  it('có công tắc (đã qua K7): đăng ký', () => {
    expect(buildProviderRegistry({ ...base, AI_PRODUCTION_FILE_READER: true }).keys()).toContain('anthropic');
  });
  it('adapter giả vẫn không bao giờ chạy ở production', () => {
    expect(buildProviderRegistry({ ...base, AI_FAKE_PROVIDER_ENABLED: true, AI_PRODUCTION_FILE_READER: true }).keys()).not.toContain('fake');
  });
});

describe('aiModulesFromEnv — production', () => {
  const env = { NODE_ENV: 'production', AI_CHAT_ENABLED: 'true', AI_PRODUCTION_FILE_READER: 'true' };
  it('công tắc + K7 đạt: nạp module AI', () => {
    expect(aiModulesFromEnv(env, ok)).toEqual([AiModule]);
  });
  it('thiếu K7: không nạp', () => {
    expect(aiModulesFromEnv(env, bad)).toEqual([]);
  });
  it('thiếu công tắc: không nạp (như cũ)', () => {
    expect(aiModulesFromEnv({ NODE_ENV: 'production', AI_CHAT_ENABLED: 'true' }, ok)).toEqual([]);
  });
});

describe('buildApprovedExternal — chế độ production', () => {
  it('chỉ thêm lời dẫn production của Agent bán hàng, không thêm lời dẫn bản thử', () => {
    const a = buildApprovedExternal({ nodeEnv: 'production', trialFreeInput: false, databaseUrl: PROD_DB, productionFileReader: true });
    expect(a.systemPrompts).toEqual([...APPROVED_EXTERNAL.systemPrompts, ...PRODUCTION_SYSTEM_PROMPTS]);
    expect(a.freeTextClass).toBe('INTERNAL_KNOWLEDGE');
    for (const t of TRIAL_SYSTEM_PROMPTS) expect(a.systemPrompts).not.toContainEqual(t);
  });
  it('không có công tắc: production giữ nguyên bộ đã duyệt', () => {
    expect(buildApprovedExternal({ nodeEnv: 'production', trialFreeInput: false, databaseUrl: PROD_DB, productionFileReader: false })).toBe(APPROVED_EXTERNAL);
  });
  it('lời dẫn production: chỉ Agent bán hàng, không nói "bản thử", không bị bộ chặn đầu vào xếp loại cấm', () => {
    expect(PRODUCTION_SYSTEM_PROMPTS.map((p) => p.agentCode)).toEqual(['sales']);
    for (const p of PRODUCTION_SYSTEM_PROMPTS) {
      expect(p.text).not.toMatch(/bản thử|dữ liệu giả/i);
      expect(p.dataClass).toBe('INTERNAL_KNOWLEDGE');
    }
    expect(classifyText(PRODUCTION_SYSTEM_PROMPTS[0].text.split('\n\n')[0])).toEqual([]);
  });
});

describe('ChatOpenGuard — trang trò chuyện chưa mở ở chế độ production', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { ChatOpenGuard } = require('../ai.controller');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { ConfigService } = require('@nestjs/config');
  it('công tắc bật: 404', () => {
    expect(() => new ChatOpenGuard(new ConfigService({ AI_PRODUCTION_FILE_READER: true })).canActivate()).toThrow('Not Found');
  });
  it('công tắc tắt (bản thử): cho qua', () => {
    expect(new ChatOpenGuard(new ConfigService({})).canActivate()).toBe(true);
    expect(new ChatOpenGuard(undefined).canActivate()).toBe(true);
  });
});
