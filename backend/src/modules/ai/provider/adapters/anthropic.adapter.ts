import { AiProvider, AiProviderError, AiProviderErrorKind } from '../ai-provider';
import { JsonObject, NeutralFinishReason, NeutralRequest, NeutralResponse, NeutralToolCall, newToolCallId } from '../neutral';

// R1-4 (docs/SISCOM_AI_ARCHITECTURE_R0.md mục 6 và 13; QĐ-06: adapter tự viết bằng fetch có sẵn của Node, không thêm thư viện).
// Adapter thật đầu tiên: chuyển định dạng trung lập của SISCOM sang Messages API của Anthropic và ngược lại.
// Ba nguyên tắc của tệp này:
//   1. Khoá API chỉ rời tiến trình trong tiêu đề x-api-key, tới đúng một địa chỉ viết cứng. Không có cấu hình nào đổi được
//      địa chỉ đó; tham số baseUrl chỉ nhận địa chỉ http trên chính máy này và chỉ để bài kiểm trỏ vào máy chủ giả.
//   2. Thân yêu cầu được dựng từ danh sách trường cố định. Không trường nào của yêu cầu trung lập được "chuyển nguyên" đi,
//      nên mã lượt chạy, temperature hay một trường thêm về sau không tự lọt ra ngoài.
//   3. Không gì của nhà cung cấp đi ra khỏi adapter ngoài nội dung trả lời: thông điệp lỗi, thân lỗi, mã lời gọi công cụ và
//      phần suy luận nội bộ của model đều dừng ở đây. Lỗi chỉ mang loại lỗi thuộc danh sách đóng của tầng Provider Adapter.

export const ANTHROPIC_PROVIDER_KEY = 'anthropic';
export const ANTHROPIC_API_ORIGIN = 'https://api.anthropic.com';
export const ANTHROPIC_API_VERSION = '2026-10-21';
// Chuyển dự phòng phía nhà cung cấp (Owner chọn bật ngày 08/12/2026): khi bộ lọc an toàn từ chối, nhà cung cấp tự chạy lại
// yêu cầu trên model dự phòng do họ chọn, trong cùng một lời gọi. Là tính năng thử nghiệm của họ nên cần tiêu đề riêng.
export const ANTHROPIC_FALLBACK_BETA = 'server-side-fallback-2026-07-01';
// Danh sách model Owner đã duyệt. Model khác bị từ chối ngay tại đây, trước khi có lời gọi nào ra mạng.
export const ANTHROPIC_ALLOWED_MODELS: readonly string[] = ['claude-sonnet-5-5'];
// Trần token ra của riêng adapter, độc lập với nơi gọi. Lời gọi không dùng luồng (streaming) nên không để câu trả lời quá dài.
export const ANTHROPIC_MAX_TOKENS_CAP = 16_000;

const EFFORTS = ['low', 'medium', 'high'] as const;
export type AnthropicEffort = (typeof EFFORTS)[number];

export interface AnthropicOptions {
  apiKey: string;
  // CHỈ dùng trong bài kiểm: địa chỉ máy chủ giả trên chính máy này. Mã chạy thật không bao giờ truyền tham số này.
  baseUrl?: string;
  effort?: AnthropicEffort;
  // Khoảng chờ trước mỗi lần thử lại (mili giây). Tối đa 2 lần thử lại; danh sách rỗng = không thử lại.
  retryDelaysMs?: readonly number[];
  maxResponseBytes?: number;
  // Mặc định bật. Tắt thì khi bị từ chối, câu trả lời có finishReason = 'refused'.
  refusalFallback?: boolean;
}

const API_KEY = /^[\x21-\x7e]{20,300}$/;
const REQUEST_ID = /^[A-Za-z0-9_-]{1,128}$/;
const MAX_RETRIES = 2;
const MAX_RETRY_DELAY_MS = 10_000;
const DEFAULT_RETRY_DELAYS_MS: readonly number[] = [500, 1500];
const DEFAULT_MAX_RESPONSE_BYTES = 4 * 1024 * 1024;
const RETRYABLE: readonly AiProviderErrorKind[] = ['RATE_LIMITED', 'UNAVAILABLE'];

type WireBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; source: { type: 'base64'; media_type: string; data: string } }
  | { type: 'tool_use'; id: string; name: string; input: JsonObject }
  | { type: 'tool_result'; tool_use_id: string; content: string; is_error?: true };
type WireMessage = { role: 'user' | 'assistant'; content: WireBlock[] };
type WireBody = {
  model: string;
  max_tokens: number;
  system?: string;
  messages: WireMessage[];
  tools?: { name: string; description: string; input_schema: JsonObject }[];
  output_config: { effort: AnthropicEffort };
  fallbacks?: 'default';
};

const fail = (kind: AiProviderErrorKind): AiProviderError => new AiProviderError(kind, ANTHROPIC_PROVIDER_KEY);
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const tokens = (v: unknown, required: boolean): number => {
  if (v === undefined || v === null) {
    if (required) throw fail('BAD_RESPONSE');
    return 0;
  }
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) throw fail('BAD_RESPONSE');
  return v;
};

function resolveEndpoint(baseUrl: string | undefined): string {
  if (baseUrl === undefined) return `${ANTHROPIC_API_ORIGIN}/v1/messages`;
  let u: URL;
  try {
    u = new URL(baseUrl);
  } catch {
    throw fail('AUTH');
  }
  const bare = u.pathname === '/' && !u.username && !u.password && !u.search && !u.hash;
  const official = u.origin === ANTHROPIC_API_ORIGIN;
  const loopback = u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost');
  if (!bare || !(official || loopback)) throw fail('AUTH');
  return `${u.origin}/v1/messages`;
}

// Lịch sử trung lập -> danh sách lượt của nhà cung cấp. Mã lời gọi công cụ của SISCOM được gửi nguyên làm mã tham chiếu;
// kết quả công cụ đi trong một lượt của người dùng; các lượt liền nhau cùng vai được gộp lại; đoạn chữ rỗng bị bỏ.
function toWireMessages(req: NeutralRequest): WireMessage[] {
  const out: WireMessage[] = [];
  for (const m of req.messages) {
    const role = m.role === 'assistant' ? 'assistant' : 'user';
    const blocks: WireBlock[] = [];
    for (const p of m.parts) {
      if (p.type === 'text') {
        if (p.text.trim()) blocks.push({ type: 'text', text: p.text });
      } else if (p.type === 'tool_call') {
        blocks.push({ type: 'tool_use', id: p.id, name: p.name, input: p.input });
      } else if (p.isError === true) {
        blocks.push({ type: 'tool_result', tool_use_id: p.toolCallId, content: p.output, is_error: true });
      } else {
        blocks.push({ type: 'tool_result', tool_use_id: p.toolCallId, content: p.output });
      }
    }
    if (blocks.length === 0) continue;
    // Ảnh đính kèm thuộc về tin duy nhất của yêu cầu (tầng trên đã kiểm: có ảnh thì chỉ có một tin của người dùng). Ảnh đặt trước chữ.
    if (req.images && out.length === 0 && role === 'user') blocks.unshift(...req.images.map((i): WireBlock => ({ type: 'image', source: { type: 'base64', media_type: i.mediaType, data: i.data } })));
    const last = out[out.length - 1];
    if (last && last.role === role) last.content.push(...blocks);
    else out.push({ role, content: blocks });
  }
  return out;
}

// Danh sách trường được phép, theo đúng thứ tự này. temperature KHÔNG được gửi: phiên bản API này từ chối tham số đó.
// requestId là mã lượt chạy nội bộ của SISCOM, không gửi. Không gửi metadata, tool_choice, thinking, stream.
function toWireBody(req: NeutralRequest, effort: AnthropicEffort, refusalFallback: boolean): WireBody {
  const messages = toWireMessages(req);
  if (messages.length === 0) throw fail('BAD_RESPONSE');
  const body: WireBody = { model: req.model, max_tokens: Math.min(req.maxOutputTokens, ANTHROPIC_MAX_TOKENS_CAP), messages, output_config: { effort } };
  if (req.system.trim()) body.system = req.system;
  if (req.tools.length > 0) body.tools = req.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema }));
  if (refusalFallback) body.fallbacks = 'default';
  return body;
}

