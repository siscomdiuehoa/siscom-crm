import {
  JsonObject,
  NEUTRAL_CONTENT_VERSION,
  NeutralIssue,
  NeutralMessage,
  NeutralRequest,
  NeutralResponse,
  isJsonValue,
  isSiscomToolCallId,
  newToolCallId,
  sanitizeIssues,
  validateNeutralMessages,
  validateNeutralRequest,
  validateNeutralResponse,
} from './neutral';

const TOOL = { name: 'customer_lookup', description: 'Tra khách hàng', inputSchema: { type: 'object' } };
const user = (text: string): NeutralMessage => ({ role: 'user', parts: [{ type: 'text', text }] });
const say = (text: string): NeutralMessage => ({ role: 'assistant', parts: [{ type: 'text', text }] });
const call = (...ids: string[]): NeutralMessage => ({ role: 'assistant', parts: ids.map((id) => ({ type: 'tool_call' as const, id, name: 'customer_lookup', input: {} })) });
const result = (...ids: string[]): NeutralMessage => ({ role: 'tool', parts: ids.map((id) => ({ type: 'tool_result' as const, toolCallId: id, output: 'ok' })) });
const baseReq = (o: Partial<NeutralRequest> = {}): NeutralRequest => ({
  model: 'fake-model-1',
  system: 'Bạn là trợ lý thử nghiệm.',
  messages: [user('Xin chào')],
  tools: [TOOL],
  maxOutputTokens: 256,
  requestId: 'req-1',
  ...o,
});
const codes = (issues: NeutralIssue[]): string[] => issues.map((i) => i.code);
const MARKER = 'NOI-DUNG-TIN-NHAN-THU';
// Đường dẫn lỗi chỉ gồm tên trường cố định của định dạng và chỉ số — không bao giờ chứa chuỗi do bên ngoài đưa vào.
const SAFE_PATH = /^[a-zA-Z]+(?:\[\d+\]|\.[a-zA-Z]+)*$/;
const expectSafe = (issues: NeutralIssue[]): void => {
  for (const i of issues) {
    expect(Object.keys(i).sort()).toEqual(['code', 'path']);
    expect(i.path).toMatch(SAFE_PATH);
    expect(i.code).toMatch(/^[A-Z_]+$/);
  }
  expect(JSON.stringify(issues)).not.toContain(MARKER);
};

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

describe('validateNeutralMessages — hình dạng', () => {
  const id = newToolCallId();
  const history: NeutralMessage[] = [
    user('Tra khách A'),
    { role: 'assistant', parts: [{ type: 'text', text: 'Để tôi tra.' }, { type: 'tool_call', id, name: 'customer_lookup', input: { q: 'A' } }] },
    { role: 'tool', parts: [{ type: 'tool_result', toolCallId: id, output: '{"found":1}' }] },
    say('Có 1 khách.'),
    user('Cảm ơn'),
  ];

  it('nhận lịch sử hợp lệ có lời gọi và kết quả công cụ', () => {
    expect(validateNeutralMessages(history)).toEqual([]);
  });

  it('từ chối danh sách rỗng và tin nhắn không có phần nào', () => {
    expect(codes(validateNeutralMessages([]))).toContain('EMPTY');
    expect(codes(validateNeutralMessages([{ role: 'user', parts: [] }]))).toContain('EMPTY');
  });

  it('từ chối trường lạ — không cho trạng thái của nhà cung cấp lọt vào trí nhớ', () => {
    const withThread = [{ ...user('x'), thread_id: 'th_1' }] as unknown as NeutralMessage[];
    expect(validateNeutralMessages(withThread)).toEqual([{ path: 'messages[0]', code: 'UNKNOWN_FIELD' }]);
    const withPartExtra = [{ role: 'user', parts: [{ type: 'text', text: 'x', cache_control: {} }] }] as unknown as NeutralMessage[];
    expect(validateNeutralMessages(withPartExtra)).toEqual([{ path: 'messages[0].parts[0]', code: 'UNKNOWN_FIELD' }]);
  });

  it('từ chối vai và loại phần không khớp nhau', () => {
    const bad1 = [{ role: 'user', parts: [{ type: 'tool_call', id, name: 'customer_lookup', input: {} }] }] as NeutralMessage[];
    const bad2 = [user('x'), { role: 'tool', parts: [{ type: 'text', text: 'x' }] }] as NeutralMessage[];
    const bad3 = [{ role: 'system', parts: [{ type: 'text', text: 'x' }] }] as unknown as NeutralMessage[];
    expect(codes(validateNeutralMessages(bad1))).toContain('PART_NOT_ALLOWED_FOR_ROLE');
    expect(codes(validateNeutralMessages(bad2))).toContain('PART_NOT_ALLOWED_FOR_ROLE');
    expect(codes(validateNeutralMessages(bad3))).toContain('BAD_ROLE');
  });

  it('từ chối mã lời gọi không phải của SISCOM và mã trùng', () => {
    const foreign = [user('x'), { role: 'assistant', parts: [{ type: 'tool_call', id: 'call_abc', name: 'customer_lookup', input: {} }] }] as NeutralMessage[];
    expect(codes(validateNeutralMessages(foreign))).toContain('BAD_TOOL_CALL_ID');
    expect(codes(validateNeutralMessages([user('x'), call(id, id), result(id)]))).toContain('DUPLICATE');
    // Mã đã dùng ở lượt trước không được dùng lại ở lượt sau.
    expect(codes(validateNeutralMessages([user('x'), call(id), result(id), call(id), result(id)]))).toContain('DUPLICATE');
  });
});

