import { createServer, IncomingHttpHeaders, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { AiProviderError, generateChecked } from '../ai-provider';
import { isSiscomToolCallId, NeutralMessage, NeutralRequest, newToolCallId } from '../neutral';
import { ANTHROPIC_ALLOWED_MODELS, ANTHROPIC_API_VERSION, ANTHROPIC_FALLBACK_BETA, ANTHROPIC_MAX_TOKENS_CAP, AnthropicAiProvider } from './anthropic.adapter';
import { buildProviderRegistry } from './index';

// Mọi bài kiểm ở đây gọi một máy chủ GIẢ chạy tại chỗ (127.0.0.1). Không bài nào ra mạng, không bài nào cần khoá thật.
// Chuỗi dưới đây là giá trị giả cho test, không phải bí mật.
const KEY = 'unit-test-only-not-a-real-key-000000';
const MODEL = ANTHROPIC_ALLOWED_MODELS[0];

type Recorded = { method: string; url: string; headers: IncomingHttpHeaders; body: string };
type Reply = { status?: number; headers?: Record<string, string>; body?: unknown; raw?: string; delayMs?: number };
type FakeApi = { url: string; requests: Recorded[]; close: () => Promise<void> };

const servers: Server[] = [];

async function fakeApi(replies: Reply[]): Promise<FakeApi> {
  const requests: Recorded[] = [];
  let n = 0;
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      requests.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers, body: Buffer.concat(chunks).toString('utf8') });
      const reply = replies[Math.min(n, replies.length - 1)];
      n += 1;
      const send = (): void => {
        res.writeHead(reply.status ?? 200, { 'content-type': 'application/json', 'request-id': 'req_test_0001', ...(reply.headers ?? {}) });
        res.end(reply.raw ?? JSON.stringify(reply.body ?? {}));
      };
      if (reply.delayMs) setTimeout(send, reply.delayMs).unref();
      else send();
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, requests, close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }) };
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise<void>((resolve) => { s.closeAllConnections(); s.close(() => resolve()); })));
});

const user = (text: string): NeutralMessage => ({ role: 'user', parts: [{ type: 'text', text }] });
const req = (messages: NeutralMessage[], over: Partial<NeutralRequest> = {}): NeutralRequest => ({
  model: MODEL,
  system: 'Bạn là trợ lý thử nghiệm.',
  messages,
  tools: [],
  maxOutputTokens: 300,
  requestId: 'run-test-1',
  ...over,
});
const LOOKUP = { name: 'customer_lookup', description: 'Tra khách hàng giả', inputSchema: { type: 'object', properties: { q: { type: 'string' } }, required: ['q'] } };
const ok = (over: Record<string, unknown> = {}): Reply => ({
  body: { id: 'msg_test', type: 'message', role: 'assistant', model: MODEL, content: [{ type: 'text', text: 'Xin chào.' }], stop_reason: 'end_turn', usage: { input_tokens: 12, output_tokens: 5 }, ...over },
});
const provider = (api: FakeApi, over: Record<string, unknown> = {}): AnthropicAiProvider => new AnthropicAiProvider({ apiKey: KEY, baseUrl: api.url, retryDelaysMs: [1, 1], ...over });
const sent = (api: FakeApi, i = 0): Record<string, unknown> => JSON.parse(api.requests[i].body) as Record<string, unknown>;

