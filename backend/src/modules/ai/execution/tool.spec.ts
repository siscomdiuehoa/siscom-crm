import { randomUUID } from 'node:crypto';
import type { Actor, Scope } from '../../../common/auth/actor';
import { newToolCallId } from '../provider/neutral';
import { DataClass, SourceRef } from './data-policy';
import { AgentTool, PermissionGate, TOOL_TEXT, ToolRegistry, ToolResult, offerTools, runToolCall, safeLogArgs, toolWireName } from './tool';

const actor: Actor = { employeeId: randomUUID(), departmentId: null };
const gateOf = (perms: Record<string, Scope>, classes: DataClass[]): PermissionGate => ({ scopeFor: (_a, code) => perms[code] ?? null, canSeeClass: (_a, c) => classes.includes(c) });
const customer = (): SourceRef => ({ type: 'customer', id: randomUUID() });

type Args = { q: string };
const tool = (over: Partial<AgentTool<Args>> = {}): AgentTool<Args> => ({
  code: 'crm.customer_search',
  description: 'Tìm khách hàng',
  inputSchema: { type: 'object', properties: { q: { type: 'string' } }, required: ['q'] },
  permissionCode: 'customer.read',
  dataClasses: ['CUSTOMER_DATA'],
  hasSideEffects: false,
  parseArgs: (input) => (typeof input.q === 'string' ? { q: input.q } : null),
  execute: async (): Promise<ToolResult> => ({ output: 'kết quả', dataClasses: ['CUSTOMER_DATA'], sourceRefs: [customer()], rowCount: 1 }),
  ...over,
});
const registryOf = (...tools: AgentTool<Args>[]): ToolRegistry => {
  const r = new ToolRegistry();
  for (const t of tools) r.register(t);
  return r;
};
const call = (name = 'crm_customer_search', input: Record<string, string | number> = { q: 'Khách Thử Nghiệm' }) => ({ id: newToolCallId(), name, input });
const FULL = gateOf({ 'customer.read': 'OWN' }, ['CUSTOMER_DATA']);
const run = (t: AgentTool<Args>, gate: PermissionGate = FULL, o: { timeoutMs?: number; maxOutputChars?: number; offerGate?: PermissionGate; input?: Record<string, string | number> } = {}) =>
  runToolCall({ offered: offerTools(registryOf(t), [t.code], actor, o.offerGate ?? FULL), call: call(toolWireName(t.code), o.input), actor, gate, timeoutMs: o.timeoutMs ?? 1_000, maxOutputChars: o.maxOutputChars ?? 1_000 });

describe('đăng ký công cụ', () => {
  it('từ chối mã sai dạng, mã trùng, tên gửi model trùng, mã quyền sai, lớp dữ liệu lạ, lược đồ không phải JSON', () => {
    const r = registryOf(tool());
    expect(() => r.register(tool())).toThrow('TOOL_DUPLICATE');
    // Ba mã khác nhau nhưng cho cùng một tên gửi model (crm_customer_search): không được cùng tồn tại.
    for (const code of ['crm_customer.search', 'crm.customer.search', 'crm_customer_search']) expect(() => r.register(tool({ code }))).toThrow('TOOL_DUPLICATE');
    expect(() => r.register(tool({ code: 'crm.contact_search' }))).not.toThrow();
    expect(() => r.register(tool({ code: 'Crm.Search' }))).toThrow('TOOL_BAD_CODE');
    expect(() => r.register(tool({ code: `a.${'b'.repeat(70)}` }))).toThrow('TOOL_BAD_CODE');
    expect(() => r.register(tool({ code: 'x.y', permissionCode: 'customer' }))).toThrow('TOOL_BAD_PERMISSION');
    expect(() => r.register(tool({ code: 'x.y', dataClasses: ['SECRET' as DataClass] }))).toThrow('TOOL_BAD_DATA_CLASS');
    // PR284-R1-SEC-03: công cụ phải khai ít nhất một lớp dữ liệu.
    expect(() => r.register(tool({ code: 'x.y', dataClasses: [] }))).toThrow('TOOL_BAD_DATA_CLASS');
    // PR284-R1-SEC-02: danh sách cho phép của nhật ký phải đúng dạng.
    expect(() => r.register(tool({ code: 'x.y', logArgSchema: { 'ten khach': 'boolean' } }))).toThrow('TOOL_BAD_LOG_SCHEMA');
    expect(() => r.register(tool({ code: 'x.y', logArgSchema: { q: 'string' as unknown as 'count' } }))).toThrow('TOOL_BAD_LOG_SCHEMA');
    expect(() => r.register(tool({ code: 'x.y', logArgSchema: { kind: ['có dấu cách'] } }))).toThrow('TOOL_BAD_LOG_SCHEMA');
    expect(() => r.register(tool({ code: 'x.y', logArgSchema: { argCount: 'count' } }))).toThrow('TOOL_BAD_LOG_SCHEMA');
    expect(() => r.register(tool({ code: 'x.y', inputSchema: { f: (() => 1) as unknown as string } }))).toThrow('TOOL_BAD_SCHEMA');
    expect(r.codes()).toEqual(['crm.customer_search', 'crm.contact_search']);
  });

  it('không nhận công cụ có tác dụng phụ (việc thay đổi dữ liệu đi qua Trung tâm duyệt)', () => {
    expect(() => new ToolRegistry().register(tool({ hasSideEffects: true as unknown as false }))).toThrow('TOOL_SIDE_EFFECTS_NOT_ALLOWED');
  });
});

