import type { Actor, Scope } from '../../../common/auth/actor';
import { JsonObject, JsonValue, NeutralPart, NeutralTool, NeutralToolCall, isJsonValue } from '../provider/neutral';
import { DataClass, Provenance, SourceRef, emptyProvenance, isDataClass, isRestricted, normalizeClasses, normalizeSourceRefs, sealProvenance } from './data-policy';

// Khung Agent Tools (docs/SISCOM_AI_ARCHITECTURE_R0.md mục 10.3, 13.1; docs/SISCOM_AI_R1_DB_PLAN.md mục 3.7, 3.11).
// Nguyên tắc: bảo vệ bằng mã, không bằng lời dặn trong prompt.
//   1. Model chỉ nhìn thấy công cụ mà người đang hỏi có quyền dùng.
//   2. Khi công cụ chạy, quyền được kiểm LẠI (không tin model, không tin lần kiểm trước).
//   3. Công cụ phải khai báo lớp dữ liệu và đối tượng nguồn của kết quả; không liệt kê được nguồn thì kết quả không tái dùng.
//   4. Kết quả mang lớp Restricted không được gửi ra nhà cung cấp AI: model chỉ nhận một nhãn thay thế.
//   5. PR này chỉ nhận công cụ KHÔNG có tác dụng phụ. Việc làm thay đổi dữ liệu đi qua Trung tâm duyệt (R1-6).

// Cổng quyền: mã quyền là chuỗi vì các mã `ai.*` và `knowledge.*` chỉ vào hợp đồng quyền ở PR migration (R1-2, R2).
export interface PermissionGate {
  // null = không có quyền (fail-closed).
  scopeFor(actor: Actor, permissionCode: string): Scope | null;
  canSeeClass(actor: Actor, dataClass: DataClass): boolean;
}

export interface ToolContext {
  actor: Actor;
  scope: Scope;
  signal: AbortSignal;
}

export interface ToolResult {
  // Văn bản đưa cho model. Công cụ tự chịu trách nhiệm không đưa vào đây thứ ngoài quyền của actor.
  output: string;
  // Lớp dữ liệu THỰC TẾ của kết quả; phải nằm trong các lớp công cụ đã khai báo.
  dataClasses: DataClass[];
  // Mọi đối tượng mà kết quả lấy từ đó. null = không liệt kê được (kết quả gộp) => không tái dùng.
  sourceRefs: SourceRef[] | null;
  rowCount: number;
}

export interface AgentTool<A = unknown> {
  // Mã của SISCOM, ví dụ `kb.search`. Tên đưa cho model là mã này với dấu chấm đổi thành gạch dưới.
  readonly code: string;
  readonly description: string;
  readonly inputSchema: JsonObject;
  readonly permissionCode: string;
  // Tập lớp dữ liệu tối đa công cụ có thể trả về.
  readonly dataClasses: readonly DataClass[];
  readonly hasSideEffects: false;
  // Kiểm và chuẩn hoá tham số model gửi. null = tham số không hợp lệ.
  parseArgs(input: JsonObject): A | null;
  // Tham số ghi vào nhật ký. Không khai báo thì mọi chuỗi bị che.
  redactArgs?(args: A): JsonObject;
  execute(args: A, ctx: ToolContext): Promise<ToolResult>;
}

const TOOL_CODE = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$/;
const WIRE_NAME = /^[a-z][a-z0-9_]{0,63}$/;
const PERMISSION_CODE = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;

export const toolWireName = (code: string): string => code.replace(/\./g, '_');

export class ToolRegistry {
  private readonly byCode = new Map<string, AgentTool>();
  private readonly byWire = new Map<string, AgentTool>();

  register<A>(tool: AgentTool<A>): void {
    const wire = typeof tool.code === 'string' ? toolWireName(tool.code) : '';
    if (typeof tool.code !== 'string' || !TOOL_CODE.test(tool.code) || !WIRE_NAME.test(wire)) throw new Error('TOOL_BAD_CODE');
    if (this.byCode.has(tool.code) || this.byWire.has(wire)) throw new Error('TOOL_DUPLICATE');
    if (typeof tool.permissionCode !== 'string' || !PERMISSION_CODE.test(tool.permissionCode)) throw new Error('TOOL_BAD_PERMISSION');
    if (!Array.isArray(tool.dataClasses) || !tool.dataClasses.every(isDataClass)) throw new Error('TOOL_BAD_DATA_CLASS');
    if ((tool.hasSideEffects as boolean) !== false) throw new Error('TOOL_SIDE_EFFECTS_NOT_ALLOWED');
    if (typeof tool.description !== 'string' || !isJsonValue(tool.inputSchema)) throw new Error('TOOL_BAD_SCHEMA');
    this.byCode.set(tool.code, tool as AgentTool);
    this.byWire.set(wire, tool as AgentTool);
  }

