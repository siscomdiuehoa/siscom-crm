// Run: node --test tests/apiModeListEditAction.test.mjs   (Node >= 18; vite + react only. Injected fetch, in-memory DOM; no network, no DB, no browser.)
// E2 (05/11/2026): ở chế độ API, danh sách khách hàng KHÔNG sửa/xoá tại dòng (sửa qua trang chi tiết; xoá chưa hỗ trợ). Trước đây hai nút
// "Sửa"/"Xoá" bị disabled mà không có dấu hiệu nên người dùng bấm không thấy gì. Nay cột thao tác có MỘT nút bật "Mở chi tiết để sửa" (có tooltip)
// điều hướng sang chi tiết; không còn nút Xoá chết; ghi chú chế độ API nói rõ cách sửa. Chế độ demo (OFF) giữ nguyên Sửa/Xoá tại dòng.
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import React from 'react';
import { installDom, text, byTag, click, type, submit, inputByLabel } from './helpers/miniDom.mjs';

const BASE = 'http://127.0.0.1:3000/api/v1';
const ID = '0b9f1c52-3a0e-4c3e-9d6f-0a1b2c3d4e5f';
const res = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const LOOKUPS = { customer_tier: [], customer_status: [], industry: [], source: [], province: [] };
const CONFIG = new URL('../vite.config.js', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const ROW = { id: ID, code: 'KH-00007', name: 'Công ty Máy Chủ', shortName: 'Máy Chủ', phone: '0901234567', version: 2, owner: { id: '0b9f1c52-3a0e-4c3e-9d6f-000000000900', fullName: 'Chủ sở hữu' } };

let dom; let act; let createRoot; let store; let fetchCalls; let fetchImpl;
const servers = [];

async function loadApp(apiOn) {
  const prev = { f: process.env.VITE_CRM_API_ENABLED, b: process.env.VITE_CRM_API_BASE };
  if (apiOn) { process.env.VITE_CRM_API_ENABLED = 'true'; process.env.VITE_CRM_API_BASE = BASE; } else { delete process.env.VITE_CRM_API_ENABLED; delete process.env.VITE_CRM_API_BASE; }
  const vite = await createServer({ configFile: CONFIG, server: { middlewareMode: true, hmr: false, watch: null }, appType: 'custom', logLevel: 'silent', clearScreen: false });
  servers.push(vite);
  const mod = await vite.ssrLoadModule('/src/App.jsx');
  if (prev.f === undefined) delete process.env.VITE_CRM_API_ENABLED; else process.env.VITE_CRM_API_ENABLED = prev.f;
  if (prev.b === undefined) delete process.env.VITE_CRM_API_BASE; else process.env.VITE_CRM_API_BASE = prev.b;
  return mod.default;
}

before(async () => {
  dom = installDom();
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  window.innerWidth = 1440;
  document.querySelector = () => null;
  Object.getPrototypeOf(document.createElement('x')).getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 40, right: 400, bottom: 40 });
  globalThis.location = { search: '', hash: '' }; window.location = globalThis.location;
  globalThis.localStorage = {
    getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; },
    key: (i) => Object.keys(store)[i] || null, get length() { return Object.keys(store).length; },
  };
  Object.defineProperty(globalThis, 'fetch', { configurable: true, writable: true, value: (...a) => { fetchCalls.push(a); return fetchImpl(...a); } });
  ({ createRoot } = await import('react-dom/client')); ({ act } = await import('react'));
});
after(async () => { for (const s of servers) await s.close(); if (dom) dom.restore(); delete globalThis.localStorage; delete globalThis.location; delete globalThis.IS_REACT_ACT_ENVIRONMENT; });
beforeEach(() => { store = {}; fetchCalls = []; fetchImpl = async () => { throw new TypeError('network down'); }; });

