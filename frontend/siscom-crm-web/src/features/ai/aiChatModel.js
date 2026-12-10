// R1-7a: hàm thuần của trang "Hỏi AI" — không React, không DOM, không mạng, không bộ nhớ trình duyệt.
// Giao diện chỉ là cổng tiện dụng: máy chủ vẫn là nơi kiểm quyền, kiểm câu hỏi (cổng dữ liệu QĐ-11), hạn mức và mọi giới hạn.

// Quyền dùng Agent do máy chủ cấp (me.permissions). Có ít nhất một => thấy trang; danh sách Agent thật do GET /ai/agents trả.
export const AI_USE_PERMISSIONS = ['ai.sales.use', 'ai.knowledge.use'];
export const canUseAi = (can) => typeof can === 'function' && AI_USE_PERMISSIONS.some((p) => !!can(p));

// Cùng giới hạn với bộ chạy (backend DEFAULT_RUN_LIMITS.maxInputChars). Kiểm trước để khỏi gửi câu chắc chắn bị từ chối; máy chủ vẫn kiểm lại.
export const AI_INPUT_MAX = 8000;
// Hiện bộ đếm ký tự khi câu hỏi dài từ mức này.
export const AI_INPUT_COUNTER_FROM = 7000;

// D3 (kế hoạch 2.1): dòng cảnh báo cố định dưới ô nhập. Placeholder không gợi ý khách hàng / doanh thu.
export const AI_WARNING = 'Không nhập giá nhập, tiền lời, số liệu tài chính hay thông tin khách hàng thật.';
export const AI_PLACEHOLDER = 'Nhập câu hỏi cho AI…';
export const AI_HIDDEN_TEXT = 'Tin này đã bị ẩn vì anh/chị không còn quyền xem';

