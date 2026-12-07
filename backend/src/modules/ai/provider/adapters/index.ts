import { AiProviderRegistry } from '../ai-provider';
import { FakeAiProvider } from './fake.adapter';

// Điểm vào DUY NHẤT của thư mục adapters. Mã bên ngoài chỉ được import tệp này (bài kiểm tĩnh T16 chặn mọi import khác),
// và chỉ nhận về sổ đăng ký chứa các adapter qua giao diện AiProvider — không bao giờ nhận lớp adapter cụ thể.
export interface ProviderEnv {
  NODE_ENV: string;
  AI_FAKE_PROVIDER_ENABLED: boolean;
}

export function buildProviderRegistry(env: ProviderEnv): AiProviderRegistry {
  const registry = new AiProviderRegistry();
  // Hai lớp chặn: validateEnv từ chối bật adapter giả ở production; ở đây vẫn kiểm lại để không phụ thuộc một chỗ.
  if (env.AI_FAKE_PROVIDER_ENABLED && env.NODE_ENV !== 'production') registry.register(new FakeAiProvider());
  return registry;
}
