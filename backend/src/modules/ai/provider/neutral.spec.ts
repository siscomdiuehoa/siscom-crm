import {
  NEUTRAL_CONTENT_VERSION,
  NeutralMessage,
  NeutralRequest,
  NeutralResponse,
  isSiscomToolCallId,
  newToolCallId,
  validateNeutralMessages,
  validateNeutralRequest,
  validateNeutralResponse,
} from './neutral';

const TOOL = { name: 'customer_lookup', description: 'Tra khách hàng', inputSchema: { type: 'object' } };
const user = (text: string): NeutralMessage => ({ role: 'user', parts: [{ type: 'text', text }] });
const baseReq = (o: Partial<NeutralRequest> = {}): NeutralRequest => ({
  model: 'fake-model-1',
  system: 'Bạn là trợ lý thử nghiệm.',
  messages: [user('Xin chào')],
  tools: [TOOL],
  maxOutputTokens: 256,
  requestId: 'req-1',
  ...o,
});

describe('định dạng trung lập — mã lời gọi công cụ', () => {
  it('mã do SISCOM sinh, đúng mẫu và không trùng', () => {
    const a = newToolCallId();
    const b = newToolCallId();
    expect(isSiscomToolCallId(a)).toBe(true);
    expect(a).not.toBe(b);
  });

  it('không nhận mã theo kiểu của nhà cung cấp', () => {
    expect(isSiscomToolCallId('call_abc123')).toBe(false);
    expect(isSiscomToolCallId('toolu_01ABC')).toBe(false);
    expect(isSiscomToolCallId('')).toBe(false);
  });

  it('phiên bản định dạng là số nguyên dương', () => {
    expect(Number.isInteger(NEUTRAL_CONTENT_VERSION)).toBe(true);
    expect(NEUTRAL_CONTENT_VERSION).toBeGreaterThanOrEqual(1);
  });
});

describe('validateNeutralMessages', () => {
  const id = newToolCallId();
  const history: NeutralMessage[] = [
    user('Tra khách A'),
    { role: 'assistant', parts: [{ type: 'text', text: 'Để tôi tra.' }, { type: 'tool_call', id, name: 'customer_lookup', input: { q: 'A' } }] },
    { role: 'tool', parts: [{ type: 'tool_result', toolCallId: id, output: '{"found":1}' }] },
    { role: 'assistant', parts: [{ type: 'text', text: 'Có 1 khách.' }] },
    user('Cảm ơn'),
  ];

  it('nhận lịch sử hợp lệ có lời gọi và kết quả công cụ', () => {
    expect(validateNeutralMessages(history)).toEqual([]);
  });

  it('từ chối danh sách rỗng và tin nhắn không có phần nào', () => {
    expect(validateNeutralMessages([])).not.toEqual([]);
    expect(validateNeutralMessages([{ role: 'user', parts: [] }])).not.toEqual([]);
  });

  it('từ chối trường lạ — không cho trạng thái của nhà cung cấp lọt vào trí nhớ', () => {
    const withThread = [{ ...user('x'), thread_id: 'th_1' }] as unknown as NeutralMessage[];
    expect(validateNeutralMessages(withThread).join(' ')).toContain('thread_id');
    const withPartExtra = [{ role: 'user', parts: [{ type: 'text', text: 'x', cache_control: {} }] }] as unknown as NeutralMessage[];
    expect(validateNeutralMessages(withPartExtra).join(' ')).toContain('cache_control');
  });

  it('từ chối vai và loại phần không khớp nhau', () => {
    const bad1 = [{ role: 'user', parts: [{ type: 'tool_call', id, name: 'customer_lookup', input: {} }] }] as NeutralMessage[];
    const bad2 = [user('x'), { role: 'tool', parts: [{ type: 'text', text: 'x' }] }] as NeutralMessage[];
    const bad3 = [{ role: 'system', parts: [{ type: 'text', text: 'x' }] }] as unknown as NeutralMessage[];
    expect(validateNeutralMessages(bad1)).not.toEqual([]);
    expect(validateNeutralMessages(bad2)).not.toEqual([]);
    expect(validateNeutralMessages(bad3)).not.toEqual([]);
  });

  it('từ chối mã lời gọi không phải của SISCOM, mã trùng, kết quả không có lời gọi tương ứng', () => {
    const foreign = [user('x'), { role: 'assistant', parts: [{ type: 'tool_call', id: 'call_abc', name: 'customer_lookup', input: {} }] }] as NeutralMessage[];
    const dup = [
      user('x'),
      { role: 'assistant', parts: [{ type: 'tool_call', id, name: 'customer_lookup', input: {} }, { type: 'tool_call', id, name: 'customer_lookup', input: {} }] },
    ] as NeutralMessage[];
    const orphan = [user('x'), { role: 'tool', parts: [{ type: 'tool_result', toolCallId: newToolCallId(), output: 'x' }] }] as NeutralMessage[];
    const twice = [
      ...history.slice(0, 3),
      { role: 'tool', parts: [{ type: 'tool_result', toolCallId: id, output: 'lần hai' }] },
    ] as NeutralMessage[];
    for (const m of [foreign, dup, orphan, twice]) expect(validateNeutralMessages(m)).not.toEqual([]);
  });

  it('thông báo lỗi không lặp lại nội dung tin nhắn', () => {
    const marker = 'NOI-DUNG-TIN-NHAN-THU';
    const bad = [{ role: 'user', parts: [{ type: 'text', text: marker, extra: 1 }] }] as unknown as NeutralMessage[];
    expect(validateNeutralMessages(bad).join(' ')).not.toContain(marker);
  });
});

