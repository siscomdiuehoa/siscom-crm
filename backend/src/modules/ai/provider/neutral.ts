import { randomUUID } from 'node:crypto';

// Định dạng trung lập của SISCOM (docs/SISCOM_AI_ARCHITECTURE_R0.md mục 6; docs/SISCOM_AI_R1_DB_PLAN.md mục 3.12).
// Mọi phần của hệ thống ngoài thư mục adapters chỉ thấy các kiểu ở tệp này. Trí nhớ được lưu theo định dạng này,
// nên đổi nhà cung cấp không phải chuyển đổi dữ liệu. Tệp này KHÔNG được chứa trường riêng của bất kỳ nhà cung cấp nào.

// Tăng số này khi đổi hình dạng nội dung đã lưu; dữ liệu cũ đọc theo phiên bản ghi kèm.
export const NEUTRAL_CONTENT_VERSION = 1;

// Giá trị JSON thuần: ghi vào cột jsonb rồi đọc ra phải y nguyên (PR280-R1-DB-01).
export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
export type JsonObject = { [key: string]: JsonValue };

export type NeutralRole = 'user' | 'assistant' | 'tool';

export type NeutralPart =
  | { type: 'text'; text: string }
  | { type: 'tool_call'; id: string; name: string; input: JsonObject }
  | { type: 'tool_result'; toolCallId: string; output: string; isError?: boolean };

export interface NeutralMessage {
  role: NeutralRole;
  parts: NeutralPart[];
}

export interface NeutralTool {
  name: string;
  description: string;
  inputSchema: JsonObject;
}

// Ảnh đính kèm của MỘT yêu cầu (Owner chốt 22/12/2026: AI đọc ảnh yêu cầu báo giá). Cố ý KHÔNG phải một loại NeutralPart:
// tin nhắn là thứ được lưu làm trí nhớ, còn ảnh thì không bao giờ được lưu. Ảnh chỉ sống trong yêu cầu đang gửi, thuộc về
// tin của người dùng duy nhất trong yêu cầu đó.
export const NEUTRAL_IMAGE_MEDIA_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type NeutralImageMediaType = (typeof NEUTRAL_IMAGE_MEDIA_TYPES)[number];
export interface NeutralImage {
  mediaType: NeutralImageMediaType;
  // Nội dung ảnh, mã hoá base64 chuẩn (không tiền tố "data:").
  data: string;
}
export const MAX_REQUEST_IMAGES = 1;
// 3 MB ảnh gốc ~ 4 triệu ký tự base64; trần đặt rộng hơn một chút.
export const MAX_IMAGE_BASE64_CHARS = 4_200_000;

export interface NeutralRequest {
  model: string;
  system: string;
  messages: NeutralMessage[];
  tools: NeutralTool[];
  maxOutputTokens: number;
  temperature?: number;
  requestId: string;
  // Chỉ hợp lệ khi yêu cầu có đúng MỘT tin (của người dùng) và không có công cụ.
  images?: NeutralImage[];
}

export interface NeutralToolCall {
  id: string;
  name: string;
  input: JsonObject;
}

export type NeutralFinishReason = 'stop' | 'tool_calls' | 'max_tokens' | 'refused';

export interface NeutralResponse {
  text: string;
  toolCalls: NeutralToolCall[];
  finishReason: NeutralFinishReason;
  usage: { inputTokens: number; outputTokens: number };
  // Chỉ để ghi nhật ký lượt chạy; không bao giờ được đọc lại để dựng ngữ cảnh.
  providerRequestId: string | null;
  // Mã model THỰC TẾ đã trả lời, do nhà cung cấp báo (PR283-R1-AUDIT-01): có thể khác model được yêu cầu khi nhà cung cấp
  // tự chuyển sang model dự phòng. null = nhà cung cấp không báo. Chỉ để ghi nhật ký, như providerRequestId.
  servedModel: string | null;
  // Số lần adapter đã GỬI yêu cầu tới nhà cung cấp cho lời gọi này, tính cả lần thành công (PR284-R2-COST-02). Lớn hơn 1
  // nghĩa là có lần gửi trước đó không nhận được số token: lần đó có thể đã bị tính tiền. Adapter không bao giờ tự gửi
  // lại thì không cần khai; adapter có tự gửi lại mà không khai thì bộ chạy coi chi phí của lượt là chưa xác định.
  attempts?: number;
}