// Mục thanh bên: chỉ ở chế độ API và khi có quyền; đứng đầu nhóm "AI". Không quyền => thanh bên giữ nguyên.
export const AI_NAV_ITEM = { id: 'ai', label: 'Hỏi AI', icon: 'sparkles' };
export function aiNav(nav, apiOn, allowed) {
  if (!apiOn || !allowed || !Array.isArray(nav)) return nav;
  const i = nav.findIndex((n) => n && n.section === 'AI');
  return i < 0 ? nav.concat([AI_NAV_ITEM]) : [...nav.slice(0, i + 1), AI_NAV_ITEM, ...nav.slice(i + 1)];
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isConversationId = (v) => typeof v === 'string' && UUID_RE.test(v);
// p = các phần của địa chỉ sau '#/'. #/ai => danh sách; #/ai/:uuid => một cuộc trò chuyện; dạng khác => invalid (báo không tìm thấy, không gọi máy chủ).
export function parseAiRoute(p) {
  if (p.length <= 1 || (p.length === 2 && !p[1])) return { page: 'ai', convId: null };
  if (p.length === 2 && isConversationId(p[1])) return { page: 'ai', convId: p[1] };
  return { page: 'ai', convId: null, invalid: true };
}

// ───── Mã lỗi → hành động của giao diện (kế hoạch 2.1.7) ─────
// edit: giữ chữ để sửa; edit_approved: giữ chữ + nhắc bộ câu hỏi đã duyệt; new_conversation: nút mở cuộc mới; lock: khoá ô nhập tạm thời;
// reload: tải lại cuộc trò chuyện; unavailable: "AI chưa dùng được", không mời gửi lại; failed: báo lỗi, người dùng tự gửi lại;
// back: về danh sách; network: mất kết nối (không tự gửi lại, có nút tải lại); auth: luồng đăng nhập lại sẵn có.
// Câu chữ là của giao diện (không lặp lại thông điệp máy chủ), cùng nghĩa với ai-chat.service.ts. [hành động, câu chữ, thời gian khoá ms].
const KEEP = ' Câu hỏi vẫn được giữ; tải lại cuộc trò chuyện để xem máy chủ đã ghi nhận gì, rồi tự gửi lại nếu cần.';
export const AI_ERROR_ACTIONS = {
  AI_EMPTY_INPUT: ['edit', 'Câu hỏi đang trống.'],
  AI_INPUT_TOO_LONG: ['edit', 'Câu hỏi quá dài (tối đa 8.000 ký tự). Hãy rút gọn rồi gửi lại.'],
  AI_INPUT_RESTRICTED: ['edit', 'Câu hỏi có nội dung về giá nhập, lợi nhuận hoặc số liệu tài chính. AI không được xử lý loại dữ liệu này. Hãy bỏ phần đó rồi gửi lại.'],
  AI_INPUT_CHECK_FAILED: ['edit', 'Câu hỏi có loại dữ liệu bạn không được phép gửi cho AI. Hãy sửa rồi gửi lại.'],
  AI_INPUT_NOT_ALLOWED_FOR_PROVIDER: ['edit', 'Câu hỏi có loại dữ liệu không được gửi tới nhà cung cấp AI bên ngoài. Hãy sửa rồi gửi lại.'],
  AI_EGRESS_INPUT: ['edit', 'Câu hỏi không được gửi tới nhà cung cấp AI bên ngoài. Hãy sửa rồi gửi lại.'],
  AI_INPUT_NOT_APPROVED_FOR_EXTERNAL: ['edit_approved', 'Câu hỏi này chưa được phép gửi tới nhà cung cấp AI bên ngoài. Hiện chỉ gửi được các câu hỏi mẫu đã được duyệt.'],
  AI_CONVERSATION_FULL: ['new_conversation', 'Cuộc trò chuyện đã đầy. Hãy mở cuộc trò chuyện mới; câu hỏi của bạn vẫn được giữ.'],
  AI_EGRESS_HISTORY: ['new_conversation', 'Lịch sử cuộc trò chuyện này không được gửi tới nhà cung cấp AI bên ngoài. Hãy mở cuộc trò chuyện mới; câu hỏi của bạn vẫn được giữ.'],
  AI_RATE_LIMITED_MINUTE: ['lock', 'Bạn đã hỏi quá nhiều trong một phút. Ô nhập tạm khoá khoảng một phút.', 60_000],
  AI_RATE_LIMITED_DAY: ['lock', 'Bạn đã dùng hết số lượt hỏi AI của hôm nay.', Infinity],
  AI_TOO_MANY_REJECTED: ['lock', 'Bạn đã gửi quá nhiều câu hỏi bị từ chối. Ô nhập tạm khoá khoảng một phút.', 60_000],
  AI_CONVERSATION_BUSY: ['reload', 'Câu hỏi trước trong cuộc trò chuyện này vẫn đang được xử lý. Tải lại cuộc trò chuyện để xem kết quả.'],
  AI_BUDGET_EXCEEDED: ['unavailable', 'AI chưa dùng được: đã hết hạn mức dùng AI.'],
  AI_NO_GLOBAL_BUDGET: ['unavailable', 'AI chưa dùng được: hạn mức AI của hệ thống chưa được thiết lập.'],
  AI_AGENT_UNAVAILABLE: ['unavailable', 'AI chưa dùng được: Agent đang tắt.'],
  AI_PROVIDER_NOT_CONFIGURED: ['unavailable', 'AI chưa dùng được: nhà cung cấp AI chưa được cấu hình.'],
  AI_EGRESS_SYSTEM_PROMPT: ['unavailable', 'AI chưa dùng được: cấu hình Agent chưa được phép gửi tới nhà cung cấp AI bên ngoài.'],
  AI_EGRESS_TOOLS: ['unavailable', 'AI chưa dùng được: công cụ của Agent chưa được phép dùng với nhà cung cấp AI bên ngoài.'],
  AI_RUN_FAILED: ['failed', 'AI không trả lời được câu hỏi này.' + KEEP],
  AI_RUN_TIMED_OUT: ['failed', 'AI không trả lời kịp.' + KEEP],
  AI_RUN_CLOSED: ['failed', 'Lượt hỏi đã bị dừng.' + KEEP],
  AI_FORBIDDEN: ['back', 'Bạn không có quyền dùng Agent này.'],
  AI_CONVERSATION_NOT_FOUND: ['back', 'Không tìm thấy cuộc trò chuyện (đã bị xoá hoặc không thuộc về bạn).'],
  AI_AGENT_NOT_FOUND: ['back', 'Không tìm thấy Agent.'],
};
const out = (action, message, lockMs, code) => ({ action, message, lockMs: lockMs || 0, code });

// d = lỗi đã phân loại (describeRepoError: { kind, status, code, retryAfter? }). Trả { action, message, lockMs, code }.
// Bộ lọc lỗi chung của backend che mọi 5xx (trừ vài mã 503 của module khác) thành INTERNAL_ERROR: phải dựa vào mã HTTP.
// Trên API /ai, 503 chỉ đến từ Agent tắt / chưa cấu hình nhà cung cấp / chưa có hạn mức chung => "chưa dùng được"; 5xx khác => lượt hỏi lỗi.
export function classifyAiError(d) {
  const e = d || {};
  const code = typeof e.code === 'string' ? e.code : '';
  const known = Object.prototype.hasOwnProperty.call(AI_ERROR_ACTIONS, code) ? AI_ERROR_ACTIONS[code] : null;
  if (known) return out(known[0], known[1], known[2], code);
  if (e.kind === 'network') return out('network', 'Không kết nối được máy chủ. Câu hỏi có thể chưa tới máy chủ và KHÔNG được tự gửi lại; tải lại cuộc trò chuyện để kiểm tra trước khi gửi lại.', 0, code);
  if (e.status === 401 || e.kind === 'unauthenticated') return out('auth', 'Phiên đăng nhập đã hết. Hãy đăng nhập lại; câu hỏi vẫn được giữ trên ô nhập.', 0, code);
  if (e.status === 403 || e.kind === 'forbidden') return out('back', AI_ERROR_ACTIONS.AI_FORBIDDEN[1], 0, code);
  if (e.status === 404 || e.kind === 'not_found') return out('back', AI_ERROR_ACTIONS.AI_CONVERSATION_NOT_FOUND[1], 0, code);
  if (e.status === 429) { const s = Number(e.retryAfter); return out('lock', 'Gửi yêu cầu quá nhanh. Ô nhập tạm khoá một lúc.', Number.isFinite(s) && s > 0 ? Math.min(s, 600) * 1000 : 30_000, code); }
  if (e.status === 503) return out('unavailable', 'AI chưa dùng được lúc này (Agent đang tắt hoặc AI chưa được cấu hình xong). Hãy báo quản trị.', 0, code);
  if (e.status === 400 || e.status === 413 || e.kind === 'bad_request') return out('edit', 'Máy chủ không nhận câu hỏi này. Hãy sửa rồi gửi lại.', 0, code);
  return out('failed', 'AI không trả lời được câu hỏi này.' + KEEP, 0, code);
}

// Tin của máy chủ ({ seq, role, text, hidden }) => tin của khung trò chuyện ({ key, from, text, hidden, note }). Tin ẩn KHÔNG mang nội dung.
export function toPanelMessages(messages) {
  if (!Array.isArray(messages)) return [];
  return messages.filter((m) => m && (m.role === 'user' || m.role === 'assistant')).map((m, i) => {
    const from = m.role === 'user' ? 'user' : 'agent';
    const key = (m.seq != null ? 's' + m.seq : 'i' + i) + (m.local ? '-l' + i : '');
    if (m.hidden || typeof m.text !== 'string') return { key, from, text: null, hidden: true, note: '' };
    return { key, from, text: m.text, hidden: false, note: m.truncated ? 'Câu trả lời đã bị cắt bớt vì quá dài.' : '' };
  });
}
