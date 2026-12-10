// Run: node --test tests/aiChatUi.test.mjs   (cũng chạy trong CI qua import ở tests/accountsApiUi.test.mjs — không đổi danh sách tệp của CI).
// R1-7a: trang "Hỏi AI" trên API /ai (R1-5b-2). Máy chủ giả trả đúng hình dạng của backend (ai.controller.ts, ai-chat.service.ts và bộ lọc
// lỗi chung all-exceptions.filter.ts: { error: { code, message } }, mọi 5xx bị che thành INTERNAL_ERROR). Không mạng, không DB, không gọi AI thật.
// Chạy kèm tệp khác: dùng lại DOM giả đã cài (nếu có) thay vì cài thêm một bản.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'vite';
import React from 'react';
import { installDom, text, findAll, buttonByText, click, type, keydown, submit } from './helpers/miniDom.mjs';

const BASE = 'http://127.0.0.1:3000/api/v1';
const ON = { VITE_CRM_API_ENABLED: 'true', VITE_CRM_API_BASE: BASE };
const res = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const fail = (status, code, message = 'Thông điệp máy chủ') => res(status, { error: { code, message } });
const C1 = 'c0a80000-0000-4000-8000-000000000001';
const C2 = 'c0a80000-0000-4000-8000-000000000002';
const T0 = '2026-12-10T02:00:00.000Z'; const T1 = '2026-12-10T03:00:00.000Z';
const AGENTS = [{ code: 'sales', name: 'Sales Agent', isEnabled: true }];
const LIST = [{ id: C1, agentCode: 'sales', title: null, createdAt: T0, lastMessageAt: T1 }];
const conv = (id, messages = []) => ({ id, agentCode: 'sales', title: null, createdAt: T0, lastMessageAt: T1, messages });
const M = (seq, role, t) => ({ seq, role, text: t, hidden: false });
const PERMS = { 'ai.sales.use': 'ALL' };
const WARN = 'Không nhập giá nhập, tiền lời, số liệu tài chính hay thông tin khách hàng thật.';
const HIDDEN = 'Tin này đã bị ẩn vì anh/chị không còn quyền xem';

// opts.agents: mảng Agent hoặc một Response; opts.send(body, calls) => Response | Promise<Response> | undefined (mặc định: trả lời giả "[fake] <câu hỏi>");
// opts.network(p, method) => true: lỗi mạng (fetch ném lỗi).
const server = (opts = {}) => {
  const calls = []; const convs = { [C1]: conv(C1, opts.messages || []) };
  const f = async (url, init = {}) => {
    const method = init.method || 'GET'; const u = new URL(url); const p = u.pathname.replace('/api/v1', '') + u.search; const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ p, method, body });
    if (opts.network && opts.network(p, method)) throw new TypeError('Failed to fetch');
    if (method === 'GET' && p === '/ai/agents') return opts.agents && !Array.isArray(opts.agents) ? opts.agents : res(200, { data: opts.agents || AGENTS });
    if (method === 'GET' && p.split('?')[0] === '/ai/conversations') return res(200, { data: LIST });
    if (method === 'POST' && p === '/ai/conversations') { convs[C2] = conv(C2); return res(201, { data: { id: C2, agentCode: body.agentCode, createdAt: T1 } }); }
    const m = /^\/ai\/conversations\/([0-9a-f-]{36})(\/messages)?$/.exec(p);
    if (m && method === 'GET' && !m[2]) return convs[m[1]] ? res(200, { data: convs[m[1]] }) : fail(404, 'AI_CONVERSATION_NOT_FOUND', 'Không tìm thấy cuộc trò chuyện.');
    if (m && method === 'POST' && m[2]) {
      const r = opts.send && opts.send(body, calls);
      if (r) return r;
      return res(200, { data: { runId: 'r-' + calls.length, text: '[fake] ' + body.text, truncated: false, dataClasses: [] } });
    }
    return fail(404, 'NOT_FOUND', 'Không tìm thấy đường dẫn yêu cầu.');
  };
  f.calls = calls;
  f.posts = () => calls.filter((c) => c.method === 'POST' && /\/messages$/.test(c.p));
  return f;
};
const deferred = () => { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };

let vite; let dom; let ownDom = false; let createCustomerApiUi; let createCustomerApi; let readApiConfig; let AiChatRoute; let ChatPanel; let model; let createRoot; let act;
const doc = () => globalThis.document;
describe('Hỏi AI R1-7a — giao diện', () => {
  before(async () => {
    if (!globalThis.document) { dom = installDom(); ownDom = true; }
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    vite = await createServer({ configFile: new URL('../vite.config.js', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'), server: { middlewareMode: true, hmr: false, watch: null }, appType: 'custom', logLevel: 'silent', clearScreen: false });
    ({ createCustomerApiUi } = await vite.ssrLoadModule('/src/features/customers/customerApiUi.js'));
    ({ createCustomerApi, readApiConfig } = await vite.ssrLoadModule('/src/data/api/customerApiClient.js'));
    ({ AiChatRoute } = await vite.ssrLoadModule('/src/features/ai/AiChatPage.jsx'));
    ({ ChatPanel } = await vite.ssrLoadModule('/src/ds/ai/ChatPanel.jsx'));
    model = await vite.ssrLoadModule('/src/features/ai/aiChatModel.js');
    ({ createRoot } = await import('react-dom/client'));
    ({ act } = await import('react'));
  });
  after(async () => { if (vite) await vite.close(); if (ownDom && dom) dom.restore(); });

  const flush = () => act(async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)); });
  const doAct = async (fn) => { await act(async () => { await fn(); }); await flush(); };
  async function mount(f, { convId = null, mobile = false, perms = PERMS, allowed = true } = {}) {
    const ctl = createCustomerApiUi({ env: ON, fetchImpl: f }); const nav = []; const toasts = [];
    const ui = { customerApi: ctl, navigate: (p) => nav.push(p), toast: (t) => toasts.push(t), mobile, me: { employeeId: 'e-me', permissions: perms }, can: (p) => !!perms[p] };
    const container = doc().createElement('div'); doc().body.appendChild(container); const root = createRoot(container);
    const go = async (id, invalid = false) => { await act(async () => { root.render(React.createElement(AiChatRoute, { ui, convId: id, invalid, allowed })); }); await flush(); await flush(); };
    await go(convId);
    return { ui, nav, toasts, container, go, unmount: async () => { await act(async () => root.unmount()); doc().body.removeChild(container); } };
  }
  const box = (c) => findAll(c, (e) => e.tagName === 'TEXTAREA')[0];
  const sendBtn = (c) => findAll(c, (e) => e.tagName === 'BUTTON' && e.attributes['aria-label'] === 'Gửi')[0];
  const ask = async (c, t) => { await doAct(() => type(box(c), t)); await doAct(() => click(sendBtn(c))); };

  // ───── 1. Không có quyền ─────
  it('1. không có quyền AI: thanh bên không có mục "Hỏi AI", vào #/ai thấy "không có quyền" và không gọi /ai', async () => {
    const NAV = [{ section: 'AI' }, { id: 'agents', label: 'Quản lý AI Agent', icon: 'bot' }];
    assert.equal(model.canUseAi((p) => p === 'ai.sales.use'), true);
    assert.equal(model.canUseAi((p) => p === 'ai.knowledge.use'), true);
    assert.equal(model.canUseAi((p) => p === 'ai.audit.read'), false);
    assert.equal(model.canUseAi(null), false);
    assert.deepEqual(model.aiNav(NAV, true, false), NAV, 'không quyền => thanh bên giữ nguyên');
    assert.deepEqual(model.aiNav(NAV, false, true), NAV, 'chế độ demo => thanh bên giữ nguyên');
    const withAi = model.aiNav(NAV, true, true);
    assert.equal(withAi.filter((n) => n.id === 'ai').length, 1);
    assert.equal(withAi.findIndex((n) => n.id === 'ai'), 1, 'mục "Hỏi AI" đứng đầu nhóm AI');
    assert.equal(withAi.find((n) => n.id === 'ai').label, 'Hỏi AI');
    const f = server();
    const h = await mount(f, { allowed: false, perms: {} });
    assert.match(text(h.container), /Không có quyền dùng AI/);
    assert.equal(box(h.container), undefined);
    assert.equal(f.calls.length, 0, 'không gọi máy chủ');
    await h.unmount();
  });

  it('1b. địa chỉ #/ai: phân tích đúng; mã cuộc trò chuyện sai dạng => không gọi máy chủ', async () => {
    assert.deepEqual(model.parseAiRoute(['ai']), { page: 'ai', convId: null });
    assert.deepEqual(model.parseAiRoute(['ai', C1]), { page: 'ai', convId: C1 });
    assert.deepEqual(model.parseAiRoute(['ai', 'xyz']), { page: 'ai', convId: null, invalid: true });
    assert.deepEqual(model.parseAiRoute(['ai', C1, 'messages']), { page: 'ai', convId: null, invalid: true });
    const f = server();
    const h = await mount(f);
    await h.go(null, true);
    assert.match(text(h.container), /Không tìm thấy cuộc trò chuyện/);
    assert.equal(f.calls.filter((c) => /^\/ai\/conversations\//.test(c.p)).length, 0);
    await h.unmount();
  });

  it('1c. App thật: có quyền => mục "Hỏi AI" + nút "Trợ lý AI" mở #/ai; không quyền => không mục, không nút, #/ai "không có quyền", không gọi /ai', async () => {
    // Các biến toàn cục App cần (như tests/customerApiUiNavigation.test.mjs); trả lại nguyên trạng sau bài.
    const win = globalThis.window; const d = doc();
    const saved = { loc: Object.getOwnPropertyDescriptor(globalThis, 'location'), ls: Object.getOwnPropertyDescriptor(globalThis, 'localStorage'), wl: win.location, mm: win.matchMedia, iw: win.innerWidth, ae: win.addEventListener, re: win.removeEventListener, qs: d.querySelector };
    let hash = '#/dashboard'; const listeners = {};
    win.addEventListener = (t, fn) => { (listeners[t] = listeners[t] || []).push(fn); };
    win.removeEventListener = (t, fn) => { listeners[t] = (listeners[t] || []).filter((x) => x !== fn); };
    win.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
    win.innerWidth = 1440;
    d.querySelector = () => null;
    const loc = { search: '', get hash() { return hash; }, set hash(v) { hash = String(v).startsWith('#') ? String(v) : '#' + v; (listeners.hashchange || []).slice().forEach((fn) => fn({ type: 'hashchange' })); } };
    Object.defineProperty(globalThis, 'location', { value: loc, configurable: true, writable: true }); win.location = loc;
    const store = {};
    Object.defineProperty(globalThis, 'localStorage', { value: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } }, configurable: true, writable: true });
    try {
      const { default: App } = await vite.ssrLoadModule('/src/App.jsx');
      for (const allowed of [true, false]) {
        hash = '#/dashboard';
        const f = server();
        const ST = { status: 'AUTHENTICATED', me: { fullName: 'Người thử', code: 'NV-9', roles: ['sales'], employeeId: 'e-me', permissions: allowed ? { 'ai.sales.use': 'ALL' } : { 'customer.read': 'OWN' } } };
        const session = { getState: () => ST, subscribe: () => () => {}, logout() {} };
        const container = d.createElement('div'); d.body.appendChild(container); const root = createRoot(container);
        await act(async () => { root.render(React.createElement(App, { session, customerApi: createCustomerApiUi({ env: ON, fetchImpl: f }) })); });
        await flush();
        const navAi = () => findAll(container, (e) => e.tagName === 'BUTTON' && /sg-nav-item/.test(e.attributes.class || '') && text(e) === 'Hỏi AI')[0];
        const askAi = buttonByText(container, /Trợ lý AI/);
        if (allowed) {
          assert.ok(navAi(), 'có mục "Hỏi AI" trên thanh bên');
          assert.ok(askAi, 'có nút "Trợ lý AI" trên thanh trên');
          assert.equal(f.calls.length, 0, 'chưa vào trang thì chưa gọi /ai');
          await doAct(() => click(askAi));
          assert.equal(hash, '#/ai');
          assert.deepEqual(f.calls.slice(0, 2).map((c) => c.p), ['/ai/agents', '/ai/conversations']);
          assert.ok(buttonByText(container, /Cuộc trò chuyện mới/));
          assert.equal(findAll(container, (e) => e.attributes['aria-label'] === 'Nội dung tin nhắn' && e.tagName === 'INPUT').length, 0, 'khung chat demo không hiện ở chế độ API');
        } else {
          assert.equal(navAi(), undefined, 'không quyền: không có mục "Hỏi AI"');
          assert.equal(askAi, undefined, 'không quyền: không có nút "Trợ lý AI"');
          await doAct(() => { loc.hash = '#/ai'; });
          assert.match(text(container), /Không có quyền dùng AI/);
          assert.equal(f.calls.filter((c) => c.p.startsWith('/ai')).length, 0, 'không gọi /ai');
        }
        await act(async () => root.unmount()); d.body.removeChild(container);
      }
    } finally {
      for (const [k, desc] of [['location', saved.loc], ['localStorage', saved.ls]]) { if (desc) Object.defineProperty(globalThis, k, desc); else delete globalThis[k]; }
      win.location = saved.wl; win.addEventListener = saved.ae; win.removeEventListener = saved.re;
      for (const [o, k, v] of [[win, 'matchMedia', saved.mm], [win, 'innerWidth', saved.iw], [d, 'querySelector', saved.qs]]) { if (v === undefined) delete o[k]; else o[k] = v; }
    }
  });

  // ───── 2. Máy chủ chưa bật AI ─────
  it('2. /ai/agents trả 404: báo "AI chưa được bật trên máy chủ này", không gọi thêm', async () => {
    const f = server({ agents: fail(404, 'NOT_FOUND', 'Không tìm thấy đường dẫn yêu cầu.') });
    const h = await mount(f, { convId: C1 });
    assert.match(text(h.container), /AI chưa được bật trên máy chủ này/);
    assert.deepEqual(f.calls.map((c) => c.p), ['/ai/agents'], 'chỉ một lời gọi');
    assert.equal(box(h.container), undefined);
    await h.unmount();
  });

  // ───── 3. Luồng chính ─────
  it('3. tạo cuộc trò chuyện → gửi → câu trả lời hiện ra; ô nhập chỉ được xoá SAU khi máy chủ nhận', async () => {
    const gate = deferred();
    const f = server({ send: () => gate.promise });
    const h = await mount(f);
    assert.ok(text(h.container).includes(WARN), 'dòng cảnh báo D3');
    assert.doesNotMatch(text(h.container), /doanh thu/i);
    await doAct(() => click(buttonByText(h.container, /Cuộc trò chuyện mới/)));
    assert.deepEqual(f.calls.filter((c) => c.method === 'POST').map((c) => [c.p, c.body]), [['/ai/conversations', { agentCode: 'sales' }]]);
    assert.deepEqual(h.nav, ['/ai/' + C2]);
    await h.go(C2);
    assert.ok(box(h.container), 'có ô nhập');
    assert.doesNotMatch(box(h.container).attributes.placeholder || '', /doanh thu|khách hàng/i, 'placeholder không gợi ý dữ liệu khách hàng / doanh thu');
    await ask(h.container, '  Xin chào  ');
    assert.deepEqual(f.posts().map((c) => [c.p, c.body]), [['/ai/conversations/' + C2 + '/messages', { text: 'Xin chào' }]]);
    assert.equal(box(h.container).value, '  Xin chào  ', 'đang chờ máy chủ: chưa xoá ô nhập');
    assert.equal(box(h.container).disabled, true, 'đang chờ: khoá ô nhập');
    await doAct(async () => { gate.resolve(res(200, { data: { runId: 'r1', text: '[fake] Xin chào', truncated: false, dataClasses: [] } })); });
    assert.equal(box(h.container).value, '', 'máy chủ đã nhận: xoá ô nhập');
    assert.equal(box(h.container).disabled, false);
    const t = text(h.container);
    assert.ok(t.indexOf('Xin chào') < t.indexOf('[fake] Xin chào'), 'câu hỏi rồi câu trả lời');
    assert.equal(f.posts().length, 1);
    await h.unmount();
  });

  it('3b. Enter gửi, Shift+Enter không gửi; câu hỏi > 8.000 ký tự hoặc trống không gọi mạng', async () => {
    const f = server();
    const h = await mount(f, { convId: C1 });
    await doAct(() => type(box(h.container), 'Dòng 1'));
    await doAct(() => keydown(box(h.container), 'Enter', { shiftKey: true }));
    assert.equal(f.posts().length, 0, 'Shift+Enter: xuống dòng, không gửi');
    await doAct(() => keydown(box(h.container), 'Enter', { isComposing: true }));
    assert.equal(f.posts().length, 0, 'đang gõ dấu (IME): không gửi');
    await doAct(() => keydown(box(h.container), 'Enter'));
    assert.equal(f.posts().length, 1, 'Enter: gửi');
    await ask(h.container, 'x'.repeat(8001));
    assert.equal(f.posts().length, 1, 'quá dài: không gọi mạng');
    assert.match(text(h.container), /Câu hỏi quá dài/);
    assert.equal(box(h.container).value.length, 8001, 'giữ nguyên chữ để sửa');
    await ask(h.container, '   ');
    assert.equal(f.posts().length, 1, 'trống: không gọi mạng');
    await h.unmount();
  });

  // ───── 4. Câu hỏi bị từ chối vì nội dung ─────
  it('4. INPUT_RESTRICTED: giữ nguyên chữ để sửa, hiện thông báo, không tự gửi lại', async () => {
    const f = server({ send: () => fail(422, 'AI_INPUT_RESTRICTED', 'Câu hỏi có nội dung về giá nhập, lợi nhuận hoặc số liệu tài chính. AI không được xử lý loại dữ liệu này.') });
    const h = await mount(f, { convId: C1 });
    await ask(h.container, 'Giá nhập ống gió là bao nhiêu?');
    assert.match(text(h.container), /giá nhập, lợi nhuận hoặc số liệu tài chính/);
    assert.equal(box(h.container).value, 'Giá nhập ống gió là bao nhiêu?');
    assert.equal(box(h.container).disabled, false, 'được sửa và gửi lại bằng tay');
    await flush();
    assert.equal(f.posts().length, 1, 'không tự gửi lại');
    await h.unmount();
  });

  // ───── 5. Cuộc trò chuyện đầy ─────
  for (const code of ['AI_CONVERSATION_FULL', 'AI_EGRESS_HISTORY']) {
    it('5. ' + code + ': nút "Mở cuộc trò chuyện mới" tạo cuộc mới, chuyển sang và giữ câu hỏi', async () => {
      const f = server({ send: (body, calls) => (calls.some((c) => c.p.includes(C2)) ? undefined : fail(code === 'AI_EGRESS_HISTORY' ? 422 : 409, code)) });
      const h = await mount(f, { convId: C1 });
      await ask(h.container, 'Câu hỏi dài dòng');
      const b = buttonByText(h.container, /Mở cuộc trò chuyện mới/);
      assert.ok(b, 'có nút mở cuộc mới');
      await doAct(() => click(b));
      assert.deepEqual(f.calls.filter((c) => c.p === '/ai/conversations' && c.method === 'POST').map((c) => c.body), [{ agentCode: 'sales' }]);
      assert.deepEqual(h.nav, ['/ai/' + C2]);
      await h.go(C2);
      assert.equal(box(h.container).value, 'Câu hỏi dài dòng', 'giữ câu hỏi để gửi trong cuộc mới');
      assert.equal(buttonByText(h.container, /Mở cuộc trò chuyện mới/), undefined, 'lỗi cũ đã được xoá');
      await doAct(() => click(sendBtn(h.container)));
      assert.equal(f.posts().length, 2);
      assert.equal(f.posts()[1].p, '/ai/conversations/' + C2 + '/messages');
      await h.unmount();
    });
  }

  // ───── 6. Hỏi quá nhanh ─────
  it('6. RATE_LIMITED_MINUTE: khoá ô nhập tạm thời, không tự gửi lại', async () => {
    const f = server({ send: () => fail(429, 'AI_RATE_LIMITED_MINUTE', 'Bạn đã hỏi quá nhiều trong một phút. Hãy thử lại sau.') });
    const h = await mount(f, { convId: C1 });
    await ask(h.container, 'Câu hỏi');
    assert.match(text(h.container), /quá nhiều trong một phút/);
    assert.equal(box(h.container).disabled, true, 'khoá ô nhập');
    assert.equal(sendBtn(h.container).disabled, true, 'khoá nút gửi');
    assert.equal(box(h.container).value, 'Câu hỏi');
    await doAct(() => keydown(box(h.container), 'Enter'));
    assert.equal(f.posts().length, 1);
    await h.unmount();
  });

  // ───── 7. Mất mạng ─────
  it('7. mất mạng khi gửi: không gửi lần hai, có nút "Tải lại cuộc trò chuyện"', async () => {
    const f = server({ network: (p, method) => method === 'POST' && p.endsWith('/messages') });
    const h = await mount(f, { convId: C1 });
    await ask(h.container, 'Câu hỏi');
    await flush();
    assert.equal(f.posts().length, 1, 'không tự gửi lại');
    assert.match(text(h.container), /Không kết nối được máy chủ/);
    assert.equal(box(h.container).value, 'Câu hỏi', 'giữ câu hỏi');
    const reload = buttonByText(h.container, /Tải lại cuộc trò chuyện/);
    assert.ok(reload);
    const gets = () => f.calls.filter((c) => c.method === 'GET' && c.p === '/ai/conversations/' + C1).length;
    const n0 = gets();
    await doAct(() => click(reload));
    assert.equal(gets(), n0 + 1, 'tải lại = một lời đọc');
    assert.equal(f.posts().length, 1, 'tải lại không gửi câu hỏi');
    await h.unmount();
  });

  // ───── 8. Bấm hai lần ─────
  it('8. bấm gửi hai lần liên tiếp: chỉ một POST', async () => {
    const gate = deferred();
    const f = server({ send: () => gate.promise });
    const h = await mount(f, { convId: C1 });
    await doAct(() => type(box(h.container), 'Một lần thôi'));
    const b = sendBtn(h.container);
    await act(async () => { click(b); click(b); keydown(box(h.container), 'Enter'); });
    await flush();
    assert.equal(f.posts().length, 1);
    await doAct(async () => { gate.resolve(res(200, { data: { runId: 'r1', text: 'ok', truncated: false, dataClasses: [] } })); });
    assert.equal(f.posts().length, 1);
    await h.unmount();
  });

  // ───── 9. Tin bị ẩn ─────
  it('9. tin bị ẩn: hiện dòng "Tin này đã bị ẩn…", không có nội dung', async () => {
    const f = server({ messages: [M(1, 'user', 'Câu hỏi cũ'), { seq: 2, role: 'assistant', text: null, hidden: true }, M(3, 'assistant', 'Trả lời được xem')] });
    const h = await mount(f, { convId: C1 });
    const t = text(h.container);
    assert.ok(t.includes(HIDDEN));
    assert.match(t, /Câu hỏi cũ/);
    assert.match(t, /Trả lời được xem/);
    assert.doesNotMatch(t, /null|undefined/);
    await h.unmount();
  });

  // ───── 10. Cổng đường dẫn ─────
  it('10. cổng aiRequest chỉ cho đúng 5 đường dẫn /ai (đúng phương thức), từ chối trước khi gọi mạng', async () => {
    const f = server();
    const api = createCustomerApi(readApiConfig(ON), f);
    const ok = [['GET', '/ai/agents'], ['GET', '/ai/conversations'], ['GET', '/ai/conversations?agentCode=sales'], ['GET', '/ai/conversations?agentCode=knowledge'], ['POST', '/ai/conversations', { agentCode: 'sales' }], ['GET', '/ai/conversations/' + C1], ['POST', '/ai/conversations/' + C1 + '/messages', { text: 'a' }]];
    for (const [m, p, b] of ok) await api.aiRequest(m, p, b);
    assert.equal(f.calls.length, ok.length);
    const bad = [['GET', '/customers'], ['GET', '/ai/agents/x'], ['POST', '/ai/agents'], ['DELETE', '/ai/conversations/' + C1], ['PUT', '/ai/conversations/' + C1], ['PATCH', '/ai/conversations/' + C1],
      ['GET', '/ai/conversations/' + C1 + '/messages'], ['POST', '/ai/conversations/not-a-uuid/messages'], ['GET', '/ai/conversations/' + C1 + '/../../../customers'], ['GET', '/ai//agents'],
      ['GET', '/ai/conversations?agentCode=evil'], ['GET', '/ai/conversations?agentCode=sales&x=1'], ['POST', '/ai/conversations/' + C1], ['GET', '/AI/agents'], ['GET', 'http://evil.test/ai/agents']];
    for (const [m, p] of bad) await assert.rejects(() => api.aiRequest(m, p), /Đường dẫn API AI không hợp lệ/, m + ' ' + p);
    assert.equal(f.calls.length, ok.length, 'không lời gọi mạng nào cho đường dẫn bị từ chối');
  });

  // ───── 11. Không lưu gì trên trình duyệt ─────
  it('11. không ghi localStorage / sessionStorage (cả luồng lỗi), mã nguồn trang AI không dùng bộ nhớ trình duyệt', async () => {
    const writes = [];
    const spy = (name) => ({ getItem: () => null, setItem: (k) => writes.push(name + ':' + k), removeItem: (k) => writes.push(name + ':-' + k), clear: () => writes.push(name + ':clear'), key: () => null, length: 0 });
    const prev = { l: Object.getOwnPropertyDescriptor(globalThis, 'localStorage'), s: Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage') };
    Object.defineProperty(globalThis, 'localStorage', { value: spy('local'), configurable: true, writable: true });
    Object.defineProperty(globalThis, 'sessionStorage', { value: spy('session'), configurable: true, writable: true });
    try {
      let n = 0;
      const f = server({ send: () => (++n === 1 ? fail(422, 'AI_INPUT_RESTRICTED') : undefined) });
      const h = await mount(f, { convId: C1 });
      await ask(h.container, 'Câu một');
      await ask(h.container, 'Câu hai');
      assert.match(text(h.container), /\[fake\] Câu hai/);
      await h.unmount();
      assert.deepEqual(writes, []);
    } finally {
      for (const [k, d] of [['localStorage', prev.l], ['sessionStorage', prev.s]]) { if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k]; }
    }
    const dir = new URL('../src/features/ai/', import.meta.url);
    for (const name of readdirSync(dir)) {
      const src = readFileSync(new URL(name, dir), 'utf8');
      assert.doesNotMatch(src, /localStorage|sessionStorage|indexedDB|document\.cookie/, name);
    }
  });

  // ───── 12. Điện thoại ─────
  it('12. điện thoại: hai màn hình — danh sách (không ô nhập) và trò chuyện (có nút quay lại, không danh sách)', async () => {
    const f = server({ messages: [M(1, 'user', 'Hỏi trên điện thoại')] });
    const h = await mount(f, { mobile: true });
    assert.ok(buttonByText(h.container, /Cuộc trò chuyện mới/), 'màn danh sách có nút tạo mới');
    assert.equal(box(h.container), undefined, 'màn danh sách không có ô nhập');
    const entry = findAll(h.container, (e) => e.tagName === 'BUTTON' && e.attributes['data-conv'] === C1)[0];
    assert.ok(entry, 'có mục cuộc trò chuyện');
    await doAct(() => click(entry));
    assert.deepEqual(h.nav, ['/ai/' + C1]);
    await h.go(C1);
    assert.ok(box(h.container), 'màn trò chuyện có ô nhập');
    assert.equal(findAll(h.container, (e) => e.attributes['data-conv'] === C1).length, 0, 'màn trò chuyện không có danh sách');
    const back = findAll(h.container, (e) => e.tagName === 'BUTTON' && e.attributes['aria-label'] === 'Về danh sách cuộc trò chuyện')[0];
    assert.ok(back);
    await doAct(() => click(back));
    assert.deepEqual(h.nav, ['/ai/' + C1, '/ai']);
    await h.unmount();
    // Máy tính: hai cột cùng lúc.
    const g = server();
    const d = await mount(g, { convId: C1 });
    assert.ok(box(d.container));
    assert.equal(findAll(d.container, (e) => e.attributes['data-conv'] === C1).length, 1);
    await d.unmount();
  });

  // ───── 13. ChatPanel bản demo không đổi ─────
  it('13. ChatPanel mặc định (bản demo): giữ ô nhập một dòng, placeholder, nút đính kèm/lịch sử, xoá ô nhập ngay và tự thêm tin', async () => {
    const sent = [];
    const container = doc().createElement('div'); doc().body.appendChild(container); const root = createRoot(container);
    await act(async () => { root.render(React.createElement(ChatPanel, { messages: [{ from: 'agent', text: 'Chào', time: '08:30' }], onSend: (t) => { sent.push(t); return Promise.resolve({ text: 'Đáp ' + t }); } })); });
    const input = findAll(container, (e) => e.tagName === 'INPUT')[0];
    assert.ok(input);
    assert.equal(input.attributes.placeholder, 'Hỏi AI về khách hàng, dự án, doanh thu…');
    assert.equal(findAll(container, (e) => e.tagName === 'TEXTAREA').length, 0);
    assert.equal(findAll(container, (e) => e.attributes['aria-label'] === 'Đính kèm').length, 1);
    assert.equal(findAll(container, (e) => e.attributes['aria-label'] === 'Lịch sử').length, 1);
    assert.match(text(container), /AI có thể sai sót/);
    await doAct(() => type(input, 'abc'));
    await doAct(() => submit(findAll(container, (e) => e.tagName === 'FORM')[0]));
    assert.deepEqual(sent, ['abc']);
    assert.equal(input.value, '');
    assert.match(text(container), /Đáp abc/);
    await act(async () => root.unmount()); doc().body.removeChild(container);
  });

  // ───── Thêm: lỗi 5xx bị che, Agent tắt, bảng mã ─────
  it('14. lỗi 5xx bị che thành INTERNAL_ERROR: 503 => "AI chưa dùng được" (không mời gửi lại); 502/504 => báo lỗi + "Tải lại cuộc trò chuyện"', async () => {
    const f = server({ send: () => fail(503, 'INTERNAL_ERROR', 'Lỗi hệ thống. Vui lòng thử lại sau.') });
    const h = await mount(f, { convId: C1 });
    await ask(h.container, 'Câu hỏi');
    assert.match(text(h.container), /AI chưa dùng được/);
    assert.doesNotMatch(text(h.container), /thử lại/i, 'không mời gửi lại');
    assert.equal(box(h.container).disabled, true);
    await h.unmount();
    for (const status of [502, 504]) {
      const g = server({ send: () => fail(status, 'INTERNAL_ERROR', 'Lỗi hệ thống. Vui lòng thử lại sau.') });
      const k = await mount(g, { convId: C1 });
      await ask(k.container, 'Câu hỏi');
      assert.match(text(k.container), /AI không trả lời được/);
      assert.ok(buttonByText(k.container, /Tải lại cuộc trò chuyện/));
      assert.equal(box(k.container).value, 'Câu hỏi');
      assert.equal(box(k.container).disabled, false, 'người dùng tự gửi lại bằng tay');
      assert.equal(g.posts().length, 1);
      await k.unmount();
    }
  });

  it('15. Agent đang tắt: khoá ô nhập và nút tạo cuộc mới, nói rõ lý do', async () => {
    const f = server({ agents: [{ code: 'sales', name: 'Sales Agent', isEnabled: false }] });
    const h = await mount(f, { convId: C1 });
    assert.match(text(h.container), /Agent đang tắt/);
    assert.equal(box(h.container).disabled, true);
    assert.equal(buttonByText(h.container, /Cuộc trò chuyện mới/).disabled, true);
    await doAct(() => keydown(box(h.container), 'Enter'));
    assert.equal(f.posts().length, 0);
    await h.unmount();
  });

  it('16. bảng mã lỗi → hành động (kế hoạch 2.1.7) phủ đủ mọi mã backend trả ra', () => {
    const want = {
      INPUT_RESTRICTED: 'edit', INPUT_CHECK_FAILED: 'edit', INPUT_NOT_ALLOWED_FOR_PROVIDER: 'edit', EGRESS_INPUT: 'edit', EMPTY_INPUT: 'edit', INPUT_TOO_LONG: 'edit',
      INPUT_NOT_APPROVED_FOR_EXTERNAL: 'edit_approved', CONVERSATION_FULL: 'new_conversation', EGRESS_HISTORY: 'new_conversation',
      RATE_LIMITED_MINUTE: 'lock', RATE_LIMITED_DAY: 'lock', TOO_MANY_REJECTED: 'lock', CONVERSATION_BUSY: 'reload',
      BUDGET_EXCEEDED: 'unavailable', NO_GLOBAL_BUDGET: 'unavailable', AGENT_UNAVAILABLE: 'unavailable', PROVIDER_NOT_CONFIGURED: 'unavailable', EGRESS_SYSTEM_PROMPT: 'unavailable', EGRESS_TOOLS: 'unavailable',
      RUN_FAILED: 'failed', RUN_TIMED_OUT: 'failed', RUN_CLOSED: 'failed', FORBIDDEN: 'back', CONVERSATION_NOT_FOUND: 'back', AGENT_NOT_FOUND: 'back',
    };
    for (const [c, a] of Object.entries(want)) assert.equal(model.classifyAiError({ kind: 'http', status: 400, code: 'AI_' + c }).action, a, c);
    assert.equal(model.classifyAiError({ kind: 'server', status: 503, code: 'INTERNAL_ERROR' }).action, 'unavailable');
    assert.equal(model.classifyAiError({ kind: 'server', status: 502, code: 'INTERNAL_ERROR' }).action, 'failed');
    assert.equal(model.classifyAiError({ kind: 'server', status: 504, code: 'INTERNAL_ERROR' }).action, 'failed');
    assert.equal(model.classifyAiError({ kind: 'server', status: 500, code: 'INTERNAL_ERROR' }).action, 'failed');
    assert.equal(model.classifyAiError({ kind: 'network' }).action, 'network');
    assert.equal(model.classifyAiError({ kind: 'unauthenticated', status: 401, code: 'UNAUTHENTICATED' }).action, 'auth');
    assert.equal(model.classifyAiError({ kind: 'http', status: 429, code: 'TOO_MANY_REQUESTS' }).action, 'lock');
    assert.equal(model.classifyAiError({ kind: 'forbidden', status: 403, code: 'FORBIDDEN' }).action, 'back');
    assert.equal(model.classifyAiError({ kind: 'bad_request', status: 400, code: 'VALIDATION_FAILED' }).action, 'edit');
    // Chống lệch với backend: mọi mã AI_* mà ai-chat.service.ts có thể trả đều có trong bảng.
    const svc = readFileSync(new URL('../../../backend/src/modules/ai/ai-chat.service.ts', import.meta.url), 'utf8');
    const start = svc.indexOf('const REJECT_HTTP');
    const block = svc.slice(start, svc.indexOf('};', start));
    const codes = new Set([...block.matchAll(/^\s+([A-Z_]+):\s*\[/gm)].map((m) => m[1]));
    for (const m of svc.matchAll(/fail\(\d{3},\s*'([A-Z_]+)'/g)) codes.add(m[1]);
    assert.ok(codes.size >= 20, 'đọc được bảng mã của backend (' + codes.size + ')');
    for (const c of codes) assert.ok(model.AI_ERROR_ACTIONS['AI_' + c], 'thiếu mã AI_' + c);
  });
});
