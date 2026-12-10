// Run: node --test tests/quoteQuickSave.test.mjs   (cũng chạy trong CI qua import ở tests/quoteQuickCreate.test.mjs — không đổi danh sách tệp của CI)
// BIZ-02 PR B — trang "Tạo báo giá" gọi MỘT lệnh POST /quotes/quick (docs/QUOTES_DESIGN.md mục 34; kế hoạch BIZ-02 bản 3 mục 3.4).
// Phần thuần (không React): khoá chống ghi lặp, dựng thân yêu cầu, đổi lỗi theo ô, máy trạng thái lưu, chốt rời trang.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EMPTY_QUICK, NEW_OPPORTUNITY, draftFromTemplate, newClientQuoteId, quickContent, buildQuickBody, quickFieldErrors, quickOutcome, initialQuickState, startQuickSend, afterQuickSend, abandonUnverified, QUICK_GUARDED } from '../src/features/quotes/quoteQuickCreate.js';
import { fromVersion, emptyLine } from '../src/features/quotes/quotesModel.js';
import { setLeaveGuard, activeLeaveGuard, createHashNavigator } from '../src/app/leaveGuard.js';

const UUID4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const META = { types: [{ id: 't-supply', label: 'Cung cấp thiết bị, vật tư', requiresProject: false }, { id: 't-build', label: 'Thi công', requiresProject: true }] };
const TPL = { id: 'tpl1', name: 'Ống gió vải', intro: 'Kính gửi Quý khách', defaultTerms: 'Giá chưa gồm vận chuyển', defaultValidDays: 15, vatMode: 'QUOTE', columns: [{ key: 'dk', label: 'Đường kính', unit: 'mm' }] };
const itemLine = (over = {}) => ({ ...emptyLine('ITEM'), description: 'Ống gió D400', unit: 'm', quantity: '10', unitPriceVnd: '450.000', ...over });
const draft = (over = {}) => ({ ...fromVersion(draftFromTemplate(TPL, '2026-12-10')), vatPercent: 8, lines: [itemLine()], ...over });
const QID1 = '6f1c2d3e-4a5b-4c6d-8e7f-8091a2b3c4d5';
const ok201 = (over = {}) => ({ ok: true, data: { id: QID1, code: 'BG-0009', ...over }, replayed: false });
const KIND = { 400: 'bad_request', 401: 'unauthenticated', 403: 'forbidden', 404: 'not_found', 409: 'conflict' };
const fail = (status, code = 'X', kind) => ({ ok: false, error: { kind: kind || KIND[status] || 'server', status, code, title: 't', message: 'm' }, fieldErrors: {} });
const NET = { ok: false, error: { kind: 'malformed', title: 'Lỗi', message: 'x' }, fieldErrors: {} };

describe('BIZ-02 PR B — khoá chống ghi lặp (clientQuoteId)', () => {
  it('sinh UUID v4 bằng bộ sinh ngẫu nhiên mật mã của trình duyệt; mỗi lần một khoá khác', () => {
    const a = newClientQuoteId(); const b = newClientQuoteId();
    assert.match(a, UUID4); assert.match(b, UUID4); assert.notEqual(a, b);
  });
  it('không có randomUUID (trang không phải https) => vẫn ra UUID v4 từ getRandomValues; không dùng Math.random', () => {
    const real = Math.random; Math.random = () => { throw new Error('không được dùng Math.random'); };
    try {
      const k = newClientQuoteId({ getRandomValues: (a) => { for (let i = 0; i < a.length; i++) a[i] = 0xff; return a; } });
      assert.equal(k, 'ffffffff-ffff-4fff-bfff-ffffffffffff');
    } finally { Math.random = real; }
  });
});

