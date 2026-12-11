import type { AiProvider } from '../provider/ai-provider';
import type { NeutralMessage, NeutralRequest } from '../provider/neutral';
import { isCertainExternalOrigin } from './agent-run';
import { ApprovedExternal, EgressMeta, approvedPromptClass, checkEgress, isInProcess, normalizePromptText } from './egress';
import type { DataClass } from './data-policy';
import type { RunOrigin } from './ports';

// Chính sách dữ liệu đi ra nhà cung cấp bên ngoài (kế hoạch R1-5b-2 bản 3 mục A.2, A.3; A3, A3b; ghi chú V3-SEC-02).

const SYSTEM = 'Trợ lý kiến thức sản phẩm thử nghiệm.';
const Q = 'Ống gió vải là gì?';
const APPROVED: ApprovedExternal = {
  prompts: [
    { text: Q, dataClass: 'PUBLIC_KNOWLEDGE' },
    { text: 'Ống gió vải giặt được không?', dataClass: 'INTERNAL_KNOWLEDGE' },
    { text: 'Câu khai sai lớp', dataClass: 'CUSTOMER_DATA' },
  ],
  systemPrompts: [
    { text: SYSTEM, dataClass: 'INTERNAL_KNOWLEDGE' },
    { text: 'Lời dẫn khai sai lớp', dataClass: 'SELLING_PRICE' },
  ],
};
const provider = (isExternal: unknown, key = 'p', verifiedServedModels?: Record<string, string[]>): AiProvider =>
  ({ key, isExternal, verifiedServedModels, generate: async () => { throw new Error('không gọi'); } }) as unknown as AiProvider;
const EXTERNAL = provider(true);
// Danh sách nhà cung cấp ĐANG đăng ký. 'gone' cố ý không có ở đây: khoá của lượt cũ mà nay không còn đăng ký.
const PROVIDERS = new Map<string, AiProvider>([
  ['ext', provider(true, 'ext', { 'm-ext': ['m-ext-2026-12'] })],
  ['fake', provider(false, 'fake')],
  ['odd', provider('yes', 'odd')],
]);
const providerOf = (k: string): AiProvider | null => PROVIDERS.get(k) ?? null;
const certain = (o: RunOrigin): boolean => isCertainExternalOrigin(o, providerOf);
// Lượt do nhà cung cấp bên ngoài trả lời trọn vẹn: SUCCEEDED, tiến trình chạy lượt tự đóng, model thực tế khớp model đã yêu cầu.
const run = (o: Partial<RunOrigin> = {}): RunOrigin => ({ status: 'SUCCEEDED', closedBy: 'WORKER', providerKey: 'ext', modelIdText: 'm-ext', servedModels: ['m-ext'], servedModelUnknown: false, toolRounds: 0, ...o });

const user = (text: string): NeutralMessage => ({ role: 'user', parts: [{ type: 'text', text }] });
const bot = (text: string): NeutralMessage => ({ role: 'assistant', parts: [{ type: 'text', text }] });
const req = (messages: NeutralMessage[], o: Partial<NeutralRequest> = {}): NeutralRequest => ({ model: 'm', system: SYSTEM, messages, tools: [], maxOutputTokens: 100, requestId: 'r', ...o });
const input = (classes: DataClass[] = ['PUBLIC_KNOWLEDGE']): EgressMeta => ({ origin: 'input', dataClasses: classes, runOrigin: null });
const hist = (classes: DataClass[], origin: RunOrigin | null = run()): EgressMeta => ({ origin: 'history', dataClasses: classes, runOrigin: origin });

const check = (r: NeutralRequest, meta: EgressMeta[], p: AiProvider = EXTERNAL) => checkEgress(r, meta, p, APPROVED, certain);