// PR280-R1-API-01: tên thuộc tính kế thừa từ prototype và dữ liệu sai kiểu không được làm hàm kiểm ném lỗi hay lọt qua.
describe('validateNeutralMessages — vai / loại phần lấy từ prototype hoặc sai kiểu (PR280-R1-API-01)', () => {
  const HOSTILE: unknown[] = ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf', null, undefined, 0, 1, true, {}, [], ['user'], { toString: () => 'user' }];

  it.each(HOSTILE.map((v) => [v]))('vai %p: trả lỗi BAD_ROLE, không ném', (role) => {
    const messages = [{ role, parts: [{ type: 'text', text: 'x' }] }];
    let issues: NeutralIssue[] = [];
    expect(() => { issues = validateNeutralMessages(messages); }).not.toThrow();
    expect(codes(issues)).toContain('BAD_ROLE');
    expectSafe(issues);
  });

  it.each(HOSTILE.map((v) => [v]))('loại phần %p: trả lỗi BAD_PART_TYPE, không ném', (type) => {
    const messages = [{ role: 'user', parts: [{ type, text: 'x' }] }];
    let issues: NeutralIssue[] = [];
    expect(() => { issues = validateNeutralMessages(messages); }).not.toThrow();
    expect(codes(issues)).toContain('BAD_PART_TYPE');
    expectSafe(issues);
  });

  it.each([[null], [undefined], [42], ['chuỗi'], [true], [{}], [() => undefined]])('messages = %p: trả lỗi, không ném', (messages) => {
    expect(() => validateNeutralMessages(messages)).not.toThrow();
    expect(validateNeutralMessages(messages)).not.toEqual([]);
  });

  it('phần tử null / số / chuỗi / mảng trong messages và parts: trả lỗi, không ném', () => {
    for (const junk of [null, 5, 'x', [], undefined]) {
      expect(() => validateNeutralMessages([junk])).not.toThrow();
      expect(codes(validateNeutralMessages([junk]))).toContain('NOT_OBJECT');
      expect(codes(validateNeutralMessages([{ role: 'user', parts: [junk] }]))).toContain('NOT_OBJECT');
    }
    expect(codes(validateNeutralMessages([{ role: 'user', parts: 'x' }]))).toContain('NOT_LIST');
  });

  it('đối tượng không có prototype và đối tượng có getter ném lỗi: không ném ra ngoài', () => {
    const bare = Object.assign(Object.create(null), { role: 'user', parts: [Object.assign(Object.create(null), { type: 'text', text: 'x' })] });
    expect(validateNeutralMessages([bare])).toEqual([]);
    const trap = { get role(): string { throw new Error(MARKER); }, parts: [] };
    let issues: NeutralIssue[] = [];
    expect(() => { issues = validateNeutralMessages([trap]); }).not.toThrow();
    expect(issues).not.toEqual([]);
    expectSafe(issues);
  });

  it('yêu cầu và câu trả lời sai kiểu ở mọi cấp: trả lỗi, không ném', () => {
    for (const junk of [null, undefined, 1, 'x', [], true]) {
      expect(() => validateNeutralRequest(junk)).not.toThrow();
      expect(validateNeutralRequest(junk)).not.toEqual([]);
      expect(() => validateNeutralResponse(junk, baseReq())).not.toThrow();
      expect(validateNeutralResponse(junk, baseReq())).not.toEqual([]);
      expect(() => validateNeutralRequest({ ...baseReq(), tools: [junk] })).not.toThrow();
      expect(() => validateNeutralResponse({ text: '', toolCalls: [junk], finishReason: 'tool_calls', usage: junk, providerRequestId: null, servedModel: null }, baseReq())).not.toThrow();
    }
    const res = { text: 'x', toolCalls: [], finishReason: 'constructor', usage: { inputTokens: 1, outputTokens: 1 }, providerRequestId: null, servedModel: null };
    expect(codes(validateNeutralResponse(res, baseReq()))).toContain('BAD_FINISH_REASON');
  });

  it('tên công cụ trùng tên thuộc tính của prototype không được coi là "đã đưa cho model"', () => {
    const res = { text: '', toolCalls: [{ id: newToolCallId(), name: 'constructor', input: {} }], finishReason: 'tool_calls', usage: { inputTokens: 1, outputTokens: 1 }, providerRequestId: null, servedModel: null };
    expect(codes(validateNeutralResponse(res, baseReq()))).toContain('TOOL_NOT_OFFERED');
  });
});

