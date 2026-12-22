import { NeutralIssue, NeutralRequest, NeutralResponse, sanitizeIssues, validateNeutralRequest, validateNeutralResponse } from './neutral';

// Giao diện mà mọi adapter phải hiện thực (docs/SISCOM_AI_ARCHITECTURE_R0.md mục 6). Phần còn lại của hệ thống chỉ gọi qua
// generateChecked(), không gọi thẳng adapter, để mọi lượt đều được kiểm định dạng và có hạn thời gian.
export interface AiProvider {
  readonly key: string;
  // true = yêu cầu RỜI hệ thống SISCOM (nhà cung cấp thật bên ngoài). Bộ chạy Agent áp chính sách dữ liệu đi ra
  // (R1-5b-2, SEC-02) lên ĐÚNG yêu cầu cuối cùng gửi tới mọi nhà cung cấp có cờ này. Bắt buộc khai báo: không có giá trị
  // mặc định, để một adapter mới không thể vô tình được coi là "nội bộ".
  readonly isExternal: boolean;
  // Số lần adapter có thể gửi yêu cầu tới nhà cung cấp cho MỘT lời gọi generate (tính cả lần đầu). Không khai báo = 1.
  // Bộ chạy Agent dùng số này để giữ chỗ hạn mức cho cả các lần adapter tự gửi lại (PR284-R1-COST-01).
  readonly maxAttemptsPerCall?: number;
  // Ánh xạ ĐÃ XÁC MINH: mã model được yêu cầu -> các mã model khác mà nhà cung cấp có thể báo về và CHẮC CHẮN cùng đơn giá
  // (PR284-R2-AUDIT-01). Chỉ thêm một dòng sau khi đã đối chiếu bảng giá của nhà cung cấp. Không khai = chỉ mã trùng khít
  // mới được coi là cùng đơn giá; tên giống phần đầu không được suy ra là cùng giá.
  readonly verifiedServedModels?: Readonly<Record<string, readonly string[]>>;
  // true = adapter gửi được ảnh đính kèm (NeutralRequest.images). Không khai = không: bộ chạy từ chối lượt có ảnh, để một
  // adapter không biết về ảnh không âm thầm bỏ ảnh rồi trả lời như thể đã đọc.
  readonly supportsImages?: boolean;
  generate(req: NeutralRequest, opts?: { signal?: AbortSignal }): Promise<NeutralResponse>;
}

export const AI_PROVIDER_ERROR_KINDS = ['INVALID_REQUEST', 'BAD_RESPONSE', 'TIMEOUT', 'RATE_LIMITED', 'UNAVAILABLE', 'AUTH', 'UNKNOWN_PROVIDER'] as const;
export type AiProviderErrorKind = (typeof AI_PROVIDER_ERROR_KINDS)[number];

// Loại lỗi mà một adapter được phép tự báo. Các loại còn lại chỉ do tầng này sinh ra.
const ADAPTER_KINDS: readonly AiProviderErrorKind[] = ['BAD_RESPONSE', 'TIMEOUT', 'RATE_LIMITED', 'UNAVAILABLE', 'AUTH'];
const RETRYABLE: readonly AiProviderErrorKind[] = ['TIMEOUT', 'RATE_LIMITED', 'UNAVAILABLE'];
const MESSAGES = new Map<AiProviderErrorKind, string>([
  ['INVALID_REQUEST', 'Yêu cầu gửi tới AI không đúng định dạng.'],
  ['BAD_RESPONSE', 'Câu trả lời của AI không đúng định dạng.'],
  ['TIMEOUT', 'AI không trả lời kịp trong thời gian cho phép.'],
  ['RATE_LIMITED', 'AI đang bị giới hạn tần suất.'],
  ['UNAVAILABLE', 'Không kết nối được tới AI.'],
  ['AUTH', 'Cấu hình truy cập AI không hợp lệ.'],
  ['UNKNOWN_PROVIDER', 'Nhà cung cấp AI chưa được cấu hình.'],
]);

const PROVIDER_KEY = /^[a-z][a-z0-9-]{0,39}$/;
const asKind = (v: unknown): AiProviderErrorKind => (typeof v === 'string' && (AI_PROVIDER_ERROR_KINDS as readonly string[]).includes(v) ? (v as AiProviderErrorKind) : 'UNAVAILABLE');