// ───── Hợp đồng lỗi an toàn (PR280-R1-SEC-01) ─────
// Một lỗi kiểm định dạng chỉ gồm MÃ thuộc danh sách đóng và ĐƯỜNG DẪN ghép từ tên trường cố định của định dạng cùng chỉ số.
// Không có chuỗi nào lấy từ dữ liệu được kiểm — kể cả tên trường lạ, giá trị sai, hay số lượng trường lạ — vì bất kỳ
// phần nào trong đó cũng có thể là dữ liệu khách hàng.
export const NEUTRAL_ISSUE_CODES = [
  'NOT_OBJECT',
  'NOT_LIST',
  'EMPTY',
  'UNKNOWN_FIELD',
  'REQUIRED',
  'BAD_TYPE',
  'OUT_OF_RANGE',
  'BAD_ROLE',
  'BAD_PART_TYPE',
  'PART_NOT_ALLOWED_FOR_ROLE',
  'BAD_TOOL_CALL_ID',
  'BAD_TOOL_NAME',
  'DUPLICATE',
  'NOT_JSON',
  'UNMATCHED_TOOL_RESULT',
  'TOOL_CALLS_PENDING',
  'BAD_TURN_ORDER',
  'TOOL_NOT_OFFERED',
  'BAD_FINISH_REASON',
  'FINISH_REASON_MISMATCH',
  'BAD_PROVIDER_KEY',
] as const;
export type NeutralIssueCode = (typeof NEUTRAL_ISSUE_CODES)[number];

export interface NeutralIssue {
  path: string;
  code: NeutralIssueCode;
}

const ISSUE_PATH = /^[a-zA-Z]+(?:\[\d+\]|\.[a-zA-Z]+)*$/;
const MAX_ISSUES = 50;

// Lọc một danh sách lỗi không rõ nguồn gốc về đúng hợp đồng: dựng đối tượng mới, chỉ giữ mã trong danh sách và đường dẫn đúng mẫu.
export function sanitizeIssues(raw: unknown): NeutralIssue[] {
  if (!Array.isArray(raw)) return [];
  const out: NeutralIssue[] = [];
  for (const item of raw) {
    if (out.length >= MAX_ISSUES) break;
    if (typeof item !== 'object' || item === null) continue;
    const { path, code } = item as { path?: unknown; code?: unknown };
    if (typeof path !== 'string' || path.length > 120 || !ISSUE_PATH.test(path)) continue;
    if (typeof code !== 'string' || !(NEUTRAL_ISSUE_CODES as readonly string[]).includes(code)) continue;
    out.push({ path, code: code as NeutralIssueCode });
  }
  return out;
}

// Mã lời gọi công cụ do SISCOM sinh. Mã của nhà cung cấp chỉ sống trong adapter, trong một lần gọi.
const TOOL_CALL_ID = /^tc_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TOOL_NAME = /^[a-z][a-z0-9_]{0,63}$/;
const MAX_OUTPUT_TOKENS_LIMIT = 200_000;
const MAX_JSON_DEPTH = 64;
const SERVED_MODEL = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,119}$/;

export const newToolCallId = (): string => `tc_${randomUUID()}`;
export const isSiscomToolCallId = (v: unknown): v is string => typeof v === 'string' && TOOL_CALL_ID.test(v);