const settle = async () => { for (let i = 0; i < 6; i += 1) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
async function mount(apiOn, hash, props = undefined) {
  globalThis.location.hash = hash;
  const container = dom.doc.createElement('div'); dom.doc.body.appendChild(container);
  const root = createRoot(container);
  const App = await loadApp(apiOn);
  await act(async () => { root.render(React.createElement(App, props)); });
  await settle();
  return { container, unmount: async () => { await act(async () => root.unmount()); } };
}
const okServer = async (url) => {
  const p = new URL(url).pathname;
  if (p.endsWith('/lookups')) return res(200, { data: LOOKUPS });
  return p.endsWith('/customers') ? res(200, { data: { items: [ROW], page: 1, pageSize: 20, total: 1, totalPages: 1 } }) : res(200, { data: ROW });
};
const writeCalls = () => fetchCalls.filter(([, init]) => init && init.method && init.method !== 'GET');
const byLabel = (root, re) => byTag(root, 'button').filter((b) => re.test(b.getAttribute('aria-label') || ''));

test('ON (API): dòng danh sách có MỘT nút bật "Mở chi tiết để sửa" (tooltip), không còn nút Sửa/Xoá bị khoá', async () => {
  fetchImpl = okServer;
  const l = await mount(true, '#/customers');
  try {
    assert.match(text(l.container), /Máy Chủ/);
    assert.equal(byLabel(l.container, /^(Sửa|Xoá)$/).length, 0, 'không còn nút Sửa/Xoá chết tại dòng');
    const open = byLabel(l.container, /^Mở chi tiết để sửa$/);
    assert.equal(open.length, 1);
    assert.equal(open[0].disabled, false, 'nút phải bật');
    assert.ok(open[0].parentNode && /sg-tip/.test(open[0].parentNode.getAttribute('class') || ''), 'có tooltip bao ngoài');
    assert.match(text(l.container), /Để sửa, mở chi tiết khách hàng/, 'ghi chú chế độ API nói rõ cách sửa');
  } finally { await l.unmount(); }
});

test('ON (API): bấm "Mở chi tiết để sửa" => sang trang chi tiết của đúng khách; không mở form, không gọi ghi API', async () => {
  fetchImpl = okServer;
  const l = await mount(true, '#/customers');
  try {
    const before = fetchCalls.length;
    await act(async () => { click(byLabel(l.container, /^Mở chi tiết để sửa$/)[0]); });
    await settle();
    assert.match(text(l.container), /Chi tiết khách hàng|Sửa thông tin/, 'đã ở trang chi tiết');
    assert.equal(dom.doc.body.querySelectorAll((e) => e.getAttribute && e.getAttribute('role') === 'dialog').length, 0, 'không mở drawer');
    assert.equal(writeCalls().length, 0, 'không có POST/PATCH/DELETE');
    assert.ok(fetchCalls.slice(before).every(([u]) => /\/customers\/0b9f1c52|\/contacts|\/lookups|owner-candidates/.test(String(u))), 'chỉ đọc chi tiết của đúng khách');
  } finally { await l.unmount(); }
});

test('OFF (demo): giữ nguyên nút Sửa/Xoá tại dòng, không có nút "Mở chi tiết để sửa"', async () => {
  const l = await mount(false, '#/customers');
  try {
    assert.equal(byLabel(l.container, /^Mở chi tiết để sửa$/).length, 0);
    assert.ok(byLabel(l.container, /^Sửa$/).length > 0 && byLabel(l.container, /^Xoá$/).length > 0, 'demo vẫn có Sửa/Xoá tại dòng');
  } finally { await l.unmount(); }
});


test('CT-FV4-1: tìm đầu trang debounce và phản hồi cũ', async () => {
  const pending = [];
  fetchImpl = (url) => { const u = new URL(url); if (u.searchParams.has('search')) return new Promise((resolve) => pending.push({ q: u.searchParams.get('search'), resolve })); return okServer(url); };
  document.querySelector = (s) => s === '.sg-search' ? { getBoundingClientRect: () => ({ left: 0, bottom: 40, width: 400 }) } : null;
  const l = await mount(true, '#/dashboard');
  try {
    const input = byTag(l.container, 'input').find((e) => e.getAttribute('aria-label') === 'Tìm kiếm toàn hệ thống');
    await act(async () => { type(input, 'ab'); type(input, 'abc'); await new Promise((r) => setTimeout(r, 300)); });
    assert.deepEqual(pending.map((x) => x.q), ['abc']);
    await act(async () => { type(input, 'abcd'); await new Promise((r) => setTimeout(r, 300)); });
    assert.deepEqual(pending.map((x) => x.q), ['abc', 'abcd']);
    await act(async () => { pending[1].resolve(res(200, { data: { items: [ROW], page: 1, pageSize: 6, total: 1, totalPages: 1 } })); });
    await act(async () => { pending[0].resolve(res(200, { data: { items: [{ ...ROW, shortName: 'Kết quả cũ' }], page: 1, pageSize: 6, total: 1, totalPages: 1 } })); });
    assert.match(text(l.container), /Máy Chủ/); assert.doesNotMatch(text(l.container), /Kết quả cũ/);
    const hit = l.container.querySelectorAll((e) => (e.getAttribute('class') || '') === 'sg-menu__item')[0];
    await act(async () => { const ev = { type: 'mousedown', target: hit, bubbles: true, preventDefault() {}, stopPropagation() {}, timeStamp: Date.now() }; for (let n = hit; n; n = n.parentNode) for (const f of (n.listeners && n.listeners.mousedown || [])) f(ev); });
    assert.equal(location.hash, '/customers/' + ID);
    await act(async () => { type(input, 'loi'); });
    assert.match(text(l.container), /Đang tìm…/, 'đang chờ gõ xong: không báo "không tìm thấy" sai');
    await act(async () => { await new Promise((r) => setTimeout(r, 300)); pending[2].resolve(res(403, { error: { code: 'FORBIDDEN', message: 'Không có quyền' } })); });
    assert.match(text(l.container), /Không tìm được khách hàng\. Vui lòng thử lại\./);
  } finally { await l.unmount(); document.querySelector = () => null; }
});

test('FV-4A F-01/F-05: chỉ có customer.read (không có customer.export) => KHÔNG có nút Xuất / Xuất đã chọn; ghi chú không nhắc tới xuất', async () => {
  fetchImpl = okServer;
  const ST = { status: 'AUTHENTICATED', employeeId: 'e1', me: { employeeId: 'e1', fullName: 'Kế toán', roles: ['accountant'], permissions: { 'customer.read': 'ALL', 'lookup.read': 'ALL' }, mustChangePassword: false } };
  const session = { getState: () => ST, subscribe: () => () => {}, getCsrfToken: () => 'csrf-1' };
  const l = await mount(true, '#/customers', { session });
  try {
    assert.equal(byTag(l.container, 'button').filter((b) => /^Xuất/.test(text(b).trim())).length, 0, 'không có nút Xuất');
    const note = text(l.container);
    assert.match(note, /xoá, nhập chưa hỗ trợ ở chế độ này/);
    assert.doesNotMatch(note, /xoá, nhập, xuất chưa hỗ trợ/, 'F222-1: không còn câu sai');
    assert.doesNotMatch(note, /Xuất CSV tối đa/);
  } finally { await l.unmount(); }
});

test('FV-4A F-02/F-04/F-05: có customer.export => POST /customers/export, tải đúng byte máy chủ trả (giữ BOM); lỗi 422/429 có thông báo, không tải file', async () => {
  const longTimers = []; const origST = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...a) => { const t = origST(fn, ms, ...a); if (ms >= 1000) longTimers.push(t); return t; };
  const blobs = []; const origURL = globalThis.URL.createObjectURL; const origRevoke = globalThis.URL.revokeObjectURL;
  globalThis.URL.createObjectURL = (b) => { blobs.push(b); return 'blob:x'; }; globalThis.URL.revokeObjectURL = () => {};
  const csvBytes = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode('"Mã KH"\r\n"KH-1"\r\n')]);
  let mode = 'ok';
  const hdr = (h) => ({ get: (k) => h[k.toLowerCase()] ?? null });
  fetchImpl = async (url, init) => {
    const u = new URL(url);
    if (u.pathname.endsWith('/customers/export')) {
      if (mode === '422') return { ok: false, status: 422, headers: hdr({}), json: async () => ({ error: { code: 'EXPORT_TOO_LARGE', message: 'x' } }) };
      if (mode === '429') return { ok: false, status: 429, headers: hdr({ 'retry-after': '1200' }), json: async () => ({ error: { code: 'EXPORT_RATE_LIMITED', message: 'x' } }) };
      return { ok: true, status: 200, headers: hdr({ 'x-export-rows': '1', 'x-export-skipped': '0', 'x-export-id': 'req-1', 'content-disposition': 'attachment; filename="KhachHang_2026-11-10.csv"' }), blob: async () => new Blob([csvBytes], { type: 'text/csv' }), json: async () => { throw new Error('không phải JSON'); } };
    }
    return okServer(url, init);
  };
  const ST = { status: 'AUTHENTICATED', employeeId: 'e1', me: { employeeId: 'e1', fullName: 'Admin', roles: ['crm_admin'], permissions: { 'customer.read': 'ALL', 'customer.export': 'ALL', 'lookup.read': 'ALL' }, mustChangePassword: false } };
  const session = { getState: () => ST, subscribe: () => () => {}, getCsrfToken: () => 'csrf-1' };
  const l = await mount(true, '#/customers', { session });
  try {
    assert.match(text(l.container), /Xuất CSV tối đa 5\.000 dòng; mỗi lần xuất được ghi nhật ký/, 'F222-1: ghi chú theo quyền');
    const btn = () => byTag(l.container, 'button').find((b) => /^Xuất$/.test(text(b).trim()));
    assert.ok(btn() && !btn().disabled, 'nút Xuất bật');
    await act(async () => { click(btn()); }); await settle();
    const calls = fetchCalls.filter(([u]) => new URL(u).pathname.endsWith('/customers/export'));
    assert.equal(calls.length, 1);
    assert.equal(calls[0][1].method, 'POST');
    // CSRF của phiên cookie: kiểm ở test client (customerAdapter.test.mjs) và Chrome thật; ở đây App dựng client theo cấu hình test.
    assert.deepEqual(JSON.parse(calls[0][1].body), { mode: 'filtered' });
    assert.equal(fetchCalls.filter(([u]) => new URL(u).searchParams.get('pageSize') === '100').length, 0, 'F-06: không gom trang');
    assert.equal(blobs.length, 1);
    assert.deepEqual([...new Uint8Array(await blobs[0].arrayBuffer()).slice(0, 3)], [0xef, 0xbb, 0xbf], 'giữ BOM UTF-8');
    assert.match(text(dom.doc.body), /Đã xuất 1 khách hàng/);
    for (const [m, re] of [['422', /hơn 5\.000/], ['429', /10 lần trong 1 giờ.*20 phút/]]) {
      mode = m; blobs.length = 0;
      await act(async () => { click(btn()); }); await settle();
      assert.equal(blobs.length, 0, m + ': không tải file');
      assert.match(text(dom.doc.body), re, m);
    }
  } finally { await l.unmount(); for (const t of longTimers) clearTimeout(t); globalThis.setTimeout = origST; globalThis.URL.createObjectURL = origURL; globalThis.URL.revokeObjectURL = origRevoke; }
});