describe('danh sách công cụ theo quyền (lần kiểm thứ nhất)', () => {
  const registry = registryOf(tool(), tool({ code: 'quote.search', permissionCode: 'quote.read', dataClasses: ['CUSTOMER_DATA', 'SELLING_PRICE'] }));
  const codes = ['crm.customer_search', 'quote.search', 'quote.search', 'khong.ton_tai'];

  it('không có quyền thì công cụ không tồn tại với model', () => {
    expect(offerTools(registry, codes, actor, gateOf({}, ['CUSTOMER_DATA', 'SELLING_PRICE']))).toEqual([]);
    expect(offerTools(registry, codes, actor, gateOf({ 'customer.read': 'ALL' }, ['CUSTOMER_DATA', 'SELLING_PRICE'])).map((t) => t.wireName)).toEqual(['crm_customer_search']);
  });

  it('có quyền nhưng không được xem một lớp dữ liệu công cụ có thể trả về thì cũng không đưa', () => {
    const offered = offerTools(registry, codes, actor, gateOf({ 'customer.read': 'ALL', 'quote.read': 'ALL' }, ['CUSTOMER_DATA']));
    expect(offered.map((t) => t.tool.code)).toEqual(['crm.customer_search']);
  });

  it('đủ quyền: đưa đúng tên, mô tả, lược đồ; bỏ mã trùng và mã không đăng ký', () => {
    const offered = offerTools(registry, codes, actor, gateOf({ 'customer.read': 'OWN', 'quote.read': 'OWN' }, ['CUSTOMER_DATA', 'SELLING_PRICE']));
    expect(offered.map((t) => t.neutral.name)).toEqual(['crm_customer_search', 'quote_search']);
    expect(offered[0].neutral).toEqual({ name: 'crm_customer_search', description: 'Tìm khách hàng', inputSchema: tool().inputSchema });
  });
});