describe('AnthropicAiProvider — yêu cầu gửi đi', () => {
  it('gửi POST /v1/messages với đúng các tiêu đề của mình', async () => {
    const api = await fakeApi([ok()]);
    await provider(api).generate(req([user('Xin chào')]));
    const r = api.requests[0];
    expect(r.method).toBe('POST');
    expect(r.url).toBe('/v1/messages');
    expect(r.headers['x-api-key']).toBe(KEY);
    expect(r.headers['anthropic-version']).toBe(ANTHROPIC_API_VERSION);
    expect(r.headers['content-type']).toBe('application/json');
    expect(r.headers['anthropic-beta']).toBe(ANTHROPIC_FALLBACK_BETA);
    expect(r.headers.authorization).toBeUndefined();
  });

  it('thân yêu cầu chỉ gồm các trường trong danh sách được phép', async () => {
    const api = await fakeApi([ok()]);
    await provider(api).generate(req([user('Xin chào')], { tools: [LOOKUP], temperature: 0.2 }));
    const body = sent(api);
    expect(Object.keys(body).sort()).toEqual(['fallbacks', 'max_tokens', 'messages', 'model', 'output_config', 'system', 'tools']);
    expect(body.fallbacks).toBe('default');
    expect(body.model).toBe(MODEL);
    expect(body.max_tokens).toBe(300);
    expect(body.system).toBe('Bạn là trợ lý thử nghiệm.');
    expect(body.output_config).toEqual({ effort: 'medium' });
    expect(body.tools).toEqual([{ name: 'customer_lookup', description: 'Tra khách hàng giả', input_schema: LOOKUP.inputSchema }]);
    expect(body.messages).toEqual([{ role: 'user', content: [{ type: 'text', text: 'Xin chào' }] }]);
  });

  it('không chuyển temperature, requestId, metadata hay bất kỳ trường nhận diện nào', async () => {
    const api = await fakeApi([ok()]);
    await provider(api).generate(req([user('Xin chào')], { temperature: 0.7, requestId: 'run-nhan-vien-42' }));
    const raw = api.requests[0].body;
    for (const forbidden of ['temperature', 'run-nhan-vien-42', 'requestId', 'metadata', 'user_id', 'tool_choice', 'thinking', 'stream']) expect(raw).not.toContain(forbidden);
  });

  it('system rỗng và danh sách công cụ rỗng thì bỏ hẳn trường', async () => {
    const api = await fakeApi([ok()]);
    await provider(api).generate(req([user('Xin chào')], { system: '' }));
    expect(Object.keys(sent(api)).sort()).toEqual(['fallbacks', 'max_tokens', 'messages', 'model', 'output_config']);
  });

  it('chuyển dự phòng khi bị bộ lọc an toàn từ chối (Owner chọn 08/12/2026): mặc định bật, tắt được khi dựng adapter', async () => {
    const api = await fakeApi([ok()]);
    await provider(api, { refusalFallback: false }).generate(req([user('Xin chào')]));
    expect(api.requests[0].headers['anthropic-beta']).toBeUndefined();
    expect(Object.keys(sent(api)).sort()).toEqual(['max_tokens', 'messages', 'model', 'output_config', 'system']);
  });

  it('mức suy luận đặt được khi dựng adapter', async () => {
    const api = await fakeApi([ok()]);
    await provider(api, { effort: 'low' }).generate(req([user('Xin chào')]));
    expect(sent(api).output_config).toEqual({ effort: 'low' });
  });

  it('lịch sử có lời gọi công cụ: giữ mã của SISCOM, gộp kết quả công cụ và câu hỏi kế vào một lượt người dùng', async () => {
    const api = await fakeApi([ok()]);
    const id = newToolCallId();
    const failed = newToolCallId();
    await provider(api).generate(req([
      user('Tra khách A'),
      { role: 'assistant', parts: [{ type: 'text', text: 'Để tôi tra.' }, { type: 'tool_call', id, name: 'customer_lookup', input: { q: 'A' } }, { type: 'tool_call', id: failed, name: 'customer_lookup', input: { q: 'B' } }] },
      { role: 'tool', parts: [{ type: 'tool_result', toolCallId: id, output: '{"found":1}', isError: false }, { type: 'tool_result', toolCallId: failed, output: 'lỗi giả', isError: true }] },
      user('Còn khách C?'),
    ], { tools: [LOOKUP] }));
    expect(sent(api).messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'Tra khách A' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'Để tôi tra.' }, { type: 'tool_use', id, name: 'customer_lookup', input: { q: 'A' } }, { type: 'tool_use', id: failed, name: 'customer_lookup', input: { q: 'B' } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: '{"found":1}' }, { type: 'tool_result', tool_use_id: failed, content: 'lỗi giả', is_error: true }, { type: 'text', text: 'Còn khách C?' }] },
    ]);
  });

  it('bỏ các đoạn chữ rỗng; không còn gì để gửi thì báo lỗi mà không gọi mạng', async () => {
    const api = await fakeApi([ok()]);
    await provider(api).generate(req([{ role: 'user', parts: [{ type: 'text', text: '   ' }, { type: 'text', text: 'Có nội dung' }] }]));
    expect(sent(api).messages).toEqual([{ role: 'user', content: [{ type: 'text', text: 'Có nội dung' }] }]);
    await expect(provider(api).generate(req([user('  ')]))).rejects.toMatchObject({ kind: 'BAD_RESPONSE' });
    expect(api.requests).toHaveLength(1);
  });

  it('trần token ra của adapter: yêu cầu lớn hơn bị hạ xuống trần', async () => {
    const api = await fakeApi([ok()]);
    await provider(api).generate(req([user('Xin chào')], { maxOutputTokens: 200000 }));
    expect(sent(api).max_tokens).toBe(ANTHROPIC_MAX_TOKENS_CAP);
  });

  it('model ngoài danh sách đã duyệt: từ chối, không gọi mạng', async () => {
    const api = await fakeApi([ok()]);
    await expect(provider(api).generate(req([user('Xin chào')], { model: 'model-chua-duyet' }))).rejects.toMatchObject({ kind: 'AUTH', providerKey: 'anthropic' });
    expect(api.requests).toHaveLength(0);
  });
});

