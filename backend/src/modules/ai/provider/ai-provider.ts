import { NeutralRequest, NeutralResponse, validateNeutralRequest, validateNeutralResponse } from './neutral';

// Giao diện mà mọi adapter phải hiện thực (docs/SISCOM_AI_ARCHITECTURE_R0.md mục 6). Phần còn lại của hệ thống chỉ gọi qua
// generateChecked(), không gọi thẳng adapter, để mọi lượt đều được kiểm định dạng và có hạn thời gian.
export interface AiProvider {
  readonly key: string;
  generate(req: NeutralRequest, opts?: { signal?: AbortSignal }): Promise<NeutralResponse>;
}

export type AiProviderErrorKind =
  | 'INVALID_REQUEST'
  | 'BAD_RESPONSE'
  | 'TIMEOUT'
  | 'RATE_LIMITED'
  | 'UNAVAILABLE'
  | 'AUTH'
  | 'UNKNOWN_PROVIDER';

const RETRYABLE: AiProviderErrorKind[] = ['TIMEOUT', 'RATE_LIMITED', 'UNAVAILABLE'];
const MESSAGES: Record<AiProviderErrorKind, string> = {
  INVALID_REQUEST: 'Yêu cầu gửi tới AI không đúng định dạng.',
  BAD_RESPONSE: 'Câu trả lời của AI không đúng định dạng.',
  TIMEOUT: 'AI không trả lời kịp trong thời gian cho phép.',
  RATE_LIMITED: 'AI đang bị giới hạn tần suất.',
  UNAVAILABLE: 'Không kết nối được tới AI.',
  AUTH: 'Cấu hình truy cập AI không hợp lệ.',
  UNKNOWN_PROVIDER: 'Nhà cung cấp AI chưa được cấu hình.',
};

// Lỗi của tầng adapter. Chỉ mang loại lỗi, khoá adapter và (tuỳ chọn) danh sách lỗi định dạng — các lỗi định dạng chỉ nêu tên trường.
// KHÔNG bao giờ mang nội dung tin nhắn, lời dẫn hay thông điệp gốc của nhà cung cấp (có thể lặp lại dữ liệu khách hàng).
export class AiProviderError extends Error {
  readonly retryable: boolean;
  constructor(
    readonly kind: AiProviderErrorKind,
    readonly providerKey: string | null = null,
    readonly details: string[] = [],
  ) {
    super(MESSAGES[kind]);
    this.name = 'AiProviderError';
    this.retryable = RETRYABLE.includes(kind);
  }
}

const PROVIDER_KEY = /^[a-z][a-z0-9-]{0,39}$/;

export class AiProviderRegistry {
  private readonly providers = new Map<string, AiProvider>();

  register(provider: AiProvider): void {
    if (!PROVIDER_KEY.test(provider.key) || this.providers.has(provider.key)) throw new AiProviderError('INVALID_REQUEST', null, ['khoá adapter sai mẫu hoặc đã đăng ký']);
    this.providers.set(provider.key, provider);
  }

  get(key: string): AiProvider {
    const p = this.providers.get(key);
    if (!p) throw new AiProviderError('UNKNOWN_PROVIDER');
    return p;
  }

  keys(): string[] {
    return [...this.providers.keys()];
  }
}

const MAX_TIMEOUT_MS = 300_000;

// Cửa duy nhất để gọi một adapter: kiểm yêu cầu trước khi gọi, đặt hạn thời gian, kiểm câu trả lời sau khi nhận.
// Hết hạn thì trả TIMEOUT ngay cả khi adapter phớt lờ tín hiệu huỷ — lượt chạy không bao giờ treo vô hạn ở tầng này.
export async function generateChecked(provider: AiProvider, req: NeutralRequest, opts: { timeoutMs: number }): Promise<NeutralResponse> {
  const { timeoutMs } = opts;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_TIMEOUT_MS) throw new AiProviderError('INVALID_REQUEST', provider.key, ['timeoutMs ngoài khoảng cho phép']);
  const reqErrors = validateNeutralRequest(req);
  if (reqErrors.length) throw new AiProviderError('INVALID_REQUEST', provider.key, reqErrors);

  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new AiProviderError('TIMEOUT', provider.key));
    }, timeoutMs);
  });

  let res: NeutralResponse;
  try {
    const call = provider.generate(req, { signal: controller.signal });
    // Adapter bị huỷ sẽ tự ném lỗi sau khi deadline đã thắng; nuốt lỗi muộn đó để không thành unhandled rejection.
    call.catch(() => undefined);
    res = await Promise.race([call, deadline]);
  } catch (e) {
    if (e instanceof AiProviderError) throw e.providerKey ? e : new AiProviderError(e.kind, provider.key, e.details);
    throw new AiProviderError(controller.signal.aborted ? 'TIMEOUT' : 'UNAVAILABLE', provider.key);
  } finally {
    clearTimeout(timer);
  }

  const resErrors = validateNeutralResponse(res, req);
  if (resErrors.length) throw new AiProviderError('BAD_RESPONSE', provider.key, resErrors);
  return res;
}
