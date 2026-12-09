// Run: node --test tests/quoteQuickCreateUi.test.mjs   (cũng chạy trong CI qua import ở tests/quoteQuickCreate.test.mjs — không đổi danh sách tệp của CI)
// Báo giá — trang "Tạo báo giá" (#/quotes/new; docs/QUOTES_DESIGN.md mục 27): MỘT trang chọn khách + loại + hạng mục và nhập dòng hàng, lưu một lần; máy chủ giả
// trả đúng hình dạng của backend (khách hàng, cơ hội của khách, danh mục cơ hội, loại báo giá).
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import React from 'react';
import { installDom, text, findAll, byTag, buttonByText, inputByLabel, click, type, typeAs } from './helpers/miniDom.mjs';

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

const server = ({ opps = [], quoteWrite = (n, oppId) => res(201, { data: created(oppId) }), saveWrite = () => res(200, { data: created(ONEW, { version: 2 }) }),
  tdefaults = {}, customerWrite = (body) => res(201, { data: { id: CNEW, code: 'KH-00099', name: body.name, phone: body.phone || null, owner: { id: ME, fullName: 'Tôi' }, tags: [], version: 1 } }), defaults = null,
  contactWrite = (body) => res(201, { data: { id: 'k-new', code: 'LH-9', fullName: body.fullName, phone: body.phone || null, email: null, isPrimary: true, version: 1 } }),
  oppWrite = (n, body) => res(201, { data: opp(7, { id: ONEW, code: 'CH-0077', title: body.title }) }) } = {}) => {
  const calls = [];
  const f = async (url, init = {}) => {
    const method = init.method || 'GET'; const u = new URL(url); const p = u.pathname.replace('/api/v1', ''); const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ p, method, body });
    if (method === 'POST' && p === '/customers') return customerWrite(body);
    if (method === 'POST' && /^\/customers\/[^/]+\/contacts$/.test(p)) return contactWrite(body);
    if (method === 'POST' && p === '/opportunities') return oppWrite(calls.filter((c) => c.method === 'POST' && c.p === p).length, body);
    if (method === 'POST' && /^\/opportunities\/[^/]+\/quotes$/.test(p)) return quoteWrite(calls.filter((c) => c.method === 'POST' && c.p === p).length, p.split('/')[2]);
    if (method === 'PUT' && /^\/quotes\/[^/]+\/versions\/1$/.test(p)) return saveWrite(calls.filter((c) => c.method === 'PUT' && /versions/.test(c.p)).length, body);
    if (p === '/opportunities/meta') return res(200, { data: META });
    if (p === '/customers') return res(200, { data: { items: /moi|mới/i.test(u.searchParams.get('search') || '') ? [] : [{ id: CID, code: 'KH-1', name: 'Công ty A', shortName: 'Cty A', version: 1 }], page: 1, pageSize: 8, total: 1, totalPages: 1 } });
    if (p === '/customers/' + CID + '/opportunities') return page(opps);
    if (p === '/customers/' + CID) return res(200, { data: { id: CID, code: 'KH-1', name: 'Công ty A', shortName: 'Cty A', phone: '028 1111', email: 'cty@example.test', address: 'Số 1 Đường X', owner: { id: ME, fullName: 'Tôi' }, tags: [], version: 1 } });
    if (p === '/customers/' + CID + '/contacts') return res(200, { data: { items: [{ id: 'k1', code: 'LH-1', fullName: 'Chị Bình', phone: '0900000001', email: null, isPrimary: true, version: 1 }] } });
    if (p === '/quotes/my-defaults') return method === 'PUT' ? res(200, { data: { saved: true, ...body, updatedAt: null } }) : defaults ? res(200, { data: defaults }) : res(404, { error: { code: 'NOT_FOUND', message: 'x' } });
    if (/^\/quotes\/my-template-defaults\/[^/]+$/.test(p)) { const id = p.split('/')[3]; return method === 'PUT' ? res(200, { data: { saved: true, templateId: id, ...body, updatedAt: null } }) : res(200, { data: tdefaults[id] ? { saved: true, templateId: id, updatedAt: null, ...tdefaults[id] } : { saved: false, templateId: id, intro: '', terms: '', paymentInfo: '', note: '', updatedAt: null } }); }
    if (p === '/quotes/templates') return res(200, { data: { items: TPL, canManage: false } });
    if (p === '/quotes') return page([]);
    return res(404, { error: { code: 'NOT_FOUND', message: 'x' } });
  };
  f.calls = calls; f.writes = () => calls.filter((c) => c.method !== 'GET');
  return f;
};