describe('checkEgress — nhà cung cấp bên ngoài', () => {
  it('câu trong bộ đã duyệt + lời dẫn đã duyệt + lớp thuộc danh sách gửi ra ngoài => được gửi', () => {
    expect(check(req([user(Q)]), [input()])).toEqual({ ok: true });
  });

  it('khớp nguyên văn sau chuẩn hoá khoảng trắng và NFC; đổi một chữ là câu khác', () => {
    expect(check(req([user('  Ống   gió vải là gì? ')]), [input()])).toEqual({ ok: true });
    expect(check(req([user(Q.normalize('NFD'))]), [input()])).toEqual({ ok: true });
    expect(check(req([user('Ống gió vải là gì ?')]), [input()])).toEqual({ ok: false, code: 'INPUT_NOT_APPROVED_FOR_EXTERNAL' });
    expect(check(req([user('Ống gió vải là gì? Giá bao nhiêu?')]), [input()])).toEqual({ ok: false, code: 'INPUT_NOT_APPROVED_FOR_EXTERNAL' });
  });

  it('A3 — câu không có từ khoá nào nhưng ngoài bộ câu: vẫn bị từ chối', () => {
    expect(check(req([user('Điều hòa 2HP dùng cho phòng bao nhiêu mét vuông?')]), [input()])).toEqual({ ok: false, code: 'INPUT_NOT_APPROVED_FOR_EXTERNAL' });
  });

  it('A3 — câu trong bộ nhưng InputGuard nhận ra CUSTOMER_DATA / SELLING_PRICE, hoặc không có lớp => INPUT_NOT_ALLOWED_FOR_PROVIDER', () => {
    for (const cls of [['PUBLIC_KNOWLEDGE', 'CUSTOMER_DATA'], ['SELLING_PRICE'], []] as DataClass[][]) {
      expect(check(req([user(Q)]), [input(cls)])).toEqual({ ok: false, code: 'INPUT_NOT_ALLOWED_FOR_PROVIDER' });
    }
  });

  it('câu được khai với lớp không thuộc danh sách gửi ra ngoài thì không tính là đã duyệt', () => {
    expect(approvedPromptClass('Câu khai sai lớp', APPROVED)).toBeNull();
    expect(approvedPromptClass(Q, APPROVED)).toBe('PUBLIC_KNOWLEDGE');
    expect(check(req([user('Câu khai sai lớp')]), [input()])).toEqual({ ok: false, code: 'INPUT_NOT_APPROVED_FOR_EXTERNAL' });
  });

  it('A3b — lời dẫn hệ thống khác một chữ, hoặc khai lớp không được phép => EGRESS_SYSTEM_PROMPT', () => {
    expect(check(req([user(Q)], { system: SYSTEM + ' ' + 'Thêm một câu.' }), [input()])).toEqual({ ok: false, code: 'EGRESS_SYSTEM_PROMPT' });
    expect(check(req([user(Q)], { system: 'Lời dẫn khai sai lớp' }), [input()])).toEqual({ ok: false, code: 'EGRESS_SYSTEM_PROMPT' });
  });

  it('có công cụ trong yêu cầu, hoặc tin sinh ra trong lượt => EGRESS_TOOLS', () => {
    expect(check(req([user(Q)], { tools: [{ name: 't', description: 'd', inputSchema: {} }] }), [input()])).toEqual({ ok: false, code: 'EGRESS_TOOLS' });
    expect(check(req([user(Q), bot('x')]), [input(), { origin: 'produced', dataClasses: ['PUBLIC_KNOWLEDGE'], runOrigin: null }])).toEqual({ ok: false, code: 'EGRESS_TOOLS' });
  });

  it('A3b — lịch sử: tin người dùng ngoài bộ câu => từ chối CẢ lượt (EGRESS_HISTORY), không âm thầm bỏ tin', () => {
    const r = req([user('Câu hỏi tự do khi còn dùng adapter giả'), bot('Trả lời'), user(Q)]);
    expect(check(r, [hist(['PUBLIC_KNOWLEDGE']), hist(['PUBLIC_KNOWLEDGE']), input()])).toEqual({ ok: false, code: 'EGRESS_HISTORY' });
  });

  it('A3b — lịch sử: tin trả lời có lớp rỗng (UNCLASSIFIED) hoặc lớp không được phép => EGRESS_HISTORY', () => {
    expect(check(req([user(Q), bot('a'), user(Q)]), [hist(['PUBLIC_KNOWLEDGE']), hist([]), input()])).toEqual({ ok: false, code: 'EGRESS_HISTORY' });
    expect(check(req([user(Q), bot('a'), user(Q)]), [hist(['PUBLIC_KNOWLEDGE']), hist(['CUSTOMER_DATA']), input()])).toEqual({ ok: false, code: 'EGRESS_HISTORY' });
  });

  it('V3-SEC-02 — lịch sử do adapter giả (hay lượt không rõ nhà cung cấp) sinh ra không được gửi ra ngoài, dù lớp hợp lệ', () => {
    const r = req([user(Q), bot('[fake] ...'), user(Q)]);
    const fake = run({ providerKey: 'fake', modelIdText: 'fake-model', servedModels: ['fake-model'] });
    expect(check(r, [hist(['PUBLIC_KNOWLEDGE'], fake), hist(['PUBLIC_KNOWLEDGE'], fake), input()])).toEqual({ ok: false, code: 'EGRESS_HISTORY' });
    expect(check(r, [hist(['PUBLIC_KNOWLEDGE'], null), hist(['PUBLIC_KNOWLEDGE'], null), input()])).toEqual({ ok: false, code: 'EGRESS_HISTORY' });
    expect(check(r, [hist(['PUBLIC_KNOWLEDGE']), hist(['PUBLIC_KNOWLEDGE']), input()])).toEqual({ ok: true });
  });

  it('PR290-R1-SEC-01 — một tin lịch sử có nguồn gốc không chắc chắn là từ chối CẢ lượt (EGRESS_HISTORY)', () => {
    const r = req([user(Q), bot('a'), user(Q)]);
    expect(check(r, [hist(['PUBLIC_KNOWLEDGE']), hist(['PUBLIC_KNOWLEDGE'], run({ providerKey: 'gone' })), input()])).toEqual({ ok: false, code: 'EGRESS_HISTORY' });
    expect(check(r, [hist(['PUBLIC_KNOWLEDGE']), hist(['PUBLIC_KNOWLEDGE'], run({ servedModels: ['m-ext', 'fake-model'] })), input()])).toEqual({ ok: false, code: 'EGRESS_HISTORY' });
  });

  it('tin công cụ, phần không phải chữ, hoặc thông tin đi kèm lệch số lượng => từ chối', () => {
    const toolMsg: NeutralMessage = { role: 'tool', parts: [{ type: 'tool_result', toolCallId: 'c', output: 'x' }] };
    expect(check(req([toolMsg, user(Q)]), [hist(['PUBLIC_KNOWLEDGE']), input()])).toEqual({ ok: false, code: 'EGRESS_HISTORY' });
    const callMsg: NeutralMessage = { role: 'assistant', parts: [{ type: 'tool_call', id: 'c', name: 't', input: {} }] };
    expect(check(req([user(Q), callMsg, user(Q)]), [hist(['PUBLIC_KNOWLEDGE']), hist(['PUBLIC_KNOWLEDGE']), input()])).toEqual({ ok: false, code: 'EGRESS_HISTORY' });
    expect(check(req([user(Q)]), [])).toEqual({ ok: false, code: 'EGRESS_INPUT' });
  });
});

