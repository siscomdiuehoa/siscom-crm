import { randomUUID } from 'node:crypto';
import type { Actor } from '../../../common/auth/actor';
import { validateNeutralRequest, type NeutralImage, type NeutralRequest } from '../provider/neutral';
import { AgentRunDeps, AgentRunResult, IMAGE_TOKEN_RESERVE, RunLimits, runAgentTurn } from './agent-run';
import type { DataClass } from './data-policy';
import { ApprovedExternal, checkEgress } from './egress';
import { MemoryWorld, ScriptedProvider, agentVersion, registryOf } from './testing/memory-ports';
import { ToolRegistry } from './tool';

// Ảnh gửi kèm câu hỏi (Owner chốt 22/12/2026: "Phần ảnh thì viết cho AI đọc"). Ảnh là phần đính kèm TẠM của đúng một lượt:
// không lưu vào tin nhắn, không vào lịch sử, không đi cùng công cụ; ra nhà cung cấp bên ngoài chỉ khi công tắc ảnh bật.

const IMG: NeutralImage = { mediaType: 'image/jpeg', data: Buffer.from('ảnh giả để kiểm').toString('base64') };
const SYSTEM = 'Bạn là trợ lý thử nghiệm.';
const GLOBAL = { id: 'g', scopeType: 'GLOBAL' as const, agentCode: null, employeeId: null, period: 'MONTH' as const, maxCostMicroUsd: 1_000_000_000n, maxRuns: null };
const APPROVED: ApprovedExternal = { prompts: [], systemPrompts: [{ text: SYSTEM, dataClass: 'INTERNAL_KNOWLEDGE' }], freeTextClass: 'INTERNAL_KNOWLEDGE' };

function setup(o: { external?: boolean; supportsImages?: boolean; approved?: ApprovedExternal; classes?: DataClass[]; limits?: Partial<RunLimits> } = {}) {
  const w = new MemoryWorld();
  const actor: Actor = { employeeId: randomUUID(), departmentId: null };
  w.grant(actor.employeeId, 'ai.sales.use');
  w.allowClasses(actor.employeeId, o.classes ?? ['PUBLIC_KNOWLEDGE', 'INTERNAL_KNOWLEDGE', 'CUSTOMER_DATA']);
  w.budgets = [GLOBAL];
  w.agents.set('sales', { code: 'sales', isEnabled: true, currentVersion: agentVersion({ systemPrompt: SYSTEM }) });
  const conv = w.addConversation('sales', actor.employeeId);
  const provider = new ScriptedProvider('script', []);
  provider.isExternal = o.external === true;
  provider.supportsImages = o.supportsImages !== false;
  const deps: AgentRunDeps = {
    agents: w.agentPort, conversations: w.conversationPort, access: w, permissions: w, inputGuard: w.inputGuard, runs: w, tools: new ToolRegistry(),
    providers: registryOf(provider), workerId: 'worker-1', now: w.now, limits: o.limits, ...(o.approved ? { egressApproved: o.approved } : {}),
  };
  const ask = (text: string, images?: NeutralImage[]): Promise<AgentRunResult> => runAgentTurn(deps, { actor, agentCode: 'sales', conversationId: conv.id, text, requestId: 'req-1', images });
  return { w, provider, ask };
}