  get(code: string): AgentTool | null {
    return this.byCode.get(code) ?? null;
  }

  codes(): string[] {
    return [...this.byCode.keys()];
  }
}

export interface OfferedTool {
  tool: AgentTool;
  wireName: string;
  neutral: NeutralTool;
}

// Lần kiểm thứ nhất: dựng danh sách công cụ THEO QUYỀN của người đang hỏi. Công cụ không có quyền, hoặc có thể trả về một
// lớp dữ liệu người đó không được xem, thì KHÔNG TỒN TẠI trong lượt chạy (model không biết là có nó).
export function offerTools(registry: ToolRegistry, toolCodes: readonly string[], actor: Actor, gate: PermissionGate): OfferedTool[] {
  const out: OfferedTool[] = [];
  const seen = new Set<string>();
  for (const code of toolCodes) {
    if (seen.has(code)) continue;
    seen.add(code);
    const tool = registry.get(code);
    if (!tool) continue;
    if (gate.scopeFor(actor, tool.permissionCode) === null) continue;
    if (!tool.dataClasses.every((c) => gate.canSeeClass(actor, c))) continue;
    const wireName = toolWireName(tool.code);
    out.push({ tool, wireName, neutral: { name: wireName, description: tool.description, inputSchema: tool.inputSchema } });
  }
  return out;
}

export const TOOL_OUTCOMES = ['OK', 'DENIED', 'BAD_ARGS', 'ERROR', 'TIMEOUT', 'WITHHELD'] as const;
export type ToolOutcome = (typeof TOOL_OUTCOMES)[number];

// Một dòng nhật ký công cụ (bảng ai_tool_call). Lần bị từ chối cũng được ghi.
export interface ToolCallLog {
  toolCode: string;
  permissionCode: string;
  scope: Scope | null;
  allowed: boolean;
  outcome: ToolOutcome;
  argsRedacted: JsonObject;
  dataClasses: DataClass[];
  sourceRefs: SourceRef[];
  isReusable: boolean;
  rowCount: number;
  durationMs: number;
}

// Các câu trả về cho model khi công cụ không cho kết quả. Câu cố định: không bao giờ chứa thông điệp lỗi gốc.
export const TOOL_TEXT = {
  DENIED: 'Không có quyền dùng công cụ này.',
  BAD_ARGS: 'Tham số gọi công cụ không hợp lệ.',
  ERROR: 'Công cụ gặp lỗi.',
  TIMEOUT: 'Công cụ chạy quá thời gian cho phép.',
  WITHHELD: 'Kết quả của công cụ không dùng được.',
  RESTRICTED: '[Dữ liệu thuộc lớp hạn chế: không gửi ra nhà cung cấp AI. Người có quyền xem trực tiếp trên CRM.]',
  TRUNCATED: '\n[đã cắt bớt]',
} as const;

const MAX_REDACT_ITEMS = 50;
// Che mặc định: giữ cấu trúc và số / đúng-sai, mọi chuỗi chỉ còn độ dài (chuỗi có thể là tên khách, số điện thoại, giá).
export function redactJson(value: JsonValue, depth = 0): JsonValue {
  if (typeof value === 'string') return `[che:${value.length}]`;
  if (value === null || typeof value !== 'object') return value;
  if (depth >= 6) return '[che]';
  if (Array.isArray(value)) return value.slice(0, MAX_REDACT_ITEMS).map((v) => redactJson(v, depth + 1));
  const out: JsonObject = {};
  for (const k of Object.keys(value).slice(0, MAX_REDACT_ITEMS)) out[k] = redactJson(value[k], depth + 1);
  return out;
}

export interface ToolCallOutcome {
  part: Extract<NeutralPart, { type: 'tool_result' }>;
  log: ToolCallLog;
  provenance: Provenance;
}

class ToolTimeout extends Error {}

