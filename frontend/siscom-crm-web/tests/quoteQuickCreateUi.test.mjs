// Run: node --test tests/quoteQuickCreateUi.test.mjs   (cũng chạy trong CI qua import ở tests/quoteQuickCreate.test.mjs — không đổi danh sách tệp của CI)
// Báo giá — nút "Tạo báo giá" một bước (docs/QUOTES_DESIGN.md mục 27) trên trang Báo giá: hộp thoại chọn khách + loại + hạng mục; máy chủ giả
// trả đúng hình dạng của backend (khách hàng, cơ hội của khách, danh mục cơ hội, loại báo giá).
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import React from 'react';
import { installDom, text, findAll, byTag, buttonByText, inputByLabel, click, type } from './helpers/miniDom.mjs';

const BASE = 'http://127.0.0.1:3000/api/v1';
const ON = { VITE_CRM_API_ENABLED: 'true', VITE_CRM_API_BASE: BASE };
const res = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const ME = 'e-me'; const CID = '0b9f1c52-3a0e-4c3e-9d6f-0a1b2c3d4e5f';
const OID = (n) => '00000000-0000-4000-8000-00000000000' + n; const ONEW = '00000000-0000-4000-8000-0000000000ff';
const META = { stages: [{ id: 's1', code: 'PROSPECTING', label: 'Tiếp cận', defaultProbability: 10 }], lostReasons: [],
  types: [{ id: 't-supply', code: 'SUPPLY', label: 'Cung cấp thiết bị, vật tư', requiresProject: false }, { id: 't-install', code: 'INSTALLATION', label: 'Thi công', requiresProject: true }] };
const TPL = [{ id: 't-gio', code: 'ong-gio', name: 'Ống gió vải', isActive: true }, { id: 't-gas', code: 'gas', name: 'Gas lạnh', isActive: true }];
const opp = (n, over = {}) => ({ id: OID(n), code: 'CH-000' + n, title: 'Cơ hội số ' + n, status: 'OPEN', access: 'FULL', owner: { id: ME, code: 'NV-1', fullName: 'Tôi' }, customer: { id: CID, code: 'KH-1', name: 'Công ty A' },
  type: { id: 't-supply', code: 'SUPPLY', label: 'Cung cấp thiết bị, vật tư' }, stage: { id: 's1', code: 'PROSPECTING', label: 'Tiếp cận' }, expectedAmountVnd: null, probability: 10, expectedCloseDate: null, version: 1, ...over });
const page = (items) => res(200, { data: { items, page: 1, pageSize: 20, total: items.length, totalPages: items.length ? 1 : 0 } });

const server = ({ opps = [], quoteWrite = () => res(201, { data: { id: 'q1', code: 'BG-0009' } }) } = {}) => {
  const calls = [];
  const f = async (url, init = {}) => {
    const method = init.method || 'GET'; const u = new URL(url); const p = u.pathname.replace('/api/v1', ''); const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ p, method, body });
    if (method === 'POST' && p === '/opportunities') return res(201, { data: opp(7, { id: ONEW, code: 'CH-0077', title: body.title }) });
    if (method === 'POST' && /^\/opportunities\/[^/]+\/quotes$/.test(p)) return quoteWrite(calls.filter((c) => c.method === 'POST' && c.p === p).length);
    if (p === '/opportunities/meta') return res(200, { data: META });
    if (p === '/customers') return res(200, { data: { items: [{ id: CID, code: 'KH-1', name: 'Công ty A', shortName: 'Cty A', version: 1 }], page: 1, pageSize: 8, total: 1, totalPages: 1 } });
    if (p === '/customers/' + CID + '/opportunities') return page(opps);
    if (p === '/quotes/templates') return res(200, { data: { items: TPL, canManage: false } });
    if (p === '/quotes') return page([]);
    return res(404, { error: { code: 'NOT_FOUND', message: 'x' } });
  };
  f.calls = calls; f.writes = () => calls.filter((c) => c.method !== 'GET');
  return f;
};