describe('checkEgress — nhà cung cấp trong tiến trình', () => {
  it('chỉ isExternal === false mới là trong tiến trình; thiếu hoặc sai dạng đều coi là bên ngoài', () => {
    expect(isInProcess(provider(false))).toBe(true);
    for (const v of [true, undefined, null, 'false', 0]) expect(isInProcess(provider(v))).toBe(false);
    expect(check(req([user('Câu tự do')]), [input([])], provider(undefined))).toEqual({ ok: false, code: 'INPUT_NOT_APPROVED_FOR_EXTERNAL' });
  });
  it('adapter giả (isExternal=false) không bị chính sách gửi ra ngoài chặn', () => {
    expect(check(req([user('Câu tự do')], { system: 'khác' }), [input([])], provider(false))).toEqual({ ok: true });
  });
  it('chuẩn hoá câu: NFC, bỏ khoảng trắng hai đầu, gộp khoảng trắng', () => {
    expect(normalizePromptText('  á\n\t b ')).toBe('á b');
  });
});

// PR290-R1-SEC-01: nguồn gốc của một tin lịch sử đọc từ CHÍNH dòng ai_run của lượt đã sinh ra nó, không suy từ cấu hình
// hay từ model chính. Chỉ "chắc chắn do nhà cung cấp bên ngoài sinh ra" khi mọi điều kiện cùng đúng; thiếu một là từ chối.
describe('isCertainExternalOrigin — PR290-R1-SEC-01', () => {
  it('lượt SUCCEEDED, do tiến trình chạy lượt đóng, nhà cung cấp bên ngoài đang đăng ký, mọi model thực tế khớp => chắc chắn', () => {
    expect(certain(run())).toBe(true);
    expect(certain(run({ servedModels: ['m-ext-2026-12'] }))).toBe(true); // ánh xạ đã xác minh mà adapter khai
  });

  it('khoá nhà cung cấp không còn đăng ký (ví dụ adapter giả đã tắt) => KHÔNG chắc chắn', () => {
    expect(certain(run({ providerKey: 'gone' }))).toBe(false);
  });

  it('nhà cung cấp trong tiến trình, hoặc khai isExternal sai dạng => KHÔNG chắc chắn', () => {
    expect(certain(run({ providerKey: 'fake' }))).toBe(false);
    expect(certain(run({ providerKey: 'odd' }))).toBe(false);
  });

  it.each(['RUNNING', 'FAILED', 'TIMED_OUT', 'ABANDONED', 'REFUSED_BUDGET'] as const)('lượt %s => KHÔNG chắc chắn', (status) => {
    expect(certain(run({ status }))).toBe(false);
  });

  it('lượt do bộ quét đóng, hoặc chưa ai đóng => KHÔNG chắc chắn (provider_key còn là giá trị lúc tạo lượt)', () => {
    expect(certain(run({ closedBy: 'SWEEPER' }))).toBe(false);
    expect(certain(run({ closedBy: null }))).toBe(false);
  });

  it('model thực tế không báo, không có, hoặc có model không khớp model đã yêu cầu (lượt đã đổi model / nhà cung cấp) => KHÔNG chắc chắn', () => {
    expect(certain(run({ servedModelUnknown: true }))).toBe(false);
    expect(certain(run({ servedModels: [] }))).toBe(false);
    expect(certain(run({ servedModels: ['m-ext', 'fake-model'] }))).toBe(false);
    expect(certain(run({ servedModels: ['m-ext-khac'] }))).toBe(false);
  });

  it('lượt có vòng công cụ => KHÔNG chắc chắn (nhà cung cấp bên ngoài không bao giờ được nhận công cụ)', () => {
    expect(certain(run({ toolRounds: 1 }))).toBe(false);
  });
});