async function withTimeout<T>(run: (signal: AbortSignal) => Promise<T>, timeoutMs: number): Promise<T> {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new ToolTimeout());
    }, timeoutMs);
  });
  try {
    const work = Promise.resolve().then(() => run(controller.signal));
    work.catch(() => undefined);
    return await Promise.race([work, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

// Chạy MỘT lời gọi công cụ của model. Hàm này không bao giờ ném: mọi trường hợp đều trả về một kết quả cho model và một
// dòng nhật ký. Lần kiểm quyền thứ hai nằm ở đây.
export async function runToolCall(o: {
  offered: readonly OfferedTool[];
  call: NeutralToolCall;
  actor: Actor;
  gate: PermissionGate;
  timeoutMs: number;
  maxOutputChars: number;
  now?: () => number;
}): Promise<ToolCallOutcome> {
  const now = o.now ?? Date.now;
  const started = now();
  const entry = o.offered.find((t) => t.wireName === o.call.name);
  const base = (outcome: ToolOutcome, scope: Scope | null, argsRedacted: JsonObject): ToolCallOutcome => ({
    part: { type: 'tool_result', toolCallId: o.call.id, output: TOOL_TEXT[outcome as Exclude<ToolOutcome, 'OK'>], isError: true },
    log: {
      toolCode: entry?.tool.code ?? 'unknown',
      permissionCode: entry?.tool.permissionCode ?? 'unknown',
      scope,
      allowed: outcome !== 'DENIED',
      outcome,
      argsRedacted,
      dataClasses: [],
      sourceRefs: [],
      isReusable: true,
      rowCount: 0,
      durationMs: Math.max(0, now() - started),
    },
    provenance: emptyProvenance(),
  });

  // Công cụ không nằm trong danh sách đã đưa cho model: coi như bị từ chối (tầng adapter đã chặn trường hợp này một lần).
  if (!entry) return base('DENIED', null, {});
  const { tool } = entry;

  // Lần kiểm thứ hai: quyền và lớp dữ liệu, tại đúng lúc chạy.
  const scope = o.gate.scopeFor(o.actor, tool.permissionCode);
  if (scope === null || !tool.dataClasses.every((c) => o.gate.canSeeClass(o.actor, c))) return base('DENIED', scope, redactJson(o.call.input) as JsonObject);

  let args: unknown;
  let argsRedacted: JsonObject;
  try {
    args = tool.parseArgs(o.call.input);
    if (args === null || args === undefined) return base('BAD_ARGS', scope, redactJson(o.call.input) as JsonObject);
    const custom = tool.redactArgs ? tool.redactArgs(args) : null;
    argsRedacted = custom !== null && isJsonValue(custom) ? custom : (redactJson(o.call.input) as JsonObject);
  } catch {
    return base('BAD_ARGS', scope, redactJson(o.call.input) as JsonObject);
  }

  if (!Number.isInteger(o.timeoutMs) || o.timeoutMs < 1) return base('TIMEOUT', scope, argsRedacted);
  let result: ToolResult;
  try {
    result = await withTimeout((signal) => tool.execute(args, { actor: o.actor, scope, signal }), o.timeoutMs);
  } catch (e) {
    return base(e instanceof ToolTimeout ? 'TIMEOUT' : 'ERROR', scope, argsRedacted);
  }

  // Không tin kết quả của công cụ: sai hình dạng, khai lớp dữ liệu ngoài phần đã đăng ký, hay lớp người hỏi không được xem
  // thì giữ lại toàn bộ kết quả (fail-closed) — một công cụ viết sai không được thành đường rò.
  const classes = result && typeof result === 'object' ? normalizeClasses(result.dataClasses) : null;
  const valid = classes !== null && typeof result.output === 'string' && Number.isInteger(result.rowCount) && result.rowCount >= 0;
  if (!valid || !classes.every((c) => tool.dataClasses.includes(c) && o.gate.canSeeClass(o.actor, c))) return base('WITHHELD', scope, argsRedacted);

  const refs = result.sourceRefs === null ? null : normalizeSourceRefs(result.sourceRefs);
  const provenance = sealProvenance({ dataClasses: classes, sourceRefs: refs ?? [], isReusable: refs !== null });

  let output = result.output;
  if (classes.some(isRestricted)) output = TOOL_TEXT.RESTRICTED;
  else if (output.length > o.maxOutputChars) output = output.slice(0, Math.max(0, o.maxOutputChars - TOOL_TEXT.TRUNCATED.length)) + TOOL_TEXT.TRUNCATED;

  return {
    part: { type: 'tool_result', toolCallId: o.call.id, output },
    log: {
      toolCode: tool.code,
      permissionCode: tool.permissionCode,
      scope,
      allowed: true,
      outcome: 'OK',
      argsRedacted,
      dataClasses: provenance.dataClasses,
      sourceRefs: provenance.sourceRefs,
      isReusable: provenance.isReusable,
      rowCount: result.rowCount,
      durationMs: Math.max(0, now() - started),
    },
    provenance,
  };
}