// F222-A (10/11/2026): DataTable giữ bộ lọc trạng thái trong state riêng; khi bảng bị dựng lại (đổi phân hạng/ngành/tỉnh => đổi key, hoặc Bảng -> Thẻ -> Bảng)
// chip quay về "Tất cả" nhưng trang vẫn giữ trạng thái cũ và gửi kèm khi xuất => file lệch màn hình. Bảng dựng lại => bộ lọc trạng thái của trang phải về rỗng.
async function mountExportFilters() {
  const bodies = [];
  const origURL = globalThis.URL.createObjectURL; const origRevoke = globalThis.URL.revokeObjectURL;
  globalThis.URL.createObjectURL = () => 'blob:x'; globalThis.URL.revokeObjectURL = () => {};
  const longTimers = []; const origST = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...a) => { const t = origST(fn, ms, ...a); if (ms >= 1000) longTimers.push(t); return t; };
  const hdr = (h) => ({ get: (k) => h[k.toLowerCase()] ?? null });
  const LK = { ...LOOKUPS, customer_tier: [{ code: 'VIP', label: 'VIP' }], customer_status: [{ code: 'ACTIVE', label: 'Đang giao dịch' }] };
  fetchImpl = async (url, init) => {
    const p = new URL(url).pathname;
    if (p.endsWith('/customers/export')) { bodies.push(JSON.parse(init.body)); return { ok: true, status: 200, headers: hdr({ 'x-export-rows': '1', 'x-export-skipped': '0', 'x-export-id': 'r', 'content-disposition': 'attachment; filename="K.csv"' }), blob: async () => new Blob(['x'], { type: 'text/csv' }), json: async () => { throw new Error('không phải JSON'); } }; }
    if (p.endsWith('/lookups')) return res(200, { data: LK });
    return okServer(url, init);
  };
  const ST = { status: 'AUTHENTICATED', employeeId: 'e1', me: { employeeId: 'e1', fullName: 'Admin', roles: ['crm_admin'], permissions: { 'customer.read': 'ALL', 'customer.export': 'ALL', 'lookup.read': 'ALL' }, mustChangePassword: false } };
  const l = await mount(true, '#/customers', { session: { getState: () => ST, subscribe: () => () => {}, getCsrfToken: () => 'csrf-1' } });
  const btn = (re) => byTag(l.container, 'button').find((b) => re.test(text(b).trim()));
  const press = async (re) => { const b = btn(re); assert.ok(b, 'có nút ' + re); await act(async () => { click(b); }); await settle(); };
  const chip = (label) => byTag(l.container, 'button').find((b) => /sg-chip/.test(b.getAttribute('class') || '') && text(b).trim() === label);
  const done = async () => { await l.unmount(); for (const t of longTimers) clearTimeout(t); globalThis.setTimeout = origST; globalThis.URL.createObjectURL = origURL; globalThis.URL.revokeObjectURL = origRevoke; };
  return { bodies, press, chip, done, container: l.container };
}

