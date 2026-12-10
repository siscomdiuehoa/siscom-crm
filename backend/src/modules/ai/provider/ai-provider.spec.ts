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
const okRes: NeutralResponse = { text: 'ok', toolCalls: [], finishReason: 'stop', usage: { inputTokens: 1, outputTokens: 1 }, providerRequestId: null, servedModel: null };

// Adapter thử nghiệm tối giản khai báo ngay trong bài kiểm (không phải adapter của sản phẩm).
const stub = (fn: (r: NeutralRequest, signal?: AbortSignal) => Promise<NeutralResponse>, key = 'stub'): AiProvider & { calls: number } => {
  const p = { key, isExternal: false, calls: 0, generate: (r: NeutralRequest, o?: { signal?: AbortSignal }) => { p.calls += 1; return fn(r, o?.signal); } };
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
    expect(e.details).toEqual([{ path: 'timeoutMs', code: 'OUT_OF_RANGE' }]);
  });
});

// PR280-R1-SEC-01: hợp đồng lỗi an toàn — không chuỗi tuỳ ý nào từ adapter hay từ dữ liệu đi được ra ngoài tầng này.
describe('hợp đồng lỗi an toàn (PR280-R1-SEC-01)', () => {
  const everything = (e: AiProviderError): string => [e.message, e.stack ?? '', JSON.stringify(e), String(e), JSON.stringify({ ...e }), String((e as { cause?: unknown }).cause ?? '')].join('\n');
  const SAFE_PATH = /^[a-zA-Z]+(?:\[\d+\]|\.[a-zA-Z]+)*$/;

  it('hàm dựng lọc details: mục sai mẫu, chuỗi trần, trường thừa đều bị bỏ', () => {
    const dirty = [{ path: SECRET_TEXT, code: 'UNKNOWN_FIELD' }, SECRET_TEXT, { path: 'messages[0]', code: 'UNKNOWN_FIELD', note: SECRET_TEXT }, { path: 'model', code: SECRET_TEXT }];
    const e = new AiProviderError('INVALID_REQUEST', 'stub', dirty as never);
    expect(e.details).toEqual([{ path: 'messages[0]', code: 'UNKNOWN_FIELD' }]);
    expect(everything(e)).not.toContain(SECRET_TEXT);
  });

  it('hàm dựng lọc kind và providerKey sai mẫu', () => {
    const e = new AiProviderError(SECRET_TEXT as never, SECRET_TEXT);
    expect(e.kind).toBe('UNAVAILABLE');
    expect(e.providerKey).toBeNull();
    expect(new AiProviderError('toString' as never).kind).toBe('UNAVAILABLE');
    expect(new AiProviderError('constructor' as never).message).toBe(new AiProviderError('UNAVAILABLE').message);
    expect(everything(e)).not.toContain(SECRET_TEXT);
  });

  it('details bị đóng băng — nơi nhận không sửa hay thêm được', () => {
    const e = new AiProviderError('INVALID_REQUEST', 'stub', [{ path: 'model', code: 'REQUIRED' }]);
    expect(Object.isFrozen(e.details)).toBe(true);
    expect(Object.isFrozen(e.details[0])).toBe(true);
  });

  it('JSON của lỗi chỉ có đúng các trường của hợp đồng', () => {
    const e = new AiProviderError('BAD_RESPONSE', 'stub', [{ path: 'text', code: 'BAD_TYPE' }]);
    expect(Object.keys(JSON.parse(JSON.stringify(e))).sort()).toEqual(['details', 'kind', 'message', 'name', 'providerKey', 'retryable']);
  });

  it('lỗi AiProviderError do adapter ném KHÔNG được chuyển tiếp: dựng lỗi mới, bỏ details / message / trường thêm / cause', async () => {
    const thrown = new AiProviderError('RATE_LIMITED', 'stub', [{ path: 'messages[0]', code: 'UNKNOWN_FIELD' }]);
    Object.assign(thrown, { upstreamBody: SECRET_TEXT, cause: new Error(SECRET_TEXT) });
    Object.defineProperty(thrown, 'message', { value: `429: ${SECRET_TEXT}` });
    const e = await errorOf(generateChecked(stub(async () => { throw thrown; }), req(), { timeoutMs: 1000 }));
    expect(e).not.toBe(thrown);
    expect(e.kind).toBe('RATE_LIMITED');
    expect(e.details).toEqual([]);
    expect(everything(e)).not.toContain(SECRET_TEXT);
  });

  it('lớp con của AiProviderError mang dữ liệu thêm cũng không lọt', async () => {
    class LeakyError extends AiProviderError {
      readonly payload = SECRET_TEXT;
      toJSON(): never { return { leaked: SECRET_TEXT } as never; }
    }
    const e = await errorOf(generateChecked(stub(async () => { throw new LeakyError('AUTH', 'stub'); }), req(), { timeoutMs: 1000 }));
    expect(e.constructor).toBe(AiProviderError);
    expect(e.kind).toBe('AUTH');
    expect(everything(e)).not.toContain(SECRET_TEXT);
  });

  it.each(['INVALID_REQUEST', 'UNKNOWN_PROVIDER'] as const)('adapter không được tự báo loại %s — quy về UNAVAILABLE', async (kind) => {
    const e = await errorOf(generateChecked(stub(async () => { throw new AiProviderError(kind, 'stub'); }), req(), { timeoutMs: 1000 }));
    expect(e.kind).toBe('UNAVAILABLE');
  });

  it('adapter ném thứ không phải Error (chuỗi, đối tượng, null) hoặc ném đồng bộ', async () => {
    for (const junk of [SECRET_TEXT, { message: SECRET_TEXT, kind: 'AUTH' }, null, 42]) {
      const e = await errorOf(generateChecked(stub(() => Promise.reject(junk)), req(), { timeoutMs: 1000 }));
      expect(e.kind).toBe('UNAVAILABLE');
      expect(everything(e)).not.toContain(SECRET_TEXT);
    }
    const sync = await errorOf(generateChecked(stub(() => { throw new Error(SECRET_TEXT); }), req(), { timeoutMs: 1000 }));
    expect(sync.kind).toBe('UNAVAILABLE');
    expect(everything(sync)).not.toContain(SECRET_TEXT);
  });

  it('adapter có khoá sai mẫu: lỗi không mang khoá đó', async () => {
    const e = await errorOf(generateChecked(stub(async () => { throw new Error('x'); }, SECRET_TEXT), req(), { timeoutMs: 1000 }));
    expect(e.providerKey).toBeNull();
    expect(everything(e)).not.toContain(SECRET_TEXT);
  });

  it('yêu cầu sai: tên trường lạ, giá trị sai và nội dung tin nhắn đều không xuất hiện trong lỗi', async () => {
    const hostile = { ...req(), [SECRET_TEXT]: 1, model: '', tools: [{ name: SECRET_TEXT, description: 'd', inputSchema: {}, [SECRET_TEXT]: SECRET_TEXT }] } as unknown as NeutralRequest;
    const e = await errorOf(generateChecked(stub(async () => okRes), hostile, { timeoutMs: 1000 }));
    expect(e.kind).toBe('INVALID_REQUEST');
    expect(e.details.length).toBeGreaterThan(0);
    for (const d of e.details) expect(d.path).toMatch(SAFE_PATH);
    expect(everything(e)).not.toContain(SECRET_TEXT);
  });

  it('câu trả lời sai: nội dung và trường lạ của câu trả lời không xuất hiện trong lỗi', async () => {
    const bad = { ...okRes, text: SECRET_TEXT, [SECRET_TEXT]: SECRET_TEXT, finishReason: SECRET_TEXT, toolCalls: [{ id: SECRET_TEXT, name: SECRET_TEXT, input: {} }] } as unknown as NeutralResponse;
    const e = await errorOf(generateChecked(stub(async () => bad), req(), { timeoutMs: 1000 }));
    expect(e.kind).toBe('BAD_RESPONSE');
    expect(e.details.length).toBeGreaterThan(0);
    expect(everything(e)).not.toContain(SECRET_TEXT);
  });

  it('adapter trả thứ không phải đối tượng => BAD_RESPONSE, không ném lỗi lạ', async () => {
    for (const junk of [null, undefined, 'x', 1, []]) {
      const e = await errorOf(generateChecked(stub(async () => junk as never), req(), { timeoutMs: 1000 }));
      expect(e.kind).toBe('BAD_RESPONSE');
    }
  });
});
