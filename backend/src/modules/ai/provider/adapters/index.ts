import { AiProviderRegistry } from '../ai-provider';
import { AnthropicAiProvider } from './anthropic.adapter';
import { FakeAiProvider } from './fake.adapter';

// Điểm vào DUY NHẤT của thư mục adapters. Mã bên ngoài chỉ được import tệp này (bài kiểm tĩnh T16 chặn mọi import khác),
// và chỉ nhận về sổ đăng ký chứa các adapter qua giao diện AiProvider — không bao giờ nhận lớp adapter cụ thể.
export interface ProviderEnv {
  NODE_ENV: string;
  AI_FAKE_PROVIDER_ENABLED: boolean;
  AI_ANTHROPIC_ENABLED?: boolean;
  ANTHROPIC_API_KEY?: string;
  // AI đọc tệp trên production (Owner chốt 21/12/2026). Giá trị đã qua validateEnv: chỉ true khi đạt K7.
  AI_PRODUCTION_FILE_READER?: boolean;
}

export function buildProviderRegistry(env: ProviderEnv): AiProviderRegistry {
  const registry = new AiProviderRegistry();
  // Hai lớp chặn: validateEnv từ chối bật adapter giả ở production; ở đây vẫn kiểm lại để không phụ thuộc một chỗ.
  if (env.AI_FAKE_PROVIDER_ENABLED && env.NODE_ENV !== 'production') registry.register(new FakeAiProvider());
  // R1-4: adapter Anthropic mặc định tắt. Ở production chỉ chạy khi công tắc AI đọc tệp bật (Owner chốt 21/12/2026; validateEnv
  // chỉ để công tắc là true khi đạt K7). Địa chỉ gọi là hằng số trong adapter; ở đây không truyền địa chỉ nào.
  const prodOk = env.NODE_ENV !== 'production' || env.AI_PRODUCTION_FILE_READER === true;
  if (env.AI_ANTHROPIC_ENABLED === true && prodOk && typeof env.ANTHROPIC_API_KEY === 'string' && env.ANTHROPIC_API_KEY) {
    registry.register(new AnthropicAiProvider({ apiKey: env.ANTHROPIC_API_KEY }));
  }
  return registry;
}