describe('chạy một lời gọi công cụ (lần kiểm thứ hai)', () => {
  it('đủ quyền: trả kết quả, ghi nhật ký có phạm vi, lớp dữ liệu, nguồn, số dòng; tham số bị che', async () => {
    const ref = customer();
    let seen: { scope: Scope; employeeId: string } | null = null;
    const r = await run(tool({ execute: async (_a, ctx) => { seen = { scope: ctx.scope, employeeId: ctx.actor.employeeId }; return { output: 'Công ty Thử Nghiệm', dataClasses: ['CUSTOMER_DATA'], sourceRefs: [ref, ref], rowCount: 2 }; } }));
    expect(seen).toEqual({ scope: 'OWN', employeeId: actor.employeeId });
    expect(r.part).toMatchObject({ type: 'tool_result', output: 'Công ty Thử Nghiệm' });
    expect(r.part.isError).toBeUndefined();
    expect(r.log).toMatchObject({ toolCode: 'crm.customer_search', permissionCode: 'customer.read', scope: 'OWN', allowed: true, outcome: 'OK', dataClasses: ['CUSTOMER_DATA'], sourceRefs: [ref], isReusable: true, rowCount: 2 });
    expect(r.log.argsRedacted).toEqual({ argCount: 1 });
    expect(JSON.stringify(r.log)).not.toContain('Thử Nghiệm');
    expect(r.provenance).toEqual({ dataClasses: ['CUSTOMER_DATA'], sourceRefs: [ref], isReusable: true });
  });

  it('quyền bị thu hồi giữa lúc đưa công cụ và lúc chạy: từ chối, công cụ không chạy, vẫn ghi nhật ký', async () => {
    const execute = jest.fn();
    const r = await run(tool({ execute }), gateOf({}, ['CUSTOMER_DATA']));
    expect(execute).not.toHaveBeenCalled();
    expect(r.part).toMatchObject({ output: TOOL_TEXT.DENIED, isError: true });
    expect(r.log).toMatchObject({ allowed: false, outcome: 'DENIED', scope: null, toolCode: 'crm.customer_search', rowCount: 0 });
    // Mất quyền xem lớp dữ liệu cũng bị từ chối.
    const r2 = await run(tool({ execute }), gateOf({ 'customer.read': 'ALL' }, []));
    expect(execute).not.toHaveBeenCalled();
    expect(r2.log).toMatchObject({ allowed: false, outcome: 'DENIED', scope: 'ALL' });
  });

  it('model gọi công cụ không nằm trong danh sách đã đưa: từ chối', async () => {
    const r = await runToolCall({ offered: [], call: call('crm_customer_search'), actor, gate: FULL, timeoutMs: 1_000, maxOutputChars: 100 });
    expect(r.part).toMatchObject({ output: TOOL_TEXT.DENIED, isError: true });
    expect(r.log).toMatchObject({ allowed: false, outcome: 'DENIED', toolCode: 'unknown', argsRedacted: {} });
  });

  it('tham số sai, hoặc hàm kiểm tham số ném lỗi: không chạy công cụ', async () => {
    const execute = jest.fn();
    const r = await run(tool({ execute }), FULL, { input: { q: 5 } });
    expect(r.log.outcome).toBe('BAD_ARGS');
    expect(r.part.output).toBe(TOOL_TEXT.BAD_ARGS);
    const r2 = await run(tool({ execute, parseArgs: () => { throw new Error('bí mật'); } }));
    expect(r2.log.outcome).toBe('BAD_ARGS');
    expect(execute).not.toHaveBeenCalled();
  });

  it('công cụ ném lỗi: model và nhật ký chỉ nhận câu cố định, không có thông điệp lỗi gốc', async () => {
    const r = await run(tool({ execute: async () => { throw new Error('mật khẩu cơ sở dữ liệu là abc'); } }));
    expect(r.part).toMatchObject({ output: TOOL_TEXT.ERROR, isError: true });
    expect(r.log.outcome).toBe('ERROR');
    expect(JSON.stringify(r)).not.toContain('mật khẩu');
  });

  it('công cụ chạy quá hạn: dừng chờ, báo huỷ cho công cụ', async () => {
    let aborted = false;
    const r = await run(tool({ execute: (_a, ctx) => new Promise<ToolResult>(() => { ctx.signal.addEventListener('abort', () => { aborted = true; }); }) }), FULL, { timeoutMs: 20 });
    expect(r.log.outcome).toBe('TIMEOUT');
    expect(r.part.output).toBe(TOOL_TEXT.TIMEOUT);
    expect(aborted).toBe(true);
    const execute = jest.fn();
    expect((await run(tool({ execute }), FULL, { timeoutMs: 0 })).log.outcome).toBe('TIMEOUT');
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ['khai lớp dữ liệu ngoài phần đã đăng ký', { output: 'x', dataClasses: ['SELLING_PRICE'], sourceRefs: [], rowCount: 0 }],
    ['khai lớp dữ liệu không tồn tại', { output: 'x', dataClasses: ['SECRET'], sourceRefs: [], rowCount: 0 }],
    ['kết quả không phải chuỗi', { output: 5, dataClasses: [], sourceRefs: [], rowCount: 0 }],
    ['số dòng âm', { output: 'x', dataClasses: [], sourceRefs: [], rowCount: -1 }],
    ['có nội dung nhưng không khai lớp dữ liệu nào (PR284-R1-SEC-03)', { output: 'nội dung không rõ lớp', dataClasses: [], sourceRefs: [], rowCount: 1 }],
    ['không trả gì', null],
  ])('công cụ viết sai (%s): giữ lại toàn bộ kết quả', async (_name, result) => {
    const r = await run(tool({ execute: async () => result as unknown as ToolResult }));
    expect(r.part).toMatchObject({ output: TOOL_TEXT.WITHHELD, isError: true });
    expect(JSON.stringify(r)).not.toContain('nội dung không rõ lớp');
    expect(r.log).toMatchObject({ outcome: 'WITHHELD', dataClasses: [], sourceRefs: [] });
    expect(r.provenance).toEqual({ dataClasses: [], sourceRefs: [], isReusable: true });
  });

  it('T12 — công cụ không liệt kê được nguồn (null) hoặc nguồn sai dạng: kết quả không được tái dùng', async () => {
    const r = await run(tool({ execute: async () => ({ output: 'tổng hợp', dataClasses: ['CUSTOMER_DATA'], sourceRefs: null, rowCount: 9 }) }));
    expect(r.part.output).toBe('tổng hợp');
    expect(r.log).toMatchObject({ outcome: 'OK', isReusable: false, sourceRefs: [] });
    expect(r.provenance.isReusable).toBe(false);
    const bad = await run(tool({ execute: async () => ({ output: 'x', dataClasses: ['CUSTOMER_DATA'], sourceRefs: [{ type: 'customer', id: 'sai' }], rowCount: 1 }) }));
    expect(bad.provenance).toEqual({ dataClasses: ['CUSTOMER_DATA'], sourceRefs: [], isReusable: false });
    // Dữ liệu khách hàng mà danh sách nguồn rỗng cũng không được tái dùng.
    const empty = await run(tool({ execute: async () => ({ output: 'x', dataClasses: ['CUSTOMER_DATA'], sourceRefs: [], rowCount: 1 }) }));
    expect(empty.provenance.isReusable).toBe(false);
  });

  it('kết quả mang lớp Restricted: model chỉ nhận nhãn thay thế, kể cả khi người hỏi được xem', async () => {
    const gate = gateOf({ 'quote.cost': 'ALL' }, ['PURCHASE_PRICE', 'SELLING_PRICE']);
    const t = tool({ code: 'quote.cost_lookup', permissionCode: 'quote.cost', dataClasses: ['SELLING_PRICE', 'PURCHASE_PRICE'], execute: async () => ({ output: 'giá mua 123456', dataClasses: ['PURCHASE_PRICE'], sourceRefs: [{ type: 'quote', id: randomUUID() }], rowCount: 1 }) });
    const r = await run(t, gate, { offerGate: gate });
    expect(r.part.output).toBe(TOOL_TEXT.RESTRICTED);
    expect(JSON.stringify(r.part)).not.toContain('123456');
    expect(r.log).toMatchObject({ outcome: 'OK', dataClasses: ['PURCHASE_PRICE'] });
    expect(r.provenance.dataClasses).toEqual(['PURCHASE_PRICE']);
  });

  it('kết quả dài bị cắt đúng giới hạn', async () => {
    const r = await run(tool({ execute: async () => ({ output: 'a'.repeat(500), dataClasses: ['CUSTOMER_DATA'], sourceRefs: [customer()], rowCount: 1 }) }), FULL, { maxOutputChars: 100 });
    expect(r.part.output).toHaveLength(100);
    expect(r.part.output.endsWith(TOOL_TEXT.TRUNCATED)).toBe(true);
  });

  it('PR284-R1-SEC-02 — nhật ký tham số: mặc định chỉ có số lượng trường; không tên trường, không số, không chuỗi của model', async () => {
    const r = await run(tool(), FULL, { input: { q: 'Khách Thử Nghiệm', soDienThoai: 900000000, 'Nguyen Van A': 1, giaMua: 123456789 } });
    expect(r.log.argsRedacted).toEqual({ argCount: 4 });
    const logged = JSON.stringify(r.log);
    for (const leak of ['Thử Nghiệm', '900000000', 'Nguyen', '123456789', 'soDienThoai', 'giaMua']) expect(logged).not.toContain(leak);
    // Các nhánh bị từ chối và tham số sai cũng chỉ ghi số lượng trường.
    const denied = await run(tool(), gateOf({}, ['CUSTOMER_DATA']), { input: { q: 'bí mật', giaMua: 123456789 } });
    expect(denied.log.argsRedacted).toEqual({ argCount: 2 });
    const bad = await run(tool(), FULL, { input: { q: 5, 'Nguyen Van A': 987654321 } });
    expect(bad.log).toMatchObject({ outcome: 'BAD_ARGS', argsRedacted: { argCount: 2 } });
  });

  it('PR284-R1-SEC-02 — công cụ khai danh sách cho phép: chỉ trường đã khai, đúng kiểu đóng, mới vào nhật ký', async () => {
    const schema = { qLength: 'count', exact: 'boolean', kind: ['name', 'phone'] } as const;
    const r = await run(tool({ logArgSchema: schema, logArgs: (a) => ({ qLength: a.q.length, exact: true, kind: 'name', q: a.q, tenKhach: 'Nguyễn Văn A', gia: 123456789 }) }));
    expect(r.log.argsRedacted).toEqual({ argCount: 1, qLength: 16, exact: true, kind: 'name' });
    // Giá trị sai kiểu bị bỏ: chuỗi tự do ở trường liệt kê, số ngoài khoảng (số điện thoại, giá), số thực, chuỗi ở trường đếm.
    const r2 = await run(tool({ logArgSchema: schema, logArgs: () => ({ qLength: 900000000, exact: 'Khách Thử Nghiệm', kind: 'Khách Thử Nghiệm' }) }));
    expect(r2.log.argsRedacted).toEqual({ argCount: 1 });
    const r3 = await run(tool({ logArgSchema: schema, logArgs: () => ({ qLength: 1.5, exact: 1, kind: ['name'] }) }));
    expect(r3.log.argsRedacted).toEqual({ argCount: 1 });
    // Có hàm đề nghị giá trị nhưng không khai danh sách cho phép: không trường nào được ghi.
    const r4 = await run(tool({ logArgs: (a) => ({ q: a.q, n: 5 }) }));
    expect(r4.log.argsRedacted).toEqual({ argCount: 1 });
    // Hàm đề nghị giá trị ném lỗi: không chạy công cụ, không lọt thông điệp.
    const r5 = await run(tool({ logArgSchema: schema, logArgs: () => { throw new Error('Khách Thử Nghiệm'); } }));
    expect(r5.log).toMatchObject({ outcome: 'BAD_ARGS', argsRedacted: { argCount: 1 } });
    expect(JSON.stringify([r2, r3, r4, r5].map((x) => x.log))).not.toContain('Thử Nghiệm');
  });
});