// PR280-R1-API-02: lời gọi công cụ đang chờ kết quả và thứ tự chuyển lượt.
describe('validateNeutralMessages — thứ tự lượt và lời gọi đang chờ (PR280-R1-API-02)', () => {
  const [a, b, c] = [newToolCallId(), newToolCallId(), newToolCallId()];

  it('nhiều lời gọi song song: kết quả trong một tin nhắn, theo thứ tự bất kỳ', () => {
    expect(validateNeutralMessages([user('x'), call(a, b, c), result(c, a, b), say('xong')])).toEqual([]);
  });

  it('nhiều lời gọi song song: kết quả rải trên nhiều tin nhắn công cụ liền nhau', () => {
    expect(validateNeutralMessages([user('x'), call(a, b, c), result(b), result(a), result(c), user('tiếp')])).toEqual([]);
  });

  it('tin nhắn đầu tiên phải là của người dùng', () => {
    expect(codes(validateNeutralMessages([say('chào')]))).toContain('BAD_TURN_ORDER');
    expect(codes(validateNeutralMessages([result(a)]))).toContain('BAD_TURN_ORDER');
  });

  it('thiếu kết quả: người dùng nói tiếp khi còn lời gọi chưa có kết quả', () => {
    const issues = validateNeutralMessages([user('x'), call(a, b), result(a), user('còn b thì sao')]);
    expect(issues).toEqual([{ path: 'messages[3]', code: 'TOOL_CALLS_PENDING' }]);
  });

  it('xen ngang: trợ lý nói tiếp khi còn lời gọi chưa có kết quả', () => {
    const issues = validateNeutralMessages([user('x'), call(a, b), result(a), say('chen vào'), result(b)]);
    expect(codes(issues)).toContain('TOOL_CALLS_PENDING');
  });

  it('kết quả muộn: tới sau khi lượt đã chuyển', () => {
    const issues = validateNeutralMessages([user('x'), call(a), result(a), user('câu mới'), result(a)]);
    expect(codes(issues)).toContain('BAD_TURN_ORDER');
  });

  it('kết quả cho lời gọi của lượt trước đó (không phải lượt đang chờ)', () => {
    const issues = validateNeutralMessages([user('x'), call(a), result(a), call(b), result(a)]);
    expect(codes(issues)).toContain('UNMATCHED_TOOL_RESULT');
  });

  it('kết quả không ứng với lời gọi nào; kết quả lặp lại hai lần', () => {
    expect(codes(validateNeutralMessages([user('x'), call(a), result(newToolCallId())]))).toContain('UNMATCHED_TOOL_RESULT');
    expect(codes(validateNeutralMessages([user('x'), call(a), result(a, a)]))).toContain('UNMATCHED_TOOL_RESULT');
    expect(codes(validateNeutralMessages([user('x'), result(a)]))).toContain('BAD_TURN_ORDER');
  });

  it('lịch sử kết thúc khi còn lời gọi đang chờ', () => {
    expect(validateNeutralMessages([user('x'), call(a, b), result(a)])).toEqual([{ path: 'messages', code: 'TOOL_CALLS_PENDING' }]);
    expect(codes(validateNeutralMessages([user('x'), call(a)]))).toContain('TOOL_CALLS_PENDING');
  });

  it('hai tin nhắn trợ lý liền nhau', () => {
    expect(codes(validateNeutralMessages([user('x'), say('một'), say('hai')]))).toContain('BAD_TURN_ORDER');
  });

  it('một tin nhắn công cụ trả vừa kết quả đúng vừa kết quả lạ: báo đúng phần lạ', () => {
    const stray = newToolCallId();
    expect(validateNeutralMessages([user('x'), call(a), result(a, stray)])).toEqual([{ path: 'messages[2].parts[1].toolCallId', code: 'UNMATCHED_TOOL_RESULT' }]);
  });

  it('yêu cầu gửi model: phải kết thúc bằng người dùng hoặc đủ kết quả công cụ', () => {
    expect(validateNeutralRequest(baseReq({ messages: [user('x'), call(a, b), result(a, b)] }))).toEqual([]);
    expect(codes(validateNeutralRequest(baseReq({ messages: [user('x'), call(a, b), result(a)] })))).toContain('TOOL_CALLS_PENDING');
    expect(codes(validateNeutralRequest(baseReq({ messages: [user('x'), say('y')] })))).toContain('BAD_TURN_ORDER');
  });
});