// Các bảng tra dùng Map / mảng, KHÔNG dùng toán tử `in` hay chỉ số trên đối tượng thường: chuỗi như "constructor",
// "toString", "__proto__" là thuộc tính kế thừa của mọi đối tượng và sẽ lọt qua phép kiểm đó (PR280-R1-API-01).
const ROLES: readonly NeutralRole[] = ['user', 'assistant', 'tool'];
const PART_TYPES: readonly NeutralPart['type'][] = ['text', 'tool_call', 'tool_result'];
const FINISH_REASONS: readonly NeutralFinishReason[] = ['stop', 'tool_calls', 'max_tokens', 'refused'];
const PART_KEYS = new Map<NeutralPart['type'], readonly string[]>([
  ['text', ['type', 'text']],
  ['tool_call', ['type', 'id', 'name', 'input']],
  ['tool_result', ['type', 'toolCallId', 'output', 'isError']],
]);
const PARTS_OF_ROLE = new Map<NeutralRole, readonly NeutralPart['type'][]>([
  ['user', ['text']],
  ['assistant', ['text', 'tool_call']],
  ['tool', ['tool_result']],
]);

const asRole = (v: unknown): NeutralRole | null => (typeof v === 'string' && (ROLES as readonly string[]).includes(v) ? (v as NeutralRole) : null);
const asPartType = (v: unknown): NeutralPart['type'] | null => (typeof v === 'string' && (PART_TYPES as readonly string[]).includes(v) ? (v as NeutralPart['type']) : null);

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNonNegInt = (v: unknown): boolean => typeof v === 'number' && Number.isInteger(v) && v >= 0;

// JSON thuần, kiểm đệ quy: chỉ null, boolean, số hữu hạn (không phải -0), chuỗi, mảng đặc, đối tượng thường.
// Từ chối mọi thứ JSON.stringify sẽ làm mất hoặc biến đổi: undefined, hàm, symbol, bigint, NaN, Infinity, Date, Map, Set,
// Buffer, thực thể của lớp, toJSON, getter, khoá symbol, mảng thưa, vòng lặp tham chiếu, lồng quá sâu.
export function isJsonValue(value: unknown): value is JsonValue {
  const seen = new Set<object>();
  const walk = (v: unknown, depth: number): boolean => {
    if (v === null || typeof v === 'string' || typeof v === 'boolean') return true;
    if (typeof v === 'number') return Number.isFinite(v) && !Object.is(v, -0);
    if (typeof v !== 'object') return false;
    if (depth >= MAX_JSON_DEPTH || seen.has(v)) return false;

    const proto = Object.getPrototypeOf(v) as unknown;
    const isArray = Array.isArray(v);
    if (isArray ? proto !== Array.prototype : proto !== Object.prototype && proto !== null) return false;
    if (Object.getOwnPropertySymbols(v).length > 0) return false;

    const descriptors = Object.getOwnPropertyDescriptors(v) as Record<string, PropertyDescriptor>;
    const keys = Object.keys(descriptors).filter((k) => !(isArray && k === 'length'));
    if (isArray && keys.length !== (v as unknown[]).length) return false;

    seen.add(v);
    for (const k of keys) {
      const d = descriptors[k];
      if (!d.enumerable || d.get || d.set) return false;
      if (isArray && String(Number(k)) !== k) return false;
      if (!isArray && k === 'toJSON') return false;
      if (!walk(d.value, depth + 1)) return false;
    }
    seen.delete(v);
    return true;
  };
  try {
    return walk(value, 0);
  } catch {
    return false;
  }
}

const isJsonObject = (v: unknown): v is JsonObject => isObject(v) && isJsonValue(v);

type Issues = NeutralIssue[];
const push = (issues: Issues, path: string, code: NeutralIssueCode): void => {
  if (issues.length < MAX_ISSUES) issues.push({ path, code });
};
// Một lỗi cho mỗi đối tượng có trường lạ, bất kể có bao nhiêu trường lạ và tên chúng là gì.
const checkKeys = (obj: Record<string, unknown>, allowed: readonly string[], path: string, issues: Issues): void => {
  if (Object.keys(obj).some((k) => !allowed.includes(k)) || Object.getOwnPropertySymbols(obj).length > 0) push(issues, path, 'UNKNOWN_FIELD');
};
// Dữ liệu vào có thể là bất cứ thứ gì (kể cả getter ném lỗi): hàm kiểm không bao giờ ném, và không mang thông điệp lỗi gốc ra ngoài.
const guarded = (path: string, fn: (issues: Issues) => void): Issues => {
  const issues: Issues = [];
  try {
    fn(issues);
  } catch {
    return [{ path, code: 'BAD_TYPE' }];
  }
  return issues;
};

