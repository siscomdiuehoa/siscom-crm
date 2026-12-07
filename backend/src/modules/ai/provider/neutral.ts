import { randomUUID } from 'node:crypto';

// Định dạng trung lập của SISCOM (docs/SISCOM_AI_ARCHITECTURE_R0.md mục 6; docs/SISCOM_AI_R1_DB_PLAN.md mục 3.12).
// Mọi phần của hệ thống ngoài thư mục adapters chỉ thấy các kiểu ở tệp này. Trí nhớ được lưu theo định dạng này,
// nên đổi nhà cung cấp không phải chuyển đổi dữ liệu. Tệp này KHÔNG được chứa trường riêng của bất kỳ nhà cung cấp nào.

// Tăng số này khi đổi hình dạng nội dung đã lưu; dữ liệu cũ đọc theo phiên bản ghi kèm.
export const NEUTRAL_CONTENT_VERSION = 1;

export type NeutralRole = 'user' | 'assistant' | 'tool';

export type NeutralPart =
  | { type: 'text'; text: string }
  | { type: 'tool_call'; id: string; name: string; input: Record<string, unknown> }
  | { type: 'tool_result'; toolCallId: string; output: string; isError?: boolean };

export interface NeutralMessage {
  role: NeutralRole;
  parts: NeutralPart[];
}

export interface NeutralTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface NeutralRequest {
  model: string;
  system: string;
  messages: NeutralMessage[];
  tools: NeutralTool[];
  maxOutputTokens: number;
  temperature?: number;
  requestId: string;
}

export interface NeutralToolCall {
  id: string;
  name: string;
  input: Record<string, unknown>;
}

export type NeutralFinishReason = 'stop' | 'tool_calls' | 'max_tokens' | 'refused';

export interface NeutralResponse {
  text: string;
  toolCalls: NeutralToolCall[];
  finishReason: NeutralFinishReason;
  usage: { inputTokens: number; outputTokens: number };
  // Chỉ để ghi nhật ký lượt chạy; không bao giờ được đọc lại để dựng ngữ cảnh.
  providerRequestId: string | null;
}

// Mã lời gọi công cụ do SISCOM sinh. Mã của nhà cung cấp chỉ sống trong adapter, trong một lần gọi.
const TOOL_CALL_ID = /^tc_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TOOL_NAME = /^[a-z][a-z0-9_]{0,63}$/;
const FINISH_REASONS: NeutralFinishReason[] = ['stop', 'tool_calls', 'max_tokens', 'refused'];
const MAX_OUTPUT_TOKENS_LIMIT = 200_000;

export const newToolCallId = (): string => `tc_${randomUUID()}`;
export const isSiscomToolCallId = (v: unknown): v is string => typeof v === 'string' && TOOL_CALL_ID.test(v);

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNonNegInt = (v: unknown): boolean => typeof v === 'number' && Number.isInteger(v) && v >= 0;

// Chỉ nêu TÊN trường lạ, không bao giờ nêu giá trị (giá trị có thể là dữ liệu khách hàng).
const unknownKeys = (obj: Record<string, unknown>, allowed: string[], where: string, errors: string[]): void => {
  for (const k of Object.keys(obj)) if (!allowed.includes(k)) errors.push(`${where}: trường không thuộc định dạng trung lập: ${k}`);
};

const PART_KEYS: Record<NeutralPart['type'], string[]> = {
  text: ['type', 'text'],
  tool_call: ['type', 'id', 'name', 'input'],
  tool_result: ['type', 'toolCallId', 'output', 'isError'],
};
const PARTS_OF_ROLE: Record<NeutralRole, NeutralPart['type'][]> = {
  user: ['text'],
  assistant: ['text', 'tool_call'],
  tool: ['tool_result'],
};

// Trả về danh sách lỗi (rỗng = hợp lệ). Thông báo không chứa nội dung tin nhắn.
export function validateNeutralMessages(messages: unknown): string[] {
  const errors: string[] = [];
  if (!Array.isArray(messages) || messages.length === 0) return ['messages: phải là danh sách có ít nhất một tin nhắn'];

  const called = new Set<string>();
  const answered = new Set<string>();

  messages.forEach((m, i) => {
    const at = `messages[${i}]`;
    if (!isObject(m)) { errors.push(`${at}: phải là đối tượng`); return; }
    unknownKeys(m, ['role', 'parts'], at, errors);
    const role = m.role as NeutralRole;
    if (!(role in PARTS_OF_ROLE)) { errors.push(`${at}: vai không hợp lệ`); return; }
    if (!Array.isArray(m.parts) || m.parts.length === 0) { errors.push(`${at}: phải có ít nhất một phần nội dung`); return; }

    m.parts.forEach((p: unknown, j: number) => {
      const pat = `${at}.parts[${j}]`;
      if (!isObject(p)) { errors.push(`${pat}: phải là đối tượng`); return; }
      const type = p.type as NeutralPart['type'];
      if (!(type in PART_KEYS)) { errors.push(`${pat}: loại phần không hợp lệ`); return; }
      unknownKeys(p, PART_KEYS[type], pat, errors);
      if (!PARTS_OF_ROLE[role].includes(type)) { errors.push(`${pat}: loại phần "${type}" không dùng được cho vai "${role}"`); return; }

      if (type === 'text') {
        if (typeof p.text !== 'string') errors.push(`${pat}: text phải là chuỗi`);
      } else if (type === 'tool_call') {
        if (!isSiscomToolCallId(p.id)) errors.push(`${pat}: mã lời gọi công cụ phải do SISCOM sinh`);
        else if (called.has(p.id)) errors.push(`${pat}: mã lời gọi công cụ bị trùng`);
        else called.add(p.id);
        if (typeof p.name !== 'string' || !TOOL_NAME.test(p.name)) errors.push(`${pat}: tên công cụ sai mẫu`);
        if (!isObject(p.input)) errors.push(`${pat}: input phải là đối tượng`);
      } else {
        if (typeof p.toolCallId !== 'string' || !called.has(p.toolCallId)) errors.push(`${pat}: kết quả không ứng với lời gọi công cụ nào trước đó`);
        else if (answered.has(p.toolCallId)) errors.push(`${pat}: lời gọi công cụ đã có kết quả`);
        else answered.add(p.toolCallId);
        if (typeof p.output !== 'string') errors.push(`${pat}: output phải là chuỗi`);
        if (p.isError !== undefined && typeof p.isError !== 'boolean') errors.push(`${pat}: isError phải là true hoặc false`);
      }
    });
  });
  return errors;
}