describe('BIZ-02 PR B — dựng thân POST /quotes/quick', () => {
  it('nội dung = thân PUT phiên bản trừ version; ô đầu trang để trống KHÔNG gửi (máy chủ giữ giá trị tự điền, như cách gộp cũ)', () => {
    const c = quickContent(draft({ clientName: 'Anh Cường', clientCompany: '  ', quoterName: '', terms: 'Thanh toán 50 %', paymentInfo: '' }));
    assert.equal('version' in c, false);
    assert.equal(c.clientName, 'Anh Cường'); assert.equal(c.terms, 'Thanh toán 50 %'); assert.equal(c.vatPercent, 8);
    for (const k of ['clientCompany', 'quoterName', 'paymentInfo', 'note', 'clientPhone']) assert.equal(k in c, false, 'không gửi ô trống ' + k);
    assert.deepEqual([c.quoteDate, c.validUntil], ['2026-12-10', '2026-12-25']);
    assert.deepEqual(c.lines, [{ kind: 'ITEM', description: 'Ống gió D400', unit: 'm', quantity: '10', unitPriceVnd: '450000', costPriceVnd: null }]);
  });
  it('T3 khách có sẵn + cơ hội có sẵn: chỉ gửi id; hạng mục cắt khoảng trắng', () => {
    const b = buildQuickBody({ key: QID1, quick: { ...EMPTY_QUICK, templateId: 'tpl1', itemName: '  Ống gió xưởng A ', target: 'o-1' }, customerId: 'c-1', newCustomer: null, draft: draft(), meta: META });
    assert.deepEqual(Object.keys(b), ['clientQuoteId', 'customer', 'opportunity', 'quote', 'content']);
    assert.deepEqual([b.clientQuoteId, b.customer, b.opportunity, b.quote], [QID1, { id: 'c-1' }, { id: 'o-1' }, { templateId: 'tpl1', itemName: 'Ống gió xưởng A' }]);
  });
  it('T2 khách có sẵn + cơ hội mới: tiêu đề = hạng mục, loại cơ hội; loại có thi công gửi dự án + phạm vi; KHÔNG gửi customerId trong cơ hội', () => {
    const q = { ...EMPTY_QUICK, templateId: 'tpl1', itemName: 'Ống gió', target: NEW_OPPORTUNITY, typeId: 't-supply' };
    assert.deepEqual(buildQuickBody({ key: QID1, quick: q, customerId: 'c-1', newCustomer: null, draft: draft(), meta: META }).opportunity, { new: { title: 'Ống gió', typeId: 't-supply', isProjectLinked: false } });
    const b = buildQuickBody({ key: QID1, quick: { ...q, typeId: 't-build', projectName: ' Nhà xưởng C ', offerScope: 'Thi công ống' }, customerId: 'c-1', newCustomer: null, draft: draft(), meta: META });
    assert.deepEqual(b.opportunity, { new: { title: 'Ống gió', typeId: 't-build', isProjectLinked: true, projectName: 'Nhà xưởng C', offerScope: 'Thi công ống' } });
  });
  it('T1 khách mới: tên, điện thoại, email, địa chỉ, người liên hệ chính lấy từ các ô của khối "Khách hàng"; ô trống không gửi', () => {
    const q = { ...EMPTY_QUICK, templateId: 'tpl1', itemName: 'Quạt hút', target: NEW_OPPORTUNITY, typeId: 't-supply' };
    const b = buildQuickBody({ key: QID1, quick: q, customerId: '', newCustomer: { name: ' Công ty TNHH Mới ', contactName: 'Anh Dũng', phone: '0911 222 333', email: '', address: ' ' }, draft: draft(), meta: META });
    assert.deepEqual(b.customer, { new: { name: 'Công ty TNHH Mới', phone: '0911 222 333', contactName: 'Anh Dũng' } });
  });
  it('lỗi 400 của máy chủ có tiền tố tên ô => đổi về đúng ô của trang (khách mới, người liên hệ, cơ hội, báo giá, nội dung)', () => {
    assert.deepEqual(quickFieldErrors({
      'customer.new.name': 'a', 'customer.new.phone': 'b', 'customer.new.address': 'd', 'customer.new.contactName': 'e', 'customer.new.taxId': 'f',
      'customer.id': 'g', 'opportunity.new.title': 'h', 'opportunity.new.typeId': 'i', 'opportunity.new.projectName': 'j', 'opportunity.id': 'k',
      'quote.templateId': 'l', 'content.lines[0].quantity': 'm', 'content.clientEmail': 'n',
    }), { clientCompany: 'a', clientPhone: 'b', clientAddress: 'd', clientName: 'e', customerId: 'g', itemName: 'h', typeId: 'i', projectName: 'j', target: 'k', templateId: 'l', 'lines[0].quantity': 'm', clientEmail: 'n' });
  });
  it('lỗi tại ô trang không có (ví dụ mã số thuế khách mới) => không mất: trả về để hiện thành thông báo chung', () => {
    assert.deepEqual(quickFieldErrors({ 'customer.new.taxId': 'Mã số thuế đã có' }), {});
    assert.deepEqual(quickFieldErrors.unplaced({ 'customer.new.taxId': 'Mã số thuế đã có', 'content.note': 'x' }), ['Mã số thuế đã có']);
  });
});

