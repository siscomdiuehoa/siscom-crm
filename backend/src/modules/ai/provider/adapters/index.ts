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
}

export function buildProviderRegistry(env: ProviderEnv): AiProviderRegistry {
  const registry = new AiProviderRegistry();
  // Hai lớp chặn: validateEnv từ chối bật adapter giả ở production; ở đây vẫn kiểm lại để không phụ thuộc một chỗ.
  if (env.AI_FAKE_PROVIDER_ENABLED && env.NODE_ENV !== 'production') registry.register(new FakeAiProvider());
  // R1-4: adapter Anthropic mặc định tắt và CHƯA được phép chạy ở production (cùng hai lớp chặn như trên). Bật ở production
  // là một PR riêng gỡ điều kiện này, sau khi Owner duyệt. Địa chỉ gọi là hằng số trong adapter; ở đây không truyền địa chỉ nào.
  if (env.AI_ANTHROPIC_ENABLED === true && env.NODE_ENV !== 'production' && typeof env.ANTHROPIC_API_KEY === 'string' && env.ANTHROPIC_API_KEY) {
    registry.register(new AnthropicAiProvider({ apiKey: env.ANTHROPIC_API_KEY }));
  }
  return registry;
}