function checkMessages(messages: unknown, issues: Issues): NeutralRole | null {
  if (!Array.isArray(messages)) { push(issues, 'messages', 'NOT_LIST'); return null; }
  if (messages.length === 0) { push(issues, 'messages', 'EMPTY'); return null; }

  const everCalled = new Set<string>();
  // Lời gọi công cụ của lượt trợ lý gần nhất còn chờ kết quả (PR280-R1-API-02).
  let pending = new Set<string>();
  let prevRole: NeutralRole | null = null;

  messages.forEach((m: unknown, i: number) => {
    const at = `messages[${i}]`;
    if (!isObject(m)) { push(issues, at, 'NOT_OBJECT'); return; }
    checkKeys(m, ['role', 'parts'], at, issues);
    const role = asRole(m.role);
    if (!role) { push(issues, `${at}.role`, 'BAD_ROLE'); return; }
    const parts = m.parts;
    if (!Array.isArray(parts)) { push(issues, `${at}.parts`, 'NOT_LIST'); return; }
    if (parts.length === 0) { push(issues, `${at}.parts`, 'EMPTY'); return; }

    // Thứ tự lượt: mở đầu bằng người dùng; còn lời gọi chờ kết quả thì chỉ tin nhắn công cụ được đi tiếp;
    // tin nhắn công cụ chỉ hợp lệ khi đang có lời gọi chờ; không có hai tin nhắn trợ lý liền nhau.
    let acceptResults = role === 'tool';
    if (i === 0 && role !== 'user') {
      push(issues, at, 'BAD_TURN_ORDER');
      acceptResults = false;
    } else if (role === 'tool') {
      if (pending.size === 0) { push(issues, at, 'BAD_TURN_ORDER'); acceptResults = false; }
    } else if (pending.size > 0) {
      push(issues, at, 'TOOL_CALLS_PENDING');
      pending = new Set();
    } else if (role === 'assistant' && prevRole === 'assistant') {
      push(issues, at, 'BAD_TURN_ORDER');
    }

    const calledHere = new Set<string>();
    parts.forEach((p: unknown, j: number) => {
      const pat = `${at}.parts[${j}]`;
      if (!isObject(p)) { push(issues, pat, 'NOT_OBJECT'); return; }
      const type = asPartType(p.type);
      if (!type) { push(issues, `${pat}.type`, 'BAD_PART_TYPE'); return; }
      checkKeys(p, PART_KEYS.get(type) ?? [], pat, issues);
      if (!(PARTS_OF_ROLE.get(role) ?? []).includes(type)) { push(issues, pat, 'PART_NOT_ALLOWED_FOR_ROLE'); return; }

      if (type === 'text') {
        if (typeof p.text !== 'string') push(issues, `${pat}.text`, 'BAD_TYPE');
      } else if (type === 'tool_call') {
        if (!isSiscomToolCallId(p.id)) push(issues, `${pat}.id`, 'BAD_TOOL_CALL_ID');
        else if (everCalled.has(p.id)) push(issues, `${pat}.id`, 'DUPLICATE');
        else { everCalled.add(p.id); calledHere.add(p.id); }
        if (typeof p.name !== 'string' || !TOOL_NAME.test(p.name)) push(issues, `${pat}.name`, 'BAD_TOOL_NAME');
        if (!isJsonObject(p.input)) push(issues, `${pat}.input`, 'NOT_JSON');
      } else {
        if (acceptResults) {
          if (typeof p.toolCallId === 'string' && pending.has(p.toolCallId)) pending.delete(p.toolCallId);
          else push(issues, `${pat}.toolCallId`, 'UNMATCHED_TOOL_RESULT');
        }
        if (typeof p.output !== 'string') push(issues, `${pat}.output`, 'BAD_TYPE');
        if (p.isError !== undefined && typeof p.isError !== 'boolean') push(issues, `${pat}.isError`, 'BAD_TYPE');
      }
    });

    if (role === 'assistant') pending = calledHere;
    prevRole = role;
  });

  if (pending.size > 0) push(issues, 'messages', 'TOOL_CALLS_PENDING');
  return prevRole;
}

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
// Kiểm danh sách ảnh. Lỗi chỉ nêu vị trí và mã; không bao giờ mang dữ liệu ảnh.
function checkImages(images: unknown, issues: Issues): void {
  if (!Array.isArray(images)) { push(issues, 'images', 'NOT_LIST'); return; }
  if (images.length < 1 || images.length > MAX_REQUEST_IMAGES) { push(issues, 'images', 'OUT_OF_RANGE'); return; }
  images.forEach((img: unknown, i: number) => {
    const at = `images[${i}]`;
    if (!isObject(img)) { push(issues, at, 'NOT_OBJECT'); return; }
    checkKeys(img, ['mediaType', 'data'], at, issues);
    if (typeof img.mediaType !== 'string' || !(NEUTRAL_IMAGE_MEDIA_TYPES as readonly string[]).includes(img.mediaType)) push(issues, `${at}.mediaType`, 'BAD_TYPE');
    if (typeof img.data !== 'string' || img.data.length === 0) push(issues, `${at}.data`, 'BAD_TYPE');
    else if (img.data.length > MAX_IMAGE_BASE64_CHARS) push(issues, `${at}.data`, 'OUT_OF_RANGE');
    else if (img.data.length % 4 !== 0 || !BASE64.test(img.data)) push(issues, `${at}.data`, 'BAD_TYPE');
  });
}
// Dùng cho nơi nhận ảnh từ bên ngoài bộ chạy (kiểm trước khi làm bất cứ việc gì khác).
export function validateNeutralImages(images: unknown): NeutralIssue[] {
  return guarded('images', (issues) => { checkImages(images, issues); });
}

