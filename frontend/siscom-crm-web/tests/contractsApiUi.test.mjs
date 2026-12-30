// Run: node --test tests/contractsApiUi.test.mjs   (chạy trong CI qua import ở tests/quotesApiUi.test.mjs — không đổi danh sách tệp của CI).
// Hợp đồng đợt 1: danh sách, chi tiết (ghi thu, sửa), tạo từ báo giá, tạo tay, tab ở trang khách/cơ hội — trên máy chủ giả đúng hình dạng backend.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import React from 'react';
import './contractsModel.test.mjs';
import './contractsEditModel.test.mjs';
import { installDom, text, findAll, byTag, buttonByText, inputByLabel, click, type } from './helpers/miniDom.mjs';

const BASE = 'http://127.0.0.1:3000/api/v1';
const ON = { VITE_CRM_API_ENABLED: 'true', VITE_CRM_API_BASE: BASE };
const res = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const CID = 'cccccccc-0000-4000-8000-000000000001'; const QID = 'aaaaaaaa-0000-4000-8000-000000000001'; const KID = 'bbbbbbbb-0000-4000-8000-000000000001'; const OID = 'dddddddd-0000-4000-8000-000000000001';
const inst = (seq, name, amount, paid, state, dueDate = null) => ({ id: 'i' + seq, seq, name, amountVnd: amount, dueDate, paidVnd: paid, state });
const contract = (over = {}) => ({
  id: CID, contractNo: 'HD-01/2026', name: 'Cung cấp ống gió', status: 'ACTIVE', signedOn: '2026-12-20', signedUrl: 'https://d.example/x', note: null, version: 3,
  subtotalVnd: '50000000', vatPercent: 10, vatVnd: '5000000', totalVnd: '55000000', paidVnd: '0', remainingVnd: '55000000', hasOverdue: false, next: { seq: 1, name: 'Tạm ứng', dueDate: null },
  cancelReason: null, cancelledAt: null, createdAt: '2026-12-20T02:00:00.000Z', customer: { id: KID, code: 'KH-1', name: 'Công ty A' }, opportunity: { id: OID, code: 'CH-0001', title: 'Xưởng B', status: 'WON' },
  quote: { id: QID, code: 'BG-0001', versionNo: 1 }, owner: { id: 'e-me', fullName: 'Tôi' },
  installments: [inst(1, 'Tạm ứng', '16500000', '0', 'UNPAID'), inst(2, 'Trước giao hàng', '38500000', '0', 'UNPAID')], payments: [],
  can: { update: true, editInstallments: true, manage: false, pay: true, voidPayment: false }, changes: [{ id: 'h1', kind: 'CREATE', summary: 'Tạo hợp đồng từ báo giá', changedAt: '2026-12-20T02:00:00.000Z', changedBy: { id: 'e-me', fullName: 'Tôi' } }], ...over,
});
const PREFILL = (over = {}) => ({ quote: { id: QID, code: 'BG-0001', versionNo: 1, status: 'SENT', title: 'Ống gió' }, customer: { id: KID, code: 'KH-1', name: 'Công ty A' }, opportunity: { id: OID, code: 'CH-0001', title: 'Xưởng B', status: 'OPEN' },
  subtotalVnd: '50000000', vatVnd: '5000000', totalVnd: '55000000', installments: [{ name: 'Tạm ứng', amountVnd: '16500000', dueDate: null }, { name: 'Trước giao hàng', amountVnd: '38500000', dueDate: null }], needsHandover: true, existingContract: null, ...over });

