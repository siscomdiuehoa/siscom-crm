import type { AiProvider } from '../provider/ai-provider';
import type { NeutralMessage, NeutralRequest } from '../provider/neutral';
import { ApprovedExternal, EgressMeta, approvedPromptClass, checkEgress, isInProcess, normalizePromptText } from './egress';
import type { DataClass } from './data-policy';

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
const EXTERNAL_KEYS = new Set(['ext']);
const isExt = (k: string): boolean => EXTERNAL_KEYS.has(k);
const provider = (isExternal: unknown): AiProvider => ({ key: 'p', isExternal, generate: async () => { throw new Error('không gọi'); } }) as unknown as AiProvider;
const EXTERNAL = provider(true);

const user = (text: string): NeutralMessage => ({ role: 'user', parts: [{ type: 'text', text }] });
const bot = (text: string): NeutralMessage => ({ role: 'assistant', parts: [{ type: 'text', text }] });
const req = (messages: NeutralMessage[], o: Partial<NeutralRequest> = {}): NeutralRequest => ({ model: 'm', system: SYSTEM, messages, tools: [], maxOutputTokens: 100, requestId: 'r', ...o });
const input = (classes: DataClass[] = ['PUBLIC_KNOWLEDGE']): EgressMeta => ({ origin: 'input', dataClasses: classes, runProviderKey: null });
const hist = (classes: DataClass[], key: string | null = 'ext'): EgressMeta => ({ origin: 'history', dataClasses: classes, runProviderKey: key });

const check = (r: NeutralRequest, meta: EgressMeta[], p: AiProvider = EXTERNAL) => checkEgress(r, meta, p, APPROVED, isExt);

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
    expect(check(req([user(Q), bot('x')]), [input(), { origin: 'produced', dataClasses: ['PUBLIC_KNOWLEDGE'], runProviderKey: null }])).toEqual({ ok: false, code: 'EGRESS_TOOLS' });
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
    expect(check(r, [hist(['PUBLIC_KNOWLEDGE'], 'fake'), hist(['PUBLIC_KNOWLEDGE'], 'fake'), input()])).toEqual({ ok: false, code: 'EGRESS_HISTORY' });
    expect(check(r, [hist(['PUBLIC_KNOWLEDGE'], null), hist(['PUBLIC_KNOWLEDGE'], null), input()])).toEqual({ ok: false, code: 'EGRESS_HISTORY' });
    expect(check(r, [hist(['PUBLIC_KNOWLEDGE']), hist(['PUBLIC_KNOWLEDGE']), input()])).toEqual({ ok: true });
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