// PR280-R1-DB-01: input và inputSchema phải là JSON thuần — ghi vào jsonb rồi đọc ra phải y nguyên.
describe('hợp đồng JSON cho input và inputSchema (PR280-R1-DB-01)', () => {
  class Custom { x = 1; }
  const cyclic: Record<string, unknown> = { a: 1 };
  cyclic.self = cyclic;
  const sparse: unknown[] = [];
  sparse[2] = 1;
  const deep = (n: number): unknown => { let v: unknown = 1; for (let i = 0; i < n; i += 1) v = { v }; return v; };

  const NOT_JSON: [string, unknown][] = [
    ['undefined', { a: undefined }],
    ['hàm', { a: () => 1 }],
    ['symbol', { a: Symbol('s') }],
    ['bigint', { a: BigInt(1) }],
    ['NaN', { a: NaN }],
    ['Infinity', { a: Infinity }],
    ['số âm không', { a: -0 }],
    ['Date', { a: new Date(0) }],
    ['Map', { a: new Map() }],
    ['Set', { a: new Set() }],
    ['RegExp', { a: /x/ }],
    ['Buffer', { a: Buffer.from('x') }],
    ['thực thể của lớp', { a: new Custom() }],
    ['đối tượng có toJSON', { a: { toJSON: () => 'x' } }],
    ['vòng lặp tham chiếu', cyclic],
    ['mảng thưa', { a: sparse }],
    ['mảng chứa undefined', { a: [1, undefined] }],
    ['khoá symbol', { [Symbol('k')]: 1 }],
    ['lồng quá sâu', deep(200)],
  ];

  it('nhận JSON thuần, kể cả lồng nhau, null, mảng, chuỗi tiếng Việt', () => {
    const ok = { a: null, b: [1, 'hai', true, { c: [] }], d: { e: { f: 0.5 } }, 'tên': 'Khách hàng' };
    expect(isJsonValue(ok)).toBe(true);
    expect(JSON.parse(JSON.stringify(ok))).toEqual(ok);
    expect(isJsonValue(Object.assign(Object.create(null), { a: 1 }))).toBe(true);
  });

  it.each(NOT_JSON)('isJsonValue từ chối: %s', (_label, value) => {
    expect(() => isJsonValue(value)).not.toThrow();
    expect(isJsonValue(value)).toBe(false);
  });

  it.each(NOT_JSON)('input của lời gọi công cụ trong lịch sử: %s => NOT_JSON', (_label, value) => {
    const id = newToolCallId();
    const messages = [user('x'), { role: 'assistant', parts: [{ type: 'tool_call', id, name: 'customer_lookup', input: value }] }, result(id)];
    const issues = validateNeutralMessages(messages);
    expect(issues).toEqual([{ path: 'messages[1].parts[0].input', code: 'NOT_JSON' }]);
  });

  it.each(NOT_JSON)('inputSchema của công cụ: %s => NOT_JSON', (_label, value) => {
    const issues = validateNeutralRequest(baseReq({ tools: [{ ...TOOL, inputSchema: value as JsonObject }] }));
    expect(issues).toEqual([{ path: 'tools[0].inputSchema', code: 'NOT_JSON' }]);
  });

  it.each(NOT_JSON)('input trong câu trả lời của adapter: %s => NOT_JSON', (_label, value) => {
    const res = { text: '', toolCalls: [{ id: newToolCallId(), name: 'customer_lookup', input: value }], finishReason: 'tool_calls', usage: { inputTokens: 1, outputTokens: 1 }, providerRequestId: null, servedModel: null };
    expect(validateNeutralResponse(res, baseReq())).toEqual([{ path: 'toolCalls[0].input', code: 'NOT_JSON' }]);
  });

  it('input / inputSchema phải là đối tượng ở cấp ngoài cùng', () => {
    for (const v of [[], 'x', 1, null]) {
      expect(codes(validateNeutralRequest(baseReq({ tools: [{ ...TOOL, inputSchema: v as unknown as JsonObject }] })))).toContain('NOT_JSON');
    }
  });

  it('giá trị hợp lệ sống sót nguyên vẹn qua một vòng tuần tự hoá', () => {
    const id = newToolCallId();
    const input = { q: 'Khách A', limit: 5, filters: [{ field: 'tỉnh', in: ['HN', 'HCM'] }], strict: false, note: null };
    const messages: NeutralMessage[] = [user('x'), { role: 'assistant', parts: [{ type: 'tool_call', id, name: 'customer_lookup', input }] }, result(id)];
    expect(validateNeutralMessages(messages)).toEqual([]);
    expect(JSON.parse(JSON.stringify(messages))).toEqual(messages);
  });
});