const FINISH = new Map<string, NeutralFinishReason>([
  ['end_turn', 'stop'],
  ['stop_sequence', 'stop'],
  ['tool_use', 'tool_calls'],
  ['max_tokens', 'max_tokens'],
  ['model_context_window_exceeded', 'max_tokens'],
  ['refusal', 'refused'],
]);

// Câu trả lời của nhà cung cấp -> định dạng trung lập. Đọc từng khối theo `type`, không theo vị trí: khối suy luận và mọi
// khối lạ (kể cả khối đánh dấu chuyển sang model dự phòng) bị bỏ qua. Mỗi lời gọi công cụ nhận một mã MỚI của SISCOM; mã của nhà cung cấp không đi tiếp.
function fromWire(json: unknown, requestId: string | null): NeutralResponse {
  if (!isObject(json) || !Array.isArray(json.content) || typeof json.stop_reason !== 'string') throw fail('BAD_RESPONSE');
  const finish = FINISH.get(json.stop_reason);
  if (!finish) throw fail('BAD_RESPONSE');

  let text = '';
  let toolCalls: NeutralToolCall[] = [];
  for (const block of json.content as unknown[]) {
    if (!isObject(block)) continue;
    if (block.type === 'text') {
      if (typeof block.text !== 'string') throw fail('BAD_RESPONSE');
      text += block.text;
    } else if (block.type === 'tool_use') {
      if (typeof block.name !== 'string' || !isObject(block.input)) throw fail('BAD_RESPONSE');
      toolCalls.push({ id: newToolCallId(), name: block.name, input: block.input as JsonObject });
    }
  }

  // Bị cắt vì hết token hoặc bị bộ lọc an toàn dừng giữa chừng: lời gọi công cụ có thể dở dang, không dùng được.
  if (finish === 'max_tokens' || finish === 'refused') toolCalls = [];
  if ((toolCalls.length > 0) !== (finish === 'tool_calls')) throw fail('BAD_RESPONSE');

  if (!isObject(json.usage)) throw fail('BAD_RESPONSE');
  const u = json.usage;
  const inputTokens = tokens(u.input_tokens, true) + tokens(u.cache_creation_input_tokens, false) + tokens(u.cache_read_input_tokens, false);
  // Model thực trả lời (PR283-R1-AUDIT-01): khác model được yêu cầu khi nhà cung cấp đã chuyển sang model dự phòng. Sai dạng thì bỏ (null).
  const servedModel = typeof json.model === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,119}$/.test(json.model) ? json.model : null;
  return { text, toolCalls, finishReason: finish, usage: { inputTokens, outputTokens: tokens(u.output_tokens, true) }, providerRequestId: requestId, servedModel };
}

function kindOfStatus(status: number): AiProviderErrorKind {
  if (status === 401 || status === 403) return 'AUTH';
  if (status === 429) return 'RATE_LIMITED';
  if (status === 408 || status >= 500) return 'UNAVAILABLE';
  // Các mã 4xx còn lại (400, 404, 413, 422...): yêu cầu bị từ chối và gửi lại y nguyên cũng vô ích. Tầng adapter chỉ được
  // báo năm loại lỗi; loại duy nhất không thử lại và không phải lỗi khoá là BAD_RESPONSE.
  return 'BAD_RESPONSE';
}

async function readCapped(res: Response, cap: number): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > cap) {
      await reader.cancel().catch(() => undefined);
      throw fail('BAD_RESPONSE');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

const sleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new Error('aborted')); return; }
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => { clearTimeout(timer); reject(new Error('aborted')); }, { once: true });
  });