test('F222-A: chọn trạng thái rồi đổi phân hạng (bảng dựng lại, chip về "Tất cả") => xuất KHÔNG gửi trạng thái cũ', async () => {
  const h = await mountExportFilters();
  try {
    await act(async () => { click(h.chip('Đang giao dịch')); }); await settle();
    await h.press(/^Xuất$/);
    assert.deepEqual(h.bodies[0], { mode: 'filtered', status: 'ACTIVE' }, 'tiền đề: chip trạng thái được gửi khi xuất');
    await h.press(/^VIP/);
    assert.equal(h.chip('Tất cả').getAttribute('aria-pressed'), 'true', 'tiền đề: bảng dựng lại, chip về "Tất cả"');
    await h.press(/^Xuất$/);
    assert.deepEqual(h.bodies[1], { mode: 'filtered', tier: 'VIP' });
  } finally { await h.done(); }
});

test('F222-A: chọn trạng thái rồi Bảng -> Thẻ -> Bảng (chip về "Tất cả") => xuất KHÔNG gửi trạng thái cũ', async () => {
  const h = await mountExportFilters();
  try {
    await act(async () => { click(h.chip('Đang giao dịch')); }); await settle();
    await h.press(/^Thẻ$/); await h.press(/^Bảng$/);
    assert.equal(h.chip('Tất cả').getAttribute('aria-pressed'), 'true', 'tiền đề: bảng dựng lại, chip về "Tất cả"');
    await h.press(/^Xuất$/);
    assert.deepEqual(h.bodies[0], { mode: 'filtered' });
  } finally { await h.done(); }
});