describe('AnthropicAiProvider — câu trả lời', () => {
  it('ghép các khối chữ, bỏ qua khối suy luận và khối lạ; cộng cả token đọc / ghi bộ đệm vào token vào', async () => {
    const api = await fakeApi([ok({
      content: [{ type: 'thinking', thinking: '', signature: 'x' }, { type: 'text', text: 'Một. ' }, { type: 'khoi_la', data: 1 }, { type: 'text', text: 'Hai.' }],
      usage: { input_tokens: 10, cache_creation_input_tokens: 3, cache_read_input_tokens: 4, output_tokens: 7 },
    })]);
    const r = await generateChecked(provider(api), req([user('Đếm')]), { timeoutMs: 5000 });
    expect(r).toEqual({ text: 'Một. Hai.', toolCalls: [], finishReason: 'stop', usage: { inputTokens: 17, outputTokens: 7 }, providerRequestId: 'req_test_0001', servedModel: MODEL, attempts: 1 });
  });

  it('câu trả lời do model dự phòng viết: khối đánh dấu chuyển model bị bỏ qua, nội dung vẫn đọc được, và mã model THỰC trả lời được báo lại (PR283-R1-AUDIT-01)', async () => {
    const api = await fakeApi([ok({
      model: 'model-du-phong',
      content: [{ type: 'fallback', from: { model: MODEL }, to: { model: 'model-du-phong' } }, { type: 'text', text: 'Trả lời từ model dự phòng.' }],
      usage: { input_tokens: 20, output_tokens: 9, iterations: [{ type: 'message' }, { type: 'fallback_message' }] },
    })]);
    const r = await generateChecked(provider(api), req([user('x')]), { timeoutMs: 5000 });
    expect(r).toMatchObject({ text: 'Trả lời từ model dự phòng.', finishReason: 'stop', usage: { inputTokens: 20, outputTokens: 9 } });
    // Mã model thực chỉ đi ra qua đúng một trường nhật ký; phần chữ và lời gọi công cụ không mang nó.
    expect(r.servedModel).toBe('model-du-phong');
    expect(JSON.stringify({ ...r, servedModel: null })).not.toContain('model-du-phong');
  });

  it('mã model nhà cung cấp báo về sai dạng hoặc thiếu thì servedModel là null, câu trả lời vẫn dùng được', async () => {
    for (const model of [undefined, 5, '', 'có khoảng trắng', 'x'.repeat(121), ['a', 'b'].join(String.fromCharCode(10))]) {
      const api = await fakeApi([ok({ model })]);
      const r = await generateChecked(provider(api), req([user('x')]), { timeoutMs: 5000 });
      expect(r.servedModel).toBeNull();
      expect(r.text).toBe('Xin chào.');
    }
  });

  it('lời gọi công cụ: nhận mã mới của SISCOM, không mang mã của nhà cung cấp ra ngoài', async () => {
    const api = await fakeApi([ok({ content: [{ type: 'text', text: 'Để tôi tra.' }, { type: 'tool_use', id: 'toolu_ma_cua_nha_cung_cap', name: 'customer_lookup', input: { q: 'A' } }], stop_reason: 'tool_use' })]);
    const r = await generateChecked(provider(api), req([user('Tra khách A')], { tools: [LOOKUP] }), { timeoutMs: 5000 });
    expect(r.finishReason).toBe('tool_calls');
    expect(r.toolCalls).toHaveLength(1);
    expect(isSiscomToolCallId(r.toolCalls[0].id)).toBe(true);
    expect(r.toolCalls[0]).toMatchObject({ name: 'customer_lookup', input: { q: 'A' } });
    expect(JSON.stringify(r)).not.toContain('toolu_');
  });

  it.each([
    ['end_turn', 'stop'],
    ['stop_sequence', 'stop'],
    ['max_tokens', 'max_tokens'],
    ['model_context_window_exceeded', 'max_tokens'],
    ['refusal', 'refused'],
  ])('stop_reason %s => %s', async (stop, finish) => {
    const api = await fakeApi([ok({ stop_reason: stop })]);
    expect((await generateChecked(provider(api), req([user('x')]), { timeoutMs: 5000 })).finishReason).toBe(finish);
  });

  it('bị cắt vì hết token hoặc bị từ chối giữa chừng: bỏ lời gọi công cụ dở dang', async () => {
    const half = [{ type: 'tool_use', id: 'toolu_x', name: 'customer_lookup', input: {} }];
    for (const [stop, finish] of [['max_tokens', 'max_tokens'], ['refusal', 'refused']] as const) {
      const api = await fakeApi([ok({ content: half, stop_reason: stop })]);
      const r = await generateChecked(provider(api), req([user('x')], { tools: [LOOKUP] }), { timeoutMs: 5000 });
      expect(r.toolCalls).toEqual([]);
      expect(r.finishReason).toBe(finish);
    }
  });

  it('không có tiêu đề request-id hợp lệ thì providerRequestId là null', async () => {
    const api = await fakeApi([{ ...ok(), headers: { 'request-id': 'co dau cach va ky tu la !' } }]);
    expect((await provider(api).generate(req([user('x')]))).providerRequestId).toBeNull();
  });

  it.each([
    ['không phải JSON', { raw: '<html>lỗi</html>' }],
    ['không phải đối tượng', { raw: '[]' }],
    ['thiếu content', ok({ content: undefined })],
    ['stop_reason lạ', ok({ stop_reason: 'pause_turn' })],
    ['thiếu usage', ok({ usage: undefined })],
    ['usage âm', ok({ usage: { input_tokens: -1, output_tokens: 1 } })],
    ['tool_use thiếu tên', ok({ content: [{ type: 'tool_use', id: 'toolu_x', input: {} }], stop_reason: 'tool_use' })],
    ['tool_use có input không phải đối tượng', ok({ content: [{ type: 'tool_use', id: 'toolu_x', name: 'customer_lookup', input: [1] }], stop_reason: 'tool_use' })],
    ['stop_reason tool_use nhưng không có lời gọi nào', ok({ stop_reason: 'tool_use' })],
    ['end_turn nhưng có lời gọi công cụ', ok({ content: [{ type: 'tool_use', id: 'toolu_x', name: 'customer_lookup', input: {} }] })],
  ] as [string, Reply][])('câu trả lời hỏng (%s) => BAD_RESPONSE, không thử lại', async (_name, reply) => {
    const api = await fakeApi([reply]);
    await expect(provider(api).generate(req([user('x')], { tools: [LOOKUP] }))).rejects.toMatchObject({ kind: 'BAD_RESPONSE', providerKey: 'anthropic' });
    expect(api.requests).toHaveLength(1);
  });

  it('công cụ không có trong yêu cầu bị generateChecked chặn', async () => {
    const api = await fakeApi([ok({ content: [{ type: 'tool_use', id: 'toolu_x', name: 'not_offered', input: {} }], stop_reason: 'tool_use' })]);
    await expect(generateChecked(provider(api), req([user('x')], { tools: [LOOKUP] }), { timeoutMs: 5000 })).rejects.toMatchObject({ kind: 'BAD_RESPONSE' });
  });

  it('thân câu trả lời vượt trần kích thước => BAD_RESPONSE', async () => {
    const api = await fakeApi([ok({ content: [{ type: 'text', text: 'x'.repeat(5000) }] })]);
    await expect(provider(api, { maxResponseBytes: 1000 }).generate(req([user('x')]))).rejects.toMatchObject({ kind: 'BAD_RESPONSE' });
  });
});