describe('BIZ-02 PR B — phân loại phản hồi', () => {
  it('201 / 200 => saved; 400, 403, 404, 409 => máy chủ từ chối rõ ràng; 401 => hết phiên; còn lại (mất kết nối, 5xx, 503, phản hồi hỏng) => chưa rõ', () => {
    assert.equal(quickOutcome(ok201()), 'saved');
    assert.equal(quickOutcome({ ...ok201(), replayed: true }), 'saved');
    for (const s of [400, 403, 404, 409]) assert.equal(quickOutcome(fail(s)), 'rejected', String(s));
    assert.equal(quickOutcome(fail(401)), 'auth');
    const unknown = [fail(500), fail(502), fail(503, 'QUICK_OUTCOME_UNKNOWN'), fail(503, 'QUICK_RETRY_LATER'), fail(429, 'RATE', 'http'), NET, { ok: false, error: { kind: 'unknown' } }, { ok: false, duplicate: true }, null];
    for (const r of unknown) assert.equal(quickOutcome(r), 'unknown');
  });
  it('lỗi cấu hình (chế độ không có API báo giá: lệnh CHƯA được gửi đi) => từ chối rõ ràng, không phải "chưa rõ"', () => {
    assert.equal(quickOutcome({ ok: false, error: { kind: 'config', title: 'x', message: 'x' } }), 'rejected');
  });
});

describe('BIZ-02 PR B — máy trạng thái lưu (kế hoạch 3.4)', () => {
  const BODY = { clientQuoteId: QID1, customer: { id: 'c-1' }, opportunity: { id: 'o-1' }, quote: { templateId: 'tpl1', itemName: 'x' }, content: { lines: [] } };
  const NEW = '7a1c2d3e-4a5b-4c6d-8e7f-8091a2b3c4d6';
  const sending = () => startQuickSend(initialQuickState(QID1), BODY);
  const uncertainThenSend = () => startQuickSend(afterQuickSend(sending(), NET, NEW), BODY);
  it('bắt đầu: editing, chưa có bản chụp; bấm lưu => sending, bản chụp = chuỗi JSON của thân, khoá không đổi', () => {
    const s0 = initialQuickState(QID1); assert.deepEqual([s0.phase, s0.key, s0.snapshot, s0.everUncertain], ['editing', QID1, null, false]);
    const s = sending(); assert.deepEqual([s.phase, s.key, s.snapshot], ['sending', QID1, JSON.stringify(BODY)]);
  });
  it('đã có bản chụp (đang thử lại) => giữ ĐÚNG bản chụp cũ, không dựng lại từ thân mới', () => {
    const s = afterQuickSend(sending(), NET, NEW);
    const again = startQuickSend(s, { ...BODY, quote: { templateId: 'tpl1', itemName: 'ĐÃ SỬA' } });
    assert.equal(again.snapshot, JSON.stringify(BODY)); assert.equal(again.phase, 'sending');
  });
  it('lưu được (201 hoặc 200 replayed) => saved', () => {
    assert.equal(afterQuickSend(sending(), ok201(), NEW).phase, 'saved');
    const r = afterQuickSend(uncertainThenSend(), { ...ok201(), replayed: true }, NEW); assert.equal(r.phase, 'saved'); assert.equal(r.replayed, true);
  });
  it('chưa rõ kết quả => uncertain, nhớ everUncertain, giữ khoá và bản chụp', () => {
    for (const r of [NET, fail(503, 'QUICK_OUTCOME_UNKNOWN'), fail(500)]) {
      const s = afterQuickSend(sending(), r, NEW);
      assert.deepEqual([s.phase, s.everUncertain, s.key, s.snapshot], ['uncertain', true, QID1, JSON.stringify(BODY)]);
    }
  });
  it('khoá CHƯA từng uncertain: 400 / 403 / 404 => về editing, GIỮ khoá, bỏ bản chụp (sửa rồi lưu lại được)', () => {
    for (const st of [400, 403, 404]) {
      const s = afterQuickSend(sending(), fail(st), NEW);
      assert.deepEqual([s.phase, s.key, s.snapshot, s.everUncertain], ['editing', QID1, null, false], String(st));
    }
  });
  it('khoá CHƯA từng uncertain: 409 QUICK_KEY_CONFLICT (khoá trùng ngẫu nhiên) => editing với KHOÁ MỚI; 409 khác => giữ khoá', () => {
    const s = afterQuickSend(sending(), fail(409, 'QUICK_KEY_CONFLICT'), NEW); assert.deepEqual([s.phase, s.key, s.snapshot], ['editing', NEW, null]);
    assert.equal(afterQuickSend(sending(), fail(409, 'OTHER'), NEW).key, QID1);
  });
  it('B6/B7: khoá ĐÃ từng uncertain, lần gửi lại nhận 409 / 403 / 400 / 404 => unverified; KHÔNG đổi khoá, giữ bản chụp', () => {
    for (const st of [409, 403, 400, 404]) {
      const s = afterQuickSend(uncertainThenSend(), fail(st, st === 409 ? 'QUICK_KEY_CONFLICT' : 'X'), NEW);
      assert.deepEqual([s.phase, s.key, s.snapshot, s.everUncertain], ['unverified', QID1, JSON.stringify(BODY), true], String(st));
    }
  });
  it('401 hết phiên: khoá chưa từng uncertain => editing giữ khoá; đã từng uncertain => vẫn uncertain (đăng nhập lại rồi Thử lại)', () => {
    const a = afterQuickSend(sending(), fail(401), NEW); assert.deepEqual([a.phase, a.key], ['editing', QID1]);
    const s = afterQuickSend(uncertainThenSend(), fail(401), NEW);
    assert.deepEqual([s.phase, s.key, s.authExpired], ['uncertain', QID1, true]);
  });
  it('B9: thoát unverified CHỈ bằng thao tác rõ ràng => editing, khoá mới, bỏ bản chụp và everUncertain', () => {
    const u = afterQuickSend(uncertainThenSend(), fail(409, 'QUICK_KEY_CONFLICT'), NEW);
    const e = abandonUnverified(u, NEW);
    assert.deepEqual([e.phase, e.key, e.snapshot, e.everUncertain], ['editing', NEW, null, false]);
    assert.equal(abandonUnverified(initialQuickState(QID1), NEW).key, QID1, 'chỉ áp dụng cho unverified');
  });
  it('trạng thái phải hỏi trước khi rời trang: sending, uncertain, unverified', () => {
    assert.deepEqual([...QUICK_GUARDED].sort(), ['sending', 'uncertain', 'unverified']);
  });
});