// F222-R2 (FV4A-R2-FIX, 10/11/2026): trang giữ danh sách dòng đã chọn, còn DataTable giữ ô tick trong state riêng. Khi bảng bị dựng lại
// (đổi phân hạng, Bảng -> Thẻ -> Bảng, tìm trên máy chủ / đổi trang) ô tick biến mất nhưng trang vẫn hiện "Đã chọn N" và "Xuất đã chọn"
// gửi id CŨ => file lệch màn hình. Nay DataTable báo danh sách chọn rỗng khi bị gỡ.
const tickFirstRow = async (h) => {
  const boxes = byTag(h.container, 'input').filter((i) => i.getAttribute('type') === 'checkbox');
  assert.ok(boxes.length >= 2, 'có ô chọn tất cả + ít nhất một ô chọn dòng');
  const cb = boxes[1]; cb.checked = true;
  await act(async () => { click(cb); }); await settle();
};
const selectedBar = (h) => ({ label: /Đã chọn \d+/.test(text(h.container)), button: !!byTag(h.container, 'button').find((b) => /^Xuất đã chọn$/.test(text(b).trim())) });

test('F222-R2: chọn dòng hợp lệ => "Xuất đã chọn" gửi đúng id đang tick (không làm mất chức năng chọn)', async () => {
  const h = await mountExportFilters();
  try {
    await tickFirstRow(h);
    assert.deepEqual(selectedBar(h), { label: true, button: true });
    await h.press(/^Xuất đã chọn$/);
    assert.deepEqual(h.bodies[0], { mode: 'selected', ids: [ID] });
    assert.deepEqual(selectedBar(h), { label: true, button: true }, 'xuất xong vẫn giữ lựa chọn trên bảng đang hiển thị');
  } finally { await h.done(); }
});