describe('PR284-R1-SEC-02 — safeLogArgs', () => {
  it('không sao chép gì từ tham số gốc ngoài số lượng trường', () => {
    expect(safeLogArgs(undefined, null, { ten: 'Nguyễn', sl: 3, con: { sdt: '0900000000' } })).toEqual({ argCount: 3 });
    expect(safeLogArgs(undefined, { ten: 'Nguyễn' }, 'không phải đối tượng')).toEqual({ argCount: 0 });
    expect(safeLogArgs({ n: 'count' }, ['a'], {})).toEqual({ argCount: 0 });
  });

  it('giới hạn của kiểu đếm và kiểu liệt kê', () => {
    const schema = { n: 'count', k: ['a', 'b'] } as const;
    expect(safeLogArgs(schema, { n: 0, k: 'b' }, {})).toEqual({ argCount: 0, n: 0, k: 'b' });
    expect(safeLogArgs(schema, { n: 10_000 }, {})).toEqual({ argCount: 0, n: 10_000 });
    expect(safeLogArgs(schema, { n: 10_001, k: 'c' }, {})).toEqual({ argCount: 0 });
    expect(safeLogArgs(schema, { n: -1 }, {})).toEqual({ argCount: 0 });
    expect(safeLogArgs(schema, { n: Number.NaN }, {})).toEqual({ argCount: 0 });
  });

  it('danh sách cho phép sai dạng thì không trường nào được ghi; trường thừa hưởng qua prototype bị bỏ', () => {
    expect(safeLogArgs({ 'ten khach': 'boolean' } as never, { 'ten khach': true }, {})).toEqual({ argCount: 0 });
    expect(safeLogArgs({ n: 'count' }, Object.create({ n: 5 }), {})).toEqual({ argCount: 0 });
  });
});
