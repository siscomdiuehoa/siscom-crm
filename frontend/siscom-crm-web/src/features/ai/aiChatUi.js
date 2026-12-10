// R1-7a — bộ điều khiển trang "Hỏi AI" trên API /ai (không React / DOM / bộ nhớ trình duyệt). Mẫu của quotesUi.js / accountsUi.js.
// Mọi dữ liệu chỉ từ máy chủ và chỉ giữ trong bộ nhớ của trang. Lỗi => báo; KHÔNG BAO GIỜ tự gửi lại câu hỏi (API gửi tin không có
// khoá chống trùng: gửi lại có thể tạo thêm một lượt hỏi). Câu hỏi chỉ được coi là đã gửi khi máy chủ trả lời thành công.
import { AI_INPUT_MAX, classifyAiError, isConversationId } from './aiChatModel.js';

const enc = encodeURIComponent;
const EMPTY = { status: 'idle', items: [], error: null };
const NO_CONV = { status: 'idle', id: null, data: null, error: null };
const MALFORMED = { action: 'failed', message: 'Phản hồi máy chủ không hợp lệ.', lockMs: 0, code: 'MALFORMED' };
const validAgent = (a) => !!a && typeof a.code === 'string' && typeof a.name === 'string';
const validConv = (c) => !!c && typeof c === 'object' && isConversationId(c.id) && typeof c.agentCode === 'string';
const asConversation = (d) => (validConv(d) && Array.isArray(d.messages) ? { id: d.id, agentCode: d.agentCode, title: typeof d.title === 'string' ? d.title : null, createdAt: d.createdAt, lastMessageAt: d.lastMessageAt, messages: d.messages } : null);