describe('AnthropicAiProvider — lỗi, thử lại, thời gian chờ', () => {
  it.each([
    [401, 'AUTH', 1],
    [403, 'AUTH', 1],
    [400, 'BAD_RESPONSE', 1],
    [404, 'BAD_RESPONSE', 1],
    [413, 'BAD_RESPONSE', 1],
    [429, 'RATE_LIMITED', 3],
    [500, 'UNAVAILABLE', 3],
    [503, 'UNAVAILABLE', 3],
    [529, 'UNAVAILABLE', 3],
  ])('HTTP %i => %s sau %i lần gọi', async (status, kind, calls) => {
    const api = await fakeApi([{ status, body: { type: 'error', error: { type: 'x', message: 'thông điệp của nhà cung cấp' } } }]);
    const e = await provider(api).generate(req([user('x')])).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(AiProviderError);
    expect(e).toMatchObject({ kind, providerKey: 'anthropic' });
    expect(api.requests).toHaveLength(calls);
  });

  it('lỗi tạm thời rồi thành công: thử lại và trả kết quả', async () => {
    const api = await fakeApi([{ status: 529, body: {} }, { status: 429, body: {} }, ok()]);
    // PR284-R2-COST-02: adapter báo đã gửi 3 lần, để bộ chạy biết hai lần đầu có thể đã bị tính tiền mà không có số token.
    expect(await generateChecked(provider(api), req([user('x')]), { timeoutMs: 5000 })).toMatchObject({ text: 'Xin chào.', attempts: 3 });
    expect(api.requests).toHaveLength(3);
  });

  it('tắt thử lại được bằng danh sách rỗng', async () => {
    const api = await fakeApi([{ status: 500, body: {} }]);
    await expect(provider(api, { retryDelaysMs: [] }).generate(req([user('x')]))).rejects.toMatchObject({ kind: 'UNAVAILABLE' });
    expect(api.requests).toHaveLength(1);
  });

  it('không kết nối được => UNAVAILABLE', async () => {
    const api = await fakeApi([ok()]);
    await api.close();
    await expect(provider(api).generate(req([user('x')]))).rejects.toMatchObject({ kind: 'UNAVAILABLE' });
  });

  it('máy chủ chậm hơn hạn thời gian => TIMEOUT, dừng ngay và không thử lại', async () => {
    const api = await fakeApi([{ ...ok(), delayMs: 5000 }]);
    const started = Date.now();
    const e = await generateChecked(provider(api), req([user('x')]), { timeoutMs: 60 }).catch((x: unknown) => x);
    expect(e).toMatchObject({ kind: 'TIMEOUT' });
    expect(Date.now() - started).toBeLessThan(2000);
    await new Promise((r) => setTimeout(r, 30));
    expect(api.requests).toHaveLength(1);
  });

  it('tín hiệu huỷ trong lúc chờ thử lại => TIMEOUT', async () => {
    const api = await fakeApi([{ status: 500, body: {} }]);
    const controller = new AbortController();
    const p = provider(api, { retryDelaysMs: [5000] }).generate(req([user('x')]), { signal: controller.signal });
    setTimeout(() => controller.abort(), 50);
    await expect(p).rejects.toMatchObject({ kind: 'TIMEOUT' });
    expect(api.requests).toHaveLength(1);
  });

  it('không đi theo chuyển hướng: khoá không bao giờ tới máy chủ thứ hai', async () => {
    const other = await fakeApi([ok()]);
    const api = await fakeApi([{ status: 307, headers: { location: `${other.url}/v1/messages` }, body: {} }]);
    await expect(provider(api).generate(req([user('x')]))).rejects.toBeInstanceOf(AiProviderError);
    expect(other.requests).toHaveLength(0);
  });
});

