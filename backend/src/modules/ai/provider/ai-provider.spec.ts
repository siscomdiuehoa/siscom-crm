import { AiProvider, AiProviderError, AiProviderRegistry, generateChecked } from './ai-provider';
import { NeutralRequest, NeutralResponse, newToolCallId } from './neutral';

const SECRET_TEXT = 'NOI-DUNG-KHACH-HANG-BI-MAT';
const req = (o: Partial<NeutralRequest> = {}): NeutralRequest => ({
  model: 'm-1',
  system: 's',
  messages: [{ role: 'user', parts: [{ type: 'text', text: SECRET_TEXT }] }],
  tools: [{ name: 'customer_lookup', description: 'd', inputSchema: {} }],
  maxOutputTokens: 100,
  requestId: 'r-1',
  ...o,
});
const okRes: NeutralResponse = { text: 'ok', toolCalls: [], finishReason: 'stop', usage: { inputTokens: 1, outputTokens: 1 }, providerRequestId: null };

// Adapter thử nghiệm tối giản khai báo ngay trong bài kiểm (không phải adapter của sản phẩm).
const stub = (fn: (r: NeutralRequest, signal?: AbortSignal) => Promise<NeutralResponse>, key = 'stub'): AiProvider & { calls: number } => {
  const p = { key, calls: 0, generate: (r: NeutralRequest, o?: { signal?: AbortSignal }) => { p.calls += 1; return fn(r, o?.signal); } };
  return p;
};
const errorOf = async (p: Promise<unknown>): Promise<AiProviderError> => {
  try { await p; } catch (e) { expect(e).toBeInstanceOf(AiProviderError); return e as AiProviderError; }
  throw new Error('expected rejection');
};

describe('AiProviderRegistry', () => {
  it('đăng ký, lấy theo khoá, liệt kê khoá', () => {
    const r = new AiProviderRegistry();
    const p = stub(async () => okRes, 'alpha');
    r.register(p);
    expect(r.get('alpha')).toBe(p);
    expect(r.keys()).toEqual(['alpha']);
  });

  it('từ chối khoá trùng và khoá sai mẫu', () => {
    const r = new AiProviderRegistry();
    r.register(stub(async () => okRes, 'alpha'));
    expect(() => r.register(stub(async () => okRes, 'alpha'))).toThrow(AiProviderError);
    expect(() => r.register(stub(async () => okRes, 'Bad Key'))).toThrow(AiProviderError);
  });

  it('khoá không tồn tại => lỗi UNKNOWN_PROVIDER, không thử lại', () => {
    const r = new AiProviderRegistry();
    try { r.get('nope'); throw new Error('expected throw'); } catch (e) {
      expect(e).toBeInstanceOf(AiProviderError);
      expect((e as AiProviderError).kind).toBe('UNKNOWN_PROVIDER');
      expect((e as AiProviderError).retryable).toBe(false);
    }
  });
});

describe('generateChecked', () => {
  it('trả câu trả lời hợp lệ của adapter', async () => {
    const p = stub(async () => okRes);
    await expect(generateChecked(p, req(), { timeoutMs: 1000 })).resolves.toEqual(okRes);
    expect(p.calls).toBe(1);
  });

  it('yêu cầu sai => INVALID_REQUEST và adapter KHÔNG được gọi', async () => {
    const p = stub(async () => okRes);
    const e = await errorOf(generateChecked(p, req({ model: '' }), { timeoutMs: 1000 }));
    expect(e.kind).toBe('INVALID_REQUEST');
    expect(e.retryable).toBe(false);
    expect(p.calls).toBe(0);
  });

  it('quá thời gian chờ => TIMEOUT, có thể thử lại, và adapter nhận tín hiệu huỷ', async () => {
    let aborted = false;
    const p = stub((_r, signal) => new Promise<NeutralResponse>((_res, rej) => {
      signal?.addEventListener('abort', () => { aborted = true; rej(new Error('aborted')); });
    }));
    const e = await errorOf(generateChecked(p, req(), { timeoutMs: 20 }));
    expect(e.kind).toBe('TIMEOUT');
    expect(e.retryable).toBe(true);
    expect(aborted).toBe(true);
  });

  it('adapter phớt lờ tín hiệu huỷ vẫn bị cắt đúng hạn', async () => {
    const p = stub(() => new Promise<NeutralResponse>(() => undefined));
    const started = Date.now();
    const e = await errorOf(generateChecked(p, req(), { timeoutMs: 30 }));
    expect(e.kind).toBe('TIMEOUT');
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('câu trả lời sai định dạng => BAD_RESPONSE', async () => {
    const bad = { ...okRes, toolCalls: [{ id: 'call_x', name: 'customer_lookup', input: {} }], finishReason: 'tool_calls' } as NeutralResponse;
    const e = await errorOf(generateChecked(stub(async () => bad), req(), { timeoutMs: 1000 }));
    expect(e.kind).toBe('BAD_RESPONSE');
  });

  it('adapter gọi công cụ ngoài danh sách => BAD_RESPONSE (không để model tự thêm công cụ)', async () => {
    const bad: NeutralResponse = { ...okRes, text: '', finishReason: 'tool_calls', toolCalls: [{ id: newToolCallId(), name: 'not_offered', input: {} }] };
    const e = await errorOf(generateChecked(stub(async () => bad), req(), { timeoutMs: 1000 }));
    expect(e.kind).toBe('BAD_RESPONSE');
  });

  it('lỗi AiProviderError của adapter được giữ nguyên loại', async () => {
    const p = stub(async () => { throw new AiProviderError('RATE_LIMITED', 'stub'); });
    const e = await errorOf(generateChecked(p, req(), { timeoutMs: 1000 }));
    expect(e.kind).toBe('RATE_LIMITED');
    expect(e.retryable).toBe(true);
    expect(e.providerKey).toBe('stub');
  });

  it('lỗi lạ của adapter => UNAVAILABLE, không mang thông điệp gốc ra ngoài', async () => {
    const p = stub(async () => { throw new Error(`upstream said: ${SECRET_TEXT}`); });
    const e = await errorOf(generateChecked(p, req(), { timeoutMs: 1000 }));
    expect(e.kind).toBe('UNAVAILABLE');
    expect(e.message).not.toContain(SECRET_TEXT);
  });

  it('không lỗi nào mang nội dung tin nhắn của người dùng', async () => {
    const withExtra = { ...req(), junk: SECRET_TEXT } as unknown as NeutralRequest;
    const e = await errorOf(generateChecked(stub(async () => okRes), withExtra, { timeoutMs: 1000 }));
    expect(e.message).not.toContain(SECRET_TEXT);
    expect(JSON.stringify(e)).not.toContain(SECRET_TEXT);
  });

  it('thời gian chờ phải là số nguyên dương', async () => {
    const e = await errorOf(generateChecked(stub(async () => okRes), req(), { timeoutMs: 0 }));
    expect(e.kind).toBe('INVALID_REQUEST');
  });
});
