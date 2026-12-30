// Run: node --test tests/quoteQuickCreateUi.test.mjs   (cũng chạy trong CI qua import ở tests/quoteQuickCreate.test.mjs — không đổi danh sách tệp của CI)
// Báo giá — trang "Tạo báo giá" (#/quotes/new; docs/QUOTES_DESIGN.md mục 27): MỘT trang chọn khách + loại + hạng mục và nhập dòng hàng, lưu một lần; máy chủ giả
// trả đúng hình dạng của backend (khách hàng, cơ hội của khách, danh mục cơ hội, loại báo giá).
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import React from 'react';
import { installDom, text, findAll, byTag, buttonByText, inputByLabel, click, type, typeAs, pickFiles } from './helpers/miniDom.mjs';

const BASE = 'http://127.0.0.1:3000/api/v1';
const ON = { VITE_CRM_API_ENABLED: 'true', VITE_CRM_API_BASE: BASE };
const res = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const ME = 'e-me'; const CID = '0b9f1c52-3a0e-4c3e-9d6f-0a1b2c3d4e5f';
const CNEW = '22222222-0000-4000-8000-000000000001';
const OID = (n) => '00000000-0000-4000-8000-00000000000' + n; const ONEW = '00000000-0000-4000-8000-0000000000ff';
const META = { stages: [{ id: 's1', code: 'PROSPECTING', label: 'Tiếp cận', defaultProbability: 10 }], lostReasons: [],
  types: [{ id: 't-supply', code: 'SUPPLY', label: 'Cung cấp thiết bị, vật tư', requiresProject: false }, { id: 't-install', code: 'INSTALLATION', label: 'Thi công', requiresProject: true }] };
const tplOf = (id, code, name, over = {}) => ({ id, code, name, title: 'BẢNG BÁO GIÁ', intro: 'Kính gửi Quý khách', defaultTerms: 'Giá chưa gồm vận chuyển', defaultValidDays: 15, defaultVat: 8, vatMode: 'QUOTE', columns: [], isActive: true, sortOrder: 1, version: 1, ...over });
const TPL = [tplOf('t-gio', 'ong-gio', 'Ống gió vải', { columns: [{ key: 'dk', label: 'Đường kính', unit: 'mm' }] }), tplOf('t-gas', 'gas', 'Gas lạnh')];
// Loại có cấu hình tự tính giá (mục 28) — số GIẢ, chỉ để kiểm phép tính.
const PCOLS = [{ key: 'dk', label: 'Đường kính', unit: 'mm' }, { key: 'dai', label: 'Chiều dài', unit: 'm' }];
const PCFG = { kind: 'DUCT_AREA', diameterKey: 'dk', lengthKey: 'dai', pi: '3.14', extraLengthM: '0.5', calcUsdPerM2: '4', exchangeRate: '20000', factor: '2', costUsdPerM2: '3', bulkCostUsdPerM2: '2.5', bulkThresholdUsd: '1000' };
TPL.push(tplOf('t-san', 'co-hang-san', 'Có hàng sẵn', { starter: { rows: 6, lines: [{ description: 'Phụ kiện mẫu', unit: 'm', unitPriceVnd: '12345', vatPercent: null }] } }));
TPL.push(tplOf('t-tinh', 'ong-tinh-gia', 'Ống tự tính giá', { columns: PCOLS, pricing: PCFG }));
const QID = '11111111-0000-4000-8000-000000000001';
// Ngày theo giờ Việt Nam, cùng cách tính với trang (todayVN) — máy chủ thật cũng điền hôm nay và hôm nay + số ngày hiệu lực của loại.
const plus = (ymd, n) => new Date(Date.parse(ymd + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const TODAY = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10); const TODAY15 = plus(TODAY, 15);
// Báo giá máy chủ trả về sau khi tạo: bản nháp v1 đã điền sẵn khách, người báo giá, ngày, điều khoản.
const created = (oppId, over = {}) => ({ id: QID, code: 'BG-0009', itemName: 'x', version: 1, isPrimary: false, opportunity: { id: oppId, code: 'CH-0077', title: 'x', status: 'OPEN', ownerId: ME }, customer: { id: CID, code: 'KH-1', name: 'Công ty A' },
  can: { update: true, send: true, decide: true, delete: true, export: true },
  versions: [{ versionNo: 1, status: 'DRAFT', state: 'DRAFT', vatMode: 'QUOTE', costVisible: true, columns: [{ key: 'dk', label: 'Đường kính', unit: 'mm' }], quoteDate: TODAY, validUntil: TODAY15, projectName: null,
    client: { name: 'Chị Bình', contact: null, company: 'Công ty A', phone: '0900000001', email: 'cty@example.test', address: 'Số 1 Đường X' }, quoter: { name: 'Nguyễn Văn Soạn', title: null, phone: null, email: 'soan@example.test' },
    intro: 'Kính gửi Quý khách', terms: 'Giá chưa gồm vận chuyển', paymentInfo: 'STK 000111', note: null, lines: [] }], ...over });
const opp = (n, over = {}) => ({ id: OID(n), code: 'CH-000' + n, title: 'Cơ hội số ' + n, status: 'OPEN', access: 'FULL', owner: { id: ME, code: 'NV-1', fullName: 'Tôi' }, customer: { id: CID, code: 'KH-1', name: 'Công ty A' },
  type: { id: 't-supply', code: 'SUPPLY', label: 'Cung cấp thiết bị, vật tư' }, stage: { id: 's1', code: 'PROSPECTING', label: 'Tiếp cận' }, expectedAmountVnd: null, probability: 10, expectedCloseDate: null, version: 1, ...over });
const page = (items) => res(200, { data: { items, page: 1, pageSize: 20, total: items.length, totalPages: items.length ? 1 : 0 } });

// BIZ-02 PR B: máy chủ giả của POST /quotes/quick — trả chi tiết báo giá như GET /quotes/:id; nội dung phiên bản 1 = giá trị máy chủ tự điền,
// ô nào thân yêu cầu có gửi thì lấy theo thân (ô trống không gửi => giữ giá trị tự điền, đúng như máy chủ thật). Các lệnh ghi cũ (POST /customers,
// /opportunities, /opportunities/:id/quotes, PUT phiên bản) KHÔNG còn được trang gọi: máy chủ giả trả 404 nếu có.
const CONTENT_OF = { clientName: ['client', 'name'], clientContact: ['client', 'contact'], clientCompany: ['client', 'company'], clientPhone: ['client', 'phone'], clientEmail: ['client', 'email'], clientAddress: ['client', 'address'],
  quoterName: ['quoter', 'name'], quoterTitle: ['quoter', 'title'], quoterPhone: ['quoter', 'phone'], quoterEmail: ['quoter', 'email'] };
const echoQuote = (body, base = null) => {
  const oppId = body.opportunity.id || ONEW; const q = base || created(oppId); const v = JSON.parse(JSON.stringify(q.versions[0]));
  for (const [k, val] of Object.entries(body.content || {})) { if (CONTENT_OF[k]) v[CONTENT_OF[k][0]][CONTENT_OF[k][1]] = val; else if (!['lines', 'vatPercent', 'pricing'].includes(k)) v[k] = val; }
  const customer = body.customer.new ? { id: CNEW, code: 'KH-00099', name: body.customer.new.name } : q.customer;
  return { ...q, id: body.clientQuoteId, customer, opportunity: { ...q.opportunity, id: oppId, code: body.opportunity.new ? 'CH-0077' : q.opportunity.code }, versions: [v] };
};
const quickOk = (body, replayed = false) => res(replayed ? 200 : 201, { data: echoQuote(body), replayed });
const fail = (status, code, details) => res(status, { error: { code, message: 'x', ...(details ? { details } : {}) } });
const server = ({ templates = TPL, opps = [], quickWrite = (n, body) => quickOk(body), tdefaults = {}, defaults = null, common = null } = {}) => {
  const calls = [];
  const f = async (url, init = {}) => {
    const method = init.method || 'GET'; const u = new URL(url); const p = u.pathname.replace('/api/v1', ''); const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ p, method, body, raw: init.body });
    if (method === 'POST' && p === '/quotes/quick') return quickWrite(calls.filter((c) => c.p === p).length, body);
    if (p === '/opportunities/meta') return res(200, { data: META });
    if (p === '/customers') return res(200, { data: { items: /moi|mới/i.test(u.searchParams.get('search') || '') ? [] : [{ id: CID, code: 'KH-1', name: 'Công ty A', shortName: 'Cty A', version: 1 }], page: 1, pageSize: 8, total: 1, totalPages: 1 } });
    if (p === '/customers/' + CID + '/opportunities') return page(opps);
    if (p === '/customers/' + CID) return res(200, { data: { id: CID, code: 'KH-1', name: 'Công ty A', shortName: 'Cty A', phone: '028 1111', email: 'cty@example.test', address: 'Số 1 Đường X', owner: { id: ME, fullName: 'Tôi' }, tags: [], version: 1 } });
    if (p === '/customers/' + CID + '/contacts') return res(200, { data: { items: [{ id: 'k1', code: 'LH-1', fullName: 'Chị Bình', phone: '0900000001', email: null, isPrimary: true, version: 1 }] } });
    if (p === '/quotes/my-defaults') return method === 'PUT' ? res(200, { data: { saved: true, ...body, updatedAt: null } }) : defaults ? res(200, { data: defaults }) : res(404, { error: { code: 'NOT_FOUND', message: 'x' } });
    if (/^\/quotes\/my-template-defaults\/[^/]+$/.test(p)) { const id = p.split('/')[3]; return method === 'PUT' ? res(200, { data: { saved: true, templateId: id, ...body, updatedAt: null } }) : res(200, { data: tdefaults[id] ? { saved: true, templateId: id, updatedAt: null, ...tdefaults[id] } : { saved: false, templateId: id, intro: '', terms: '', paymentInfo: '', note: '', updatedAt: null } }); }
    if (p === '/quotes/templates') return res(200, { data: { items: templates, canManage: false, ...(common ? { commonDefaults: common } : {}) } });
    if (p === '/quotes') return page([]);
    return res(404, { error: { code: 'NOT_FOUND', message: 'x' } });
  };
  f.calls = calls; f.writes = () => calls.filter((c) => c.method !== 'GET'); f.quick = () => calls.filter((c) => c.p === '/quotes/quick');
  return f;
};