describe('AnthropicAiProvider — khoá và thông điệp của nhà cung cấp không lọt ra ngoài', () => {
  const leaky = { type: 'error', error: { type: 'authentication_error', message: `invalid x-api-key: ${KEY} — nội dung bí mật của nhà cung cấp` } };

  it.each([401, 400, 500])('HTTP %i có chứa chính chuỗi khoá trong thân lỗi', async (status) => {
    const spies = (['log', 'error', 'warn', 'info', 'debug'] as const).map((m) => jest.spyOn(console, m).mockImplementation(() => undefined));
    const api = await fakeApi([{ status, body: leaky }]);
    const direct = await provider(api).generate(req([user('x')])).catch((x: unknown) => x) as AiProviderError;
    const checked = await generateChecked(provider(api), req([user('x')]), { timeoutMs: 5000 }).catch((x: unknown) => x) as AiProviderError;
    for (const e of [direct, checked]) {
      const dump = [JSON.stringify(e), e.message, e.stack ?? '', String(e), JSON.stringify(Object.getOwnPropertyNames(e).map((k) => (e as unknown as Record<string, unknown>)[k]))].join('\n');
      expect(dump).not.toContain(KEY);
      expect(dump).not.toContain('nội dung bí mật');
      expect((e as { cause?: unknown }).cause).toBeUndefined();
    }
    for (const s of spies) { expect(s).not.toHaveBeenCalled(); s.mockRestore(); }
  });

  it('adapter không để lộ khoá qua JSON.stringify hay danh sách thuộc tính', async () => {
    const api = await fakeApi([ok()]);
    const p = provider(api);
    expect(JSON.stringify(p)).not.toContain(KEY);
    expect(JSON.stringify(Object.entries(p))).not.toContain(KEY);
  });
});