describe('ảnh gửi kèm câu hỏi', () => {
  it('ảnh đi tới nhà cung cấp nhưng KHÔNG được lưu; lượt mang lớp CUSTOMER_DATA và không tái dùng', async () => {
    const s = setup();
    const r = await s.ask('Đọc ảnh này', [IMG]);
    expect(r).toMatchObject({ status: 'SUCCEEDED', isReusable: false });
    expect((r as { dataClasses: DataClass[] }).dataClasses).toContain('CUSTOMER_DATA');
    expect(s.provider.requests[0].images).toEqual([IMG]);
    expect(s.provider.requests[0].messages).toEqual([{ role: 'user', parts: [{ type: 'text', text: 'Đọc ảnh này' }] }]);
    expect(JSON.stringify(s.w.messages)).not.toContain(IMG.data);
    expect(JSON.stringify([...s.w.runsById.values()], (_k, v: unknown) => (typeof v === 'bigint' ? String(v) : v))).not.toContain(IMG.data);
    expect(s.w.messages.every((m) => m.isReusable === false && m.dataClasses.includes('CUSTOMER_DATA'))).toBe(true);
  });

  it('lượt có ảnh không kèm lịch sử cuộc trò chuyện', async () => {
    const s = setup();
    await s.ask('Câu trước');
    await s.ask('Đọc ảnh này', [IMG]);
    expect(s.provider.requests[1].messages).toHaveLength(1);
    // Lượt có ảnh cũng không bị nạp lại ở lượt sau.
    await s.ask('Câu sau');
    expect(JSON.stringify(s.provider.requests[2].messages)).not.toContain('Đọc ảnh này');
    expect(s.provider.requests[2].images).toBeUndefined();
  });

  it('nhà cung cấp không khai đọc được ảnh: từ chối, không tạo lượt', async () => {
    const s = setup({ supportsImages: false });
    expect(await s.ask('Đọc ảnh này', [IMG])).toEqual({ status: 'REJECTED', reason: 'PROVIDER_NOT_CONFIGURED' });
    expect(s.w.runsById.size).toBe(0);
    expect(s.provider.requests).toHaveLength(0);
  });

  it('nhà cung cấp bên ngoài: công tắc ảnh chưa bật thì từ chối, bật thì gửi', async () => {
    const off = setup({ external: true, approved: APPROVED });
    expect(await off.ask('Đọc ảnh này', [IMG])).toEqual({ status: 'REJECTED', reason: 'EGRESS_IMAGE' });
    expect(off.w.runsById.size).toBe(0);
    expect(off.provider.requests).toHaveLength(0);
    // Câu không ảnh vẫn chạy như cũ.
    expect(await off.ask('Xin chào')).toMatchObject({ status: 'SUCCEEDED' });

    const on = setup({ external: true, approved: { ...APPROVED, imageInput: true } });
    expect(await on.ask('Đọc ảnh này', [IMG])).toMatchObject({ status: 'SUCCEEDED' });
    expect(on.provider.requests[0].images).toEqual([IMG]);
  });

  it('người hỏi không được xem dữ liệu khách hàng thì không được gửi ảnh', async () => {
    const s = setup({ classes: ['PUBLIC_KNOWLEDGE', 'INTERNAL_KNOWLEDGE'] });
    expect(await s.ask('Đọc ảnh này', [IMG])).toEqual({ status: 'REJECTED', reason: 'INPUT_CHECK_FAILED' });
    expect(s.provider.requests).toHaveLength(0);
  });

  it.each([
    ['hai ảnh', [IMG, IMG]],
    ['danh sách rỗng', []],
    ['loại ảnh lạ', [{ mediaType: 'image/svg+xml', data: IMG.data }]],
    ['dữ liệu không phải base64', [{ mediaType: 'image/png', data: 'không phải base64' }]],
    ['có trường lạ', [{ ...IMG, url: 'http://example.invalid/a.png' }]],
  ])('ảnh sai dạng (%s): từ chối, không tạo lượt', async (_n, images) => {
    const s = setup();
    expect(await s.ask('Đọc ảnh này', images as NeutralImage[])).toEqual({ status: 'REJECTED', reason: 'IMAGE_INVALID' });
    expect(s.w.runsById.size).toBe(0);
  });

  it('kích thước ngữ cảnh tính ảnh theo mức giữ chỗ cố định, không theo số byte của ảnh', async () => {
    const big: NeutralImage = { mediaType: 'image/png', data: 'A'.repeat(400_000) };
    const fits = setup();
    expect(await fits.ask('Đọc ảnh này', [big])).toMatchObject({ status: 'SUCCEEDED' });
    const tight = setup({ limits: { maxContextBytes: IMAGE_TOKEN_RESERVE + 100 } });
    expect(await tight.ask('Xin chào')).toMatchObject({ status: 'SUCCEEDED' });
    expect(await tight.ask('Đọc ảnh này', [IMG])).toMatchObject({ status: 'FAILED', errorCode: 'CONTEXT_TOO_LARGE' });
  });
});