let vite; let dom; let ownDom = false; let createCustomerApiUi; let QuotesPage; let QuoteNewPage; let QuoteNewRoute; let CustomerOpportunitiesPanel; let createRoot; let act; let setUnfinishedSave;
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
    ({ setUnfinishedSave } = await vite.ssrLoadModule('/src/features/quotes/quoteQuickCreate.js'));
    ({ createRoot } = await import('react-dom/client'));
    ({ act } = await import('react'));
  });
  after(async () => { if (vite) await vite.close(); if (ownDom && dom) dom.restore(); });
  beforeEach(() => { setUnfinishedSave(null); });   // PR277-R2-BIZ-02: dấu vết lần lưu chưa xong nằm trong bộ nhớ ứng dụng — mỗi bài kiểm bắt đầu sạch

  const flush = () => act(async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)); });
  const doAct = async (fn) => { await act(async () => { await fn(); }); await flush(); };
  const wait = async (ms) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); await flush(); };
  const SALES = { 'customer.read': 'OWN', 'customer.create': 'OWN', 'opportunity.read': 'OWN', 'opportunity.create': 'OWN', 'quote.read': 'OWN', 'quote.create': 'OWN' };
  async function mount(fetchImpl, perms = SALES, el = (ui) => React.createElement(QuotesPage, { ui }), me = {}) {
    const ctl = createCustomerApiUi({ env: ON, fetchImpl }); const toasts = []; const nav = [];
    const ui = { customerApi: ctl, toast: (t) => toasts.push(t), navigate: (p) => nav.push(p), mobile: false, me: { employeeId: ME, permissions: perms, ...me }, can: (p) => p in perms };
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
      const order = ['Ngày báo giá', 'Loại báo giá', 'Hạng mục', 'Dòng hàng (0 / 300)', 'Thông tin tài khoản', 'Người báo giá'].map((s) => t.indexOf(s));
      assert.ok(order.every((x) => x >= 0) && order.every((x, i) => i === 0 || x > order[i - 1]), 'thứ tự: ngày (trong khối khách hàng) -> loại báo giá -> hạng mục -> dòng hàng -> ... -> người báo giá ở CUỐI; có ' + order);
      // Khối khách hàng (Owner 04/12/2026): hàng trên Client, Công ty, Dự án, Địa chỉ; hàng dưới Điện thoại, Email rồi Ngày báo giá, Hiệu lực đến ở góc phải.
      const labels = findAll(m.container, (e) => e.tagName === 'LABEL').map((e) => text(e).trim());
      const o2 = ['Khách hàng / Client', 'Công ty / Company', 'Dự án / Project', 'Địa chỉ / Address', 'Điện thoại khách', 'Email khách', 'Ngày báo giá', 'Hiệu lực đến'].map((x) => labels.indexOf(x));
      assert.ok(o2.every((x, i) => x >= 0 && (i === 0 || x > o2[i - 1])), 'thứ tự ô khối khách hàng; có ' + o2);
      const custBox = findAll(m.container, (e) => e.tagName === 'SECTION' && !!inputByLabel(e, /Công ty \/ Company/))[0];
      assert.ok(custBox && findAll(custBox, (e) => e.tagName === 'INPUT' && /Gõ tên, mã/.test(e.attributes.placeholder || '')).length === 1, 'ô tìm khách nằm trong cùng khối với các ô thông tin khách');
      // Ô tìm khách: tắt gợi ý tự điền của trình duyệt (hộp địa chỉ đã lưu che mất danh sách khách tìm thấy — Owner gửi ảnh 04/12/2026).
      const search = findAll(custBox, (e) => e.tagName === 'INPUT' && /Gõ tên, mã/.test(e.attributes.placeholder || ''))[0];
      assert.deepEqual([search.attributes.autocomplete || search.attributes.autoComplete || search.autocomplete || search.autoComplete, search.attributes.type], ['off', 'search']);
      assert.equal(findAll(custBox, (e) => e.tagName === 'LABEL' && /Loại báo giá|Hạng mục/.test(text(e))).length, 0, 'khối khách hàng không còn Loại báo giá / Hạng mục');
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
      const sv = w.find((c) => /\/versions\/1$/.test(c.p)); assert.ok(sv, 'có lưu nội dung báo giá');
      assert.deepEqual([sv.body.quoterName, sv.body.quoterTitle, sv.body.quoterPhone, sv.body.quoterEmail], ['Người Dùng Mẫu', 'Trưởng nhóm', '0900 111 222', 'kd1@example.test']);
      assert.deepEqual(w.filter((c) => c.p === '/quotes/my-defaults').map((c) => [c.method, c.body]), [['PUT', { quoterTitle: 'Trưởng nhóm', quoterPhone: '0900 111 222', quoterEmail: 'kd1@example.test', paymentInfo: 'STK 000111' }]]);
      assert.deepEqual(m.nav, ['/quotes/' + QID]);
    } finally { await m.unmount(); }
  });

  it('người báo giá không sửa gì => KHÔNG ghi lại mặc định cá nhân; chưa có mặc định / không đọc được => các ô để trống, vẫn lưu được', async () => {
    const f = server({ opps: [opp(1)], defaults: { saved: true, quoterTitle: 'Kinh doanh 1', quoterPhone: '0900 111 222', quoterEmail: 'kd1@example.test', paymentInfo: 'STK 000111', updatedAt: null } }); const m = await openPage(f, undefined, { fullName: 'Người Dùng Mẫu' });
    try {
      await chooseCustomer(m.container); await fill(m.container, /Hạng mục/, 'Ống gió'); await press(m.container, /^Lưu báo giá$/);
      assert.equal(f.writes().filter((c) => c.p === '/quotes/my-defaults').length, 0);
      assert.deepEqual(m.nav, ['/quotes/' + QID]);
    } finally { await m.unmount(); }
    const g = server({ opps: [opp(1)] }); const n = await openPage(g);
    try {
      assert.deepEqual([/Chức vụ/, /Điện thoại người báo giá/, /Email người báo giá/].map((re) => inputByLabel(n.container, re).value), ['', '', '']);
      await chooseCustomer(n.container); await fill(n.container, /Hạng mục/, 'Ống gió'); await press(n.container, /^Lưu báo giá$/);
      assert.equal(g.writes().filter((c) => c.p === '/quotes/my-defaults').length, 0);
      assert.deepEqual(n.nav, ['/quotes/' + QID]);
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
      const sv = f.writes().find((c) => /\/versions\/1$/.test(c.p)); assert.ok(sv, 'có lưu nội dung');
      assert.deepEqual(sv.body.lines.map((l) => [l.description, l.unit, l.quantity, l.unitPriceVnd]), [['Ống D300', 'm', '2', '100000'], ['Co 90', 'cái', '1', '50000']]);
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
      const sv = f.writes().find((c) => /\/versions\/1$/.test(c.p)); assert.ok(sv, 'có lưu nội dung');
      assert.deepEqual(sv.body.lines.map((l) => [l.description, l.unit, l.quantity, l.unitPriceVnd]), [['Ống D300', 'm', '2', '100000'], ['Phụ kiện mẫu', 'm', '3', '12345']]);
    } finally { await m.unmount(); }
  });

  it('khách chưa có cơ hội mở: lưu một lần => tạo cơ hội (tiêu đề = hạng mục), tạo báo giá, lưu dòng hàng đã nhập, mở báo giá vừa tạo', async () => {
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
      assert.deepEqual(w.map((c) => [c.method, c.p]), [['POST', '/opportunities'], ['POST', '/opportunities/' + ONEW + '/quotes'], ['PUT', '/quotes/' + QID + '/versions/1']]);
      assert.deepEqual(w[0].body, { customerId: CID, title: 'Ống gió vải xưởng A', typeId: 't-supply', isProjectLinked: false });
      assert.deepEqual(w[1].body, { templateId: 't-gio', itemName: 'Ống gió vải xưởng A' });
      const b = w[2].body;
      assert.deepEqual([b.version, b.vatPercent, b.clientName, b.clientCompany, b.quoterName, b.quoteDate, b.terms], [1, 8, 'Anh Cường', 'Công ty A', 'Nguyễn Văn Soạn', TODAY, 'Giá chưa gồm vận chuyển']);
      assert.deepEqual(b.lines, [{ kind: 'ITEM', description: 'Ống gió D400', unit: 'm', quantity: '10', unitPriceVnd: '450000', costPriceVnd: null }]);
      assert.deepEqual(m.nav, ['/quotes/' + QID]);
      assert.ok(m.toasts.some((t) => /BG-0009/.test(t.message || '')));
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
      const b = f.writes().at(-1).body;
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
      assert.deepEqual(w.slice(0, 4).map((c) => [c.method, c.p]), [['POST', '/customers'], ['POST', '/customers/' + CNEW + '/contacts'], ['POST', '/opportunities'], ['POST', '/opportunities/' + ONEW + '/quotes']]);
      assert.deepEqual(w[0].body, { name: 'Công ty Mới', phone: '0911222333', email: 'dung@example.test', address: 'Số 9 Đường Y' });
      assert.equal(w[1].body.fullName, 'Anh Dũng');
      assert.equal(w[2].body.customerId, CNEW);
      assert.deepEqual(m.nav, ['/quotes/' + QID]);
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
      assert.deepEqual(w.slice(0, 4).map((c) => [c.method, c.p]), [['POST', '/customers'], ['POST', '/customers/' + CNEW + '/contacts'], ['POST', '/opportunities'], ['POST', '/opportunities/' + ONEW + '/quotes']]);
      assert.equal(w[0].body.name, 'Công ty Mới');
      assert.deepEqual(m.nav, ['/quotes/' + QID]);
    } finally { await m.unmount(); }
  });

  // ───── PR277-R1 (ChatGPT, 07/12/2026) ─────
  const newCustomerForm = async (d) => {
    await fill(d, /Công ty \/ Company/, 'Công ty Mới'); await fill(d, /Khách hàng \/ Client/, 'Anh Dũng');
    await chooseType(d, /Cung cấp thiết bị/); await fill(d, /Hạng mục/, 'Quạt hút mái');
  };
  const posts = (f, path) => f.writes().filter((c) => c.method === 'POST' && c.p === path).length;
  const oppOk = (body) => res(201, { data: opp(7, { id: ONEW, code: 'CH-0077', title: body.title }) });
  it('PR277-R1-BIZ-01 / BIZ-02: khách đã tạo, tạo cơ hội mất phản hồi (5xx) => giữ mã khách, KHÔNG tự lưu lại; xác nhận rồi lưu lại thì KHÔNG tạo khách thứ hai', async () => {
    const f = server({ oppWrite: (n, body) => (n === 1 ? res(503, { error: { code: 'UNAVAILABLE', message: 'x' } }) : oppOk(body)) });
    const m = await openPage(f);
    try {
      const d = m.container; await newCustomerForm(d);
      await press(d, /^Lưu báo giá$/);
      assert.match(text(d), /Chưa rõ máy chủ đã lưu cơ hội hay chưa/);
      assert.match(text(d), /Đã lưu khách hàng KH-00099/, 'tiến độ giữ khách đã tạo');
      const before = f.writes().length;
      await press(d, /^Lưu báo giá$/);
      assert.equal(f.writes().length, before, 'chưa xác nhận => không gọi máy chủ');
      await press(d, /^Tôi đã kiểm tra, cho phép lưu lại$/);
      await press(d, /^Lưu báo giá$/);
      assert.equal(posts(f, '/customers'), 1, 'không tạo khách thứ hai');
      assert.equal(posts(f, '/opportunities'), 2);
      assert.deepEqual(m.nav, ['/quotes/' + QID]);
    } finally { await m.unmount(); }
  });
  it('PR277-R1-BIZ-02: máy chủ TỪ CHỐI rõ ràng (403) khi tạo cơ hội => không coi là "chưa rõ"; bấm lại thử ngay, vẫn không tạo khách thứ hai', async () => {
    const f = server({ oppWrite: (n, body) => (n === 1 ? res(403, { error: { code: 'FORBIDDEN', message: 'x' } }) : oppOk(body)) });
    const m = await openPage(f);
    try {
      const d = m.container; await newCustomerForm(d);
      await press(d, /^Lưu báo giá$/);
      assert.doesNotMatch(text(d), /Chưa rõ máy chủ đã lưu/);
      assert.match(text(d), /Đã lưu khách hàng KH-00099/);
      await press(d, /^Lưu báo giá$/);
      assert.equal(posts(f, '/customers'), 1); assert.equal(posts(f, '/opportunities'), 2);
      assert.deepEqual(m.nav, ['/quotes/' + QID]);
    } finally { await m.unmount(); }
  });
  it('PR277-R1-BIZ-03: khách đã tạo nhưng người liên hệ lưu lỗi => cảnh báo, vẫn lập báo giá, không tạo lại khách', async () => {
    const f = server({ contactWrite: () => res(500, { error: { code: 'INTERNAL', message: 'x' } }) });
    const m = await openPage(f);
    try {
      const d = m.container; await newCustomerForm(d);
      await press(d, /^Lưu báo giá$/);
      assert.ok(m.toasts.some((t) => t.tone === 'warning' && /chưa lưu người liên hệ/.test(t.title)), 'có cảnh báo người liên hệ');
      assert.equal(posts(f, '/customers'), 1);
      assert.deepEqual(m.nav, ['/quotes/' + QID], 'báo giá vẫn được lập');
    } finally { await m.unmount(); }
  });
  it('PR277-R1-BIZ-03: người liên hệ lỗi VÀ bước sau lỗi => khung tình trạng nói rõ khách đã lưu, người liên hệ chưa; lưu lại không tạo khách thứ hai', async () => {
    const f = server({ contactWrite: () => res(500, { error: { code: 'INTERNAL', message: 'x' } }),
      oppWrite: (n, body) => (n === 1 ? res(403, { error: { code: 'FORBIDDEN', message: 'x' } }) : oppOk(body)) });
    const m = await openPage(f);
    try {
      const d = m.container; await newCustomerForm(d);
      await press(d, /^Lưu báo giá$/);
      assert.match(text(d), /Khách hàng KH-00099 đã lưu nhưng chưa lưu được người liên hệ/);
      await press(d, /^Lưu báo giá$/);
      assert.equal(posts(f, '/customers'), 1); assert.equal(posts(f, '/customers/' + CNEW + '/contacts'), 1, 'không tự gửi lại người liên hệ');
      assert.deepEqual(m.nav, ['/quotes/' + QID]);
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

  it('khách đang có cơ hội mở của mình: mặc định gắn vào cơ hội đó — không tạo cơ hội mới; không nhập gì thêm => không gọi lưu', async () => {
    const f = server({ opps: [opp(1), opp(2, { status: 'WON' }), opp(3, { owner: { id: 'e-other', code: 'NV-9', fullName: 'Người khác' } })] });
    const m = await openPage(f);
    try {
      await chooseCustomer(m.container);
      assert.match(text(m.container), /CH-0001/);
      assert.doesNotMatch(text(m.container), /CH-0002|CH-0003/, 'cơ hội đã đóng / không phụ trách không được liệt kê');
      await pickField(m.container, /Loại báo giá/, /Gas lạnh/);
      await fill(m.container, /Hạng mục/, 'Nạp gas R410A');
      await press(m.container, /^Lưu báo giá$/);
      assert.deepEqual(f.writes().map((c) => [c.p, c.body]), [['/opportunities/' + OID(1) + '/quotes', { templateId: 't-gas', itemName: 'Nạp gas R410A' }]]);
      assert.deepEqual(m.nav, ['/quotes/' + QID]);
    } finally { await m.unmount(); }
  });

  it('báo giá đã tạo nhưng lưu dòng hàng lỗi: nói rõ mã báo giá, giữ nguyên dòng đã nhập; bấm lại CHỈ lưu, không tạo thêm cơ hội / báo giá', async () => {
    const f = server({ saveWrite: (n) => (n === 1 ? res(500, { error: { code: 'INTERNAL', message: 'lỗi' } }) : res(200, { data: created(ONEW, { version: 2 }) })) });
    const m = await openPage(f);
    try {
      await chooseCustomer(m.container);
      await chooseType(m.container, /Cung cấp thiết bị/);
      await pickField(m.container, /Loại báo giá/, /Ống gió vải/);
      await fill(m.container, /Hạng mục/, 'Ống gió vải xưởng A');
      await addItem(m.container);
      await press(m.container, /^Lưu báo giá$/);
      assert.match(text(m.container), /Đã tạo báo giá BG-0009 nhưng chưa lưu được nội dung/);
      assert.equal(lineInput(m.container, /^Dòng 1: Nội dung$/).value, 'Ống gió D400', 'dòng đã nhập còn nguyên');
      assert.deepEqual(m.nav, []);
      await press(m.container, /^Lưu báo giá$/);
      assert.deepEqual(f.writes().map((c) => c.method + ' ' + c.p), ['POST /opportunities', 'POST /opportunities/' + ONEW + '/quotes', 'PUT /quotes/' + QID + '/versions/1', 'PUT /quotes/' + QID + '/versions/1']);
      assert.deepEqual(m.nav, ['/quotes/' + QID]);
    } finally { await m.unmount(); }
  });

  it('cơ hội đã tạo nhưng tạo báo giá lỗi: nói rõ mã cơ hội; bấm lại KHÔNG tạo cơ hội thứ hai', async () => {
    const f = server({ quoteWrite: (n, oppId) => (n === 1 ? res(500, { error: { code: 'INTERNAL', message: 'lỗi' } }) : res(201, { data: created(oppId) })) });
    const m = await openPage(f);
    try {
      await chooseCustomer(m.container);
      await chooseType(m.container, /Cung cấp thiết bị/);
      await pickField(m.container, /Loại báo giá/, /Gas lạnh/);
      await fill(m.container, /Hạng mục/, 'Nạp gas');
      await press(m.container, /^Lưu báo giá$/);
      assert.match(text(m.container), /Đã tạo cơ hội CH-0077/);
      // PR277-R1-BIZ-02: lỗi 5xx = không rõ máy chủ đã tạo báo giá chưa => bấm lại KHÔNG gọi máy chủ, phải kiểm tra và xác nhận.
      assert.match(text(m.container), /Chưa rõ máy chủ đã lưu báo giá hay chưa/);
      await press(m.container, /^Lưu báo giá$/);
      assert.equal(f.writes().length, 2, 'chưa xác nhận => không gửi lại');
      await press(m.container, /^Tôi đã kiểm tra, cho phép lưu lại$/);
      await press(m.container, /^Lưu báo giá$/);
      assert.deepEqual(f.writes().map((c) => c.p), ['/opportunities', '/opportunities/' + ONEW + '/quotes', '/opportunities/' + ONEW + '/quotes']);
      assert.deepEqual(m.nav, ['/quotes/' + QID]);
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
  // ───── REVIEW-R2 của PR 277: BIZ-02 khi rời trang rồi quay lại / tải lại trang ─────
  it('PR277-R2-BIZ-02: lần lưu chưa rõ kết quả, RỜI trang rồi QUAY LẠI => vẫn cảnh báo, nêu mã khách đã tạo, KHÔNG gọi máy chủ tới khi xác nhận; xác nhận xong thì hết cảnh báo', async () => {
    const f = server({ oppWrite: () => res(503, { error: { code: 'UNAVAILABLE', message: 'x' } }) });
    const m = await openPage(f);
    try {
      await newCustomerForm(m.container); await press(m.container, /^Lưu báo giá$/);
      assert.match(text(m.container), /Chưa rõ máy chủ đã lưu cơ hội hay chưa/);
    } finally { await m.unmount(); }
    const m2 = await openPage(f);
    try {
      const d = m2.container;
      assert.match(text(d), /Bạn đã rời trang khi lần lưu trước chưa rõ kết quả/);
      assert.match(text(d), /Chưa rõ máy chủ đã lưu cơ hội hay chưa/);
      assert.match(text(d), /khách hàng KH-00099/, 'nêu mã khách đã tạo ở lần trước');
      await newCustomerForm(d);
      const before = f.writes().length;
      await press(d, /^Lưu báo giá$/);
      assert.equal(f.writes().length, before, 'chưa xác nhận => không gọi máy chủ, không tạo khách thứ hai');
      await press(d, /^Tôi đã kiểm tra, cho phép lưu lại$/);
      assert.doesNotMatch(text(d), /Bạn đã rời trang khi lần lưu trước chưa rõ kết quả/); await press(d, /^Đã hiểu$/);
    } finally { await m2.unmount(); }
    const m3 = await openPage(f);
    try { assert.doesNotMatch(text(m3.container), /lần lưu trước/i, 'đã xác nhận => lần mở sau không còn cảnh báo'); } finally { await m3.unmount(); }
  });
  it('PR277-R2-BIZ-02: máy chủ đã tạo khách nhưng TỪ CHỐI cơ hội (403), rời trang rồi quay lại => nhắc mã khách đã tạo để không tạo trùng; bấm "Đã hiểu" thì hết nhắc', async () => {
    const f = server({ oppWrite: () => res(403, { error: { code: 'FORBIDDEN', message: 'x' } }) });
    const m = await openPage(f);
    try { await newCustomerForm(m.container); await press(m.container, /^Lưu báo giá$/); assert.match(text(m.container), /Đã lưu khách hàng KH-00099/); } finally { await m.unmount(); }
    const m2 = await openPage(f);
    try {
      assert.match(text(m2.container), /Ở lần lưu trước, máy chủ đã tạo: khách hàng KH-00099/);
      await press(m2.container, /^Đã hiểu$/);
      assert.doesNotMatch(text(m2.container), /Ở lần lưu trước/);
    } finally { await m2.unmount(); }
    const m3 = await openPage(f);
    try { assert.doesNotMatch(text(m3.container), /Ở lần lưu trước/); } finally { await m3.unmount(); }
  });
  it('PR277-R2-BIZ-02: lưu thành công => không để lại cảnh báo cho lần mở trang sau', async () => {
    const f = server(); const m = await openPage(f);
    try { await newCustomerForm(m.container); await press(m.container, /^Lưu báo giá$/); assert.deepEqual(m.nav, ['/quotes/' + QID]); } finally { await m.unmount(); }
    const m2 = await openPage(f);
    try { assert.doesNotMatch(text(m2.container), /lần lưu trước/i); } finally { await m2.unmount(); }
  });
  it('PR277-R2-BIZ-02: TẢI LẠI / ĐÓNG trang khi lần lưu chưa rõ kết quả => trình duyệt hỏi lại (beforeunload); trang chưa lưu gì thì không hỏi', async () => {
    const w = globalThis.window; const prevAdd = w.addEventListener; const prevRemove = w.removeEventListener; const hs = new Set();
    w.addEventListener = (type, h) => { if (type === 'beforeunload') hs.add(h); }; w.removeEventListener = (type, h) => { if (type === 'beforeunload') hs.delete(h); };
    try {
      const f = server({ oppWrite: () => res(503, { error: { code: 'UNAVAILABLE', message: 'x' } }) });
      const m = await openPage(f);
      try {
        assert.equal(hs.size, 0, 'trang mới mở, chưa lưu gì => không chặn tải lại');
        await newCustomerForm(m.container); await press(m.container, /^Lưu báo giá$/);
        assert.equal(hs.size, 1, 'chưa rõ kết quả => có chặn tải lại');
        const ev = { prevented: false, preventDefault() { this.prevented = true; } }; [...hs][0](ev);
        assert.ok(ev.prevented && ev.returnValue === '', 'trình duyệt được yêu cầu hỏi lại người dùng');
      } finally { await m.unmount(); }
      assert.equal(hs.size, 0, 'rời trang => gỡ chặn');
      // dọn cờ để không ảnh hưởng bài kiểm khác
      const m2 = await openPage(f); try { await press(m2.container, /^Tôi đã kiểm tra, cho phép lưu lại$/); } finally { await m2.unmount(); }
    } finally { w.addEventListener = prevAdd; w.removeEventListener = prevRemove; }
  });

describe('Tạo báo giá — khối câu chào / điều khoản: bố cục và ghi nhớ theo loại báo giá (mục 29)', () => {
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
      assert.match(text(d), /ghi nhớ riêng cho loại báo giá/);
    } finally { await m.unmount(); }
  });
  it('chọn loại đã có mặc định của tôi => bốn ô tự điền theo loại đó; loại chưa có => lấy câu chào / điều khoản của loại', async () => {
    const f = server({ tdefaults: { 't-gas': SAVED } }); const m = await openPage(f);
    try {
      const d = m.container;
      await pickField(d, /Loại báo giá/, /Gas lạnh/);
      assert.deepEqual(four(d), ['Chào theo gas', 'Điều khoản gas', 'TK gas', 'Nội bộ gas']);
      await pickField(d, /Loại báo giá/, /Ống gió vải/);
      assert.deepEqual(four(d), ['Kính gửi Quý khách', 'Giá chưa gồm vận chuyển', '', '']);
      await pickField(d, /Loại báo giá/, /Gas lạnh/);
      assert.deepEqual(four(d), ['Chào theo gas', 'Điều khoản gas', 'TK gas', 'Nội bộ gas'], 'đổi qua lại vẫn đúng theo từng loại');
    } finally { await m.unmount(); }
  });
  it('sửa một ô trong khối rồi lưu báo giá => tự ghi nhớ cho ĐÚNG loại đó (bốn giá trị của báo giá vừa lưu); không sửa gì => không ghi', async () => {
    const echo = (n, body) => res(200, { data: created(ONEW, { version: 2, versions: [{ ...created(ONEW).versions[0], intro: body.intro, terms: body.terms, paymentInfo: body.paymentInfo, note: body.note }] }) });
    const f = server({ saveWrite: echo }); const m = await openPage(f);
    try {
      const d = m.container;
      await chooseCustomer(d); await chooseType(d, /Cung cấp thiết bị/);
      await pickField(d, /Loại báo giá/, /Gas lạnh/); await fill(d, /Hạng mục/, 'Nạp gas');
      await fill(d, /^Điều khoản/, 'Bảo hành 6 tháng');
      await press(d, /^Lưu báo giá$/);
      const w = f.writes(); const last = w[w.length - 1];
      assert.deepEqual([last.method, last.p], ['PUT', '/quotes/my-template-defaults/t-gas']);
      assert.deepEqual(last.body, { intro: 'Kính gửi Quý khách', terms: 'Bảo hành 6 tháng', paymentInfo: 'STK 000111', note: '' });
      assert.deepEqual(m.nav, ['/quotes/' + QID]);
    } finally { await m.unmount(); }
    const g = server({ saveWrite: echo }); const k = await openPage(g);
    try {
      const d = k.container;
      await chooseCustomer(d); await chooseType(d, /Cung cấp thiết bị/);
      await pickField(d, /Loại báo giá/, /Gas lạnh/); await fill(d, /Hạng mục/, 'Nạp gas'); await fill(d, /Khách hàng \/ Client/, 'Anh Cường');
      await press(d, /^Lưu báo giá$/);
      assert.equal(g.writes().filter((c) => /my-template-defaults/.test(c.p)).length, 0);
    } finally { await k.unmount(); }
  });
});
describe('Tạo báo giá — tự tính giá theo đường kính + chiều dài (mục 28)', () => {
  const priced = (oppId) => created(oppId, { versions: [{ ...created(oppId).versions[0], columns: PCOLS, pricing: PCFG }] });
  it('loại có cấu hình: hiện dải tham số; nhập đường kính + chiều dài là ra đơn giá và giá vốn; ô đơn giá của dòng ống không gõ tay được; đổi hệ số => tính lại; dòng khác vẫn nhập tay; lưu gửi tham số', async () => {
    const f = server({ quoteWrite: (n, oppId) => res(201, { data: priced(oppId) }) }); const m = await openPage(f);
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
      const put = f.writes().find((c) => c.method === 'PUT');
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