describe('AnthropicAiProvider — địa chỉ gửi khoá', () => {
  it('mặc định là địa chỉ chính thức, viết cứng', () => {
    expect(new AnthropicAiProvider({ apiKey: KEY }).endpoint).toBe('https://api.anthropic.com/v1/messages');
    // PR284-R1-COST-01: adapter khai số lần gửi tối đa cho một lời gọi (lần đầu + 2 lần gửi lại), không phụ thuộc cấu hình độ trễ.
    expect(new AnthropicAiProvider({ apiKey: KEY }).maxAttemptsPerCall).toBe(3);
    expect(new AnthropicAiProvider({ apiKey: KEY, retryDelaysMs: [] }).maxAttemptsPerCall).toBe(3);
  });

  it.each(['https://example.test', 'http://api.anthropic.com', 'https://api.anthropic.com.example.test', 'http://10.0.0.5:8080', 'http://127.0.0.1.example.test', 'ftp://127.0.0.1', 'khong-phai-url'])(
    'địa chỉ khác (%s) bị từ chối khi dựng adapter',
    (baseUrl) => {
      expect(() => new AnthropicAiProvider({ apiKey: KEY, baseUrl })).toThrow(AiProviderError);
    },
  );

  it('địa chỉ thử nghiệm chỉ được là http trên chính máy này', () => {
    expect(new AnthropicAiProvider({ apiKey: KEY, baseUrl: 'http://127.0.0.1:4010' }).endpoint).toBe('http://127.0.0.1:4010/v1/messages');
    expect(new AnthropicAiProvider({ apiKey: KEY, baseUrl: 'http://localhost:4010' }).endpoint).toBe('http://localhost:4010/v1/messages');
  });

  it.each(['', 'ngan', `${KEY}\nx-evil: 1`, `${KEY} co dau cach`, 'k'.repeat(400)])('khoá sai dạng bị từ chối khi dựng adapter, lỗi không chứa khoá', (apiKey) => {
    const e = (() => { try { return new AnthropicAiProvider({ apiKey }); } catch (x) { return x; } })();
    expect(e).toBeInstanceOf(AiProviderError);
    expect(e).toMatchObject({ kind: 'AUTH' });
    if (apiKey.length > 8) expect(JSON.stringify(e) + String((e as Error).stack)).not.toContain(apiKey);
  });
});