describe('định dạng trung lập: ảnh trong yêu cầu', () => {
  const base = (over: Partial<NeutralRequest> = {}): NeutralRequest => ({ model: 'm', system: SYSTEM, messages: [{ role: 'user', parts: [{ type: 'text', text: 'x' }] }], tools: [], maxOutputTokens: 100, requestId: 'r', ...over });
  it('một ảnh jpeg / png / webp trong yêu cầu một tin, không công cụ: hợp lệ', () => {
    for (const mediaType of ['image/jpeg', 'image/png', 'image/webp'] as const) expect(validateNeutralRequest(base({ images: [{ mediaType, data: IMG.data }] }))).toEqual([]);
  });
  it('ảnh kèm công cụ hoặc kèm lịch sử: không hợp lệ', () => {
    const tool = { name: 'tra_cuu', description: 'd', inputSchema: { type: 'object' } };
    expect(validateNeutralRequest(base({ images: [IMG], tools: [tool] }))).toEqual([{ path: 'images', code: 'BAD_TURN_ORDER' }]);
    const history = [{ role: 'user' as const, parts: [{ type: 'text' as const, text: 'a' }] }, { role: 'assistant' as const, parts: [{ type: 'text' as const, text: 'b' }] }, { role: 'user' as const, parts: [{ type: 'text' as const, text: 'c' }] }];
    expect(validateNeutralRequest(base({ images: [IMG], messages: history }))).toEqual([{ path: 'images', code: 'BAD_TURN_ORDER' }]);
  });
  it('ảnh sai dạng: báo đúng chỗ, không mang dữ liệu ảnh ra', () => {
    expect(validateNeutralRequest(base({ images: [IMG, IMG] }))).toEqual([{ path: 'images', code: 'OUT_OF_RANGE' }]);
    expect(validateNeutralRequest(base({ images: [{ mediaType: 'image/gif', data: IMG.data }] as never }))).toEqual([{ path: 'images[0].mediaType', code: 'BAD_TYPE' }]);
    expect(validateNeutralRequest(base({ images: [{ mediaType: 'image/png', data: '' }] }))).toEqual([{ path: 'images[0].data', code: 'BAD_TYPE' }]);
    expect(validateNeutralRequest(base({ images: [{ mediaType: 'image/png', data: 'A'.repeat(4_200_001) }] }))).toEqual([{ path: 'images[0].data', code: 'OUT_OF_RANGE' }]);
    expect(validateNeutralRequest(base({ images: 'x' as never }))).toEqual([{ path: 'images', code: 'NOT_LIST' }]);
  });
});

describe('cổng dữ liệu đi ra: ảnh', () => {
  const ext = { key: 'p', isExternal: true, generate: async () => { throw new Error('không gọi'); } } as never;
  const inproc = { key: 'f', isExternal: false, generate: async () => { throw new Error('không gọi'); } } as never;
  const req: NeutralRequest = { model: 'm', system: SYSTEM, messages: [{ role: 'user', parts: [{ type: 'text', text: 'Đọc ảnh' }] }], tools: [], maxOutputTokens: 100, requestId: 'r', images: [IMG] };
  const meta = [{ origin: 'input' as const, dataClasses: ['INTERNAL_KNOWLEDGE' as const], runOrigin: null }];
  it('chỉ đúng boolean true mới mở; nhà cung cấp trong tiến trình không bị chặn', () => {
    expect(checkEgress(req, meta, ext, { ...APPROVED, imageInput: true }, () => false)).toEqual({ ok: true });
    expect(checkEgress(req, meta, ext, APPROVED, () => false)).toEqual({ ok: false, code: 'EGRESS_IMAGE' });
    expect(checkEgress(req, meta, ext, { ...APPROVED, imageInput: 'true' as never }, () => false)).toEqual({ ok: false, code: 'EGRESS_IMAGE' });
    expect(checkEgress(req, meta, inproc, APPROVED, () => false)).toEqual({ ok: true });
  });
  it('công tắc ảnh không nới các chốt khác: lời dẫn chưa duyệt vẫn bị chặn', () => {
    expect(checkEgress({ ...req, system: 'Lời dẫn lạ' }, meta, ext, { ...APPROVED, imageInput: true }, () => false)).toEqual({ ok: false, code: 'EGRESS_SYSTEM_PROMPT' });
  });
});