// T1 (kế hoạch AI theo tab bản 2, Owner chốt Q4 ngày 10/12/2026): gõ tự do tới AI thật CHỈ trên bản thử cục bộ. Câu ngoài
// bộ đã duyệt được coi là lớp freeTextClass; mọi chốt chặn khác của cổng ra giữ nguyên.
describe('checkEgress — T1 gõ tự do trên bản thử (freeTextClass)', () => {
  const FREE: ApprovedExternal = { ...APPROVED, freeTextClass: 'INTERNAL_KNOWLEDGE' };
  const checkFree = (r: NeutralRequest, meta: EgressMeta[], approved: ApprovedExternal = FREE) => checkEgress(r, meta, EXTERNAL, approved, certain);
  const FREE_Q = 'Điều hòa 2HP dùng cho phòng bao nhiêu mét vuông?';

  it('câu ngoài bộ đã duyệt được gửi, mang lớp freeTextClass', () => {
    expect(approvedPromptClass(FREE_Q, FREE)).toBe('INTERNAL_KNOWLEDGE');
    expect(checkFree(req([user(FREE_Q)]), [input(['INTERNAL_KNOWLEDGE'])])).toEqual({ ok: true });
  });

  it('câu nằm trong bộ đã duyệt vẫn giữ lớp Owner khai cho câu đó', () => {
    expect(approvedPromptClass(Q, FREE)).toBe('PUBLIC_KNOWLEDGE');
  });

  it('không đặt freeTextClass: hành vi cũ, câu ngoài bộ bị từ chối', () => {
    expect(approvedPromptClass(FREE_Q, APPROVED)).toBeNull();
    expect(checkFree(req([user(FREE_Q)]), [input()], APPROVED)).toEqual({ ok: false, code: 'INPUT_NOT_APPROVED_FOR_EXTERNAL' });
  });

  it('freeTextClass ngoài danh sách gửi ra ngoài (ví dụ CUSTOMER_DATA) không có tác dụng', () => {
    const bad: ApprovedExternal = { ...APPROVED, freeTextClass: 'CUSTOMER_DATA' };
    expect(approvedPromptClass(FREE_Q, bad)).toBeNull();
    expect(checkFree(req([user(FREE_Q)]), [input()], bad)).toEqual({ ok: false, code: 'INPUT_NOT_APPROVED_FOR_EXTERNAL' });
  });

  it('lời dẫn hệ thống chưa duyệt: vẫn từ chối', () => {
    expect(checkFree(req([user(FREE_Q)], { system: 'Lời dẫn tự đặt chưa ai duyệt' }), [input()])).toEqual({ ok: false, code: 'EGRESS_SYSTEM_PROMPT' });
  });

  it('câu mang lớp dữ liệu khách hàng (số điện thoại, email): vẫn từ chối', () => {
    expect(checkFree(req([user(FREE_Q)]), [input(['CUSTOMER_DATA'])])).toEqual({ ok: false, code: 'INPUT_NOT_ALLOWED_FOR_PROVIDER' });
  });

  it('lịch sử không chắc do nhà cung cấp bên ngoài sinh ra: vẫn từ chối cả lượt', () => {
    const r = req([user('Câu cũ hỏi lúc dùng adapter giả'), bot('[fake] trả lời'), user(FREE_Q)]);
    const fakeRun = run({ providerKey: 'fake', modelIdText: 'fake-model-1', servedModels: ['fake-model-1'] });
    expect(checkFree(r, [hist(['INTERNAL_KNOWLEDGE'], fakeRun), hist(['INTERNAL_KNOWLEDGE'], fakeRun), input()])).toEqual({ ok: false, code: 'EGRESS_HISTORY' });
  });

  it('lịch sử gõ tự do do nhà cung cấp bên ngoài trả lời trọn vẹn: được gửi lại', () => {
    const r = req([user('Ống gió vải lắp ở đâu?'), bot('Thường lắp ở nhà xưởng.'), user(FREE_Q)]);
    expect(checkFree(r, [hist(['INTERNAL_KNOWLEDGE']), hist(['INTERNAL_KNOWLEDGE']), input()])).toEqual({ ok: true });
  });

  it('có công cụ trong yêu cầu: vẫn từ chối', () => {
    const tool = { name: 't', description: 'd', inputSchema: { type: 'object' } } as unknown as NeutralRequest['tools'][number];
    expect(checkFree(req([user(FREE_Q)], { tools: [tool] }), [input()])).toEqual({ ok: false, code: 'EGRESS_TOOLS' });
  });
});