describe('buildProviderRegistry — adapter Anthropic', () => {
  const base = { NODE_ENV: 'development', AI_FAKE_PROVIDER_ENABLED: false, AI_ANTHROPIC_ENABLED: false };

  it('mặc định tắt, kể cả khi có khoá', () => {
    expect(buildProviderRegistry(base).keys()).toEqual([]);
    expect(buildProviderRegistry({ ...base, ANTHROPIC_API_KEY: KEY }).keys()).toEqual([]);
  });

  it('bật và có khoá thì đăng ký; bật mà thiếu khoá thì không', () => {
    expect(buildProviderRegistry({ ...base, AI_ANTHROPIC_ENABLED: true, ANTHROPIC_API_KEY: KEY }).keys()).toEqual(['anthropic']);
    expect(buildProviderRegistry({ ...base, AI_ANTHROPIC_ENABLED: true }).keys()).toEqual([]);
  });

  it('production không bao giờ có adapter Anthropic ở R1-4, kể cả khi cờ bật và có khoá', () => {
    expect(buildProviderRegistry({ ...base, NODE_ENV: 'production', AI_ANTHROPIC_ENABLED: true, ANTHROPIC_API_KEY: KEY }).keys()).toEqual([]);
  });

  it('chạy cùng adapter giả', () => {
    expect(buildProviderRegistry({ NODE_ENV: 'test', AI_FAKE_PROVIDER_ENABLED: true, AI_ANTHROPIC_ENABLED: true, ANTHROPIC_API_KEY: KEY }).keys().sort()).toEqual(['anthropic', 'fake']);
  });

  it('sổ đăng ký trả adapter dùng địa chỉ chính thức', () => {
    const p = buildProviderRegistry({ ...base, AI_ANTHROPIC_ENABLED: true, ANTHROPIC_API_KEY: KEY }).get('anthropic') as AnthropicAiProvider;
    expect(p.endpoint).toBe('https://api.anthropic.com/v1/messages');
  });
});

describe('ảnh đính kèm (Owner chốt 22/12/2026)', () => {
  const IMG = { mediaType: 'image/jpeg' as const, data: Buffer.from('ảnh giả').toString('base64') };
  it('khai đọc được ảnh; ảnh đi trước chữ trong đúng tin của người dùng, theo khuôn base64 của Messages API', async () => {
    const api = await fakeApi([ok()]);
    const p = provider(api);
    expect(p.supportsImages).toBe(true);
    await generateChecked(p, req([user('Đọc ảnh này')], { images: [IMG] }), { timeoutMs: 5_000 });
    const sent = JSON.parse(api.requests[0].body) as { messages: unknown[] };
    expect(sent.messages).toEqual([
      { role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: IMG.data } }, { type: 'text', text: 'Đọc ảnh này' }] },
    ]);
    expect(Object.keys(sent)).not.toContain('images');
  });
  it('không có ảnh: thân yêu cầu y như trước', async () => {
    const api = await fakeApi([ok()]);
    await generateChecked(provider(api), req([user('Xin chào')]), { timeoutMs: 5_000 });
    expect((JSON.parse(api.requests[0].body) as { messages: unknown[] }).messages).toEqual([{ role: 'user', content: [{ type: 'text', text: 'Xin chào' }] }]);
  });
});