test('F222-R2: chọn dòng rồi đổi phân hạng (bảng dựng lại) => không còn "Đã chọn", không còn nút "Xuất đã chọn", không gửi id cũ', async () => {
  const h = await mountExportFilters();
  try {
    await tickFirstRow(h);
    assert.deepEqual(selectedBar(h), { label: true, button: true }, 'tiền đề: đã chọn 1 dòng');
    await h.press(/^VIP/);
    assert.deepEqual(selectedBar(h), { label: false, button: false });
    assert.equal(h.bodies.filter((b) => b.mode === 'selected').length, 0);
  } finally { await h.done(); }
});

test('F222-R2: chọn dòng rồi Bảng -> Thẻ -> Bảng => lựa chọn cũ không còn', async () => {
  const h = await mountExportFilters();
  try {
    await tickFirstRow(h);
    await h.press(/^Thẻ$/);
    assert.deepEqual(selectedBar(h), { label: false, button: false }, 'chế độ Thẻ: không còn lựa chọn của bảng');
    await h.press(/^Bảng$/);
    assert.deepEqual(selectedBar(h), { label: false, button: false });
  } finally { await h.done(); }
});

test('F222-R2: chọn dòng rồi tìm trên máy chủ (danh sách tải lại, bảng dựng lại) => lựa chọn cũ không còn', async () => {
  const h = await mountExportFilters();
  try {
    await tickFirstRow(h);
    const box = byTag(h.container, 'input').find((i) => i.getAttribute('aria-label') === 'Tìm kiếm khách hàng trên máy chủ');
    assert.ok(box, 'có ô tìm trên máy chủ');
    await act(async () => { type(box, 'May Chu'); }); await settle();
    // Mạng thật luôn trả lời ở một nhịp sau => trang hiện 'Đang tải' và bảng bị gỡ. fetch giả trả lời tức thì sẽ gộp hai trạng thái, nên làm chậm 20 ms.
    const instant = fetchImpl; fetchImpl = async (...a) => { await new Promise((r) => setTimeout(r, 20)); return instant(...a); };
    await act(async () => { let f = box; while (f && f.tagName !== 'FORM') f = f.parentNode; assert.ok(f, 'có form tìm kiếm'); submit(f); }); // miniDom: bấm nút không tự gửi form
    await act(async () => { await new Promise((r) => setTimeout(r, 80)); }); await settle();
    assert.ok(fetchCalls.some(([u]) => new URL(u).searchParams.get('search') === 'May Chu'), 'tiền đề: đã gửi tìm kiếm lên máy chủ');
    assert.ok(byTag(h.container, 'input').filter((i) => i.getAttribute('type') === 'checkbox').length >= 2, 'tiền đề: bảng đã tải lại');
    assert.equal(byTag(h.container, 'input').filter((i) => i.getAttribute('type') === 'checkbox').some((i) => i.checked), false, 'bảng mới không còn ô nào được tick');
    assert.deepEqual(selectedBar(h), { label: false, button: false });
  } finally { await h.done(); }
});

