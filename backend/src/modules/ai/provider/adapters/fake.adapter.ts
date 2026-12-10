import { AiProvider, AiProviderError, AiProviderErrorKind } from '../ai-provider';
import { JsonObject, NeutralFinishReason, NeutralMessage, NeutralPart, NeutralRequest, NeutralResponse, NeutralTool, newToolCallId } from '../neutral';

// Adapter giả: trả lời theo kịch bản, không gọi mạng, không cần khoá, không tốn tiền. Dùng cho kiểm thử tự động và CI.
// Có hai "định dạng dây" bịa ra, hình dạng khác hẳn nhau, để chứng minh cùng một lịch sử trung lập dùng được với
// nhiều nhà cung cấp mà không phải sửa dữ liệu đã lưu (docs/SISCOM_AI_R1_DB_PLAN.md mục 3.12, bài kiểm T17).

export type FakeWire = 'alpha' | 'beta';

export interface FakeStep {
  text?: string;
  toolCalls?: { name: string; input: JsonObject }[];
  finishReason?: NeutralFinishReason;
  delayMs?: number;
  fail?: AiProviderErrorKind;
  // Mặc định adapter giả báo đúng model được yêu cầu; đặt giá trị khác (hoặc null) để thử trường hợp nhà cung cấp tự đổi model.
  servedModel?: string | null;
}

export interface FakeOptions {
  key?: string;
  wire?: FakeWire;
  script?: FakeStep[];
}

type Decoded = { system: string; messages: NeutralMessage[]; tools: NeutralTool[] };

// ── Định dạng alpha: một đối tượng, mỗi lượt là một khối có danh sách "blocks". ──
type AlphaBlock = { kind: 'txt'; value: string } | { kind: 'use'; ref: string; fn: string; args: JsonObject } | { kind: 'ret'; ref: string; value: string; failed?: boolean };
type AlphaWire = { preamble: string; functions: { fn: string; about: string; shape: JsonObject }[]; turns: { speaker: 'human' | 'model' | 'function'; blocks: AlphaBlock[] }[] };

const ALPHA_SPEAKER = { user: 'human', assistant: 'model', tool: 'function' } as const;
const ALPHA_ROLE = { human: 'user', model: 'assistant', function: 'tool' } as const;

const toAlpha = (r: NeutralRequest): AlphaWire => ({
  preamble: r.system,
  functions: r.tools.map((t) => ({ fn: t.name, about: t.description, shape: t.inputSchema })),
  turns: r.messages.map((m) => ({
    speaker: ALPHA_SPEAKER[m.role],
    blocks: m.parts.map((p): AlphaBlock => {
      if (p.type === 'text') return { kind: 'txt', value: p.text };
      if (p.type === 'tool_call') return { kind: 'use', ref: p.id, fn: p.name, args: p.input };
      return p.isError === undefined ? { kind: 'ret', ref: p.toolCallId, value: p.output } : { kind: 'ret', ref: p.toolCallId, value: p.output, failed: p.isError };
    }),
  })),
});

const fromAlpha = (w: AlphaWire): Decoded => ({
  system: w.preamble,
  tools: w.functions.map((f) => ({ name: f.fn, description: f.about, inputSchema: f.shape })),
  messages: w.turns.map((t) => ({
    role: ALPHA_ROLE[t.speaker],
    parts: t.blocks.map((b): NeutralPart => {
      if (b.kind === 'txt') return { type: 'text', text: b.value };
      if (b.kind === 'use') return { type: 'tool_call', id: b.ref, name: b.fn, input: b.args };
      return b.failed === undefined ? { type: 'tool_result', toolCallId: b.ref, output: b.value } : { type: 'tool_result', toolCallId: b.ref, output: b.value, isError: b.failed };
    }),
  })),
});

// ── Định dạng beta: một danh sách phẳng các sự kiện; mỗi phần nội dung là một dòng, kèm số thứ tự lượt. ──
type BetaEvent =
  | { op: 'sys'; body: string }
  | { op: 'def'; id: string; doc: string; schema: JsonObject }
  | { op: 'say'; turn: number; by: 'u' | 'a'; body: string }
  | { op: 'call'; turn: number; handle: string; target: string; payload: string }
  | { op: 'done'; turn: number; handle: string; body: string; err?: boolean };