// repo: { ai(method, path, body) }. describe: describeRepoError của lớp khách hàng.
// hooks (cho bài kiểm): now(), setTimeout(fn, ms), clearTimeout(t).
export function createAiChatController(repo, describe, hooks = {}) {
  const now = hooks.now || (() => Date.now());
  const later = hooks.setTimeout || ((fn, ms) => { const t = setTimeout(fn, ms); if (t && typeof t.unref === 'function') t.unref(); return t; });
  const cancel = hooks.clearTimeout || clearTimeout;
  let state = { agents: EMPTY, list: EMPTY, conv: NO_CONV, sending: false, creating: false, sendError: null, createError: null, lock: null };
  const subs = new Set();
  const set = (patch) => { state = { ...state, ...patch }; subs.forEach((f) => f()); };
  const req = (m, p, b) => repo.ai(m, p, b);
  // describeRepoError không giữ retryAfter: lấy thẳng từ lỗi gốc.
  const classify = (e) => classifyAiError({ ...describe(e), retryAfter: e && e.retryAfter });
  let agentsSeq = 0; let listSeq = 0; let convSeq = 0;
  let sendingNow = false; let creatingNow = false; let lockTimer = null;

  const setLock = (ms, message) => {
    if (lockTimer) { cancel(lockTimer); lockTimer = null; }
    set({ lock: { until: ms === Infinity ? Infinity : now() + ms, message } });
    if (ms !== Infinity) lockTimer = later(() => { lockTimer = null; set({ lock: null }); }, ms);
  };
  const isLocked = () => !!state.lock && (state.lock.until === Infinity || state.lock.until > now());

  const ctl = {
    getState: () => state,
    subscribe: (f) => { subs.add(f); return () => subs.delete(f); },
    isLocked,

    // GET /ai/agents. 404 = mô-đun AI chưa được nạp trên máy chủ (AI_CHAT_ENABLED khác true): trang dừng, không gọi gì thêm.
    async loadAgents() {
      const seq = ++agentsSeq;
      set({ agents: { ...state.agents, status: 'loading', error: null } });
      try {
        const data = await req('GET', '/ai/agents');
        if (seq !== agentsSeq) return;
        set({ agents: { status: 'ready', items: Array.isArray(data) ? data.filter(validAgent) : [], error: null } });
      } catch (e) {
        if (seq !== agentsSeq) return;
        const d = describe(e);
        if (d.status === 404) set({ agents: { status: 'off', items: [], error: null } });
        else set({ agents: { status: 'error', items: [], error: classify(e) } });
      }
    },

    // GET /ai/conversations (chỉ của chính người dùng, máy chủ lọc). quiet: đọc lại sau khi gửi / tạo, không hiện "đang tải".
    async loadConversations({ quiet = false } = {}) {
      const seq = ++listSeq;
      if (!quiet || state.list.status !== 'ready') set({ list: { ...state.list, status: 'loading', error: null } });
      try {
        const data = await req('GET', '/ai/conversations');
        if (seq !== listSeq) return;
        set({ list: { status: 'ready', items: Array.isArray(data) ? data.filter(validConv) : [], error: null } });
      } catch (e) {
        if (seq !== listSeq) return;
        if (quiet && state.list.status === 'ready') return; // đọc lại ngầm thất bại: giữ danh sách đang có
        set({ list: { status: 'error', items: [], error: classify(e) } });
      }
    },

    // GET /ai/conversations/:id. Mở (hoặc tải lại) một cuộc trò chuyện: xoá thông báo lỗi gửi cũ; KHÔNG gỡ khoá ô nhập.
    async open(id) {
      const seq = ++convSeq;
      const keep = state.conv.id === id ? state.conv.data : null;
      set({ conv: { status: 'loading', id, data: keep, error: null }, sendError: null });
      try {
        const data = asConversation(await req('GET', '/ai/conversations/' + enc(id)));
        if (seq !== convSeq) return;
        set({ conv: data ? { status: 'ready', id, data, error: null } : { status: 'error', id, data: keep, error: MALFORMED } });
      } catch (e) {
        if (seq !== convSeq) return;
        set({ conv: { status: 'error', id, data: keep, error: classify(e) } });
      }
    },
    reload() { return state.conv.id ? ctl.open(state.conv.id) : Promise.resolve(); },

    // POST /ai/conversations { agentCode }. Chặn bấm trùng. Thành công => { ok, id } (trang tự chuyển sang #/ai/:id).
    async create(agentCode) {
      if (creatingNow) return { ok: false, duplicate: true };
      creatingNow = true; set({ creating: true, createError: null });
      try {
        const r = await req('POST', '/ai/conversations', { agentCode });
        if (!r || !isConversationId(r.id)) { set({ createError: MALFORMED }); return { ok: false, error: MALFORMED }; }
        ctl.loadConversations({ quiet: true });
        return { ok: true, id: r.id };
      } catch (e) {
        const error = classify(e);
        set({ createError: error });
        return { ok: false, error };
      } finally { creatingNow = false; set({ creating: false }); }
    },

    // POST /ai/conversations/:id/messages { text }. Kiểm tại chỗ (trống / quá dài) trước khi gọi mạng; chặn bấm trùng và khi đang khoá.
    // Thành công => thêm câu hỏi + câu trả lời vào cuộc đang xem; người gọi mới được xoá ô nhập. Lỗi => trả lỗi đã phân loại, không thử lại.
    async send(id, raw) {
      if (sendingNow) return { ok: false, duplicate: true };
      if (isLocked()) return { ok: false, locked: true };
      const text = String(raw == null ? '' : raw).trim();
      if (!text) return { ok: false, invalid: true };
      if (text.length > AI_INPUT_MAX) { const error = classifyAiError({ code: 'AI_INPUT_TOO_LONG' }); set({ sendError: error }); return { ok: false, invalid: true, error }; }
      sendingNow = true; set({ sending: true, sendError: null });
      try {
        const r = await req('POST', '/ai/conversations/' + enc(id) + '/messages', { text });
        if (state.conv.id === id && state.conv.data) {
          const answer = r && typeof r.text === 'string' ? r.text : '';
          const messages = [...state.conv.data.messages, { role: 'user', text, local: true }, { role: 'assistant', text: answer, truncated: !!(r && r.truncated), local: true }];
          set({ conv: { ...state.conv, data: { ...state.conv.data, messages } } });
        }
        ctl.loadConversations({ quiet: true });
        return { ok: true };
      } catch (e) {
        const error = classify(e);
        if (error.action === 'lock') setLock(error.lockMs, error.message);
        else if (error.action === 'unavailable') setLock(Infinity, error.message);
        set({ sendError: error });
        return { ok: false, error };
      } finally { sendingNow = false; set({ sending: false }); }
    },

    // Người dùng sửa câu hỏi sau lỗi "sửa lại": bỏ thông báo cũ. Các lỗi khác (khoá, mở cuộc mới…) giữ nguyên.
    editedAfterError() { if (state.sendError && (state.sendError.action === 'edit' || state.sendError.action === 'edit_approved')) set({ sendError: null }); },
  };
  return ctl;
}