let vite; let dom; let ownDom = false; let createCustomerApiUi; let QuotesPage; let QuoteNewPage; let QuoteNewRoute; let CustomerOpportunitiesPanel; let createRoot; let act; let activeLeaveGuard; let createHashNavigator; let QUICK_AUTO_RETRY_MS;
const doc = () => globalThis.document;
describe('Báo giá — trang "Tạo báo giá"', () => {
  before(async () => {
    if (!globalThis.document) { dom = installDom(); ownDom = true; }
    if (typeof doc().querySelectorAll !== 'function') doc().querySelectorAll = () => []; // React tìm các radio cùng `name` qua gốc tài liệu; miniDom không có
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    vite = await createServer({ configFile: new URL('../vite.config.js', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'), server: { middlewareMode: true, hmr: false, watch: null }, appType: 'custom', logLevel: 'silent', clearScreen: false });
    ({ createCustomerApiUi } = await vite.ssrLoadModule('/src/features/customers/customerApiUi.js'));
    ({ QuotesPage } = await vite.ssrLoadModule('/src/features/quotes/QuotesPage.jsx'));
    ({ CustomerOpportunitiesPanel } = await vite.ssrLoadModule('/src/features/opportunities/CustomerOpportunities.jsx'));
    ({ QuoteNewPage, QuoteNewRoute } = await vite.ssrLoadModule('/src/features/quotes/QuoteNewPage.jsx'));
    ({ QUICK_AUTO_RETRY_MS } = await vite.ssrLoadModule('/src/features/quotes/QuoteNewPage.jsx'));
    ({ activeLeaveGuard, createHashNavigator } = await vite.ssrLoadModule('/src/app/leaveGuard.js'));
    ({ createRoot } = await import('react-dom/client'));
    ({ act } = await import('react'));
  });
  after(async () => { if (vite) await vite.close(); if (ownDom && dom) dom.restore(); });

  const flush = () => act(async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)); });
  const doAct = async (fn) => { await act(async () => { await fn(); }); await flush(); };
  const wait = async (ms) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); await flush(); };
  const SALES = { 'customer.read': 'OWN', 'customer.create': 'OWN', 'opportunity.read': 'OWN', 'opportunity.create': 'OWN', 'quote.read': 'OWN', 'quote.create': 'OWN' };
  async function mount(fetchImpl, perms = SALES, el = (ui) => React.createElement(QuotesPage, { ui }), me = {}) {
    const ctl = createCustomerApiUi({ env: ON, fetchImpl }); const toasts = []; const nav = []; const dialogs = [];
    const ui = { customerApi: ctl, toast: (t) => toasts.push(t), navigate: (p) => nav.push(p), confirm: (o) => dialogs.push(o), mobile: false, me: { employeeId: ME, permissions: perms, ...me }, can: (p) => p in perms };
    const container = doc().createElement('div'); doc().body.appendChild(container); const root = createRoot(container);
    await act(async () => { root.render(el(ui)); }); await flush(); await flush();
    return { ui, toasts, nav, dialogs, container, unmount: async () => { await act(async () => root.unmount()); doc().body.removeChild(container); } };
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
  const newPage = (ui) => React.createElement(QuoteNewPage, { ui });
  const openPage = (f, perms, me) => mount(f, perms, newPage, me);
  async function chooseCustomer(d) {
    await fill(d, /Khách hàng/, 'Cô'); await wait(300);
    const o = findAll(d, (e) => e.attributes.role === 'option' && /KH-1/.test(text(e)))[0]; assert.ok(o, 'có khách tìm thấy');
    await doAct(() => click(o)); await flush();
  }

  const lineInput = (root, re) => findAll(root, (e) => (e.tagName === 'INPUT' || e.tagName === 'TEXTAREA') && re.test(e.attributes['aria-label'] || ''))[0];
  const typeLine = async (root, re, value) => { const el = lineInput(root, re); assert.ok(el, 'có ô ' + re); await doAct(() => type(el, value)); };
  const addItem = async (root) => {
    await press(root, /^Thêm dòng hàng$/);
    await typeLine(root, /^Dòng 1: Nội dung$/, 'Ống gió D400'); await typeLine(root, /^Dòng 1: ĐVT$/, 'm');
    await typeLine(root, /^Dòng 1: Số lượng$/, '10'); await typeLine(root, /^Dòng 1: Đơn giá$/, '450000');
    await pickField(root, /VAT cho cả báo giá/, /VAT 8/);
  };

  it('trang Báo giá: nút "Tạo báo giá" mở TRANG #/quotes/new (không mở hộp thoại); không có quyền quote.create => không có nút', async () => {
    const a = await mount(server());
    try { await press(a.container, /^Tạo báo giá$/); assert.deepEqual(a.nav, ['/quotes/new']); assert.equal(modal(a.container), undefined, 'không có hộp thoại'); } finally { await a.unmount(); }
    const b = await mount(server(), { 'quote.read': 'ALL' });
    try { assert.equal(buttonByText(b.container, /^Tạo báo giá$/), undefined); } finally { await b.unmount(); }
  });

  it('loại báo giá mặc định là "Báo giá chung" dù máy chủ trả loại khác đứng trước; không có loại chung thì loại đầu tiên', async () => {
    const first = tplOf('t-vrv', 'vrv-daikin', 'Báo giá VRV Daikin'); const general = tplOf('t-chung', 'chung', 'Báo giá chung');
    const a = await openPage(server({ templates: [first, general] }));
    try { const t = text(a.container); assert.ok(t.includes('Báo giá chung'), 'chọn sẵn Báo giá chung'); assert.ok(!t.includes('Báo giá VRV Daikin'), 'không chọn loại đứng đầu'); } finally { await a.unmount(); }
    const b = await openPage(server({ templates: [first] }));
    try { assert.ok(text(b.container).includes('Báo giá VRV Daikin'), 'không có loại chung => loại đầu tiên'); } finally { await b.unmount(); }
  });

  it('mở trang là thấy ngay đủ biểu mẫu với loại báo giá đầu tiên chọn sẵn: khối khách hàng, dòng hàng (cột riêng của loại), điều khoản của loại; đổi loại => cột riêng đổi theo', async () => {
    const f = server(); const m = await openPage(f);
    try {
      assert.doesNotMatch(text(m.container), /Chọn loại báo giá để bắt đầu nhập/);
      await press(m.container, /^Thêm dòng hàng$/);
      const t = text(m.container);
      for (const s of ['Khách hàng / Client', 'Người báo giá', 'Dòng hàng (0 / 300)', 'Đường kính (mm)', 'Câu chào', 'Thông tin tài khoản']) assert.ok(t.includes(s), 'có ' + s);
      assert.equal(inputByLabel(m.container, /Điều khoản/).value, 'Giá chưa gồm vận chuyển');
      assert.ok(buttonByText(m.container, /^Lưu báo giá$/));
      // Bố cục (Owner 04/12/2026): MỘT khối "Khách hàng" chứa cả ô tìm khách lẫn các ô thông tin; "Loại báo giá" và "Hạng mục" nằm ngay trên bảng dòng hàng.
      // Owner 17/12/2026: Ngày báo giá / Hiệu lực đến chuyển xuống dưới bảng dòng hàng, bên trái phần tổng tiền.
      const order = ['Loại báo giá', 'Hạng mục', 'Dòng hàng (0 / 300)', 'Thêm dòng nhóm', 'Ngày báo giá', 'Hiệu lực đến', 'Tổng giá trị trước VAT', 'Thông tin tài khoản', 'Người báo giá'].reduce((a, s) => [...a, t.indexOf(s, a.length ? a[a.length - 1] + 1 : 0)], []);
      assert.ok(order.every((x) => x >= 0), 'thứ tự: loại báo giá -> hạng mục -> dòng hàng -> nút thêm dòng -> ngày báo giá, hiệu lực -> tổng -> ... -> người báo giá ở CUỐI; có ' + order);
      const datesBox = findAll(m.container, (e) => e.attributes['aria-label'] === 'Ngày và hiệu lực báo giá')[0];
      assert.ok(datesBox && inputByLabel(datesBox, /Ngày báo giá/) && inputByLabel(datesBox, /Hiệu lực đến/), 'hai ô ngày nằm chung khối dưới bảng');
      // Owner 17/12/2026: ô "VAT cho cả báo giá" nằm dưới ô Ngày báo giá (cùng khối, sau hai ô ngày).
      const dl = byTag(datesBox, 'label').map((l) => text(l).trim());
      assert.deepEqual([dl.findIndex((x) => x.startsWith('Ngày báo giá')), dl.findIndex((x) => x.startsWith('Hiệu lực đến')), dl.findIndex((x) => x.startsWith('VAT cho cả báo giá'))], [0, 1, 2], 'ô VAT dưới hai ô ngày; có ' + dl);
      // Khối khách hàng (Owner 04/12/2026): hàng trên Client, Công ty, Dự án, Địa chỉ; hàng dưới Điện thoại, Email (hai ô ngày đã chuyển xuống dưới bảng 17/12/2026).
      const labels = findAll(m.container, (e) => e.tagName === 'LABEL').map((e) => text(e).trim());
      // Owner 17/12/2026: hàng dưới = Loại báo giá, Hạng mục (bên trái) rồi Điện thoại, Email (bên phải).
      const o2 = ['Khách hàng / Client', 'Công ty / Company', 'Dự án / Project', 'Địa chỉ / Address', 'Loại báo giá', 'Hạng mục', 'Điện thoại khách', 'Email khách'].map((x) => labels.findIndex((l) => l.startsWith(x)));
      assert.ok(o2.every((x, i) => x >= 0 && (i === 0 || x > o2[i - 1])), 'thứ tự ô khối khách hàng; có ' + o2);
      const custBox = findAll(m.container, (e) => e.tagName === 'SECTION' && !!inputByLabel(e, /Công ty \/ Company/))[0];
      assert.ok(custBox && findAll(custBox, (e) => e.tagName === 'INPUT' && /Gõ tên, mã/.test(e.attributes.placeholder || '')).length === 1, 'ô tìm khách nằm trong cùng khối với các ô thông tin khách');
      // Ô tìm khách: tắt gợi ý tự điền của trình duyệt (hộp địa chỉ đã lưu che mất danh sách khách tìm thấy — Owner gửi ảnh 04/12/2026).
      const search = findAll(custBox, (e) => e.tagName === 'INPUT' && /Gõ tên, mã/.test(e.attributes.placeholder || ''))[0];
      assert.deepEqual([search.attributes.autocomplete || search.attributes.autoComplete || search.autocomplete || search.autoComplete, search.attributes.type], ['off', 'search']);
      assert.equal(findAll(custBox, (e) => e.tagName === 'LABEL' && /Ngày báo giá|Hiệu lực đến/.test(text(e))).length, 0, 'khối khách hàng không còn hai ô ngày');
      assert.equal(findAll(custBox, (e) => e.tagName === 'LABEL' && /^(Loại báo giá|Hạng mục)/.test(text(e).trim())).length, 2, 'Loại báo giá và Hạng mục nằm trong khối khách hàng');
      await fill(m.container, /Dự án \/ Project/, 'Nhà xưởng C');
      await pickField(m.container, /Loại báo giá/, /Gas lạnh/);
      assert.equal(inputByLabel(m.container, /Dự án \/ Project/).value, 'Nhà xưởng C', 'đổi loại báo giá không làm mất thông tin khách đã gõ');
      await press(m.container, /^Thêm dòng hàng$/);
      assert.doesNotMatch(text(m.container), /Đường kính/, 'loại khác => không còn cột riêng của loại cũ');
      assert.ok(text(m.container).includes('Dòng hàng (0 / 300)'), 'đổi loại dựng lại bảng dòng hàng');
      assert.equal(f.writes().length, 0, 'chưa lưu thì chưa ghi gì lên máy chủ');
    } finally { await m.unmount(); }
  });

  it('ngày báo giá mặc định là hôm nay, hiệu lực đến tự cộng số ngày của loại (15); đổi ngày báo giá => hiệu lực đổi theo, trừ khi đã sửa tay; không còn ô tiêu đề hướng dẫn ở đầu trang', async () => {
    const f = server(); const m = await openPage(f);
    try {
      const val = (re) => inputByLabel(m.container, re).value;
      assert.deepEqual([val(/Ngày báo giá/), val(/Hiệu lực đến/)], [TODAY, TODAY15]);
      await fill(m.container, /Ngày báo giá/, '2027-01-10');
      assert.equal(val(/Hiệu lực đến/), '2027-01-25', 'hiệu lực đi theo ngày báo giá');
      await fill(m.container, /Hiệu lực đến/, '2027-03-01'); await fill(m.container, /Ngày báo giá/, '2027-01-12');
      assert.equal(val(/Hiệu lực đến/), '2027-03-01', 'đã sửa tay thì giữ');
      assert.doesNotMatch(text(m.container), /Chưa lưu thì chưa có gì được tạo/);
      const first = findAll(m.container, (e) => e.tagName === 'SECTION')[0];
      assert.ok(first && inputByLabel(first, /Công ty/), 'khối Khách hàng là khối đầu tiên của trang');
    } finally { await m.unmount(); }
  });
  it('người báo giá (cuối trang) tự điền theo tài khoản đang đăng nhập và mặc định cá nhân; sửa chức vụ rồi lưu => báo giá mang giá trị mới VÀ mặc định cá nhân được ghi lại (giữ thông tin tài khoản ngân hàng)', async () => {
    const f = server({ opps: [opp(1)], defaults: { saved: true, quoterTitle: 'Kinh doanh 1', quoterPhone: '0900 111 222', quoterEmail: 'kd1@example.test', paymentInfo: 'STK 000111', updatedAt: null } }); const m = await openPage(f, undefined, { fullName: 'Người Dùng Mẫu' });
    try {
      const val = (re) => inputByLabel(m.container, re).value;
      assert.deepEqual([val(/Báo giá bởi/), val(/Chức vụ/), val(/Điện thoại người báo giá/), val(/Email người báo giá/)], ['Người Dùng Mẫu', 'Kinh doanh 1', '0900 111 222', 'kd1@example.test']);
      await chooseCustomer(m.container); await fill(m.container, /Hạng mục/, 'Ống gió'); await fill(m.container, /Chức vụ/, 'Trưởng nhóm');
      await press(m.container, /^Lưu báo giá$/);
      const w = f.writes();
      const sv = f.quick()[0]; assert.ok(sv, 'có lưu báo giá');
      assert.deepEqual([sv.body.content.quoterName, sv.body.content.quoterTitle, sv.body.content.quoterPhone, sv.body.content.quoterEmail], ['Người Dùng Mẫu', 'Trưởng nhóm', '0900 111 222', 'kd1@example.test']);
      assert.deepEqual(w.filter((c) => c.p === '/quotes/my-defaults').map((c) => [c.method, c.body]), [['PUT', { quoterTitle: 'Trưởng nhóm', quoterPhone: '0900 111 222', quoterEmail: 'kd1@example.test', paymentInfo: 'STK 000111' }]]);
      assert.deepEqual(m.nav, ['/quotes/' + f.quick()[0].body.clientQuoteId]);
    } finally { await m.unmount(); }
  });

  it('người báo giá không sửa gì => KHÔNG ghi lại mặc định cá nhân; chưa có mặc định / không đọc được => các ô để trống, vẫn lưu được', async () => {
    const f = server({ opps: [opp(1)], defaults: { saved: true, quoterTitle: 'Kinh doanh 1', quoterPhone: '0900 111 222', quoterEmail: 'kd1@example.test', paymentInfo: 'STK 000111', updatedAt: null } }); const m = await openPage(f, undefined, { fullName: 'Người Dùng Mẫu' });
    try {
      await chooseCustomer(m.container); await fill(m.container, /Hạng mục/, 'Ống gió'); await press(m.container, /^Lưu báo giá$/);
      assert.equal(f.writes().filter((c) => c.p === '/quotes/my-defaults').length, 0);
      assert.deepEqual(m.nav, ['/quotes/' + f.quick()[0].body.clientQuoteId]);
    } finally { await m.unmount(); }
    const g = server({ opps: [opp(1)] }); const n = await openPage(g);
    try {
      assert.deepEqual([/Chức vụ/, /Điện thoại người báo giá/, /Email người báo giá/].map((re) => inputByLabel(n.container, re).value), ['', '', '']);
      await chooseCustomer(n.container); await fill(n.container, /Hạng mục/, 'Ống gió'); await press(n.container, /^Lưu báo giá$/);
      assert.equal(g.writes().filter((c) => c.p === '/quotes/my-defaults').length, 0);
      assert.deepEqual(n.nav, ['/quotes/' + g.quick()[0].body.clientQuoteId]);
    } finally { await n.unmount(); }
  });

  it('bảng dòng hàng kiểu bảng tính: mở trang có sẵn 15 hàng trống (đếm 0 dòng đã nhập); gõ hàng 1 và hàng 3, bỏ trống hàng 2 => lưu CHỈ gửi hai hàng đã gõ; lỗi hiện đúng hàng đang thấy', async () => {
    const f = server({ opps: [opp(1)] }); const m = await openPage(f);
    try {
      const rowInputs = () => findAll(m.container, (e) => e.tagName === 'INPUT' && /^Dòng \d+: Nội dung$/.test(e.attributes['aria-label'] || ''));
      assert.equal(rowInputs().length, 15);
      assert.match(text(m.container), /Dòng hàng \(0 \/ 300\)/);
      assert.doesNotMatch(text(m.container), /Chưa có dòng nào/);
      const cell = (label) => findAll(m.container, (e) => e.tagName === 'INPUT' && e.attributes['aria-label'] === label)[0];
      const put = async (label, v) => { const el = cell(label); assert.ok(el, 'có ô ' + label); await doAct(() => type(el, v)); };
      await chooseCustomer(m.container); await fill(m.container, /Hạng mục/, 'Ống gió');
      await put('Dòng 1: Nội dung', 'Ống D300'); await put('Dòng 1: ĐVT', 'm'); await put('Dòng 1: Số lượng', '2'); await put('Dòng 1: Đơn giá', '100000');
      await put('Dòng 3: Nội dung', 'Co 90'); await put('Dòng 3: ĐVT', 'cái'); await put('Dòng 3: Số lượng', '1');
      assert.match(text(m.container), /Dòng hàng \(2 \/ 300\)/);
      await pickField(m.container, /VAT cho cả báo giá/, /8/);
      await press(m.container, /^Lưu báo giá$/);
      assert.equal(f.writes().length, 0, 'hàng 3 thiếu đơn giá => chưa ghi gì');
      const row3 = cell('Dòng 3: Đơn giá'); let tr = row3; while (tr && tr.tagName !== 'TR') tr = tr.parentNode;
      assert.match(text(tr), /Đơn giá là số nguyên/, 'lỗi nằm ở hàng 3 đang hiện, không phải hàng 2');
      await put('Dòng 3: Đơn giá', '50000');
      await press(m.container, /^Lưu báo giá$/);
      const sv = f.quick()[0]; assert.ok(sv, 'có lưu báo giá');
      assert.deepEqual(sv.body.content.lines.map((l) => [l.description, l.unit, l.quantity, l.unitPriceVnd]), [['Ống D300', 'm', '2', '100000'], ['Co 90', 'cái', '1', '50000']]);
    } finally { await m.unmount(); }
  });

  it('loại báo giá có hàng mặc định (mục 32): bảng mở đúng số hàng của loại, hàng điền sẵn ở cuối; "Thêm dòng hàng" chèn lên trên nó; lưu gửi hàng điền sẵn khi đã nhập số lượng', async () => {
    const f = server({ opps: [opp(1)] }); const m = await openPage(f);
    try {
      const rowInputs = () => findAll(m.container, (e) => e.tagName === 'INPUT' && /^Dòng \d+: Nội dung$/.test(e.attributes['aria-label'] || ''));
      const cell = (label) => findAll(m.container, (e) => e.tagName === 'INPUT' && e.attributes['aria-label'] === label)[0];
      const put = async (label, v) => { const el = cell(label); assert.ok(el, 'có ô ' + label); await doAct(() => type(el, v)); };
      await pickField(m.container, /Loại báo giá/, /Có hàng sẵn/);
      assert.equal(rowInputs().length, 6);
      assert.match(text(m.container), /Dòng hàng \(0 \/ 300\)/, 'hàng điền sẵn chưa có số lượng => chưa tính là dòng đã nhập');
      await press(m.container, /^Thêm dòng hàng$/);
      assert.equal(rowInputs().length, 7);
      await chooseCustomer(m.container); await fill(m.container, /Hạng mục/, 'Ống gió');
      await put('Dòng 6: Nội dung', 'Ống D300'); await put('Dòng 6: ĐVT', 'm'); await put('Dòng 6: Số lượng', '2'); await put('Dòng 6: Đơn giá', '100000');
      await put('Dòng 7: Số lượng', '3');
      await pickField(m.container, /VAT cho cả báo giá/, /8/);
      await press(m.container, /^Lưu báo giá$/);
      const sv = f.quick()[0]; assert.ok(sv, 'có lưu báo giá');
      assert.deepEqual(sv.body.content.lines.map((l) => [l.description, l.unit, l.quantity, l.unitPriceVnd]), [['Ống D300', 'm', '2', '100000'], ['Phụ kiện mẫu', 'm', '3', '12345']]);
    } finally { await m.unmount(); }
  });

  it('BIZ-02 T2 — khách chưa có cơ hội mở: lưu = MỘT lệnh POST /quotes/quick (cơ hội mới tiêu đề = hạng mục, báo giá, dòng hàng đã nhập); mở báo giá vừa tạo', async () => {
    const f = server(); const m = await openPage(f);
    try {
      await chooseCustomer(m.container);
      assert.match(text(m.container), /Cơ hội mới sẽ được tạo/);
      await chooseType(m.container, /Cung cấp thiết bị/);
      await pickField(m.container, /Loại báo giá/, /Ống gió vải/);
      await fill(m.container, /Hạng mục/, 'Ống gió vải xưởng A');
      await fill(m.container, /Khách hàng \/ Client/, 'Anh Cường');
      await addItem(m.container);
      assert.match(text(m.container), /4\.500\.000/, 'tạm tính ngay trên trang');
      await press(m.container, /^Lưu báo giá$/);
      const w = f.writes();
      assert.deepEqual(w.map((c) => [c.method, c.p]), [['POST', '/quotes/quick']], 'một lệnh duy nhất, không còn các lệnh tạo cơ hội / báo giá / lưu nội dung riêng');
      const b = w[0].body;
      assert.match(b.clientQuoteId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/, 'khoá chống ghi lặp là UUID v4');
      assert.deepEqual([b.customer, b.opportunity, b.quote], [{ id: CID }, { new: { title: 'Ống gió vải xưởng A', typeId: 't-supply', isProjectLinked: false } }, { templateId: 't-gio', itemName: 'Ống gió vải xưởng A' }]);
      const c = b.content;
      assert.equal('version' in c, false);
      assert.deepEqual([c.vatPercent, c.clientName, c.clientCompany, c.quoteDate, c.terms], [8, 'Anh Cường', 'Công ty A', TODAY, 'Giá chưa gồm vận chuyển']);
      assert.equal('quoterName' in c, false, 'ô người báo giá để trống => không gửi, máy chủ tự điền');
      assert.deepEqual(c.lines, [{ kind: 'ITEM', description: 'Ống gió D400', unit: 'm', quantity: '10', unitPriceVnd: '450000', costPriceVnd: null }]);
      assert.deepEqual(m.nav, ['/quotes/' + b.clientQuoteId]);
      assert.ok(m.toasts.some((t) => t.tone === 'success' && /BG-0009/.test(t.message || '') && /cơ hội CH-0077/.test(t.message || '')));
    } finally { await m.unmount(); }
  });

  it('chọn khách ở đầu trang => khối "Khách hàng" in trên báo giá TỰ ĐIỀN ngay (không gõ hai nơi); ô đã sửa tay được giữ; lưu gửi đúng giá trị đang hiện', async () => {
    const f = server(); const m = await openPage(f);
    try {
      const val = (re) => inputByLabel(m.container, re).value;
      assert.equal(val(/Công ty \/ Company/), '');
      await fill(m.container, /Địa chỉ \/ Address/, 'Kho số 2 (giao hàng)');   // người dùng gõ trước khi chọn khách
      await chooseCustomer(m.container);
      assert.deepEqual([val(/Khách hàng \/ Client/), val(/Công ty \/ Company/), val(/Điện thoại khách/), val(/Email khách/), val(/Địa chỉ \/ Address/)], ['Chị Bình', 'Công ty A', '0900000001', 'cty@example.test', 'Kho số 2 (giao hàng)']);
      await chooseType(m.container, /Cung cấp thiết bị/);
      await fill(m.container, /Hạng mục/, 'Ống gió vải xưởng A');
      await addItem(m.container);
      await press(m.container, /^Lưu báo giá$/);
      const b = f.quick()[0].body.content;
      assert.deepEqual([b.clientName, b.clientCompany, b.clientPhone, b.clientEmail, b.clientAddress], ['Chị Bình', 'Công ty A', '0900000001', 'cty@example.test', 'Kho số 2 (giao hàng)']);
      // Bỏ chọn khách => phần tự điền bị xoá, phần gõ tay còn (thử trên trang mới)
    } finally { await m.unmount(); }
    const g = server(); const n = await openPage(g);
    try {
      await chooseCustomer(n.container);
      await press(n.container, /^Đổi$/);
      assert.equal(inputByLabel(n.container, /Công ty \/ Company/).value, '', 'bỏ chọn khách => xoá phần đã tự điền');
    } finally { await n.unmount(); }
  });

  it('khách hàng MỚI: gõ tên vào ô Khách hàng, chọn "Thêm khách hàng mới" => nhập tại chỗ; lưu báo giá thì khách được lưu vào Quản lý khách hàng (kèm người liên hệ), rồi cơ hội và báo giá', async () => {
    const f = server(); const m = await openPage(f);
    try {
      await fill(m.container, /Khách hàng/, 'Công ty Mới'); await wait(300);
      await press(m.container, /Thêm khách hàng mới/);
      const val = (re) => inputByLabel(m.container, re).value;
      assert.equal(val(/Công ty \/ Company/), 'Công ty Mới', 'tên đã gõ được mang sang ô Công ty');
      assert.ok(!inputByLabel(m.container, /Tên công ty \/ khách hàng/), 'không có biểu mẫu khách mới riêng: nhập ngay ở các ô của khối Khách hàng');
      await fill(m.container, /Khách hàng \/ Client/, 'Anh Dũng'); await fill(m.container, /Điện thoại khách/, '0911222333');
      await fill(m.container, /Email khách/, 'dung@example.test'); await fill(m.container, /Địa chỉ \/ Address/, 'Số 9 Đường Y');
      assert.match(text(m.container), /sẽ được lưu vào Quản lý khách hàng khi bạn lưu báo giá/);
      await chooseType(m.container, /Cung cấp thiết bị/);
      await fill(m.container, /Hạng mục/, 'Quạt hút mái');
      assert.equal(f.writes().length, 0, 'chưa lưu thì chưa tạo khách');
      await press(m.container, /^Lưu báo giá$/);
      const w = f.writes();
      assert.deepEqual(w.map((c) => [c.method, c.p]), [['POST', '/quotes/quick']], 'khách, người liên hệ, cơ hội, báo giá trong MỘT lệnh (một giao dịch)');
      assert.deepEqual(w[0].body.customer, { new: { name: 'Công ty Mới', phone: '0911222333', email: 'dung@example.test', address: 'Số 9 Đường Y', contactName: 'Anh Dũng' } });
      assert.deepEqual(w[0].body.opportunity, { new: { title: 'Quạt hút mái', typeId: 't-supply', isProjectLinked: false } });
      assert.deepEqual(m.nav, ['/quotes/' + w[0].body.clientQuoteId]);
      assert.ok(m.toasts.some((t) => /KH-00099/.test(t.message || '')), 'báo mã khách vừa lưu');
    } finally { await m.unmount(); }
  });

  it('khách hàng MỚI không cần qua ô tìm: chưa chọn khách mà gõ thẳng vào ô Công ty => trang tự hiểu là khách mới (hiện loại cơ hội, ghi chú sẽ lưu vào Quản lý khách hàng); lưu thì tạo khách rồi cơ hội và báo giá', async () => {
    const f = server(); const m = await openPage(f);
    try {
      assert.match(text(m.container), /Khách mới chưa có trong CRM/, 'có chỉ dẫn ngay dưới ô tìm');
      await fill(m.container, /Công ty \/ Company/, 'Công ty Mới');
      assert.match(text(m.container), /sẽ được lưu vào Quản lý khách hàng khi bạn lưu báo giá/);
      assert.equal(findAll(m.container, (e) => e.tagName === 'INPUT' && /Gõ tên, mã/.test(e.attributes.placeholder || '')).length, 0, 'ô tìm khách nhường chỗ cho ghi chú khách mới');
      assert.equal(inputByLabel(m.container, /Công ty \/ Company/).value, 'Công ty Mới', 'chữ đang gõ được giữ');
      await fill(m.container, /Khách hàng \/ Client/, 'Anh Dũng');
      await chooseType(m.container, /Cung cấp thiết bị/);
      await fill(m.container, /Hạng mục/, 'Quạt hút mái');
      await press(m.container, /^Lưu báo giá$/);
      const w = f.writes();
      assert.deepEqual(w.map((c) => [c.method, c.p]), [['POST', '/quotes/quick']]);
      assert.deepEqual(w[0].body.customer, { new: { name: 'Công ty Mới', contactName: 'Anh Dũng' } });
      assert.deepEqual(m.nav, ['/quotes/' + w[0].body.clientQuoteId]);
    } finally { await m.unmount(); }
  });

  it('không có quyền thêm khách: gõ vào ô Công ty KHÔNG chuyển sang khách mới — vẫn phải chọn khách có sẵn', async () => {
    const f = server(); const m = await openPage(f, { 'customer.read': 'OWN', 'opportunity.read': 'OWN', 'opportunity.create': 'OWN', 'quote.read': 'OWN', 'quote.create': 'OWN' });
    try {
      assert.doesNotMatch(text(m.container), /Khách mới chưa có trong CRM/);
      await fill(m.container, /Công ty \/ Company/, 'Công ty Mới');
      assert.doesNotMatch(text(m.container), /sẽ được lưu vào Quản lý khách hàng/);
      assert.equal(findAll(m.container, (e) => e.tagName === 'INPUT' && /Gõ tên, mã/.test(e.attributes.placeholder || '')).length, 1);
    } finally { await m.unmount(); }
  });

  it('khách hàng mới mà để trống ô Công ty => báo lỗi ngay tại ô Công ty, KHÔNG ghi gì lên máy chủ', async () => {
    const f = server(); const m = await openPage(f);
    try {
      await fill(m.container, /Khách hàng/, 'Công ty Mới'); await wait(300);
      await press(m.container, /Thêm khách hàng mới/);
      await fill(m.container, /Công ty \/ Company/, '');
      await chooseType(m.container, /Cung cấp thiết bị/);
      await fill(m.container, /Hạng mục/, 'Quạt hút mái');
      await press(m.container, /^Lưu báo giá$/);
      assert.equal(f.writes().length, 0);
      const box = findAll(m.container, (e) => e.attributes.class === 'sg-field' && findAll(e, (l) => l.tagName === 'LABEL' && /Công ty \/ Company/.test(text(l))).length)[0];
      assert.match(text(box), /Nhập tên công ty \/ khách hàng\./);
    } finally { await m.unmount(); }
  });

  it('khách hàng mới: không có quyền thêm khách => không có lựa chọn "Thêm khách hàng mới"; quay lại chọn khách có sẵn được', async () => {
    const f = server(); const m = await openPage(f, { 'customer.read': 'OWN', 'opportunity.read': 'OWN', 'opportunity.create': 'OWN', 'quote.read': 'OWN', 'quote.create': 'OWN' });
    try { await fill(m.container, /Khách hàng/, 'Công ty Mới'); await wait(300); assert.equal(buttonByText(m.container, /Thêm khách hàng mới/), undefined); } finally { await m.unmount(); }
    const g = server(); const n = await openPage(g);
    try {
      await fill(n.container, /Khách hàng/, 'Công ty Mới'); await wait(300);
      await press(n.container, /Thêm khách hàng mới/);
      await press(n.container, /Chọn khách có sẵn/);
      assert.equal(findAll(n.container, (e) => e.tagName === 'INPUT' && /Gõ tên, mã/.test(e.attributes.placeholder || '')).length, 1, 'ô tìm khách trở lại');
      assert.equal(inputByLabel(n.container, /Công ty \/ Company/).value, '', 'phần tự điền theo khách mới được xoá');
    } finally { await n.unmount(); }
  });

  it('thiếu khách / hạng mục hoặc dòng hàng còn lỗi => báo lỗi tại ô, KHÔNG ghi gì lên máy chủ', async () => {
    const f = server(); const m = await openPage(f);
    try {
      await pickField(m.container, /Loại báo giá/, /Gas lạnh/);
      // Bảng mở sẵn hàng trống: hàng chưa gõ gì thì bỏ qua; hàng gõ DỞ (chỉ có số lượng) mới bị báo lỗi.
      const qty = findAll(m.container, (e) => e.tagName === 'INPUT' && e.attributes['aria-label'] === 'Dòng 1: Số lượng')[0]; assert.ok(qty); await doAct(() => type(qty, '2'));
      await press(m.container, /^Lưu báo giá$/);
      assert.equal(f.writes().length, 0);
      const t = text(m.container);
      for (const s of ['Chọn khách hàng.', 'Nhập hạng mục.', 'Nhập nội dung dòng.']) assert.ok(t.includes(s), 'có ' + s);
    } finally { await m.unmount(); }
  });

  it('BIZ-02 T3 — khách đang có cơ hội mở của mình: mặc định gắn vào cơ hội đó (opportunity.id) — không tạo cơ hội mới; chưa nhập dòng hàng vẫn lưu được', async () => {
    const f = server({ opps: [opp(1), opp(2, { status: 'WON' }), opp(3, { owner: { id: 'e-other', code: 'NV-9', fullName: 'Người khác' } })] });
    const m = await openPage(f);
    try {
      await chooseCustomer(m.container);
      assert.match(text(m.container), /CH-0001/);
      assert.doesNotMatch(text(m.container), /CH-0002|CH-0003/, 'cơ hội đã đóng / không phụ trách không được liệt kê');
      await pickField(m.container, /Loại báo giá/, /Gas lạnh/);
      await fill(m.container, /Hạng mục/, 'Nạp gas R410A');
      await press(m.container, /^Lưu báo giá$/);
      const w = f.writes();
      assert.deepEqual(w.map((c) => [c.method, c.p]), [['POST', '/quotes/quick']]);
      assert.deepEqual([w[0].body.customer, w[0].body.opportunity, w[0].body.quote], [{ id: CID }, { id: OID(1) }, { templateId: 't-gas', itemName: 'Nạp gas R410A' }]);
      assert.deepEqual(w[0].body.content.lines, []);
      assert.deepEqual(m.nav, ['/quotes/' + w[0].body.clientQuoteId]);
    } finally { await m.unmount(); }
  });

  it('chi tiết khách hàng (tab Cơ hội): nút "Tạo báo giá" mở trang với khách chọn sẵn; không quyền quote.create => không có nút', async () => {
    const panel = (ui) => React.createElement(CustomerOpportunitiesPanel, { ui, customer: { id: CID, code: 'KH-1', name: 'Công ty A', owner: { id: ME, fullName: 'Tôi' }, ownerId: ME } });
    const f = server({ opps: [opp(1)] }); const m = await mount(f, SALES, panel);
    try { await press(m.container, /^Tạo báo giá$/); assert.deepEqual(m.nav, ['/quotes/new']); } finally { await m.unmount(); }
    const p = await openPage(f);   // trang mới nhận khách chọn sẵn (một lần)
    try {
      assert.match(text(p.container), /KH-1 · Công ty A/); assert.match(text(p.container), /CH-0001/);
      assert.equal(f.calls.filter((c) => c.p === '/customers').length, 0, 'không phải tìm khách');
    } finally { await p.unmount(); }
    const again = await openPage(server());
    try { assert.doesNotMatch(text(again.container), /KH-1 · Công ty A/, 'khách chọn sẵn chỉ dùng một lần'); } finally { await again.unmount(); }
    const n = await mount(server(), { 'customer.read': 'OWN', 'opportunity.read': 'OWN', 'opportunity.create': 'OWN' }, panel);
    try { assert.equal(buttonByText(n.container, /^Tạo báo giá$/), undefined); } finally { await n.unmount(); }
  });

  it('không có quyền tạo cơ hội và khách không có cơ hội mở của mình => nói rõ, nút lưu bị khoá; gõ thẳng địa chỉ khi không có quote.create => trang "không có quyền", không gọi máy chủ', async () => {
    const f = server(); const m = await openPage(f, { 'customer.read': 'OWN', 'opportunity.read': 'OWN', 'quote.read': 'OWN', 'quote.create': 'OWN' });
    try {
      await chooseCustomer(m.container);
      await pickField(m.container, /Loại báo giá/, /Gas lạnh/);
      assert.match(text(m.container), /không có quyền tạo cơ hội/);
      assert.equal(buttonByText(m.container, /^Lưu báo giá$/).disabled, true);
      assert.equal(f.writes().length, 0);
    } finally { await m.unmount(); }
    const g = server(); const r = await mount(g, { 'quote.read': 'ALL' }, (ui) => React.createElement(QuoteNewRoute, { ui, allowed: true }));
    try { assert.match(text(r.container), /Không có quyền lập báo giá/); assert.equal(g.calls.length, 0); } finally { await r.unmount(); }
  });

  // ───── BIZ-02 PR B (kế hoạch bản 3 mục 3.4; tiêu chí B2–B4, B6, B7, B9, E1, E5) ─────
  const UUID4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  const readyForm = async (d) => { await chooseCustomer(d); await chooseType(d, /Cung cấp thiết bị/); await fill(d, /Hạng mục/, 'Ống gió vải xưởng A'); await addItem(d); };
  const isOff = (e) => e.disabled === true || e.readOnly === true || 'disabled' in e.attributes;
  // B2: biểu mẫu khoá hết — mọi ô nhập, ô chọn, bảng dòng hàng, nút đổi khách, nút thêm dòng, nút lưu.
  const assertLocked = (d) => {
    const fields = findAll(d, (e) => e.tagName === 'INPUT' || e.tagName === 'TEXTAREA');
    assert.ok(fields.length > 20, 'có đủ ô để kiểm');
    const open = fields.filter((e) => !isOff(e)).map((e) => e.attributes['aria-label'] || e.attributes.placeholder || e.attributes.id || e.tagName);
    assert.deepEqual(open, [], 'mọi ô nhập bị khoá');
    const selects = findAll(d, (e) => e.tagName === 'BUTTON' && e.attributes['aria-haspopup'] === 'listbox');
    assert.ok(selects.length >= 2 && selects.every(isOff), 'mọi ô chọn (loại báo giá, VAT, cơ hội…) bị khoá');
    for (const re of [/^Đổi$/, /^Thêm dòng hàng$/, /^Lưu báo giá$/]) { const b = buttonByText(d, re); assert.ok(b && isOff(b), re + ' bị khoá'); }
  };
  const assertOpen = (d) => { assert.equal(isOff(inputByLabel(d, /Hạng mục/)), false, 'ô hạng mục mở lại'); assert.equal(isOff(buttonByText(d, /^Lưu báo giá$/)), false, 'nút lưu mở lại'); };
  const keys = (f) => f.quick().map((c) => c.body.clientQuoteId);

  it('BIZ-02 B2 + B3: mất phản hồi (503 QUICK_OUTCOME_UNKNOWN) => tự gửi lại MỘT lần đúng bản chụp; vẫn chưa rõ => khung "Chưa rõ", mọi ô khoá; "Thử lại" gửi đúng từng byte; lưu được => mở báo giá', async () => {
    const f = server({ quickWrite: (n, body) => (n <= 2 ? fail(503, 'QUICK_OUTCOME_UNKNOWN') : quickOk(body)) });
    const m = await openPage(f);
    try {
      const d = m.container; await readyForm(d);
      await press(d, /^Lưu báo giá$/);
      assert.equal(f.quick().length, 1);
      assert.match(text(d), /đang gửi lại/i, 'báo đang tự gửi lại');
      assertLocked(d);
      assert.equal(buttonByText(d, /^Thử lại$/), undefined, 'đang chờ tự gửi lại thì chưa có nút "Thử lại" (không gửi chồng)');
      await wait(QUICK_AUTO_RETRY_MS + 100);
      assert.equal(f.quick().length, 2, 'tự gửi lại đúng một lần');
      await wait(QUICK_AUTO_RETRY_MS + 100);
      assert.equal(f.quick().length, 2, 'không tự gửi lần thứ ba');
      assert.match(text(d), /Chưa rõ báo giá đã được lưu hay chưa/);
      assertLocked(d);
      assert.deepEqual(m.nav, []);
      await press(d, /^Thử lại$/);
      const raws = f.quick().map((c) => c.raw);
      assert.equal(raws.length, 3); assert.equal(raws[1], raws[0], 'lần tự gửi lại giống hệt từng byte'); assert.equal(raws[2], raws[0], 'lần "Thử lại" giống hệt từng byte');
      assert.match(f.quick()[0].body.clientQuoteId, UUID4);
      assert.deepEqual(m.nav, ['/quotes/' + keys(f)[0]]);
    } finally { await m.unmount(); }
  });

  it('BIZ-02 B4: lần đầu mất kết nối, lần tự gửi lại nhận 200 replayed => báo "Nội dung lần gửi lại không được áp dụng" và mở đúng báo giá đó', async () => {
    const f = server({ quickWrite: (n, body) => { if (n === 1) throw new TypeError('Failed to fetch'); return quickOk(body, true); } });
    const m = await openPage(f);
    try {
      await readyForm(m.container); await press(m.container, /^Lưu báo giá$/); await wait(QUICK_AUTO_RETRY_MS + 100);
      assert.equal(f.quick().length, 2); assert.equal(f.quick()[1].raw, f.quick()[0].raw);
      const t = m.toasts.find((x) => /đã được lưu trước đó/.test(x.title || ''));
      assert.ok(t, 'có thông báo đã lưu trước đó');
      assert.equal(t.title, 'Báo giá BG-0009 đã được lưu trước đó');
      assert.equal(t.message, 'Nội dung lần gửi lại không được áp dụng. Kiểm tra và sửa trên báo giá nếu cần.');
      assert.equal(m.toasts.some((x) => x.title === 'Đã tạo báo giá'), false, 'không báo "Đã tạo" cho lần gửi lại');
      assert.deepEqual(m.nav, ['/quotes/' + keys(f)[0]]);
    } finally { await m.unmount(); }
  });

  it('BIZ-02 B6: lần 1 đã lưu nhưng mất phản hồi, lần gửi lại nhận 409 => "chưa xác minh được": vẫn khoá, KHÔNG đổi khoá, không gọi thêm, có liên kết kiểm tra danh sách', async () => {
    const f = server({ quickWrite: (n) => (n === 1 ? fail(503, 'QUICK_OUTCOME_UNKNOWN') : fail(409, 'QUICK_KEY_CONFLICT')) });
    const m = await openPage(f);
    try {
      const d = m.container; await readyForm(d); await press(d, /^Lưu báo giá$/); await wait(QUICK_AUTO_RETRY_MS + 100);
      assert.match(text(d), /Không xác minh được lần lưu trước, có thể báo giá đã được lưu/);
      assertLocked(d);
      assert.equal(buttonByText(d, /^Thử lại$/), undefined);
      const k = keys(f); assert.equal(k.length, 2); assert.equal(k[1], k[0], 'khoá không đổi');
      const link = findAll(d, (e) => e.tagName === 'A' && /Mở danh sách báo giá/.test(text(e)))[0];
      assert.ok(link, 'có liên kết kiểm tra'); assert.deepEqual([link.attributes.href, link.attributes.target], ['#/quotes', '_blank']);
      await wait(QUICK_AUTO_RETRY_MS + 100);
      assert.equal(f.quick().length, 2, 'không có lệnh gọi nào khác');
      assert.deepEqual(m.nav, []);
    } finally { await m.unmount(); }
  });

  it('BIZ-02 B7: như B6 nhưng lần gửi lại nhận 403 (bị thu hồi quyền) hoặc 400 => cũng "chưa xác minh được", vẫn khoá, khoá không đổi', async () => {
    for (const [st, code] of [[403, 'FORBIDDEN'], [400, 'VALIDATION_FAILED']]) {
      const f = server({ quickWrite: (n) => (n === 1 ? fail(503, 'QUICK_OUTCOME_UNKNOWN') : fail(st, code)) });
      const m = await openPage(f);
      try {
        const d = m.container; await readyForm(d); await press(d, /^Lưu báo giá$/); await wait(QUICK_AUTO_RETRY_MS + 100);
        assert.match(text(d), /Không xác minh được lần lưu trước/, String(st));
        assertLocked(d);
        const k = keys(f); assert.equal(k.length, 2); assert.equal(k[1], k[0]);
      } finally { await m.unmount(); }
    }
  });

  it('BIZ-02 B9: thoát "chưa xác minh được" CHỈ khi bấm "Tôi đã kiểm tra, lập báo giá khác" VÀ xác nhận; huỷ thì giữ nguyên; xác nhận => khoá mới, biểu mẫu mở lại, nội dung còn', async () => {
    const f = server({ quickWrite: (n, body) => (n === 1 ? fail(503, 'QUICK_OUTCOME_UNKNOWN') : n === 2 ? fail(409, 'QUICK_KEY_CONFLICT') : quickOk(body)) });
    const m = await openPage(f);
    try {
      const d = m.container; await readyForm(d); await press(d, /^Lưu báo giá$/); await wait(QUICK_AUTO_RETRY_MS + 100);
      await press(d, /^Tôi đã kiểm tra, lập báo giá khác$/);
      assert.equal(m.dialogs.length, 1);
      assert.match(m.dialogs[0].description, /nếu lần trước đã lưu, bấm tiếp có thể tạo báo giá thứ hai/i); assert.equal(m.dialogs[0].tone, 'error', 'nút xác nhận kiểu nguy hiểm (có thể tạo báo giá thứ hai)');
      // Huỷ hộp xác nhận (không gọi onConfirm) => giữ nguyên
      assert.match(text(d), /Không xác minh được lần lưu trước/); assertLocked(d);
      await doAct(() => m.dialogs[0].onConfirm());
      assertOpen(d);
      assert.doesNotMatch(text(d), /Không xác minh được lần lưu trước/);
      assert.equal(inputByLabel(d, /Hạng mục/).value, 'Ống gió vải xưởng A', 'nội dung đang có vẫn giữ');
      await press(d, /^Lưu báo giá$/);
      const k = keys(f); assert.equal(k.length, 3); assert.notEqual(k[2], k[0], 'khoá mới'); assert.match(k[2], UUID4);
      assert.deepEqual(m.nav, ['/quotes/' + k[2]]);
    } finally { await m.unmount(); }
  });

  it('BIZ-02 (khoá mới): CHƯA từng chưa rõ mà nhận 403 / 400 => về soạn như cũ (không phải "chưa xác minh"), không tự gửi lại; lưu lại với CÙNG khoá', async () => {
    for (const [st, code] of [[403, 'FORBIDDEN'], [400, 'VALIDATION_FAILED']]) {
      const f = server({ quickWrite: (n, body) => (n === 1 ? fail(st, code) : quickOk(body)) });
      const m = await openPage(f);
      try {
        const d = m.container; await readyForm(d); await press(d, /^Lưu báo giá$/);
        assert.doesNotMatch(text(d), /Không xác minh được|Chưa rõ báo giá/, String(st));
        assertOpen(d);
        await wait(QUICK_AUTO_RETRY_MS + 100); assert.equal(f.quick().length, 1, 'máy chủ từ chối rõ ràng => không tự gửi lại');
        await press(d, /^Lưu báo giá$/);
        const k = keys(f); assert.equal(k.length, 2); assert.equal(k[1], k[0], 'cùng khoá');
      } finally { await m.unmount(); }
    }
  });

  it('BIZ-02: khoá trùng ngẫu nhiên (409 QUICK_KEY_CONFLICT ở lần gửi đầu) => báo lỗi, sinh khoá mới, lưu lại được', async () => {
    const f = server({ quickWrite: (n, body) => (n === 1 ? fail(409, 'QUICK_KEY_CONFLICT') : quickOk(body)) });
    const m = await openPage(f);
    try {
      const d = m.container; await readyForm(d); await press(d, /^Lưu báo giá$/);
      assertOpen(d); assert.match(text(d), /bấm "Lưu báo giá" lần nữa/);
      await press(d, /^Lưu báo giá$/);
      const k = keys(f); assert.equal(k.length, 2); assert.notEqual(k[1], k[0]);
      assert.deepEqual(m.nav, ['/quotes/' + k[1]]);
    } finally { await m.unmount(); }
  });

  it('BIZ-02 Q2: người liên hệ chính lưu lỗi => cả bộ bị huỷ, lỗi hiện TẠI ô "Khách hàng / Client"; lỗi ở ô trang không có (mã số thuế) vẫn được báo', async () => {
    const details = [{ field: 'customer.new.contactName', code: 'X', message: 'Không lưu được người liên hệ' }, { field: 'customer.new.taxId', code: 'CUSTOMER_DUPLICATE_TAX_ID', message: 'Mã số thuế đã có ở khách khác' }];
    const f = server({ quickWrite: () => fail(400, 'VALIDATION_FAILED', details) });
    const m = await openPage(f);
    try {
      const d = m.container;
      await fill(d, /Công ty \/ Company/, 'Công ty Mới'); await fill(d, /Khách hàng \/ Client/, 'Anh Dũng');
      await chooseType(d, /Cung cấp thiết bị/); await fill(d, /Hạng mục/, 'Quạt hút mái');
      await press(d, /^Lưu báo giá$/);
      const box = findAll(d, (e) => e.attributes.class === 'sg-field' && findAll(e, (l) => l.tagName === 'LABEL' && /Khách hàng \/ Client/.test(text(l))).length)[0];
      assert.match(text(box), /Không lưu được người liên hệ/);
      assert.match(text(d), /Mã số thuế đã có ở khách khác/);
      assert.equal(f.writes().length, 1); assertOpen(d);
      assert.doesNotMatch(text(d), /đã lưu nhưng chưa lưu được người liên hệ/, 'không còn cảnh báo "khách đã lưu, người liên hệ chưa"');
    } finally { await m.unmount(); }
  });

  // PR289-R1-STATE-01 (review vòng 1): báo giá đã lưu thì việc MỞ báo giá không được phụ thuộc vào hai thao tác phụ "ghi nhớ mặc định"
  // (người báo giá — saveMyDefaults; điều khoản theo loại — saveMyTemplateDefaults): thao tác phụ lỗi (Promise reject) hay treo (không bao giờ xong)
  // thì vẫn mở ngay báo giá đã lưu, không gửi lại, không tạo báo giá thứ hai; khung "Tình trạng lưu" luôn có nút mở báo giá đã lưu.
  it('PR289-R1-STATE-01: lưu xong mà ghi nhớ mặc định LỖI hoặc TREO => vẫn mở ngay báo giá đã lưu; chỉ MỘT lệnh lưu; khung trạng thái có nút mở báo giá', async () => {
    const cases = [
      ['saveMyDefaults', 'lỗi', () => Promise.reject(new Error('mất mạng'))],
      ['saveMyDefaults', 'treo', () => new Promise(() => {})],
      ['saveMyTemplateDefaults', 'lỗi', () => Promise.reject(new Error('mất mạng'))],
      ['saveMyTemplateDefaults', 'treo', () => new Promise(() => {})],
    ];
    const unhandled = []; const onUnhandled = (e) => unhandled.push(e); process.on('unhandledRejection', onUnhandled);
    try {
      for (const [fn, kind, impl] of cases) {
        const label = fn + ' ' + kind;
        const f = server({ opps: fn === 'saveMyDefaults' ? [opp(1)] : [], defaults: { saved: true, quoterTitle: 'Kinh doanh 1', quoterPhone: '0900 111 222', quoterEmail: 'kd1@example.test', paymentInfo: 'STK 000111', updatedAt: null } });
        const m = await openPage(f, undefined, { fullName: 'Người Dùng Mẫu' });
        try {
          m.ui.customerApi.quotes[fn] = impl;
          const d = m.container;
          if (fn === 'saveMyDefaults') { await chooseCustomer(d); await fill(d, /Hạng mục/, 'Ống gió'); await fill(d, /Chức vụ/, 'Trưởng nhóm'); }
          else { await chooseCustomer(d); await chooseType(d, /Cung cấp thiết bị/); await pickField(d, /Loại báo giá/, /Gas lạnh/); await fill(d, /Hạng mục/, 'Nạp gas'); await fill(d, /^Điều khoản/, 'Bảo hành 6 tháng'); }
          await press(d, /^Lưu báo giá$/);
          assert.equal(f.quick().length, 1, label + ': có lưu báo giá');
          const id = f.quick()[0].body.clientQuoteId;
          assert.deepEqual(m.nav, ['/quotes/' + id], label + ': mở ngay báo giá đã lưu, không chờ ghi nhớ mặc định');
          assert.ok(m.toasts.some((t) => t.tone === 'success' && t.title === 'Đã tạo báo giá'), label + ': báo đã tạo');
          if (kind === 'lỗi') assert.ok(m.toasts.some((t) => t.tone === 'warning' && /Chưa ghi nhớ được/.test(t.title || '')), label + ': nhắc chưa ghi nhớ được');
          assert.match(text(d), /Đã lưu báo giá BG-0009/, label + ': khung trạng thái báo đã lưu');
          await press(d, /^Mở báo giá BG-0009$/);
          assert.deepEqual(m.nav, ['/quotes/' + id, '/quotes/' + id], label + ': nút mở báo giá đã lưu');
          const again = buttonByText(d, /^Lưu báo giá$/); if (again) await doAct(() => click(again));
          await wait(QUICK_AUTO_RETRY_MS + 100);
          assert.equal(f.quick().length, 1, label + ': thao tác phụ lỗi / treo KHÔNG gửi lại, không tạo báo giá thứ hai');
        } finally { await m.unmount(); }
      }
      await new Promise((r) => setTimeout(r, 20));
      assert.deepEqual(unhandled, [], 'không có lỗi bị bỏ rơi (unhandled rejection)');
    } finally { process.off('unhandledRejection', onUnhandled); }
  });

  it('BIZ-02 E1–E4: đang gửi / chưa rõ / chưa xác minh => chặn tải lại (beforeunload) và hỏi khi điều hướng / đổi địa chỉ; đang soạn / đã lưu => không', async () => {
    const w = globalThis.window; const prevAdd = w.addEventListener; const prevRemove = w.removeEventListener; const hs = new Set();
    w.addEventListener = (type, h) => { if (type === 'beforeunload') hs.add(h); }; w.removeEventListener = (type, h) => { if (type === 'beforeunload') hs.delete(h); };
    let release; const gate = new Promise((r) => { release = r; });
    // E2/E3 với CHÍNH chốt của trang (BIZ02-V3-TEST-01: kể cả "chưa xác minh"): bộ điều hướng thật — bấm điều hướng trong ứng dụng, rồi đổi địa chỉ
    // như nút quay lại. Có chốt => hỏi cả hai lần, địa chỉ giữ #/quotes/new, không chuyển trang; không có chốt => đi ngay, không hỏi.
    const tryLeave = () => {
      let hash = '#/quotes/new'; const asks = []; let routes = 0;
      const nav = createHashNavigator({ getHash: () => hash, setHash: (x) => { hash = x; }, onRoute: () => { routes += 1; }, ask: (o) => asks.push(o.title) });
      nav.navigate('/customers'); hash = '#/pipeline'; nav.onHashChange();
      return { asks, hash, routes };
    };
    const ASKED = { asks: ['Rời trang khi báo giá chưa lưu xong?', 'Rời trang khi báo giá chưa lưu xong?'], hash: '#/quotes/new', routes: 0 };
    const FREE = { asks: [], hash: '#/pipeline', routes: 1 };
    try {
      const f = server({ quickWrite: (n, body) => (n === 1 ? gate.then(() => fail(503, 'QUICK_OUTCOME_UNKNOWN')) : n === 2 ? fail(409, 'QUICK_KEY_CONFLICT') : quickOk(body)) });
      const m = await openPage(f);
      try {
        const d = m.container; await readyForm(d);
        assert.equal(hs.size, 0, 'đang soạn => không chặn'); assert.equal(activeLeaveGuard(), null); assert.deepEqual(tryLeave(), FREE, 'đang soạn => rời thoải mái');
        await press(d, /^Lưu báo giá$/);
        assert.equal(hs.size, 1, 'đang gửi => chặn tải lại'); assert.ok(activeLeaveGuard(), 'đang gửi => có chốt điều hướng');
        assert.match(activeLeaveGuard().title, /Rời trang/); assert.equal(activeLeaveGuard().tone, 'error', '"Vẫn rời trang" là nút kiểu nguy hiểm'); assert.deepEqual(tryLeave(), ASKED, 'đang gửi => hỏi');
        const ev = { prevented: false, preventDefault() { this.prevented = true; } }; [...hs][0](ev);
        assert.ok(ev.prevented && ev.returnValue === '', 'trình duyệt được yêu cầu hỏi lại');
        await doAct(async () => { release(); await gate; });
        assert.match(text(d), /đang gửi lại/i); assert.equal(hs.size, 1); assert.ok(activeLeaveGuard(), 'chưa rõ => vẫn chốt'); assert.deepEqual(tryLeave(), ASKED, 'chưa rõ => hỏi');
        await wait(QUICK_AUTO_RETRY_MS + 100);
        assert.match(text(d), /Không xác minh được/); assert.equal(hs.size, 1); assert.ok(activeLeaveGuard(), 'chưa xác minh => vẫn chốt'); assert.deepEqual(tryLeave(), ASKED, 'chưa xác minh => hỏi');
        await press(d, /^Tôi đã kiểm tra, lập báo giá khác$/); await doAct(() => m.dialogs[0].onConfirm());
        assert.equal(hs.size, 0, 'về soạn => gỡ chặn'); assert.equal(activeLeaveGuard(), null); assert.deepEqual(tryLeave(), FREE, 'về soạn => rời thoải mái');
        await press(d, /^Lưu báo giá$/);
        assert.equal(m.nav.length, 1); assert.equal(hs.size, 0, 'đã lưu => không chặn'); assert.equal(activeLeaveGuard(), null, 'đã lưu => không chốt (mở báo giá không bị hỏi)'); assert.deepEqual(tryLeave(), FREE, 'đã lưu => rời thoải mái');
      } finally { await m.unmount(); }
      assert.equal(hs.size, 0, 'rời trang => gỡ chặn'); assert.equal(activeLeaveGuard(), null, 'rời trang => gỡ chốt');
    } finally { w.addEventListener = prevAdd; w.removeEventListener = prevRemove; }
  });

  it('BIZ-02 E5 (Q4): suốt các trạng thái (gửi, chưa rõ, chưa xác minh, lưu xong) KHÔNG ghi localStorage, sessionStorage, IndexedDB hay cookie', async () => {
    const writes = [];
    const store = (name) => ({ getItem: () => null, key: () => null, length: 0, setItem: (k) => writes.push([name, 'set', k]), removeItem: (k) => writes.push([name, 'remove', k]), clear: () => writes.push([name, 'clear']) });
    const targets = [globalThis]; if (globalThis.window && globalThis.window !== globalThis) targets.push(globalThis.window);
    const saved = [];
    const put = (obj, key, value) => { saved.push([obj, key, Object.getOwnPropertyDescriptor(obj, key)]); Object.defineProperty(obj, key, { configurable: true, writable: true, value }); };
    for (const o of targets) { put(o, 'localStorage', store('localStorage')); put(o, 'sessionStorage', store('sessionStorage')); put(o, 'indexedDB', { open: (n) => { writes.push(['indexedDB', 'open', n]); return {}; }, deleteDatabase: (n) => { writes.push(['indexedDB', 'delete', n]); return {}; } }); }
    const cookieDesc = Object.getOwnPropertyDescriptor(doc(), 'cookie');
    Object.defineProperty(doc(), 'cookie', { configurable: true, get: () => '', set: (v) => writes.push(['cookie', 'set', v]) });
    try {
      const f = server({ quickWrite: (n, body) => (n === 1 ? fail(503, 'QUICK_OUTCOME_UNKNOWN') : n === 2 ? fail(409, 'QUICK_KEY_CONFLICT') : quickOk(body)) });
      const m = await openPage(f);
      try {
        const d = m.container; await readyForm(d); await press(d, /^Lưu báo giá$/); await wait(QUICK_AUTO_RETRY_MS + 100);
        assert.match(text(d), /Không xác minh được/);
        await press(d, /^Tôi đã kiểm tra, lập báo giá khác$/); await doAct(() => m.dialogs[0].onConfirm());
        await press(d, /^Lưu báo giá$/); assert.equal(m.nav.length, 1);
      } finally { await m.unmount(); }
      assert.deepEqual(writes, [], 'không ghi gì vào bộ nhớ trình duyệt');
    } finally {
      for (const [obj, key, desc] of saved.reverse()) { if (desc) Object.defineProperty(obj, key, desc); else delete obj[key]; }
      if (cookieDesc) Object.defineProperty(doc(), 'cookie', cookieDesc); else delete doc().cookie;
    }
  });

  // Lỗi 4 (Owner chốt "Theo đề xuất" 11/12/2026): sang tệp thứ hai vẫn giữ Hạng mục / ô / dòng hàng của tệp thứ nhất vì trang chỉ điền chỗ trống.
  // "Đọc tệp khác" khi còn phần điền từ tệp trước => hỏi: gỡ phần cũ (như Hoàn tác, không hỏi lần hai) hay giữ lại để đọc thêm tệp.
  // Máy chủ giả của /quote-file: trạng thái bật cả AI; mỗi lần đọc một mã mới; mỗi lần gửi AI trả gợi ý kế tiếp trong `sug`.
  const fileServer = (sug) => {
    const base = server(); let reads = 0; let sugs = 0;
    return async (url, init = {}) => {
      const p = new URL(url).pathname.replace('/api/v1', '');
      if (p === '/quote-file/status') return res(200, { data: { enabled: true, ai: true } });
      if (p === '/quote-file/read') { reads += 1; return res(200, { data: { readId: 'r' + reads, expiresInSec: 900, file: { kind: 'xlsx', blocks: [], warnings: [] }, contacts: { phones: [], emails: [] }, texts: [] } }); }
      if (p === '/quote-file/suggest') return res(200, { data: sug[sugs++] });
      return base(url, init);
    };
  };
  const readAndSend = async (d, name) => {
    const input = findAll(d, (e) => e.tagName === 'INPUT' && e.attributes.type === 'file')[0]; assert.ok(input, 'có ô chọn tệp');
    await doAct(() => pickFiles(input, [new File(['x'], name)]));
    const ok = findAll(d, (e) => e.tagName === 'INPUT' && e.attributes.type === 'checkbox')[0]; ok.checked = true; await doAct(() => click(ok));
    await press(d, /^Gửi cho AI$/);
  };
  const descs = (d) => findAll(d, (e) => (e.tagName === 'INPUT' || e.tagName === 'TEXTAREA') && /^Dòng \d+: Nội dung$/.test(e.attributes['aria-label'] || '')).map((e) => e.value).filter(Boolean);
  it('AI đọc tệp: "Đọc tệp khác" hỏi gỡ phần điền từ tệp trước — gỡ thì tệp mới điền Hạng mục, Dự án, dòng hàng mới; giữ thì phần cũ còn nguyên', async () => {
    const SUG = [
      { itemName: 'Cửa gió tệp một', head: { projectName: 'Nhà xưởng một' }, lines: [{ kind: 'ITEM', description: 'Cửa gió tệp một', unit: 'cái', quantity: '2' }], issues: [] },
      { itemName: 'Quạt tệp hai', head: { projectName: 'Nhà xưởng hai' }, lines: [{ kind: 'ITEM', description: 'Quạt tệp hai', unit: 'bộ', quantity: '1' }], issues: [] },
    ];
    const m = await openPage(fileServer(SUG));
    try {
      const d = m.container;
      await readAndSend(d, 'tep-mot.xlsx');
      assert.equal(inputByLabel(d, /^Hạng mục/).value, 'Cửa gió tệp một');
      assert.deepEqual(descs(d), ['Cửa gió tệp một']);
      // Gỡ phần cũ rồi đọc tệp hai.
      await press(d, /^Đọc tệp khác$/);
      const ask = m.dialogs.at(-1); assert.ok(ask && /tệp trước/.test(ask.description), 'hỏi gỡ phần điền từ tệp trước');
      await doAct(() => ask.onConfirm());
      assert.equal(m.dialogs.length, 1, 'gỡ không hỏi lần hai');
      assert.equal(inputByLabel(d, /^Hạng mục/).value, '');
      assert.deepEqual(descs(d), []);
      await readAndSend(d, 'tep-hai.xlsx');
      assert.equal(inputByLabel(d, /^Hạng mục/).value, 'Quạt tệp hai');
      assert.equal(inputByLabel(d, /^Dự án/).value, 'Nhà xưởng hai');
      assert.deepEqual(descs(d), ['Quạt tệp hai']);
      // Giữ phần cũ: không gỡ gì, khung về bước chọn tệp.
      await press(d, /^Đọc tệp khác$/);
      await doAct(() => m.dialogs.at(-1).onCancel());
      assert.equal(inputByLabel(d, /^Hạng mục/).value, 'Quạt tệp hai');
      assert.deepEqual(descs(d), ['Quạt tệp hai']);
      assert.ok(findAll(d, (e) => e.tagName === 'INPUT' && e.attributes.type === 'file')[0], 'về bước chọn tệp');
    } finally { await m.unmount(); }
  });
  it('AI đọc tệp: AI chỉ điền Hạng mục (không ô, không dòng) => khung vẫn báo đã điền và "Đọc tệp khác" vẫn hỏi gỡ', async () => {
    const m = await openPage(fileServer([{ itemName: 'Chỉ hạng mục', head: {}, lines: [], issues: [] }]));
    try {
      const d = m.container;
      await readAndSend(d, 'tep-mot.xlsx');
      assert.equal(inputByLabel(d, /^Hạng mục/).value, 'Chỉ hạng mục');
      assert.match(text(d), /Đã điền từ tệp: Hạng mục/);
      await press(d, /^Đọc tệp khác$/);
      assert.equal(m.dialogs.length, 1, 'hỏi gỡ phần điền từ tệp trước');
      await doAct(() => m.dialogs[0].onConfirm());
      assert.equal(inputByLabel(d, /^Hạng mục/).value, '');
    } finally { await m.unmount(); }
  });

describe('Tạo báo giá — khối câu chào / điều khoản: bố cục, mặc định chung và ghi nhớ điều khoản theo loại báo giá (mục 29, mục 37)', () => {
  const COMMON = { intro: 'Chào chung của công ty', paymentInfo: 'TK chung của công ty' };
  const SAVED = { intro: 'Chào theo gas', terms: 'Điều khoản gas', paymentInfo: 'TK gas', note: 'Nội bộ gas' };
  const four = (d) => [inputByLabel(d, /^Câu chào/).value, inputByLabel(d, /^Điều khoản/).value, inputByLabel(d, /^Thông tin tài khoản/).value, inputByLabel(d, /^Ghi chú nội bộ/).value];
  it('bố cục: Điều khoản trước; Thông tin tài khoản và Ghi chú nội bộ cùng một hàng; Câu chào ở dưới cùng của khối; có ghi chú về việc ghi nhớ theo loại', async () => {
    const f = server(); const m = await openPage(f);
    try {
      const d = m.container; await pickField(d, /Loại báo giá/, /Gas lạnh/);
      const labels = byTag(d, 'label').map((l) => text(l));
      const at = (re) => labels.findIndex((x) => re.test(x));
      const order = [at(/^Điều khoản/), at(/^Thông tin tài khoản/), at(/^Ghi chú nội bộ/), at(/^Câu chào/), at(/^Báo giá bởi/)];
      assert.ok(order.every((x) => x >= 0), 'đủ các ô');
      assert.deepEqual(order, order.slice().sort((a, b) => a - b));
      const row = findAll(d, (e) => e.attributes['data-row'] === 'payment-note')[0];
      assert.ok(row, 'có hàng chung'); assert.deepEqual(byTag(row, 'label').map((l) => text(l)), ['Thông tin tài khoản', 'Ghi chú nội bộ (không in)']);
      assert.match(text(d), /ghi nhớ riêng cho tài khoản của bạn theo từng loại báo giá/);
      assert.match(text(d), /Thông tin tài khoản và Câu chào là mặc định chung cho mọi loại báo giá/);
      // Owner 17/12/2026: Câu chào chỉ một dòng (ô một hàng, không phải ô nhiều dòng) cho đỡ tốn chỗ.
      assert.equal(inputByLabel(d, /^Câu chào/).tagName, 'INPUT', 'Câu chào là ô một dòng');
    } finally { await m.unmount(); }
  });
  it('mục 37: câu chào + thông tin tài khoản LUÔN là mặc định chung cho mọi loại (kể cả loại đã có dòng ghi nhớ); điều khoản + ghi chú nội bộ theo dòng ghi nhớ của loại, chưa có => điều khoản của loại', async () => {
    const f = server({ tdefaults: { 't-gas': SAVED }, common: COMMON }); const m = await openPage(f);
    try {
      const d = m.container;
      await pickField(d, /Loại báo giá/, /Gas lạnh/);
      assert.deepEqual(four(d), ['Chào chung của công ty', 'Điều khoản gas', 'TK chung của công ty', 'Nội bộ gas']);
      await pickField(d, /Loại báo giá/, /Ống gió vải/);
      assert.deepEqual(four(d), ['Chào chung của công ty', 'Giá chưa gồm vận chuyển', 'TK chung của công ty', '']);
      await pickField(d, /Loại báo giá/, /Gas lạnh/);
      assert.deepEqual(four(d), ['Chào chung của công ty', 'Điều khoản gas', 'TK chung của công ty', 'Nội bộ gas'], 'đổi qua lại vẫn đúng theo từng loại');
    } finally { await m.unmount(); }
  });
  it('sửa Điều khoản rồi lưu báo giá => tự ghi nhớ điều khoản + ghi chú nội bộ cho ĐÚNG loại đó; không sửa gì, hoặc chỉ sửa Câu chào / Thông tin tài khoản => không ghi', async () => {
    const f = server(); const m = await openPage(f);
    try {
      const d = m.container;
      await chooseCustomer(d); await chooseType(d, /Cung cấp thiết bị/);
      await pickField(d, /Loại báo giá/, /Gas lạnh/); await fill(d, /Hạng mục/, 'Nạp gas');
      await fill(d, /^Điều khoản/, 'Bảo hành 6 tháng');
      await press(d, /^Lưu báo giá$/);
      const w = f.writes(); const last = w[w.length - 1];
      assert.deepEqual([last.method, last.p], ['PUT', '/quotes/my-template-defaults/t-gas']);
      assert.deepEqual(last.body, { terms: 'Bảo hành 6 tháng', note: '' });
      assert.deepEqual(m.nav, ['/quotes/' + f.quick()[0].body.clientQuoteId]);
    } finally { await m.unmount(); }
    const g = server(); const k = await openPage(g);
    try {
      const d = k.container;
      await chooseCustomer(d); await chooseType(d, /Cung cấp thiết bị/);
      await pickField(d, /Loại báo giá/, /Gas lạnh/); await fill(d, /Hạng mục/, 'Nạp gas'); await fill(d, /Khách hàng \/ Client/, 'Anh Cường');
      await press(d, /^Lưu báo giá$/);
      assert.equal(g.writes().filter((c) => /my-template-defaults/.test(c.p)).length, 0);
    } finally { await k.unmount(); }
    // Mục 37: câu chào / thông tin tài khoản sửa trên báo giá nào chỉ áp dụng cho báo giá đó — không ghi nhớ.
    const h = server({ common: COMMON }); const n = await openPage(h);
    try {
      const d = n.container;
      await chooseCustomer(d); await chooseType(d, /Cung cấp thiết bị/);
      await pickField(d, /Loại báo giá/, /Gas lạnh/); await fill(d, /Hạng mục/, 'Nạp gas');
      await fill(d, /^Câu chào/, 'Kính gửi anh Cường'); await fill(d, /^Thông tin tài khoản/, 'TK khác cho lần này');
      await press(d, /^Lưu báo giá$/);
      assert.equal(h.writes().filter((c) => /my-template-defaults/.test(c.p)).length, 0);
      const sent = JSON.stringify(h.quick()[0].body);
      assert.ok(sent.includes('Kính gửi anh Cường') && sent.includes('TK khác cho lần này'), 'giá trị đã sửa vẫn được gửi lên cho báo giá này');
    } finally { await n.unmount(); }
  });
});
describe('Tạo báo giá — tự tính giá theo đường kính + chiều dài (mục 28)', () => {
  it('loại có cấu hình: hiện dải tham số; nhập đường kính + chiều dài là ra đơn giá và giá vốn; ô đơn giá của dòng ống không gõ tay được; đổi hệ số => tính lại; dòng khác vẫn nhập tay; lưu gửi tham số', async () => {
    const f = server(); const m = await openPage(f);
    try {
      const d = m.container; const val = (re) => lineInput(d, re).value;
      await chooseCustomer(d); await chooseType(d, /Cung cấp thiết bị/);
      await pickField(d, /Loại báo giá/, /Gas lạnh/);
      assert.equal(inputByLabel(d, /^Hệ số/), null, 'loại không có cấu hình: không có dải tham số');
      await pickField(d, /Loại báo giá/, /Ống tự tính giá/);
      assert.deepEqual([inputByLabel(d, /^Hệ số/).value, inputByLabel(d, /^Tỷ giá/).value, inputByLabel(d, /^Giá tính/).value], ['2', '20.000', '4']);
      assert.match(text(d), /Giá mua vào: 3 USD \/ m²/);
      await fill(d, /Hạng mục/, 'Ống gió vải xưởng B');
      await typeLine(d, /^Dòng 1: Nội dung$/, 'Ống D470'); await typeLine(d, /^Dòng 1: Đường kính$/, '470'); await typeLine(d, /^Dòng 1: Chiều dài$/, '5,4');
      await typeLine(d, /^Dòng 1: ĐVT$/, 'ống'); await typeLine(d, /^Dòng 1: Số lượng$/, '22');
      assert.deepEqual([val(/^Dòng 1: Đơn giá$/), val(/^Dòng 1: Giá vốn$/)], ['1.394.000', '522.433']);
      await pickField(d, /VAT cho cả báo giá/, /VAT 8/);
      assert.match(text(d), /30\.668\.000/, 'thành tiền = 22 × 1.394.000');
      assert.match(text(d), /191,56 m²/, 'tổng diện tích');
      await typeLine(d, /^Dòng 1: Đơn giá$/, '5');
      assert.equal(val(/^Dòng 1: Đơn giá$/), '1.394.000', 'đơn giá dòng ống không sửa tay — đổi bằng hệ số');
      await typeLine(d, /^Dòng 2: Nội dung$/, 'Vận chuyển'); await typeLine(d, /^Dòng 2: ĐVT$/, 'chuyến'); await typeLine(d, /^Dòng 2: Số lượng$/, '1'); await typeLine(d, /^Dòng 2: Đơn giá$/, '500000');
      await fill(d, /^Hệ số/, '1,5');
      assert.deepEqual([val(/^Dòng 1: Đơn giá$/), val(/^Dòng 2: Đơn giá$/)], ['1.045.000', '500.000']);
      await fill(d, /^Hệ số/, '');
      await press(d, /^Lưu báo giá$/);
      assert.equal(f.writes().length, 0, 'tham số sai => không gửi gì');
      assert.match(text(d), /Nhập số dương/);
      await fill(d, /^Hệ số/, '1,5');
      await press(d, /^Lưu báo giá$/);
      const put = f.quick()[0] && { body: f.quick()[0].body.content };
      assert.ok(put, 'có lưu bản nháp');
      assert.deepEqual(put.body.pricing, { factor: '1.5', exchangeRate: '20000', calcUsdPerM2: '4' });
      assert.deepEqual(put.body.lines.map((l) => [l.unitPriceVnd, l.costPriceVnd, l.extra || null]), [['1045000', '522433', { dk: '470', dai: '5,4' }], ['500000', null, null]]);
    } finally { await m.unmount(); }
  });
  it('đơn lớn: tổng tiền mua vào vượt ngưỡng => báo "đơn lớn" và giá vốn theo giá mua của đơn lớn', async () => {
    const f = server(); const m = await openPage(f);
    try {
      const d = m.container;
      await chooseCustomer(d); await pickField(d, /Loại báo giá/, /Ống tự tính giá/);
      await typeLine(d, /^Dòng 1: Đường kính$/, '470'); await typeLine(d, /^Dòng 1: Chiều dài$/, '5.4'); await typeLine(d, /^Dòng 1: Số lượng$/, '22');
      assert.doesNotMatch(text(d), /Đơn lớn/);
      await typeLine(d, /^Dòng 1: Số lượng$/, '40');
      assert.match(text(d), /Đơn lớn/);
      assert.equal(lineInput(d, /^Dòng 1: Giá vốn$/).value, '435.361');
    } finally { await m.unmount(); }
  });
  it('PR278-R1-BIZ-01 (R2): gõ / xoá từng ký tự thì nhóm lại nghìn; dán đè ô đã có giá trị thì giữ nguyên chuỗi dán và báo lỗi — đơn giá, giá vốn, tỷ giá', async () => {
    const f = server(); const m = await openPage(f);
    try {
      const d = m.container;
      await chooseCustomer(d); await pickField(d, /Loại báo giá/, /Ống tự tính giá/);
      const as = async (el, value, inputType) => { await doAct(() => typeAs(el, value, inputType)); };
      const rate = () => inputByLabel(d, /^Tỷ giá/);
      // Tỷ giá đang '20.000'
      await as(rate(), '20.0005', 'insertText'); assert.equal(rate().value, '200.005', 'gõ thêm một chữ số => nhóm lại');
      await as(rate(), '20.000', 'deleteContentBackward'); assert.equal(rate().value, '20.000', 'xoá một chữ số => nhóm lại');
      await as(rate(), '25.0005', 'insertFromPaste'); assert.equal(rate().value, '25.0005', 'dán đè => giữ nguyên chuỗi dán');
      await pickField(d, /Loại báo giá/, /Gas lạnh/);
      const price = () => lineInput(d, /^Dòng 1: Đơn giá$/);
      await as(price(), '1234', 'insertText'); assert.equal(price().value, '1.234');
      await as(price(), '1.2345', 'insertText'); assert.equal(price().value, '12.345', 'gõ thêm => nhóm lại');
      await as(price(), '12.34', 'deleteContentBackward'); assert.equal(price().value, '1.234', 'xoá bớt => nhóm lại');
      await as(price(), '1.2345', 'insertFromPaste'); assert.equal(price().value, '1.2345', 'dán đè => giữ nguyên');
      await as(price(), '12.34', 'insertFromPaste'); assert.equal(price().value, '12.34', 'dán đè (ngắn hơn) => giữ nguyên');
      const cost = lineInput(d, /^Dòng 1: Giá vốn$/);
      if (cost) {
        await as(cost, '1234', 'insertText'); assert.equal(cost.value, '1.234');
        await as(lineInput(d, /^Dòng 1: Giá vốn$/), '1.2345', 'insertFromPaste'); assert.equal(lineInput(d, /^Dòng 1: Giá vốn$/).value, '1.2345', 'giá vốn dán đè => giữ nguyên');
      }
    } finally { await m.unmount(); }
  });
});
});