export function validateNeutralRequest(req: unknown): string[] {
  if (!isObject(req)) return ['yêu cầu phải là đối tượng'];
  const errors: string[] = [];
  unknownKeys(req, ['model', 'system', 'messages', 'tools', 'maxOutputTokens', 'temperature', 'requestId'], 'yêu cầu', errors);

  if (typeof req.model !== 'string' || !req.model.trim()) errors.push('model: bắt buộc');
  if (typeof req.requestId !== 'string' || !req.requestId.trim()) errors.push('requestId: bắt buộc');
  if (typeof req.system !== 'string') errors.push('system: phải là chuỗi');
  const max = req.maxOutputTokens;
  if (typeof max !== 'number' || !Number.isInteger(max) || max < 1 || max > MAX_OUTPUT_TOKENS_LIMIT) errors.push(`maxOutputTokens: phải là số nguyên từ 1 đến ${MAX_OUTPUT_TOKENS_LIMIT}`);
  if (req.temperature !== undefined && (typeof req.temperature !== 'number' || !(req.temperature >= 0 && req.temperature <= 2))) errors.push('temperature: phải từ 0 đến 2');

  if (!Array.isArray(req.tools)) {
    errors.push('tools: phải là danh sách');
  } else {
    const names = new Set<string>();
    req.tools.forEach((t: unknown, i: number) => {
      const at = `tools[${i}]`;
      if (!isObject(t)) { errors.push(`${at}: phải là đối tượng`); return; }
      unknownKeys(t, ['name', 'description', 'inputSchema'], at, errors);
      if (typeof t.name !== 'string' || !TOOL_NAME.test(t.name)) errors.push(`${at}: tên công cụ sai mẫu`);
      else if (names.has(t.name)) errors.push(`${at}: tên công cụ bị trùng`);
      else names.add(t.name);
      if (typeof t.description !== 'string') errors.push(`${at}: description phải là chuỗi`);
      if (!isObject(t.inputSchema)) errors.push(`${at}: inputSchema phải là đối tượng`);
    });
  }

  const msgErrors = validateNeutralMessages(req.messages);
  errors.push(...msgErrors);
  if (!msgErrors.length) {
    const last = (req.messages as NeutralMessage[])[(req.messages as NeutralMessage[]).length - 1];
    if (last.role === 'assistant') errors.push('messages: tin nhắn cuối phải là của người dùng hoặc kết quả công cụ');
  }
  return errors;
}

// Kiểm câu trả lời của adapter so với yêu cầu đã gửi: adapter không được trả công cụ ngoài danh sách đã đưa.
export function validateNeutralResponse(res: unknown, req: NeutralRequest): string[] {
  if (!isObject(res)) return ['câu trả lời phải là đối tượng'];
  const errors: string[] = [];
  unknownKeys(res, ['text', 'toolCalls', 'finishReason', 'usage', 'providerRequestId'], 'câu trả lời', errors);

  if (typeof res.text !== 'string') errors.push('text: phải là chuỗi');
  if (!FINISH_REASONS.includes(res.finishReason as NeutralFinishReason)) errors.push('finishReason: không hợp lệ');
  if (res.providerRequestId !== null && typeof res.providerRequestId !== 'string') errors.push('providerRequestId: phải là chuỗi hoặc null');

  if (!isObject(res.usage) || !isNonNegInt(res.usage.inputTokens) || !isNonNegInt(res.usage.outputTokens)) {
    errors.push('usage: inputTokens và outputTokens phải là số nguyên không âm');
  } else {
    unknownKeys(res.usage, ['inputTokens', 'outputTokens'], 'usage', errors);
  }

  if (!Array.isArray(res.toolCalls)) {
    errors.push('toolCalls: phải là danh sách');
    return errors;
  }
  const offered = new Set(req.tools.map((t) => t.name));
  const ids = new Set<string>();
  res.toolCalls.forEach((c: unknown, i: number) => {
    const at = `toolCalls[${i}]`;
    if (!isObject(c)) { errors.push(`${at}: phải là đối tượng`); return; }
    unknownKeys(c, ['id', 'name', 'input'], at, errors);
    if (!isSiscomToolCallId(c.id)) errors.push(`${at}: mã lời gọi công cụ phải do SISCOM sinh`);
    else if (ids.has(c.id)) errors.push(`${at}: mã lời gọi công cụ bị trùng`);
    else ids.add(c.id);
    if (typeof c.name !== 'string' || !offered.has(c.name)) errors.push(`${at}: công cụ không nằm trong danh sách đã đưa cho model`);
    if (!isObject(c.input)) errors.push(`${at}: input phải là đối tượng`);
  });

  const hasCalls = res.toolCalls.length > 0;
  if (hasCalls !== (res.finishReason === 'tool_calls')) errors.push('finishReason: không khớp với việc có hay không có lời gọi công cụ');
  return errors;
}