// BIZ-02 PR B — chốt rời trang nối vào App THẬT (E2/E3 ở cấp ứng dụng). Đặt ở tệp này vì tệp nằm trong danh sách kiểm của CI và đã dựng App ở chế độ API.
// Trang "Tạo báo giá" đăng ký chốt khi đang gửi / chưa rõ / chưa xác minh; ở đây đăng ký trực tiếp một chốt để kiểm phần nối của App: navigate()
// (nút, thanh bên) và hashchange (nút quay lại / tiến tới, liên kết #/…) — kể cả lần đổi địa chỉ ĐẦU TIÊN sau khi mở ứng dụng.
test('BIZ-02 E2/E3 cấp App: có chốt rời trang => đổi địa chỉ lần đầu bị đặt lại và hỏi; nút điều hướng cũng hỏi; "Ở lại trang" giữ nguyên, "Vẫn rời trang" thì đi và gỡ chốt', async () => {
  fetchImpl = okServer;
  const w = globalThis.window; const prevAdd = w.addEventListener; const prevRemove = w.removeEventListener; const prevLoc = globalThis.location;
  const hs = [];
  w.addEventListener = (t, f) => { if (t === 'hashchange') hs.push(f); };
  w.removeEventListener = (t, f) => { const i = hs.indexOf(f); if (t === 'hashchange' && i >= 0) hs.splice(i, 1); };
  // Như trình duyệt: gán location.hash => địa chỉ đổi rồi phát hashchange (chỉ khi địa chỉ thật sự đổi).
  let h = '';
  const loc = { search: '', get hash() { return h; }, set hash(v) { const n = String(v).startsWith('#') ? String(v) : '#' + v; if (n === h) return; h = n; hs.slice().forEach((f) => f({ type: 'hashchange' })); } };
  globalThis.location = loc; w.location = loc;
  let release = () => {};
  const btn = (root, label) => byTag(root, 'button').find((b) => text(b).trim() === label);
  try {
    const l = await mount(true, '#/customers');
    try {
      const guard = await servers[servers.length - 1].ssrLoadModule('/src/app/leaveGuard.js');   // cùng bản module mà App đang dùng
      release = guard.setLeaveGuard(() => ({ title: 'Rời trang khi báo giá chưa lưu xong?', description: 'd', confirmLabel: 'Vẫn rời trang', cancelLabel: 'Ở lại trang' }));
      assert.equal(hs.length, 1, 'App đăng ký đúng một hashchange');
      await act(async () => { loc.hash = '#/pipeline'; }); await settle();
      assert.equal(loc.hash, '#/customers', 'lần đổi địa chỉ ĐẦU TIÊN cũng bị đặt lại');
      assert.match(text(l.container), /Rời trang khi báo giá chưa lưu xong\?/);
      assert.match(text(l.container), /Máy Chủ/, 'vẫn ở danh sách khách');
      await act(async () => { click(btn(l.container, 'Ở lại trang')); }); await settle();
      assert.doesNotMatch(text(l.container), /Rời trang khi báo giá/); assert.equal(loc.hash, '#/customers');
      const open = byLabel(l.container, /^Mở chi tiết để sửa$/)[0];
      await act(async () => { click(open); }); await settle();
      assert.equal(loc.hash, '#/customers', 'navigate() có chốt => chưa đổi địa chỉ');
      assert.match(text(l.container), /Rời trang khi báo giá chưa lưu xong\?/);
      await act(async () => { click(btn(l.container, 'Vẫn rời trang')); }); await settle();
      assert.equal(loc.hash, '#/customers/' + ID, 'đồng ý rời => đi');
      assert.equal(guard.activeLeaveGuard(), null, 'đồng ý rời => gỡ chốt');
      assert.doesNotMatch(text(l.container), /Rời trang khi báo giá/);
    } finally { await l.unmount(); }
  } finally { release(); w.addEventListener = prevAdd; w.removeEventListener = prevRemove; globalThis.location = prevLoc; w.location = prevLoc; }
});