describe('validateNeutralRequest', () => {
  it('nhận yêu cầu hợp lệ', () => {
    expect(validateNeutralRequest(baseReq())).toEqual([]);
    expect(validateNeutralRequest(baseReq({ temperature: 0.2, tools: [] }))).toEqual([]);
  });

  it('từ chối thiếu model, thiếu requestId, giới hạn token sai, nhiệt độ ngoài khoảng', () => {
    expect(validateNeutralRequest(baseReq({ model: ' ' }))).toEqual([{ path: 'model', code: 'REQUIRED' }]);
    expect(validateNeutralRequest(baseReq({ requestId: '' }))).toEqual([{ path: 'requestId', code: 'REQUIRED' }]);
    expect(validateNeutralRequest(baseReq({ maxOutputTokens: 0 }))).toEqual([{ path: 'maxOutputTokens', code: 'OUT_OF_RANGE' }]);
    expect(validateNeutralRequest(baseReq({ maxOutputTokens: 1.5 }))).toEqual([{ path: 'maxOutputTokens', code: 'OUT_OF_RANGE' }]);
    expect(validateNeutralRequest(baseReq({ temperature: 3 }))).toEqual([{ path: 'temperature', code: 'OUT_OF_RANGE' }]);
    expect(validateNeutralRequest(baseReq({ temperature: NaN }))).toEqual([{ path: 'temperature', code: 'OUT_OF_RANGE' }]);
  });

  it('từ chối công cụ trùng tên, tên sai mẫu, và trường lạ ở cấp yêu cầu', () => {
    expect(codes(validateNeutralRequest(baseReq({ tools: [TOOL, TOOL] })))).toContain('DUPLICATE');
    expect(codes(validateNeutralRequest(baseReq({ tools: [{ ...TOOL, name: 'Tra Khách' }] })))).toContain('BAD_TOOL_NAME');
    const extra = { ...baseReq(), previous_response_id: 'resp_1' } as unknown as NeutralRequest;
    expect(validateNeutralRequest(extra)).toEqual([{ path: 'request', code: 'UNKNOWN_FIELD' }]);
  });

  it('lời gọi công cụ trong lịch sử được phép dùng tên không còn trong danh sách hiện tại', () => {
    const id = newToolCallId();
    const req = baseReq({
      tools: [],
      messages: [user('x'), { role: 'assistant', parts: [{ type: 'tool_call', id, name: 'old_tool', input: {} }] }, result(id)],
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
    servedModel: null,
    ...o,
  });

  it('nhận câu trả lời văn bản và câu trả lời gọi công cụ', () => {
    expect(validateNeutralResponse(res(), baseReq())).toEqual([]);
    const withCall = res({ text: '', finishReason: 'tool_calls', toolCalls: [{ id: newToolCallId(), name: 'customer_lookup', input: { q: 'A' } }] });
    expect(validateNeutralResponse(withCall, baseReq())).toEqual([]);
  });

  it('từ chối gọi công cụ không có trong yêu cầu', () => {
    const withCall = res({ finishReason: 'tool_calls', toolCalls: [{ id: newToolCallId(), name: 'delete_everything', input: {} }] });
    expect(codes(validateNeutralResponse(withCall, baseReq()))).toContain('TOOL_NOT_OFFERED');
  });

  it('từ chối mã lời gọi do nhà cung cấp đặt — adapter phải đổi sang mã của SISCOM', () => {
    const withCall = res({ finishReason: 'tool_calls', toolCalls: [{ id: 'call_xyz', name: 'customer_lookup', input: {} }] });
    expect(codes(validateNeutralResponse(withCall, baseReq()))).toContain('BAD_TOOL_CALL_ID');
  });

  it('lý do kết thúc phải khớp với việc có hay không có lời gọi công cụ', () => {
    expect(codes(validateNeutralResponse(res({ finishReason: 'tool_calls' }), baseReq()))).toContain('FINISH_REASON_MISMATCH');
    const withCall = res({ finishReason: 'stop', toolCalls: [{ id: newToolCallId(), name: 'customer_lookup', input: {} }] });
    expect(codes(validateNeutralResponse(withCall, baseReq()))).toContain('FINISH_REASON_MISMATCH');
  });

  it('từ chối số token âm hoặc không nguyên, và trường lạ', () => {
    expect(codes(validateNeutralResponse(res({ usage: { inputTokens: -1, outputTokens: 0 } }), baseReq()))).toContain('OUT_OF_RANGE');
    expect(codes(validateNeutralResponse(res({ usage: { inputTokens: 1.2, outputTokens: 0 } }), baseReq()))).toContain('OUT_OF_RANGE');
    const extra = { ...res(), raw: { anything: 1 } } as unknown as NeutralResponse;
    expect(validateNeutralResponse(extra, baseReq())).toEqual([{ path: 'response', code: 'UNKNOWN_FIELD' }]);
  });
});

// PR280-R1-SEC-01: lỗi kiểm định dạng không mang chuỗi nào do dữ liệu đưa vào — kể cả TÊN trường lạ.
describe('lỗi kiểm định dạng không rò dữ liệu (PR280-R1-SEC-01)', () => {
  it('tên trường lạ chứa dữ liệu nhạy cảm không xuất hiện trong lỗi', () => {
    const cases: NeutralIssue[][] = [
      validateNeutralMessages([{ role: 'user', parts: [{ type: 'text', text: 'x' }], [MARKER]: 1 }]),
      validateNeutralMessages([{ role: 'user', parts: [{ type: 'text', text: MARKER, [MARKER]: 1 }] }]),
      validateNeutralRequest({ ...baseReq(), [MARKER]: 1 }),
      validateNeutralRequest({ ...baseReq(), tools: [{ ...TOOL, [MARKER]: 1 }] }),
      validateNeutralResponse({ text: MARKER, toolCalls: [], finishReason: 'stop', usage: { inputTokens: 1, outputTokens: 1, [MARKER]: 1 }, providerRequestId: null, servedModel: null, [MARKER]: 1 }, baseReq()),
    ];
    for (const issues of cases) {
      expect(codes(issues)).toContain('UNKNOWN_FIELD');
      expectSafe(issues);
    }
  });

  it('giá trị sai (vai, loại phần, tên công cụ, mã lời gọi, lý do kết thúc) không được lặp lại trong lỗi', () => {
    const cases: NeutralIssue[][] = [
      validateNeutralMessages([{ role: MARKER, parts: [{ type: 'text', text: 'x' }] }]),
      validateNeutralMessages([{ role: 'user', parts: [{ type: MARKER }] }]),
      validateNeutralMessages([user('x'), { role: 'assistant', parts: [{ type: 'tool_call', id: MARKER, name: MARKER, input: { [MARKER]: MARKER } }] }]),
      validateNeutralMessages([user('x'), { role: 'tool', parts: [{ type: 'tool_result', toolCallId: MARKER, output: MARKER }] }]),
      validateNeutralRequest(baseReq({ model: '', system: MARKER, tools: [{ name: MARKER, description: MARKER, inputSchema: { [MARKER]: undefined } }] as unknown as NeutralRequest['tools'] })),
      validateNeutralResponse({ text: MARKER, toolCalls: [{ id: MARKER, name: MARKER, input: {} }], finishReason: MARKER, usage: { inputTokens: 1, outputTokens: 1 }, providerRequestId: 5, servedModel: null }, baseReq()),
    ];
    for (const issues of cases) {
      expect(issues).not.toEqual([]);
      expectSafe(issues);
    }
  });

  it('sanitizeIssues chỉ giữ mục có mã thuộc danh sách và đường dẫn đúng mẫu', () => {
    const dirty: unknown[] = [
      { path: 'messages[0]', code: 'UNKNOWN_FIELD' },
      { path: MARKER, code: 'UNKNOWN_FIELD' },
      { path: 'messages[0]', code: MARKER },
      { path: 'messages[0]', code: 'UNKNOWN_FIELD', extra: MARKER },
      MARKER,
      null,
      { path: `messages[0].${MARKER}`, code: 'REQUIRED' },
    ];
    const clean = sanitizeIssues(dirty);
    expect(clean).toEqual([{ path: 'messages[0]', code: 'UNKNOWN_FIELD' }, { path: 'messages[0]', code: 'UNKNOWN_FIELD' }]);
    expectSafe(clean);
    expect(sanitizeIssues('x')).toEqual([]);
    expect(sanitizeIssues(Array.from({ length: 500 }, () => ({ path: 'messages', code: 'EMPTY' }))).length).toBeLessThanOrEqual(50);
  });
});