describe('validateNeutralRequest', () => {
  it('nhận yêu cầu hợp lệ', () => {
    expect(validateNeutralRequest(baseReq())).toEqual([]);
    expect(validateNeutralRequest(baseReq({ temperature: 0.2, tools: [] }))).toEqual([]);
  });

  it('từ chối thiếu model, thiếu requestId, giới hạn token sai, nhiệt độ ngoài khoảng', () => {
    expect(validateNeutralRequest(baseReq({ model: ' ' }))).not.toEqual([]);
    expect(validateNeutralRequest(baseReq({ requestId: '' }))).not.toEqual([]);
    expect(validateNeutralRequest(baseReq({ maxOutputTokens: 0 }))).not.toEqual([]);
    expect(validateNeutralRequest(baseReq({ maxOutputTokens: 1.5 }))).not.toEqual([]);
    expect(validateNeutralRequest(baseReq({ temperature: 3 }))).not.toEqual([]);
  });

  it('từ chối công cụ trùng tên, tên sai mẫu, và trường lạ ở cấp yêu cầu', () => {
    expect(validateNeutralRequest(baseReq({ tools: [TOOL, TOOL] }))).not.toEqual([]);
    expect(validateNeutralRequest(baseReq({ tools: [{ ...TOOL, name: 'Tra Khách' }] }))).not.toEqual([]);
    const extra = { ...baseReq(), previous_response_id: 'resp_1' } as unknown as NeutralRequest;
    expect(validateNeutralRequest(extra).join(' ')).toContain('previous_response_id');
  });

  it('tin nhắn cuối phải là của người dùng hoặc kết quả công cụ', () => {
    const endsWithAssistant = baseReq({ messages: [user('x'), { role: 'assistant', parts: [{ type: 'text', text: 'y' }] }] });
    expect(validateNeutralRequest(endsWithAssistant)).not.toEqual([]);
  });

  it('lời gọi công cụ trong lịch sử được phép dùng tên không còn trong danh sách hiện tại', () => {
    const id = newToolCallId();
    const req = baseReq({
      tools: [],
      messages: [
        user('x'),
        { role: 'assistant', parts: [{ type: 'tool_call', id, name: 'old_tool', input: {} }] },
        { role: 'tool', parts: [{ type: 'tool_result', toolCallId: id, output: 'ok' }] },
      ],
    });
    expect(validateNeutralRequest(req)).toEqual([]);
  });
});

describe('validateNeutralResponse', () => {
  const res = (o: Partial<NeutralResponse> = {}): NeutralResponse => ({
    text: 'Chào bạn',
    toolCalls: [],
    finishReason: 'stop',
    usage: { inputTokens: 10, outputTokens: 3 },
    providerRequestId: 'x-1',
    ...o,
  });

  it('nhận câu trả lời văn bản và câu trả lời gọi công cụ', () => {
    expect(validateNeutralResponse(res(), baseReq())).toEqual([]);
    const call = res({ text: '', finishReason: 'tool_calls', toolCalls: [{ id: newToolCallId(), name: 'customer_lookup', input: { q: 'A' } }] });
    expect(validateNeutralResponse(call, baseReq())).toEqual([]);
  });

  it('từ chối gọi công cụ không có trong yêu cầu', () => {
    const call = res({ finishReason: 'tool_calls', toolCalls: [{ id: newToolCallId(), name: 'delete_everything', input: {} }] });
    expect(validateNeutralResponse(call, baseReq())).not.toEqual([]);
  });

  it('từ chối mã lời gọi do nhà cung cấp đặt — adapter phải đổi sang mã của SISCOM', () => {
    const call = res({ finishReason: 'tool_calls', toolCalls: [{ id: 'call_xyz', name: 'customer_lookup', input: {} }] });
    expect(validateNeutralResponse(call, baseReq())).not.toEqual([]);
  });

  it('lý do kết thúc phải khớp với việc có hay không có lời gọi công cụ', () => {
    expect(validateNeutralResponse(res({ finishReason: 'tool_calls' }), baseReq())).not.toEqual([]);
    const call = res({ finishReason: 'stop', toolCalls: [{ id: newToolCallId(), name: 'customer_lookup', input: {} }] });
    expect(validateNeutralResponse(call, baseReq())).not.toEqual([]);
  });

  it('từ chối số token âm hoặc không nguyên, và trường lạ', () => {
    expect(validateNeutralResponse(res({ usage: { inputTokens: -1, outputTokens: 0 } }), baseReq())).not.toEqual([]);
    expect(validateNeutralResponse(res({ usage: { inputTokens: 1.2, outputTokens: 0 } }), baseReq())).not.toEqual([]);
    const extra = { ...res(), raw: { anything: 1 } } as unknown as NeutralResponse;
    expect(validateNeutralResponse(extra, baseReq()).join(' ')).toContain('raw');
  });
});