export class AnthropicAiProvider implements AiProvider {
  readonly key = ANTHROPIC_PROVIDER_KEY;
  readonly isExternal = true;
  readonly supportsImages = true;
  readonly endpoint: string;
  // Trường riêng thật của JavaScript: không hiện trong JSON.stringify, Object.entries hay khi in đối tượng ra nhật ký.
  readonly #apiKey: string;
  readonly #effort: AnthropicEffort;
  readonly #retryDelaysMs: readonly number[];
  // Lần đầu + số lần tự gửi lại tối đa. Khai báo theo trần cứng, không theo cấu hình độ trễ, để việc giữ chỗ hạn mức không thiếu.
  readonly maxAttemptsPerCall = MAX_RETRIES + 1;
  readonly #maxResponseBytes: number;
  readonly #refusalFallback: boolean;

  constructor(opts: AnthropicOptions) {
    if (typeof opts?.apiKey !== 'string' || !API_KEY.test(opts.apiKey)) throw fail('AUTH');
    const effort = opts.effort ?? 'medium';
    if (!(EFFORTS as readonly string[]).includes(effort)) throw fail('AUTH');
    this.endpoint = resolveEndpoint(opts.baseUrl);
    this.#apiKey = opts.apiKey;
    this.#effort = effort;
    this.#refusalFallback = opts.refusalFallback !== false;
    this.#retryDelaysMs = (opts.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS)
      .slice(0, MAX_RETRIES)
      .map((ms) => (Number.isFinite(ms) ? Math.min(Math.max(0, Math.trunc(ms)), MAX_RETRY_DELAY_MS) : 0));
    const cap = opts.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
    this.#maxResponseBytes = Number.isInteger(cap) && cap > 0 ? Math.min(cap, DEFAULT_MAX_RESPONSE_BYTES) : DEFAULT_MAX_RESPONSE_BYTES;
  }

  async generate(req: NeutralRequest, opts: { signal?: AbortSignal } = {}): Promise<NeutralResponse> {
    if (!ANTHROPIC_ALLOWED_MODELS.includes(req.model)) throw fail('AUTH');
    const body = JSON.stringify(toWireBody(req, this.#effort, this.#refusalFallback));

    for (let attempt = 0; ; attempt += 1) {
      let kind: AiProviderErrorKind;
      try {
        // Báo số lần đã gửi (PR284-R2-COST-02): lần gửi trước bị lỗi không trả số token nhưng có thể đã bị tính tiền.
        return { ...(await this.#once(body, opts.signal)), attempts: attempt + 1 };
      } catch (e) {
        // Chỉ lấy LOẠI lỗi. Đối tượng lỗi gốc (có thể chứa địa chỉ, tiêu đề hay thông điệp của nhà cung cấp) bị bỏ ở đây.
        kind = e instanceof AiProviderError ? e.kind : 'UNAVAILABLE';
      }
      if (opts.signal?.aborted) throw fail('TIMEOUT');
      if (!RETRYABLE.includes(kind) || attempt >= this.#retryDelaysMs.length) throw fail(kind);
      try {
        await sleep(this.#retryDelaysMs[attempt], opts.signal);
      } catch {
        throw fail('TIMEOUT');
      }
    }
  }

  async #once(body: string, signal: AbortSignal | undefined): Promise<NeutralResponse> {
    const headers: Record<string, string> = { 'content-type': 'application/json', 'x-api-key': this.#apiKey, 'anthropic-version': ANTHROPIC_API_VERSION };
    if (this.#refusalFallback) headers['anthropic-beta'] = ANTHROPIC_FALLBACK_BETA;
    const res = await fetch(this.endpoint, {
      method: 'POST',
      headers,
      body,
      signal,
      // Không đi theo chuyển hướng: fetch sẽ mang theo tiêu đề x-api-key tới địa chỉ mới.
      redirect: 'error',
    });
    if (!res.ok) {
      // Không đọc thân lỗi: nó có thể chứa nội dung yêu cầu hoặc chính chuỗi khoá, và không có gì trong đó được phép đi tiếp.
      await res.body?.cancel().catch(() => undefined);
      throw fail(kindOfStatus(res.status));
    }
    const raw = await readCapped(res, this.#maxResponseBytes);
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      throw fail('BAD_RESPONSE');
    }
    const requestId = res.headers.get('request-id');
    return fromWire(json, requestId !== null && REQUEST_ID.test(requestId) ? requestId : null);
  }
}