const toBeta = (r: NeutralRequest): BetaEvent[] => [
  { op: 'sys', body: r.system },
  ...r.tools.map((t): BetaEvent => ({ op: 'def', id: t.name, doc: t.description, schema: t.inputSchema })),
  ...r.messages.flatMap((m, turn) =>
    m.parts.map((p): BetaEvent => {
      if (p.type === 'text') return { op: 'say', turn, by: m.role === 'user' ? 'u' : 'a', body: p.text };
      if (p.type === 'tool_call') return { op: 'call', turn, handle: p.id, target: p.name, payload: JSON.stringify(p.input) };
      return p.isError === undefined ? { op: 'done', turn, handle: p.toolCallId, body: p.output } : { op: 'done', turn, handle: p.toolCallId, body: p.output, err: p.isError };
    }),
  ),
];

const fromBeta = (events: BetaEvent[]): Decoded => {
  const out: Decoded = { system: '', messages: [], tools: [] };
  const byTurn = new Map<number, NeutralMessage>();
  const turn = (n: number, role: NeutralMessage['role']): NeutralMessage => {
    let m = byTurn.get(n);
    if (!m) { m = { role, parts: [] }; byTurn.set(n, m); out.messages.push(m); }
    return m;
  };
  for (const e of events) {
    if (e.op === 'sys') out.system = e.body;
    else if (e.op === 'def') out.tools.push({ name: e.id, description: e.doc, inputSchema: e.schema });
    else if (e.op === 'say') turn(e.turn, e.by === 'u' ? 'user' : 'assistant').parts.push({ type: 'text', text: e.body });
    else if (e.op === 'call') turn(e.turn, 'assistant').parts.push({ type: 'tool_call', id: e.handle, name: e.target, input: JSON.parse(e.payload) as JsonObject });
    else turn(e.turn, 'tool').parts.push(e.err === undefined ? { type: 'tool_result', toolCallId: e.handle, output: e.body } : { type: 'tool_result', toolCallId: e.handle, output: e.body, isError: e.err });
  }
  return out;
};

// Chỉ dùng trong bài kiểm: giải mã lại bản ghi dây để chứng minh không mất thông tin.
export const decodeFakeWire = (wire: FakeWire, payload: unknown): Decoded => (wire === 'alpha' ? fromAlpha(payload as AlphaWire) : fromBeta(payload as BetaEvent[]));

const estimateTokens = (text: string): number => Math.max(1, Math.ceil(text.length / 4));

const lastUserText = (messages: NeutralMessage[]): string => {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i].role !== 'user') continue;
    return messages[i].parts.map((p) => (p.type === 'text' ? p.text : '')).join('');
  }
  return '';
};

const sleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new Error('aborted')); return; }
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => { clearTimeout(timer); reject(new Error('aborted')); }, { once: true });
  });

export class FakeAiProvider implements AiProvider {
  readonly key: string;
  // Adapter giả chạy trong tiến trình, không gửi gì ra ngoài.
  readonly isExternal = false;
  readonly requests: NeutralRequest[] = [];
  readonly wirePayloads: unknown[] = [];
  private readonly wire: FakeWire;
  private readonly script: FakeStep[];
  private calls = 0;

  constructor(opts: FakeOptions = {}) {
    this.key = opts.key ?? 'fake';
    this.wire = opts.wire ?? 'alpha';
    this.script = [...(opts.script ?? [])];
  }

  async generate(req: NeutralRequest, opts: { signal?: AbortSignal } = {}): Promise<NeutralResponse> {
    this.calls += 1;
    const providerRequestId = `fake-${this.calls}`;
    this.requests.push(structuredClone(req));
    const payload = this.wire === 'alpha' ? toAlpha(req) : toBeta(req);
    this.wirePayloads.push(structuredClone(payload));

    const step = this.script.shift() ?? { text: `[fake] ${lastUserText(req.messages)}` };
    if (step.delayMs) await sleep(step.delayMs, opts.signal);
    if (step.fail) throw new AiProviderError(step.fail, this.key);

    const text = step.text ?? '';
    const toolCalls = (step.toolCalls ?? []).map((c) => ({ id: newToolCallId(), name: c.name, input: c.input }));
    return {
      text,
      toolCalls,
      finishReason: step.finishReason ?? (toolCalls.length ? 'tool_calls' : 'stop'),
      usage: { inputTokens: estimateTokens(JSON.stringify(payload)), outputTokens: estimateTokens(text + JSON.stringify(step.toolCalls ?? [])) },
      providerRequestId,
      servedModel: step.servedModel === undefined ? req.model : step.servedModel,
    };
  }
}