// Hợp đồng lỗi an toàn của tầng adapter (PR280-R1-SEC-01). Một lỗi chỉ gồm:
//   - kind:        một giá trị trong danh sách đóng;
//   - message:     câu cố định ứng với kind (không bao giờ là thông điệp của nhà cung cấp);
//   - providerKey: khoá adapter đúng mẫu, hoặc null;
//   - details:     danh sách { path, code } đã lọc qua sanitizeIssues, đóng băng.
// Hàm dựng tự lọc mọi tham số, nên dù ai tạo lỗi (kể cả adapter) thì cũng không nhét được chuỗi tuỳ ý vào.
export class AiProviderError extends Error {
  readonly kind: AiProviderErrorKind;
  readonly providerKey: string | null;
  readonly details: readonly NeutralIssue[];
  readonly retryable: boolean;

  constructor(kind: AiProviderErrorKind, providerKey: string | null = null, details: readonly NeutralIssue[] = []) {
    const safeKind = asKind(kind);
    super(MESSAGES.get(safeKind));
    this.name = 'AiProviderError';
    this.kind = safeKind;
    this.providerKey = typeof providerKey === 'string' && PROVIDER_KEY.test(providerKey) ? providerKey : null;
    this.details = Object.freeze(sanitizeIssues(details).map((d) => Object.freeze(d)));
    this.retryable = RETRYABLE.includes(safeKind);
  }

  // Hình dạng duy nhất được phép ghi vào nhật ký hoặc trả ra ngoài tầng này.
  toJSON(): { name: string; kind: AiProviderErrorKind; message: string; providerKey: string | null; retryable: boolean; details: readonly NeutralIssue[] } {
    return { name: this.name, kind: this.kind, message: this.message, providerKey: this.providerKey, retryable: this.retryable, details: this.details };
  }
}

export class AiProviderRegistry {
  private readonly providers = new Map<string, AiProvider>();

  register(provider: AiProvider): void {
    if (typeof provider.key !== 'string' || !PROVIDER_KEY.test(provider.key)) throw new AiProviderError('INVALID_REQUEST', null, [{ path: 'provider.key', code: 'BAD_PROVIDER_KEY' }]);
    if (this.providers.has(provider.key)) throw new AiProviderError('INVALID_REQUEST', provider.key, [{ path: 'provider.key', code: 'DUPLICATE' }]);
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
// Mọi lỗi ra khỏi hàm này đều là AiProviderError DO TẦNG NÀY DỰNG MỚI: lỗi của adapter chỉ được dùng để lấy loại lỗi
// (nếu thuộc danh sách adapter được phép báo), không bao giờ được chuyển tiếp nguyên đối tượng, thông điệp, details hay cause.
export async function generateChecked(provider: AiProvider, req: NeutralRequest, opts: { timeoutMs: number }): Promise<NeutralResponse> {
  const timeoutMs = opts?.timeoutMs;
  if (typeof timeoutMs !== 'number' || !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_TIMEOUT_MS) {
    throw new AiProviderError('INVALID_REQUEST', provider.key, [{ path: 'timeoutMs', code: 'OUT_OF_RANGE' }]);
  }
  const reqIssues = validateNeutralRequest(req);
  if (reqIssues.length) throw new AiProviderError('INVALID_REQUEST', provider.key, reqIssues);

  const controller = new AbortController();
  let timedOut = false;
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
      reject(new Error('deadline'));
    }, timeoutMs);
  });

  let res: NeutralResponse;
  try {
    const call = Promise.resolve().then(() => provider.generate(req, { signal: controller.signal }));
    // Adapter bị huỷ sẽ tự ném lỗi sau khi deadline đã thắng; nuốt lỗi muộn đó để không thành unhandled rejection.
    call.catch(() => undefined);
    res = await Promise.race([call, deadline]);
  } catch (e) {
    if (timedOut) throw new AiProviderError('TIMEOUT', provider.key);
    const kind = e instanceof AiProviderError && ADAPTER_KINDS.includes(e.kind) ? e.kind : 'UNAVAILABLE';
    throw new AiProviderError(kind, provider.key);
  } finally {
    clearTimeout(timer);
  }

  const resIssues = validateNeutralResponse(res, req);
  if (resIssues.length) throw new AiProviderError('BAD_RESPONSE', provider.key, resIssues);
  return res;
}