const server = ({ items = [contract()], detail = contract(), prefill = PREFILL() } = {}) => {
  const calls = [];
  const f = async (url, init = {}) => {
    const method = init.method || 'GET'; const u = new URL(url); const p = u.pathname.replace('/api/v1', '');
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ p, method, query: Object.fromEntries(u.searchParams), body });
    if (p === '/contracts' && method === 'GET') return res(200, { data: { items, truncated: false, canCreate: true } });
    if (p === '/contracts' && method === 'POST') return res(201, { data: contract({ contractNo: body.contractNo, name: body.name }) });
    if (p === '/contracts/prefill') return res(200, { data: prefill });
    if (p === '/contracts/' + CID && method === 'GET') return res(200, { data: detail });
    if (p === '/contracts/' + CID && method === 'PATCH') return res(200, { data: contract({ ...body, version: 4 }) });
    if (p === '/contracts/' + CID + '/payments') return res(201, { data: contract({ paidVnd: body.amountVnd, remainingVnd: '38500000' }) });
    if (/^\/opportunities\/[^/]+\/[a-z-]*candidates/.test(p)) return res(200, { data: { items: [{ id: 'e-kt', fullName: 'Kỹ thuật A', code: 'NV-4', departmentCode: 'KT' }], truncated: false } });
    if (p === '/customers/' + KID) return res(200, { data: { id: KID, code: 'KH-1', name: 'Công ty A', phone: '0901234567', version: 1, owner: { id: 'e-me', fullName: 'Tôi' } } });
    return res(404, { error: { code: 'NOT_FOUND', message: 'không có' } });
  };
  f.calls = calls; f.of = (method, re) => calls.filter((c) => c.method === method && re.test(c.p));
  return f;
};

