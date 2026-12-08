import { AiProviderError, generateChecked } from '../ai-provider';
import { NeutralMessage, NeutralRequest, isSiscomToolCallId, newToolCallId } from '../neutral';
import { FakeAiProvider, decodeFakeWire } from './fake.adapter';
import { buildProviderRegistry } from './index';

const TOOL = { name: 'customer_lookup', description: 'Tra khách hàng', inputSchema: { type: 'object' } };
const user = (text: string): NeutralMessage => ({ role: 'user', parts: [{ type: 'text', text }] });
const req = (messages: NeutralMessage[], o: Partial<NeutralRequest> = {}): NeutralRequest => ({
  model: 'fake-model-1', system: 'Hệ thống thử.', messages, tools: [TOOL], maxOutputTokens: 200, requestId: 'r-1', ...o,
});

describe('FakeAiProvider — trả lời theo kịch bản', () => {
  it('không có kịch bản: lặp lại câu hỏi cuối, có số token và mã yêu cầu', async () => {
    const p = new FakeAiProvider();
    const res = await generateChecked(p, req([user('Xin chào')]), { timeoutMs: 1000 });
    expect(res.text).toBe('[fake] Xin chào');
    expect(res.finishReason).toBe('stop');
    expect(res.usage.inputTokens).toBeGreaterThan(0);
    expect(res.usage.outputTokens).toBeGreaterThan(0);
    expect(res.providerRequestId).toBe('fake-1');
  });

  it('kết quả xác định: cùng đầu vào cho cùng số token', async () => {
    const a = await new FakeAiProvider().generate(req([user('abc')]));
    const b = await new FakeAiProvider().generate(req([user('abc')]));
    expect(a.usage).toEqual(b.usage);
  });

  it('chạy lần lượt các bước của kịch bản; lời gọi công cụ mang mã của SISCOM', async () => {
    const p = new FakeAiProvider({ script: [{ toolCalls: [{ name: 'customer_lookup', input: { q: 'A' } }] }, { text: 'Có 1 khách.' }] });
    const first = await generateChecked(p, req([user('Tra khách A')]), { timeoutMs: 1000 });
    expect(first.finishReason).toBe('tool_calls');
    expect(first.toolCalls).toHaveLength(1);
    expect(isSiscomToolCallId(first.toolCalls[0].id)).toBe(true);

    const history: NeutralMessage[] = [
      user('Tra khách A'),
      { role: 'assistant', parts: [{ type: 'tool_call', ...first.toolCalls[0] }] },
      { role: 'tool', parts: [{ type: 'tool_result', toolCallId: first.toolCalls[0].id, output: '{"found":1}' }] },
    ];
    const second = await generateChecked(p, req(history), { timeoutMs: 1000 });
    expect(second.text).toBe('Có 1 khách.');
    expect(second.providerRequestId).toBe('fake-2');
  });

  it('ghi lại yêu cầu đã nhận dưới dạng bản sao — sửa bản ghi không ảnh hưởng yêu cầu gốc', async () => {
    const p = new FakeAiProvider();
    const r = req([user('gốc')]);
    await p.generate(r);
    (p.requests[0].messages[0].parts[0] as { text: string }).text = 'đã sửa';
    expect((r.messages[0].parts[0] as { text: string }).text).toBe('gốc');
  });

  it('bước lỗi theo kịch bản => đúng loại lỗi', async () => {
    const p = new FakeAiProvider({ script: [{ fail: 'RATE_LIMITED' }] });
    await expect(generateChecked(p, req([user('x')]), { timeoutMs: 1000 })).rejects.toMatchObject({ kind: 'RATE_LIMITED', providerKey: 'fake' });
  });

  it('bước chậm hơn thời gian chờ => TIMEOUT và dừng khi bị huỷ', async () => {
    const p = new FakeAiProvider({ script: [{ text: 'muộn', delayMs: 5000 }] });
    const started = Date.now();
    const e = await generateChecked(p, req([user('x')]), { timeoutMs: 30 }).catch((x) => x);
    expect(e).toBeInstanceOf(AiProviderError);
    expect(e.kind).toBe('TIMEOUT');
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('kịch bản gọi công cụ không có trong yêu cầu bị generateChecked chặn', async () => {
    const p = new FakeAiProvider({ script: [{ toolCalls: [{ name: 'not_offered', input: {} }] }] });
    await expect(generateChecked(p, req([user('x')]), { timeoutMs: 1000 })).rejects.toMatchObject({ kind: 'BAD_RESPONSE' });
  });
});

describe('FakeAiProvider — hai định dạng dây khác nhau, cùng một lịch sử trung lập', () => {
  const id = newToolCallId();
  const history: NeutralMessage[] = [
    user('Tra khách A'),
    { role: 'assistant', parts: [{ type: 'text', text: 'Để tôi tra.' }, { type: 'tool_call', id, name: 'customer_lookup', input: { q: 'A' } }] },
    { role: 'tool', parts: [{ type: 'tool_result', toolCallId: id, output: '{"found":1}', isError: false }] },
    user('Còn khách B?'),
  ];

  it('hai định dạng dây có hình dạng khác hẳn nhau', async () => {
    const a = new FakeAiProvider({ key: 'fake', wire: 'alpha' });
    const b = new FakeAiProvider({ key: 'fake-b', wire: 'beta' });
    await a.generate(req(history));
    await b.generate(req(history));
    expect(JSON.stringify(a.wirePayloads[0])).not.toBe(JSON.stringify(b.wirePayloads[0]));
    expect(Array.isArray(b.wirePayloads[0])).toBe(true);
    expect(Array.isArray(a.wirePayloads[0])).toBe(false);
  });

  it.each(['alpha', 'beta'] as const)('định dạng %s mang đủ lịch sử: giải mã lại ra đúng yêu cầu trung lập', async (wire) => {
    const p = new FakeAiProvider({ key: `fake-${wire}`, wire });
    const r = req(history);
    await p.generate(r);
    expect(decodeFakeWire(wire, p.wirePayloads[0])).toEqual({ system: r.system, messages: r.messages, tools: r.tools });
  });

  it('đổi adapter giữa chừng: adapter thứ hai nhận nguyên lịch sử do adapter thứ nhất tạo ra', async () => {
    const a = new FakeAiProvider({ key: 'fake', wire: 'alpha', script: [{ toolCalls: [{ name: 'customer_lookup', input: { q: 'A' } }] }] });
    const b = new FakeAiProvider({ key: 'fake-b', wire: 'beta', script: [{ text: 'Xong.' }] });
    const first = await generateChecked(a, req([user('Tra khách A')]), { timeoutMs: 1000 });
    const carried: NeutralMessage[] = [
      user('Tra khách A'),
      { role: 'assistant', parts: [{ type: 'tool_call', ...first.toolCalls[0] }] },
      { role: 'tool', parts: [{ type: 'tool_result', toolCallId: first.toolCalls[0].id, output: 'ok' }] },
    ];
    const snapshot = JSON.stringify(carried);
    const second = await generateChecked(b, req(carried), { timeoutMs: 1000 });
    expect(second.text).toBe('Xong.');
    expect(JSON.stringify(carried)).toBe(snapshot);
    expect(decodeFakeWire('beta', b.wirePayloads[0]).messages).toEqual(carried);
  });
});

describe('buildProviderRegistry', () => {
  it('mặc định không có adapter nào', () => {
    expect(buildProviderRegistry({ NODE_ENV: 'development', AI_FAKE_PROVIDER_ENABLED: false }).keys()).toEqual([]);
  });

  it('bật adapter giả ở môi trường phát triển và kiểm thử', () => {
    expect(buildProviderRegistry({ NODE_ENV: 'test', AI_FAKE_PROVIDER_ENABLED: true }).keys()).toEqual(['fake']);
    expect(buildProviderRegistry({ NODE_ENV: 'development', AI_FAKE_PROVIDER_ENABLED: true }).get('fake').key).toBe('fake');
  });

  it('production không bao giờ có adapter giả, kể cả khi cờ bật', () => {
    expect(buildProviderRegistry({ NODE_ENV: 'production', AI_FAKE_PROVIDER_ENABLED: true }).keys()).toEqual([]);
  });
});