// PR289-R1-NAV-01 (review vòng 1) — App THẬT với hashchange đến TRỄ như trình duyệt thật: gán location.hash / bấm quay lại đổi địa chỉ NGAY,
// còn sự kiện xếp hàng và chạy sau (trình xử lý đọc địa chỉ hiện tại). Kiểm lần lượt: quay lại hai lần liên tiếp; quay lại khi hộp hỏi đang mở;
// "Ở lại trang"; hai lệnh điều hướng khi hộp còn mở; "Vẫn rời trang" rồi quay lại trước khi tới đích; hộp hỏi cũ khi trang đổi theo đường khác.
test('PR289-R1-NAV-01 cấp App: hashchange đến trễ / xen kẽ => không lần nào vượt chốt; chốt chỉ gỡ khi tới đúng đích; hộp hỏi cũ tự đóng khi trang đổi', async () => {
  fetchImpl = okServer;
  const w = globalThis.window; const prevAdd = w.addEventListener; const prevRemove = w.removeEventListener; const prevLoc = globalThis.location;
  const hs = [];
  w.addEventListener = (t, f) => { if (t === 'hashchange') hs.push(f); };
  w.removeEventListener = (t, f) => { const i = hs.indexOf(f); if (t === 'hashchange' && i >= 0) hs.splice(i, 1); };
  let h = ''; const q = [];
  const change = (v) => { const n = String(v).startsWith('#') ? String(v) : '#' + v; if (n === h) return; h = n; q.push(n); };
  const loc = { search: '', get hash() { return h; }, set hash(v) { change(v); } };
  const deliver = async () => { await act(async () => { while (q.length) { q.shift(); hs.slice().forEach((f) => f({ type: 'hashchange' })); } }); await settle(); };
  globalThis.location = loc; w.location = loc;
  let on = true; let release = () => {};
  const btn = (root, label) => byTag(root, 'button').find((b) => text(b).trim() === label);
  const asking = (root) => /Rời trang khi báo giá chưa lưu xong\?/.test(text(root));
  try {
    const l = await mount(true, '#/customers'); await deliver();
    try {
      const guard = await servers[servers.length - 1].ssrLoadModule('/src/app/leaveGuard.js');
      release = guard.setLeaveGuard(() => (on ? { title: 'Rời trang khi báo giá chưa lưu xong?', description: 'd', confirmLabel: 'Vẫn rời trang', cancelLabel: 'Ở lại trang' } : null));
      change('#/pipeline'); change('#/'); await deliver();
      assert.equal(loc.hash, '#/customers', 'quay lại hai lần liên tiếp => địa chỉ về đúng trang'); assert.ok(asking(l.container)); assert.match(text(l.container), /Máy Chủ/);
      change('#/pipeline'); await deliver();
      assert.equal(loc.hash, '#/customers', 'quay lại khi hộp đang mở => vẫn chặn'); assert.ok(asking(l.container)); assert.match(text(l.container), /Máy Chủ/);
      await act(async () => { click(btn(l.container, 'Ở lại trang')); }); await deliver();
      assert.equal(asking(l.container), false); assert.equal(loc.hash, '#/customers'); assert.ok(guard.activeLeaveGuard(), 'ở lại => chốt còn');
      await act(async () => { click(byLabel(l.container, /^Mở chi tiết để sửa$/)[0]); }); await deliver();
      assert.ok(asking(l.container)); assert.equal(loc.hash, '#/customers', 'navigate() có chốt => chưa đổi địa chỉ');
      change('#/pipeline'); await deliver();
      assert.ok(asking(l.container)); assert.equal(loc.hash, '#/customers');
      await act(async () => { click(btn(l.container, 'Vẫn rời trang')); });
      assert.equal(loc.hash, '#/pipeline', 'đồng ý => đi tới đích MỚI NHẤT');
      change('#/customers'); await deliver();   // quay lại trước khi hashchange của lần rời kịp chạy
      assert.equal(loc.hash, '#/customers'); assert.match(text(l.container), /Máy Chủ/, 'vẫn ở danh sách khách');
      assert.ok(guard.activeLeaveGuard(), 'chưa từng tới đích => chốt KHÔNG bị gỡ');
      change('#/pipeline'); await deliver();
      assert.equal(loc.hash, '#/customers', 'lần rời sau vẫn bị chặn'); assert.ok(asking(l.container));
      on = false;   // như "lưu xong": trang bỏ chốt và tự chuyển sang trang khác trong khi hộp hỏi cũ còn mở
      await act(async () => { click(byLabel(l.container, /^Mở chi tiết để sửa$/)[0]); }); await deliver();
      assert.equal(loc.hash, '#/customers/' + ID); assert.equal(asking(l.container), false, 'trang đã đổi => hộp hỏi cũ tự đóng');
    } finally { await l.unmount(); }
  } finally { release(); w.addEventListener = prevAdd; w.removeEventListener = prevRemove; globalThis.location = prevLoc; w.location = prevLoc; }
});