// Kiểm một lịch sử hội thoại đầy đủ. Trả về danh sách lỗi (rỗng = hợp lệ); không bao giờ ném.
export function validateNeutralMessages(messages: unknown): NeutralIssue[] {
  return guarded('messages', (issues) => { checkMessages(messages, issues); });
}

export function validateNeutralRequest(req: unknown): NeutralIssue[] {
  return guarded('request', (issues) => {
    if (!isObject(req)) { push(issues, 'request', 'NOT_OBJECT'); return; }
    checkKeys(req, ['model', 'system', 'messages', 'tools', 'maxOutputTokens', 'temperature', 'requestId', 'images'], 'request', issues);

    if (typeof req.model !== 'string' || !req.model.trim()) push(issues, 'model', 'REQUIRED');
    if (typeof req.requestId !== 'string' || !req.requestId.trim()) push(issues, 'requestId', 'REQUIRED');
    if (typeof req.system !== 'string') push(issues, 'system', 'BAD_TYPE');
    const max = req.maxOutputTokens;
    if (typeof max !== 'number' || !Number.isInteger(max) || max < 1 || max > MAX_OUTPUT_TOKENS_LIMIT) push(issues, 'maxOutputTokens', 'OUT_OF_RANGE');
    const temp = req.temperature;
    if (temp !== undefined && (typeof temp !== 'number' || !(temp >= 0 && temp <= 2))) push(issues, 'temperature', 'OUT_OF_RANGE');

    if (!Array.isArray(req.tools)) {
      push(issues, 'tools', 'NOT_LIST');
    } else {
      const names = new Set<string>();
      req.tools.forEach((t: unknown, i: number) => {
        const at = `tools[${i}]`;
        if (!isObject(t)) { push(issues, at, 'NOT_OBJECT'); return; }
        checkKeys(t, ['name', 'description', 'inputSchema'], at, issues);
        if (typeof t.name !== 'string' || !TOOL_NAME.test(t.name)) push(issues, `${at}.name`, 'BAD_TOOL_NAME');
        else if (names.has(t.name)) push(issues, `${at}.name`, 'DUPLICATE');
        else names.add(t.name);
        if (typeof t.description !== 'string') push(issues, `${at}.description`, 'BAD_TYPE');
        if (!isJsonObject(t.inputSchema)) push(issues, `${at}.inputSchema`, 'NOT_JSON');
      });
    }

    const before = issues.length;
    const lastRole = checkMessages(req.messages, issues);
    // Yêu cầu gửi model phải dừng ở lượt của người dùng hoặc ngay sau khi đủ kết quả công cụ.
    if (issues.length === before && lastRole === 'assistant') push(issues, 'messages', 'BAD_TURN_ORDER');

    if (req.images !== undefined) {
      // Ảnh chỉ đi với yêu cầu một tin, không công cụ: không lịch sử nào đi cùng ảnh, và model không gọi được công cụ khi đang giữ ảnh.
      const single = Array.isArray(req.messages) && req.messages.length === 1 && Array.isArray(req.tools) && req.tools.length === 0;
      if (!single) push(issues, 'images', 'BAD_TURN_ORDER');
      else checkImages(req.images, issues);
    }
  });
}