let vite; let dom; let ownDom = false; let createCustomerApiUi; let QuotesPage; let CustomerOpportunitiesPanel; let createRoot; let act;
const doc = () => globalThis.document;
describe('Báo giá — nút "Tạo báo giá" một bước', () => {
  before(async () => {
    if (!globalThis.document) { dom = installDom(); ownDom = true; }
    if (typeof doc().querySelectorAll !== 'function') doc().querySelectorAll = () => []; // React tìm các radio cùng `name` qua gốc tài liệu; miniDom không có
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    vite = await createServer({ configFile: new URL('../vite.config.js', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'), server: { middlewareMode: true, hmr: false, watch: null }, appType: 'custom', logLevel: 'silent', clearScreen: false });
    ({ createCustomerApiUi } = await vite.ssrLoadModule('/src/features/customers/customerApiUi.js'));
    ({ QuotesPage } = await vite.ssrLoadModule('/src/features/quotes/QuotesPage.jsx'));
    ({ CustomerOpportunitiesPanel } = await vite.ssrLoadModule('/src/features/opportunities/CustomerOpportunities.jsx'));
    ({ createRoot } = await import('react-dom/client'));
    ({ act } = await import('react'));
  });
  after(async () => { if (vite) await vite.close(); if (ownDom && dom) dom.restore(); });

  const flush = () => act(async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)); });
  const doAct = async (fn) => { await act(async () => { await fn(); }); await flush(); };
  const wait = async (ms) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); await flush(); };
  const SALES = { 'customer.read': 'OWN', 'opportunity.read': 'OWN', 'opportunity.create': 'OWN', 'quote.read': 'OWN', 'quote.create': 'OWN' };
  async function mount(fetchImpl, perms = SALES, el = (ui) => React.createElement(QuotesPage, { ui })) {
    const ctl = createCustomerApiUi({ env: ON, fetchImpl }); const toasts = []; const nav = [];
    const ui = { customerApi: ctl, toast: (t) => toasts.push(t), navigate: (p) => nav.push(p), mobile: false, me: { employeeId: ME, permissions: perms }, can: (p) => p in perms };
    const container = doc().createElement('div'); doc().body.appendChild(container); const root = createRoot(container);
    await act(async () => { root.render(el(ui)); }); await flush(); await flush();
    return { ui, toasts, nav, container, unmount: async () => { await act(async () => root.unmount()); doc().body.removeChild(container); } };
  }
  const modal = (root) => findAll(root, (e) => e.attributes.role === 'dialog')[0];
  const press = async (root, re) => { const b = buttonByText(root, re); assert.ok(b, 'có nút ' + re); await doAct(() => click(b)); };
  const fill = async (root, labelRe, value) => { const el = inputByLabel(root, labelRe); assert.ok(el, 'có ô ' + labelRe); await doAct(() => type(el, value)); };
  async function pickField(root, labelRe, optionRe) {
    const field = findAll(root, (e) => e.attributes.class === 'sg-field' && findAll(e, (l) => l.tagName === 'LABEL' && labelRe.test(text(l))).length)[0]; assert.ok(field, 'có ô ' + labelRe);
    await doAct(() => click(findAll(field, (e) => e.tagName === 'BUTTON' && e.attributes['aria-haspopup'] === 'listbox')[0]));
    const o = findAll(doc().body, (e) => e.attributes.role === 'option' && optionRe.test(text(e)))[0]; assert.ok(o, 'có lựa chọn ' + optionRe);
    await doAct(() => click(o));
  }
  const chooseType = async (d, re) => { const lab = byTag(d, 'label').find((l) => re.test(text(l)) && byTag(l, 'input').some((i) => i.attributes.type === 'radio')); assert.ok(lab, 'có loại cơ hội ' + re); const input = byTag(lab, 'input')[0]; input.checked = true; await doAct(() => click(input)); };
  async function openDialog(f, perms) {
    const m = await mount(f, perms);
    await press(m.container, /^Tạo báo giá$/);
    const d = modal(m.container); assert.ok(d, 'hộp thoại mở');
    return { m, d };
  }
  async function chooseCustomer(d) {
    await fill(d, /Khách hàng/, 'Cô'); await wait(300);
    const o = findAll(d, (e) => e.attributes.role === 'option')[0]; assert.ok(o, 'có khách tìm thấy');
    await doAct(() => click(o)); await flush();
  }

  it('trang Báo giá: có nút "Tạo báo giá" khi có quyền quote.create; không có quyền => không có nút', async () => {
    const a = await mount(server());
    try { assert.ok(buttonByText(a.container, /^Tạo báo giá$/)); } finally { await a.unmount(); }
    const b = await mount(server(), { 'quote.read': 'ALL' });
    try { assert.equal(buttonByText(b.container, /^Tạo báo giá$/), undefined); } finally { await b.unmount(); }
  });

  it('khách chưa có cơ hội đang mở: tạo cơ hội ngầm (tiêu đề = hạng mục, không gửi giá trị) rồi lập báo giá và mở màn hình soạn', async () => {
    const f = server(); const { m, d } = await openDialog(f);
    try {
      await chooseCustomer(d);
      assert.match(text(d), /Cơ hội mới sẽ được tạo/);
      await chooseType(d, /Cung cấp thiết bị/);
      await pickField(d, /Loại báo giá/, /Ống gió vải/);
      await fill(d, /Hạng mục/, 'Ống gió vải xưởng A');
      await press(d, /^Tạo báo giá$/);
      assert.deepEqual(f.writes().map((c) => [c.method, c.p, c.body]), [
        ['POST', '/opportunities', { customerId: CID, title: 'Ống gió vải xưởng A', typeId: 't-supply', isProjectLinked: false }],
        ['POST', '/opportunities/' + ONEW + '/quotes', { templateId: 't-gio', itemName: 'Ống gió vải xưởng A' }],
      ]);
      assert.deepEqual(m.nav, ['/quotes/q1']);
      assert.ok(m.toasts.some((t) => /BG-0009/.test(t.message || '')));
      assert.equal(modal(m.container), undefined, 'hộp thoại đóng');
    } finally { await m.unmount(); }
  });

  it('thiếu ô bắt buộc => báo lỗi tại ô, KHÔNG gọi máy chủ', async () => {
    const f = server(); const { m, d } = await openDialog(f);
    try {
      await press(d, /^Tạo báo giá$/);
      assert.equal(f.writes().length, 0);
      const t = text(d);
      for (const s of ['Chọn khách hàng.', 'Chọn loại báo giá.', 'Nhập hạng mục.']) assert.ok(t.includes(s), 'có ' + s);
    } finally { await m.unmount(); }
  });

  it('khách đang có cơ hội mở của mình: mặc định gắn vào cơ hội đó — chỉ gọi lập báo giá, không tạo cơ hội mới', async () => {
    const f = server({ opps: [opp(1), opp(2, { status: 'WON' }), opp(3, { owner: { id: 'e-other', code: 'NV-9', fullName: 'Người khác' } })] });
    const { m, d } = await openDialog(f);
    try {
      await chooseCustomer(d);
      assert.match(text(d), /CH-0001/);
      assert.doesNotMatch(text(d), /CH-0002|CH-0003/, 'cơ hội đã đóng / không phụ trách không được liệt kê');
      await pickField(d, /Loại báo giá/, /Gas lạnh/);
      await fill(d, /Hạng mục/, 'Nạp gas R410A');
      await press(d, /^Tạo báo giá$/);
      assert.deepEqual(f.writes().map((c) => [c.p, c.body]), [['/opportunities/' + OID(1) + '/quotes', { templateId: 't-gas', itemName: 'Nạp gas R410A' }]]);
      assert.deepEqual(m.nav, ['/quotes/q1']);
    } finally { await m.unmount(); }
  });

  it('cơ hội đã tạo nhưng lập báo giá lỗi: nói rõ cơ hội nào đã tạo; bấm lại KHÔNG tạo cơ hội thứ hai', async () => {
    const f = server({ quoteWrite: (n) => (n === 1 ? res(500, { error: { code: 'INTERNAL', message: 'lỗi' } }) : res(201, { data: { id: 'q2', code: 'BG-0010' } })) });
    const { m, d } = await openDialog(f);
    try {
      await chooseCustomer(d);
      await chooseType(d, /Cung cấp thiết bị/);
      await pickField(d, /Loại báo giá/, /Ống gió vải/);
      await fill(d, /Hạng mục/, 'Ống gió vải xưởng A');
      await press(d, /^Tạo báo giá$/);
      assert.match(text(modal(m.container)), /Đã tạo cơ hội CH-0077/);
      assert.deepEqual(m.nav, []);
      await press(modal(m.container), /^Tạo báo giá$/);
      assert.deepEqual(f.writes().map((c) => c.p), ['/opportunities', '/opportunities/' + ONEW + '/quotes', '/opportunities/' + ONEW + '/quotes']);
      assert.deepEqual(m.nav, ['/quotes/q2']);
    } finally { await m.unmount(); }
  });

  it('chi tiết khách hàng (tab Cơ hội): nút "Tạo báo giá" mở hộp thoại với khách chọn sẵn và khoá; không quyền quote.create => không có nút', async () => {
    const panel = (ui) => React.createElement(CustomerOpportunitiesPanel, { ui, customer: { id: CID, code: 'KH-1', name: 'Công ty A', owner: { id: ME, fullName: 'Tôi' }, ownerId: ME } });
    const f = server({ opps: [opp(1)] }); const m = await mount(f, SALES, panel);
    try {
      await press(m.container, /^Tạo báo giá$/);
      const d = modal(m.container); assert.ok(d, 'hộp thoại mở');
      assert.match(text(d), /KH-1 · Công ty A/); assert.match(text(d), /CH-0001/);
      assert.equal(buttonByText(d, /^Đổi$/).disabled, true, 'khách đã khoá');
      assert.equal(f.calls.filter((c) => c.p === '/customers').length, 0, 'không tìm khách');
    } finally { await m.unmount(); }
    const n = await mount(server(), { 'customer.read': 'OWN', 'opportunity.read': 'OWN', 'opportunity.create': 'OWN' }, panel);
    try { assert.equal(buttonByText(n.container, /^Tạo báo giá$/), undefined); } finally { await n.unmount(); }
  });

  it('không có quyền tạo cơ hội và khách không có cơ hội mở của mình => nói rõ, nút tạo bị khoá, không gọi ghi', async () => {
    const f = server(); const { m, d } = await openDialog(f, { 'customer.read': 'OWN', 'opportunity.read': 'OWN', 'quote.read': 'OWN', 'quote.create': 'OWN' });
    try {
      await chooseCustomer(d);
      assert.match(text(d), /không có quyền tạo cơ hội/);
      assert.equal(buttonByText(d, /^Tạo báo giá$/).disabled, true);
      assert.equal(f.writes().length, 0);
    } finally { await m.unmount(); }
  });
});