let vite; let dom; let ownDom = false; let createCustomerApiUi; let P = {}; let createRoot; let act;
const doc = () => globalThis.document;
describe('Hợp đồng đợt 1 — giao diện trên API /contracts', () => {
  before(async () => {
    if (!globalThis.document) { dom = installDom(); ownDom = true; }
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    vite = await createServer({ configFile: new URL('../vite.config.js', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'), server: { middlewareMode: true, hmr: false, watch: null }, appType: 'custom', logLevel: 'silent', clearScreen: false });
    ({ createCustomerApiUi } = await vite.ssrLoadModule('/src/features/customers/customerApiUi.js'));
    Object.assign(P, await vite.ssrLoadModule('/src/features/contracts/ContractsPage.jsx'), await vite.ssrLoadModule('/src/features/contracts/ContractView.jsx'),
      await vite.ssrLoadModule('/src/features/contracts/ContractNewPage.jsx'), await vite.ssrLoadModule('/src/features/contracts/ContractManualPage.jsx'), await vite.ssrLoadModule('/src/features/contracts/ContractsPanel.jsx'));
    ({ createRoot } = await import('react-dom/client'));
    ({ act } = await import('react'));
  });
  after(async () => { if (vite) await vite.close(); if (ownDom && dom) dom.restore(); });

  const flush = () => act(async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)); });
  const doAct = async (fn) => { await act(async () => { await fn(); }); await flush(); };
  async function mount(fetchImpl, el) {
    const ctl = createCustomerApiUi({ env: ON, fetchImpl }); const toasts = []; const nav = [];
    const ui = { customerApi: ctl, toast: (t) => toasts.push(t), navigate: (p) => nav.push(p), mobile: false, me: { employeeId: 'e-me', permissions: { 'contract.read': 'OWN' } }, can: () => true };
    const container = doc().createElement('div'); doc().body.appendChild(container); const root = createRoot(container);
    await act(async () => { root.render(el(ui)); }); await flush(); await flush();
    return { ui, toasts, nav, container, unmount: async () => { await act(async () => root.unmount()); doc().body.removeChild(container); } };
  }
  const press = async (root, re) => { const b = buttonByText(root, re); assert.ok(b, 'có nút ' + re); await doAct(() => click(b)); };
  const fill = async (root, re, v) => { const i = inputByLabel(root, re); assert.ok(i, 'có ô ' + re); await doAct(() => type(i, v)); };
  async function pick(labelRe, optionRe) {
    const btn = findAll(doc().body, (e) => e.tagName === 'BUTTON' && e.attributes['aria-haspopup'] === 'listbox' && labelRe.test((e.attributes['aria-label'] || '') + text(e.parentNode.parentNode)))[0];
    assert.ok(btn, 'có ô chọn ' + labelRe);
    await doAct(() => click(btn));
    await doAct(() => click(findAll(doc().body, (e) => e.attributes.role === 'option' && optionRe.test(text(e)))[0]));
  }
  const el = (C, props) => (ui) => React.createElement(P[C], { ui, ...props });

  it('danh sách: GET /contracts không tham số; hiện số, tên, khách, đã thu, đợt kế; lọc quá hạn gửi overdue=true', async () => {
    const f = server(); const m = await mount(f, el('ContractsPage'));
    assert.deepEqual(f.of('GET', /^\/contracts$/)[0].query, {});
    const t = text(m.container);
    for (const s of ['HD-01/2026', 'Cung cấp ống gió', 'Công ty A', '20/12/2026', '55.000.000', 'Tạm ứng', 'Đang thực hiện', 'Từ BG-0001']) assert.ok(t.includes(s), 'có ' + s);
    await press(m.container, /Chỉ hợp đồng quá hạn thu/);
    assert.deepEqual(f.of('GET', /^\/contracts$/).pop().query, { overdue: 'true' });
    await doAct(() => click(byTag(m.container, 'a').find((a) => text(a) === 'HD-01/2026')));
    assert.deepEqual(m.nav, ['/contracts/' + CID]);
    await m.unmount();
  });
  it('không có quyền: trang báo "không có quyền" và KHÔNG gọi máy chủ', async () => {
    const f = server(); const m = await mount(f, el('ContractsListRoute', { allowed: false }));
    assert.ok(/Không có quyền xem hợp đồng/.test(text(m.container))); assert.equal(f.calls.length, 0);
    await m.unmount();
  });
  it('chi tiết: nút theo quyền máy chủ trả; ghi thu gửi đúng đợt, ngày, số tiền (chuỗi số)', async () => {
    const f = server(); const m = await mount(f, el('ContractView', { id: CID }));
    const t = text(m.container);
    for (const s of ['HD-01/2026', '50.000.000 đ', '5.000.000 đ', '55.000.000 đ', 'Chưa có lần thu nào', 'Tạo hợp đồng từ báo giá']) assert.ok(t.includes(s), 'có ' + s);
    assert.ok(buttonByText(m.container, /^Sửa hợp đồng$/)); assert.equal(buttonByText(m.container, /^Huỷ hợp đồng$/), undefined, 'không manage => không có nút huỷ');
    await press(m.container, /^Ghi nhận thanh toán$/);
    await press(doc().body, /^Ghi nhận$/);
    const post = f.of('POST', /payments$/)[0];
    assert.equal(post.body.installmentId, 'i1'); assert.equal(post.body.amountVnd, '16500000'); assert.match(post.body.paidOn, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(text(m.container).includes('16.500.000 đ'), 'số đã thu cập nhật theo máy chủ');
    await m.unmount();
  });
  it('chi tiết: ghi thu vượt số còn lại của đợt => báo lỗi tại ô, không gọi máy chủ', async () => {
    const f = server(); const m = await mount(f, el('ContractView', { id: CID }));
    await press(m.container, /^Ghi nhận thanh toán$/);
    await fill(doc().body, /Số tiền khách trả/, '99.000.000');
    await press(doc().body, /^Ghi nhận$/);
    assert.equal(f.of('POST', /payments$/).length, 0);
    await m.unmount();
  });
  it('sửa: chỉ gửi trường đã đổi kèm version; hợp đồng đã có lần thu thì không có ô sửa đợt', async () => {
    const f = server(); const m = await mount(f, el('ContractView', { id: CID }));
    await press(m.container, /^Sửa hợp đồng$/);
    await fill(doc().body, /^Tên hợp đồng/, 'Cung cấp ống gió xưởng B');
    await press(doc().body, /^Lưu thay đổi$/);
    assert.deepEqual(f.of('PATCH', /./)[0].body, { version: 3, name: 'Cung cấp ống gió xưởng B' });
    await m.unmount();
    const g = server({ detail: contract({ can: { update: true, editInstallments: false, pay: true } }) }); const n = await mount(g, el('ContractView', { id: CID }));
    await press(n.container, /^Sửa hợp đồng$/);
    assert.ok(/đã có lần thu nên các đợt không sửa/.test(text(doc().body))); assert.equal(inputByLabel(doc().body, /Đợt 1 — nội dung/), null);
    await n.unmount();
  });
  it('tạo từ báo giá: cơ hội còn mở => thiếu link và người nhận thì không lưu; đủ thì gửi quoteId, versionNo, các đợt, người nhận', async () => {
    const f = server(); const m = await mount(f, el('ContractNewPage', { quoteId: QID, versionNo: 1 }));
    assert.deepEqual(f.of('GET', /prefill$/)[0].query, { quoteId: QID, versionNo: '1' });
    assert.ok(text(m.container).includes('khớp giá trị hợp đồng'));
    await fill(m.container, /^Số hợp đồng/, 'HD-02/2026'); await fill(m.container, /^Tên hợp đồng/, 'Ống gió xưởng B');
    await press(m.container, /^Lưu hợp đồng$/);
    assert.equal(f.of('POST', /^\/contracts$/).length, 0);
    const t = text(m.container); assert.ok(/Cần đường dẫn tệp hợp đồng đã ký/.test(t)); assert.ok(/Chọn người nhận bàn giao/.test(t));
    await fill(m.container, /Đường dẫn tệp hợp đồng đã ký/, 'https://d.example/hd02');
    await pick(/Người nhận bàn giao/, /Kỹ thuật A/);
    await press(m.container, /^Lưu hợp đồng$/);
    const b = f.of('POST', /^\/contracts$/)[0].body;
    assert.equal(b.quoteId, QID); assert.equal(b.versionNo, 1); assert.equal(b.contractNo, 'HD-02/2026'); assert.equal(b.signedUrl, 'https://d.example/hd02'); assert.equal(b.handoverToId, 'e-kt');
    assert.deepEqual(b.installments.map((i) => i.amountVnd), ['16500000', '38500000']);
    assert.deepEqual(m.nav, ['/contracts/' + CID]);
    await m.unmount();
  });
  it('tạo từ báo giá: báo giá đã có hợp đồng => không có biểu mẫu, dẫn sang hợp đồng đó', async () => {
    const f = server({ prefill: PREFILL({ existingContract: { id: CID, contractNo: 'HD-01/2026' } }) }); const m = await mount(f, el('ContractNewPage', { quoteId: QID, versionNo: 1 }));
    assert.ok(/Báo giá này đã có hợp đồng/.test(text(m.container))); assert.equal(buttonByText(m.container, /^Lưu hợp đồng$/), undefined);
    await press(m.container, /^Mở hợp đồng$/); assert.deepEqual(m.nav, ['/contracts/' + CID]);
    await m.unmount();
  });
  it('tạo tay: gõ giá trị trước VAT => tự tính VAT, tự chia 30/70; lưu gửi customerId, không có quoteId', async () => {
    const f = server(); const m = await mount(f, el('ContractManualPage', { customerId: KID }));
    assert.ok(text(m.container).includes('Khách hàng: Công ty A'));
    assert.ok(/Nhập giá trị trước VAT ở trên/.test(text(m.container)));
    await fill(m.container, /Giá trị trước VAT/, '20.000.000');
    const t = text(m.container); assert.ok(t.includes('2.000.000 đ')); assert.ok(t.includes('22.000.000 đ')); assert.ok(t.includes('khớp giá trị hợp đồng'));
    await fill(m.container, /^Số hợp đồng/, 'HD-TAY-1'); await fill(m.container, /^Tên hợp đồng/, 'Bảo trì 2027');
    await press(m.container, /^Lưu hợp đồng$/);
    const b = f.of('POST', /^\/contracts$/)[0].body;
    assert.equal(b.customerId, KID); assert.equal(b.subtotalVnd, '20000000'); assert.equal(b.vatPercent, 10); assert.equal('quoteId' in b, false); assert.equal('signedUrl' in b, false);
    assert.deepEqual(b.installments.map((i) => i.amountVnd), ['6600000', '15400000']);
    await m.unmount();
  });
  it('tab ở trang khách hàng / cơ hội: lọc theo customerId hoặc opportunityId', async () => {
    const f = server(); const m = await mount(f, el('ContractsPanel', { query: { customerId: KID }, emptyText: 'x' }));
    assert.deepEqual(f.of('GET', /^\/contracts$/)[0].query, { customerId: KID });
    assert.ok(text(m.container).includes('HD-01/2026')); assert.ok(text(m.container).includes('Đã thu 0 / 55.000.000 đ'));
    await m.unmount();
    const g = server({ items: [] }); const n = await mount(g, el('ContractsPanel', { query: { opportunityId: OID }, emptyText: 'Mở tab Báo giá' }));
    assert.deepEqual(g.of('GET', /^\/contracts$/)[0].query, { opportunityId: OID }); assert.ok(/Chưa có hợp đồng/.test(text(n.container)));
    await n.unmount();
  });
});