// Kiểm câu trả lời của adapter so với yêu cầu đã gửi: adapter không được trả công cụ ngoài danh sách đã đưa.
export function validateNeutralResponse(res: unknown, req: NeutralRequest): NeutralIssue[] {
  return guarded('response', (issues) => {
    if (!isObject(res)) { push(issues, 'response', 'NOT_OBJECT'); return; }
    checkKeys(res, ['text', 'toolCalls', 'finishReason', 'usage', 'providerRequestId', 'servedModel', 'attempts'], 'response', issues);
    if (res.attempts !== undefined && (typeof res.attempts !== 'number' || !Number.isInteger(res.attempts) || res.attempts < 1 || res.attempts > 10)) push(issues, 'attempts', 'BAD_TYPE');

    if (typeof res.text !== 'string') push(issues, 'text', 'BAD_TYPE');
    const finish = typeof res.finishReason === 'string' && (FINISH_REASONS as readonly string[]).includes(res.finishReason) ? res.finishReason : null;
    if (!finish) push(issues, 'finishReason', 'BAD_FINISH_REASON');
    if (res.providerRequestId !== null && typeof res.providerRequestId !== 'string') push(issues, 'providerRequestId', 'BAD_TYPE');
    if (res.servedModel !== null && (typeof res.servedModel !== 'string' || !SERVED_MODEL.test(res.servedModel))) push(issues, 'servedModel', 'BAD_TYPE');

    if (!isObject(res.usage)) {
      push(issues, 'usage', 'NOT_OBJECT');
    } else {
      checkKeys(res.usage, ['inputTokens', 'outputTokens'], 'usage', issues);
      if (!isNonNegInt(res.usage.inputTokens)) push(issues, 'usage.inputTokens', 'OUT_OF_RANGE');
      if (!isNonNegInt(res.usage.outputTokens)) push(issues, 'usage.outputTokens', 'OUT_OF_RANGE');
    }

    if (!Array.isArray(res.toolCalls)) { push(issues, 'toolCalls', 'NOT_LIST'); return; }
    const offered = new Set(req.tools.map((t) => t.name));
    const ids = new Set<string>();
    res.toolCalls.forEach((c: unknown, i: number) => {
      const at = `toolCalls[${i}]`;
      if (!isObject(c)) { push(issues, at, 'NOT_OBJECT'); return; }
      checkKeys(c, ['id', 'name', 'input'], at, issues);
      if (!isSiscomToolCallId(c.id)) push(issues, `${at}.id`, 'BAD_TOOL_CALL_ID');
      else if (ids.has(c.id)) push(issues, `${at}.id`, 'DUPLICATE');
      else ids.add(c.id);
      if (typeof c.name !== 'string' || !offered.has(c.name)) push(issues, `${at}.name`, 'TOOL_NOT_OFFERED');
      if (!isJsonObject(c.input)) push(issues, `${at}.input`, 'NOT_JSON');
    });

    if (finish && (res.toolCalls.length > 0) !== (finish === 'tool_calls')) push(issues, 'finishReason', 'FINISH_REASON_MISMATCH');
  });
}