describe('BIZ-02 PR B — chốt rời trang (E2–E4)', () => {
  const setup = (start = '#/quotes/new') => {
    let hash = start; const routes = []; const asks = [];
    const nav = createHashNavigator({ getHash: () => hash, setHash: (h) => { hash = h; }, onRoute: (h) => routes.push(h), ask: (o) => asks.push(o) });
    const browser = (h) => { hash = h; nav.onHashChange(); };   // trình duyệt: địa chỉ đổi => phát hashchange
    return { nav, routes, asks, get hash() { return hash; }, browser };
  };
  it('không có chốt => navigate đổi địa chỉ ngay; hashchange chuyển trang ngay', () => {
    const t = setup(); t.nav.navigate('/quotes'); assert.equal(t.hash, '#/quotes');
    t.browser('#/pipeline'); assert.deepEqual(t.routes, ['#/pipeline']); assert.equal(t.asks.length, 0);
  });
  it('E2: có chốt, bấm mục khác ở thanh bên (navigate) => hỏi; chọn ở lại => địa chỉ không đổi; chọn rời => đi và gỡ chốt', () => {
    const t = setup(); const release = setLeaveGuard(() => ({ title: 'Rời trang?', description: 'd' }));
    try {
      t.nav.navigate('/customers'); assert.equal(t.hash, '#/quotes/new'); assert.equal(t.asks.length, 1); assert.equal(t.asks[0].title, 'Rời trang?');
      t.nav.navigate('/customers'); t.asks[1].onConfirm(); assert.equal(t.hash, '#/customers'); assert.equal(activeLeaveGuard(), null, 'rời rồi thì gỡ chốt');
    } finally { release(); }
  });
  it('E3: có chốt, đổi location.hash (liên kết #/…, nút quay lại) => đặt lại #/quotes/new rồi hỏi; ở lại => không chuyển trang; rời => đi', () => {
    const t = setup(); const release = setLeaveGuard(() => ({ title: 'Rời trang?' }));
    try {
      t.browser('#/pipeline');
      assert.equal(t.hash, '#/quotes/new', 'địa chỉ được đặt lại'); assert.equal(t.asks.length, 1); assert.deepEqual(t.routes, [], 'chưa chuyển trang');
      t.nav.onHashChange(); assert.deepEqual(t.routes, [], 'hashchange do chính mình đặt lại thì bỏ qua'); assert.equal(t.asks.length, 1);
      t.asks[0].onConfirm(); t.nav.onHashChange();
      assert.equal(t.hash, '#/pipeline'); assert.deepEqual(t.routes, ['#/pipeline']);
    } finally { release(); }
  });
  it('E4: chốt chỉ chặn khi hàm chốt trả về giá trị (trang ở editing / saved => không hỏi); gỡ chốt cũ không gỡ nhầm chốt mới', () => {
    let on = false; const t = setup(); const release = setLeaveGuard(() => (on ? { title: 'x' } : null));
    try {
      t.nav.navigate('/a'); assert.equal(t.hash, '#/a'); assert.equal(t.asks.length, 0);
      on = true; t.nav.navigate('/b'); assert.equal(t.hash, '#/a'); assert.equal(t.asks.length, 1);
      const other = setLeaveGuard(() => ({ title: 'mới' })); release(); assert.equal(activeLeaveGuard().title, 'mới'); other(); assert.equal(activeLeaveGuard(), null);
    } finally { release(); }
  });
});
