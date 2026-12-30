import React from 'react';
import { Sidebar, SISCOM_NAV, Topbar, ChatPanel, Toast, EmptyState, Button, Modal, IconButton, Icon, Avatar, Select } from './ds/index.js';
import * as U from './data/util.js';
import { APP_DATA } from './data/demoData.js';
import logo from './assets/logo-siscom.png';
import { loadDatabase, saveDatabase, seedV2, makeBackup, parseBackupFile, storage, DB_KEY, Ops, RepoError } from './data/repository/index.js';
import { DEMO_USERS, ROLES, can as canDo } from './auth/permissions.js';
import { createApiModeCan } from './auth/apiModePermissions.js';
import DataTools from './features/data/DataTools.jsx';
import DashboardPage from './pages/Dashboard.jsx';
import CustomerListPage from './pages/CustomerList.jsx';
import CustomerProfilePage from './pages/CustomerProfile.jsx';
import CustomerApiDetail from './features/customers/CustomerApiDetail.jsx';
import { createCustomerApiUi } from './features/customers/customerApiUi.js';
import { useCustomerApiState } from './features/customers/useCustomerApi.js';
import TasksPage, { TaskView } from './features/activities/TasksPage.jsx';
import { parseTasksRoute, bellCount } from './features/activities/tasksModel.js';
import OpportunitiesPage, { OpportunityView } from './features/opportunities/OpportunitiesPage.jsx';
import { parseOpportunitiesRoute, canSeeOpportunities } from './features/opportunities/opportunitiesModel.js';
import { AccountsRoute } from './features/accounts/AccountsPage.jsx';
import { QuoteRoute } from './features/quotes/QuoteView.jsx';
import { QuotesListRoute } from './features/quotes/QuotesPage.jsx';
import { QuoteNewRoute } from './features/quotes/QuoteNewPage.jsx';
import { activeLeaveGuard, clearLeaveGuard, createHashNavigator } from './app/leaveGuard.js';
import { QuotePrintRoute } from './features/quotes/QuotePrint.jsx';
import { MyQuoteDefaultsRoute, QuoteTemplatesRoute } from './features/quotes/QuoteSetup.jsx';
import { PriceListsRoute } from './features/quotes/PriceListPage.jsx';
import { parseQuotesRoute, quotesNav } from './features/quotes/quotesModel.js';
import { contractsNav, parseContractsRoute } from './features/contracts/contractsModel.js';
import { ContractsListRoute } from './features/contracts/ContractsPage.jsx';
import { ContractRoute } from './features/contracts/ContractView.jsx';
import { ContractNewRoute } from './features/contracts/ContractNewPage.jsx';
import { ContractManualRoute } from './features/contracts/ContractManualPage.jsx';
import { canManageAccounts, accountsNav } from './features/accounts/accountsModel.js';
import ApiModeUnsupported, { API_UNSUPPORTED_NOTE } from './features/apiMode/ApiModeUnsupported.jsx';
import ChangePasswordDialog from './features/auth/ChangePasswordDialog.jsx';
import { CHANGE_PASSWORD_UI_TEXT } from './auth/changePasswordModel.js';
import { readTheme, storedTheme, THEME_KEY } from './themePref.js';

// null unless VITE_CRM_API_ENABLED === 'true' (default OFF = localStorage demo; no network code path is reachable).
// Khi được AuthGate dựng (VITE_CRM_AUTH_ENABLED=true), bộ điều khiển gắn phiên cookie được truyền qua prop `customerApi` thay cho bản này.
const MODULE_CUSTOMER_API = createCustomerApiUi({ env: import.meta.env });

// API mode never loads, migrates, backs up or saves the localStorage demo database; it starts from an EMPTY in-memory shape (nothing demo can be rendered).
const EMPTY_DB = { customers: [], contacts: [], interactions: [], quotes: [], contracts: [], projects: [], opportunities: [], overdue: [], approvals: [], contractAlerts: [] };
// Quyền ở chế độ API: CHỈ từ `me.permissions` do server trả về sau đăng nhập (UI gate; backend vẫn là nơi kiểm quyền). Không phiên => từ chối hết.
const grantsFromSession = (session) => {
  const st = session && typeof session.getState === 'function' ? session.getState() : null;
  const perms = st && st.status === 'AUTHENTICATED' && st.me && st.me.permissions ? st.me.permissions : null;
  return createApiModeCan(perms ? new Set(Object.keys(perms)) : null);
};
const STORE = 'siscom-crm-demo-v1';
// Fixed-state mode for QA/screenshots: ?route=/dashboard&theme=dark (no localStorage writes). Normal use: no query string.
const INIT = (() => { const p = new URLSearchParams(location.search); const route = p.get('route'), theme = p.get('theme'); return route || theme ? { route, theme } : null; })();

function parseRoute(h) {
  const p = (h || '').replace(/^#\/?/, '').split('/');
  if (p[0] === 'activities') return parseTasksRoute(p); // B3 A8: #/activities[/:filter], #/activities/view/:id
  if (p[0] === 'pipeline') return parseOpportunitiesRoute(p); // Sales S10: #/pipeline, #/pipeline/view/:id
  if (p[0] === 'contracts') return parseContractsRoute(p); // Hợp đồng đợt 1: #/contracts, #/contracts/:id, #/contracts/new/:quoteId/:no
  if (p[0] === 'quotes') return parseQuotesRoute(p); // Báo giá Q7 / Q8a: #/quotes, #/quotes/:id, #/quotes/:id/print[/:no]
  if (p[0] === 'customers' && p[1]) { let id = p[1]; try { id = decodeURIComponent(id); } catch (e) { /* malformed %-escape: keep the raw text; the id check rejects it, the app must not crash */ } return { page: 'customers', id }; }
  return { page: p[0] || 'dashboard' };
}

function ThemeSwitch({ mode, setMode }) {
  const opts = [['light', 'sun', 'Sáng'], ['dark', 'moon', 'Tối'], ['system', 'monitor', 'Theo hệ thống']];
  const next = opts[(opts.findIndex((o) => o[0] === mode) + 1) % 3];
  return (
    <>
      <div className="app-theme-pill" role="radiogroup" aria-label="Giao diện" style={{ display: 'flex', gap: 2, padding: 3, borderRadius: 10, background: 'var(--surface-sunken)', border: '1px solid var(--border-subtle)' }}>
        {opts.map(([v, ic, lb]) => (
          <button key={v} type="button" role="radio" aria-checked={mode === v} title={'Giao diện: ' + lb} aria-label={'Giao diện ' + lb} onClick={() => setMode(v)}
            style={{ width: 30, height: 28, border: 0, borderRadius: 7, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: mode === v ? 'var(--surface-solid)' : 'transparent', color: mode === v ? 'var(--primary)' : 'var(--text-3)', boxShadow: mode === v ? 'var(--shadow-xs)' : 'none', transition: 'all var(--dur-fast)' }}>
            <Icon name={ic} size={15} />
          </button>
        ))}
      </div>
      <span className="app-theme-cycle"><IconButton icon={opts.find((o) => o[0] === mode)[1]} label={'Đổi giao diện: ' + next[2]} onClick={() => setMode(next[0])} /></span>
    </>
  );
}

function SearchResults({ q, db, api, onPick }) {
  // FV-4 chế độ API: GET /customers?search= (máy chủ lọc theo quyền), chờ 250 ms sau lần gõ cuối, bỏ phản hồi cũ.
  const [result, setResult] = React.useState({ status: 'idle', items: [] });
  React.useEffect(() => {
    if (!api) return undefined;
    let active = true;
    const term = q.trim();
    if (term.length < 2) { setResult({ status: 'idle', items: [] }); return () => { active = false; }; }
    setResult({ status: 'loading', items: [] });
    const timer = setTimeout(() => { api.queryList({ search: term, pageSize: 6 }).then((r) => { if (active) setResult({ status: 'ready', items: ((r && r.items) || []).slice(0, 6) }); }).catch(() => { if (active) setResult({ status: 'error', items: [] }); }); }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [api, q]);
  const [pos, setPos] = React.useState(null);
  React.useEffect(() => { const el = document.querySelector('.sg-search'); if (el) { const r = el.getBoundingClientRect(); setPos({ left: r.left, top: r.bottom + 6, width: Math.max(r.width, 340) }); } }, [q]);
  if (!pos || q.trim().length < 2) return null;
  const n = U.norm(q.trim());
  const hits = api ? result.items : db.customers.filter((c) => [c.name, c.short, c.id, c.taxId, c.city].some((v) => U.norm(v).includes(n))).slice(0, 6);
  return (
    <div className="sg-glass-strong" style={{ position: 'fixed', zIndex: 70, left: pos.left, top: pos.top, width: pos.width, maxWidth: 'calc(100vw - 32px)', borderRadius: 12, padding: 6, animation: 'sg-scale-in var(--dur-fast) var(--ease-out)' }}>
      <div style={{ font: 'var(--type-overline)', letterSpacing: 'var(--tracking-label)', textTransform: 'uppercase', color: 'var(--text-3)', padding: '6px 10px' }}>Khách hàng</div>
      {api && result.status === 'loading' ? <div style={{ padding: '10px', font: 'var(--type-sm)', color: 'var(--text-3)' }}>Đang tìm…</div>
        : api && result.status === 'error' ? <div role="alert" style={{ padding: '10px', font: 'var(--type-sm)', color: 'var(--error-text)' }}>Không tìm được khách hàng. Vui lòng thử lại.</div>
        : hits.length ? hits.map((c) => (
        <div key={c.id} className="sg-menu__item" onMouseDown={(e) => { e.preventDefault(); onPick(c.id); }}>
          <Avatar name={c.short || c.name} square size={28} />
          <div style={{ minWidth: 0, flex: 1 }}><div style={{ fontWeight: 500, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.short || c.name}</div><div style={{ font: 'var(--type-caption)', color: 'var(--text-3)' }}>{api ? c.code : c.id}{c.taxId ? ' · MST ' + c.taxId : ''}</div></div>
        </div>
      )) : <div style={{ padding: '10px', font: 'var(--type-sm)', color: 'var(--text-3)' }}>Không tìm thấy khách hàng phù hợp.</div>}
    </div>
  );
}

function RoleSwitch({ user, setUserId }) {
  return <div className="app-role" title="Tài khoản demo — chỉ để thử phân quyền trên giao diện"><Select size="sm" icon="user-round" value={user.id} onChange={setUserId} options={DEMO_USERS.map((u) => ({ value: u.id, label: u.name + ' · ' + ROLES[u.role].label }))} /></div>;
}

// session (tùy chọn): phiên cookie từ AuthGate; customerApi (tùy chọn): bộ điều khiển Customer API gắn phiên đó.
function SiscomCrmApp({ session = null, customerApi = undefined } = {}) {
  const CUSTOMER_API = customerApi === undefined ? MODULE_CUSTOMER_API : customerApi;
  const API_ON = !!CUSTOMER_API;
  const NAV0 = React.useMemo(() => (API_ON ? SISCOM_NAV.map(({ badge, ...rest }) => rest) : SISCOM_NAV), [API_ON]); // static badges (e.g. 8 opportunities) are demo counts
  const sessionState = React.useSyncExternalStore(session ? session.subscribe : () => () => {}, session ? session.getState : () => null, session ? session.getState : () => null);
  const me = sessionState && sessionState.status === 'AUTHENTICATED' ? sessionState.me : null;
  const API_CAN = React.useMemo(() => grantsFromSession(session), [session, sessionState]);
  // B3 A8: mục "Công việc" (Kinh doanh) chỉ khi máy chủ cấp activity.read; chuông = quá hạn + hôm nay + chờ duyệt (đọc lại mỗi 5 phút và sau mỗi thao tác).
  const TASKS = API_ON && CUSTOMER_API.tasks && API_CAN('activity.read') ? CUSTOMER_API.tasks : null;
  // P1: trang Tài khoản chỉ cho người được máy chủ cấp access.approve (Quản trị CRM). Có quyền => mục "Tài khoản" thay chỗ "Nhân sự"; không => thanh bên như cũ.
  const ACCOUNTS = API_ON && CUSTOMER_API.accounts && canManageAccounts((p) => (me && me.permissions ? me.permissions[p] : null)) ? CUSTOMER_API.accounts : null;
  // Báo giá Q8a: không có quote.read => thanh bên không có mục "Báo giá" (mục 10).
  const QUOTES_ON = !!(API_ON && CUSTOMER_API.quotes && API_CAN('quote.read'));
  // Hợp đồng đợt 1: không có contract.read => thanh bên không có mục "Hợp đồng".
  const CONTRACTS_ON = !!(API_ON && CUSTOMER_API.contracts && API_CAN('contract.read'));
  const NAV = React.useMemo(() => { const base = contractsNav(quotesNav(accountsNav(NAV0, !!ACCOUNTS), API_ON, QUOTES_ON), API_ON, CONTRACTS_ON); if (!TASKS) return base; const i = base.findIndex((n) => n.id === 'customers'); return [...base.slice(0, i + 1), { id: 'activities', label: 'Công việc', icon: 'list-checks' }, ...base.slice(i + 1)]; }, [NAV0, TASKS, ACCOUNTS, API_ON, QUOTES_ON, CONTRACTS_ON]);
  // Sales S10: mục "Cơ hội kinh doanh" mở màn hình thật CHỈ khi máy chủ cấp mã đọc cơ hội (đầy đủ hoặc theo việc); không có => giữ trạng thái "chưa vận hành" như cũ.
  const OPPS = API_ON && CUSTOMER_API.opportunities && canSeeOpportunities((p) => (me && me.permissions ? me.permissions[p] : null)) ? CUSTOMER_API.opportunities : null;
  const tasksState = useCustomerApiState(TASKS);
  React.useEffect(() => { if (!TASKS || !me) return undefined; TASKS.loadSummary(); const t = setInterval(() => TASKS.loadSummary(), 5 * 60 * 1000); return () => clearInterval(t); }, [TASKS, me && me.employeeId]);
  const bell = TASKS && tasksState ? bellCount(tasksState.summary.data) : 0;
  const bellTarget = () => { const d = tasksState && tasksState.summary.data; navigate(d && !d.overdue && !d.today && d.pendingApprovals ? '/activities/approvals' : d && !d.overdue && d.today ? '/activities/today' : '/activities/overdue'); };
  const init = INIT;
  const [boot] = React.useState(() => (API_ON ? { db: EMPTY_DB, report: { readOnly: true, error: null, migrated: false } } : init ? { db: seedV2(), report: { readOnly: false, error: null, migrated: false } } : loadDatabase()));
  const [db, setDb] = React.useState(boot.db);
  const [ro, setRo] = React.useState(boot.report.readOnly);
  const dbRef = React.useRef(boot.db);
  const [userId, setUserId] = React.useState(() => { try { return (!init && !API_ON && localStorage.getItem('siscom-crm-demo-user')) || 'u-director'; } catch (e) { return 'u-director'; } });
  const user = DEMO_USERS.find((u) => u.id === userId) || DEMO_USERS[0];
  const userRef = React.useRef(user); userRef.current = user;
  const [route, setRoute] = React.useState(() => (init && init.route ? parseRoute(init.route) : parseRoute(location.hash)));
  const [mode, setMode] = React.useState(() => (init && init.theme) || readTheme(localStorage.getItem(THEME_KEY)));   // Owner 14/12/2026: mặc định Sáng
  const [sysDark, setSysDark] = React.useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches);
  const mq = () => window.matchMedia('(max-width: 768px)').matches;
  const [mobile, setMobile] = React.useState(mq());
  const [collapsed, setCollapsed] = React.useState(window.innerWidth < 1280);
  const [navOpen, setNavOpen] = React.useState(false);
  const [chat, setChat] = React.useState(false);
  const [q, setQ] = React.useState('');
  const [toasts, setToasts] = React.useState([]);
  const [dlg, setDlg] = React.useState(null);
  // Bộ điều hướng theo địa chỉ (#/…) có chốt rời trang (src/app/leaveGuard.js): hỏi trước khi rời bằng cả navigate() lẫn hashchange
  // (liên kết href="#/…", nút quay lại / tiến tới). Không có chốt => y như trước: đặt location.hash, hashchange thì chuyển trang.
  // Tạo NGAY ở lần vẽ đầu, khi địa chỉ đúng là trang đang hiện — tạo muộn (ở lần đổi địa chỉ đầu tiên) thì chính lần đó lọt qua chốt.
  const [hashNavigator] = React.useState(() => {
    const norm = (x) => '#' + String(x || '').replace(/^#/, '');
    return createHashNavigator({ getHash: () => norm(location.hash), setHash: (h) => { location.hash = String(h).replace(/^#/, ''); }, onRoute: (h) => setRoute(parseRoute(h)), ask: (o) => setDlg(o),
      dismiss: (id) => setDlg((d) => (d && d.navId === id ? null : d)) });   // trang đã đổi => đóng hộp hỏi rời trang cũ (PR289-R1-NAV-01)
  });
  const hashNav = () => hashNavigator;

  React.useEffect(() => {
    const m = window.matchMedia('(prefers-color-scheme: dark)'); const h = (e) => setSysDark(e.matches);
    m.addEventListener('change', h);
    const r = () => { setMobile(mq()); if (window.innerWidth < 1280) setCollapsed(true); };
    window.addEventListener('resize', r);
    const hc = () => hashNav().onHashChange();   // BIZ-02 PR B: trang có việc chưa xong (chốt rời trang) => đặt lại địa chỉ và hỏi trước
    window.addEventListener('hashchange', hc);
    return () => { m.removeEventListener('change', h); window.removeEventListener('resize', r); window.removeEventListener('hashchange', hc); };
  }, []);
  const theme = mode === 'system' ? (sysDark ? 'dark' : 'light') : mode;
  React.useEffect(() => { document.documentElement.setAttribute('data-theme', theme); if (!init) localStorage.setItem(THEME_KEY, storedTheme(mode)); }, [theme, mode]);
  React.useEffect(() => { if (init || API_ON || ro) return; const r = saveDatabase(db); if (!r.ok) toast({ tone: 'error', title: 'Không lưu được dữ liệu', message: r.error === 'quota' ? 'Bộ nhớ trình duyệt đã đầy. Hãy xuất file sao lưu ngay.' : r.error }); }, [db, ro]);
  React.useEffect(() => { if (!init && !API_ON) { try { localStorage.setItem('siscom-crm-demo-user', userId); } catch (e) { /* ignore */ } } }, [userId]);
  React.useEffect(() => { if (boot.report.migrated) toast({ tone: 'success', title: 'Đã nâng cấp dữ liệu lên phiên bản 2', message: 'Dữ liệu khách hàng cũ được giữ nguyên; bản sao lưu: ' + boot.report.backupKey }); }, []);
  React.useEffect(() => { setNavOpen(false); const m = document.querySelector('main'); if (m) m.scrollTop = 0; }, [route.page, route.id]);

  const navigate = (path) => {
    if (!init) { hashNav().navigate(path); return; }
    // Bản xem trước (init): không dùng địa chỉ — chuyển trang trực tiếp, vẫn hỏi khi trang đang có chốt rời trang.
    const g = activeLeaveGuard();
    if (g) { setDlg({ ...g, onConfirm: () => { clearLeaveGuard(); setRoute(parseRoute(path)); } }); return; }
    setRoute(parseRoute(path));
  };
  const toast = (t) => { const id = Date.now() + Math.random(); setToasts((l) => [...l.slice(-3), { id, ...t }]); setTimeout(() => setToasts((l) => l.filter((x) => x.id !== id)), 4500); };
  const confirm = (o) => setDlg(o);
  const closeDlg = () => { const c = dlg && dlg.onCancel; setDlg(null); if (typeof c === 'function') c(); };   // huỷ / đóng hộp => báo cho bên mở hộp (ví dụ hộp hỏi rời trang)
  const commit = (fn) => {
    try { const next = fn(dbRef.current, { user: userRef.current }); dbRef.current = next; setDb(next); return { ok: true }; }
    catch (e) { if (e instanceof RepoError) { toast({ tone: 'error', title: e.title || 'Không thực hiện được', message: e.message }); return { ok: false, error: e.message }; } throw e; }
  };
  const backupNow = (tag) => makeBackup(storage.get(DB_KEY) || JSON.stringify(dbRef.current), tag);
  const replaceDb = (next) => { dbRef.current = next; setDb(next); setRo(false); };
  const api = {
    saveCustomer: (c, ct) => commit((d, x) => Ops.saveCustomer(d, c, ct, x)),
    nextId: () => Ops.nextCustomerId(dbRef.current),
    maxCustomerNo: () => Ops.maxCustomerNo(dbRef.current),
    activeLinks: (ids) => Ops.activeLinks(dbRef.current, ids),
    deleteCustomers: (ids) => commit((d, x) => Ops.deleteCustomers(d, ids, x)),
    importCustomers: (list) => commit((d, x) => Ops.importCustomers(d, list, x)),
    saveContact: (ct) => commit((d, x) => Ops.saveContact(d, ct, x)),
    deleteContact: (id) => commit((d, x) => Ops.deleteContact(d, id, x)),
    addInteraction: (it) => commit((d, x) => Ops.addInteraction(d, it, x)),
    decideApproval: (code, ok) => commit((d, x) => Ops.decideApproval(d, code, ok, x)),
  };
  const view = React.useMemo(() => ({ ...db, customers: db.customers.filter((c) => !c.deletedAt) }), [db]);
  const ui = { customerApi: CUSTOMER_API, db: view, api, navigate, toast, confirm, mobile, user, me, can: API_ON ? API_CAN : (a, rec) => canDo(user, a, rec), openChat: () => setChat(true) };

  const cust = route.id ? db.customers.find((c) => c.id === route.id) : null;
  const navItem = NAV.find((n) => n.id === route.page) || {};
  let title = navItem.label || 'SISCOM CRM', crumbs = ['SISCOM CRM'], body;
  if (API_ON && route.page === 'dashboard') { title = 'Tổng quan điều hành'; crumbs = ['SISCOM CRM', 'Tổng quan']; body = <ApiModeUnsupported title="Tổng quan điều hành" onBack={() => navigate('/customers')} />; }
  else if (route.page === 'dashboard') { title = 'Tổng quan điều hành'; crumbs = ['SISCOM CRM', 'Tổng quan']; body = <DashboardPage ui={ui} />; }
  else if (route.page === 'activities' && TASKS && route.id) { title = 'Công việc'; crumbs = ['SISCOM CRM', 'Công việc', 'Chi tiết']; body = <TaskView ui={ui} id={route.id} />; }
  else if (route.page === 'activities' && TASKS) { title = 'Công việc của tôi'; crumbs = ['SISCOM CRM', 'Kinh doanh', 'Công việc']; body = <TasksPage ui={ui} filter={route.filter} />; }
  else if (route.page === 'pipeline' && OPPS && route.id) { title = 'Cơ hội kinh doanh'; crumbs = ['SISCOM CRM', 'Cơ hội kinh doanh', 'Chi tiết']; body = <OpportunityView ui={ui} id={route.id} />; }
  else if (route.page === 'pipeline' && OPPS) { title = 'Cơ hội kinh doanh'; crumbs = ['SISCOM CRM', 'Kinh doanh', 'Cơ hội kinh doanh']; body = <OpportunitiesPage ui={ui} />; }
  // P1: #/accounts ở chế độ API — có quyền => trang thật; không quyền (gõ thẳng địa chỉ) => trang "không có quyền", không gọi máy chủ.
  // Báo giá Q7 / Q8a: #/quotes (danh sách), #/quotes/:id (soạn / xem), #/quotes/:id/print/:no (bản in) ở chế độ API — có quote.read => trang thật; không (gõ thẳng địa chỉ) => "không có quyền", không gọi máy chủ.
  else if (route.page === 'quotes' && API_ON) {
    const allowed = QUOTES_ON;
    title = 'Báo giá'; crumbs = ['SISCOM CRM', 'Kinh doanh', 'Báo giá'];
    // Q8b: trang con — "Loại báo giá" cần quote.template; "Mặc định của tôi" cần quote.create. Không có quyền => "không có quyền", không gọi máy chủ.
    if (route.sub === 'templates') body = <QuoteTemplatesRoute ui={ui} allowed={!!(CUSTOMER_API.quotes && API_CAN('quote.template'))} />;
    else if (route.sub === 'my-defaults') body = <MyQuoteDefaultsRoute ui={ui} allowed={!!(CUSTOMER_API.quotes && API_CAN('quote.create'))} />;
    // Bảng giá: giá nhập + hệ số — chỉ quote.cost.
    else if (route.sub === 'price-lists') body = <PriceListsRoute ui={ui} allowed={!!(CUSTOMER_API.quotes && API_CAN('quote.cost'))} />;
    else if (route.create) body = <QuoteNewRoute ui={ui} allowed={allowed} />;
    else body = !route.id ? <QuotesListRoute ui={ui} allowed={allowed} /> : route.print ? <QuotePrintRoute ui={ui} id={route.id} no={route.print} allowed={allowed} /> : <QuoteRoute ui={ui} id={route.id} allowed={allowed} />;
  }
  // Hợp đồng đợt 1: có contract.read => trang thật; không (gõ thẳng địa chỉ) => "không có quyền", không gọi máy chủ. Tạo cần thêm contract.create.
  else if (route.page === 'contracts' && API_ON) {
    title = 'Hợp đồng'; crumbs = ['SISCOM CRM', 'Kinh doanh', 'Hợp đồng'];
    if (route.create) body = <ContractNewRoute ui={ui} quoteId={route.create.quoteId} versionNo={route.create.versionNo} allowed={CONTRACTS_ON && API_CAN('contract.create')} />;
    else if (route.manual) body = <ContractManualRoute ui={ui} customerId={route.manual.customerId} allowed={CONTRACTS_ON && API_CAN('contract.create')} />;
    else if (route.id) body = <ContractRoute ui={ui} id={route.id} allowed={CONTRACTS_ON} />;
    else body = <ContractsListRoute ui={ui} allowed={CONTRACTS_ON} />;
  }
  else if (route.page === 'accounts' && API_ON) { title = 'Tài khoản'; crumbs = ['SISCOM CRM', 'Vận hành', 'Tài khoản']; body = <AccountsRoute ui={ui} allowed={!!ACCOUNTS} />; }
  else if (route.page === 'customers' && route.id && CUSTOMER_API) { title = 'Chi tiết khách hàng'; crumbs = ['SISCOM CRM', 'Khách hàng', 'Chi tiết']; body = <CustomerApiDetail ui={ui} id={route.id} />; }
  else if (route.page === 'customers' && route.id) { title = cust ? cust.short : 'Không tìm thấy'; crumbs = ['SISCOM CRM', 'Khách hàng', route.id]; body = cust ? <CustomerProfilePage ui={ui} c={cust} /> : <div className="sg-card sg-solid"><EmptyState kind="search" title="Không tìm thấy khách hàng" description={'Mã ' + route.id + ' không tồn tại hoặc đã bị xoá.'} action={<Button onClick={() => navigate('/customers')}>Về danh sách</Button>} /></div>; }
  else if (route.page === 'customers') { title = 'Quản lý khách hàng'; crumbs = ['SISCOM CRM', 'Kinh doanh']; body = <CustomerListPage ui={ui} />; }
  else body = <div className="sg-card sg-glass" style={{ marginTop: 24 }}><EmptyState icon={navItem.icon || 'box'} title={(navItem.label || 'Module') + ' — chờ duyệt giai đoạn 1'} description="Module này sẽ được xây dựng sau khi Tổng quan điều hành và Quản lý khách hàng được duyệt." action={<Button onClick={() => navigate('/dashboard')}>Về Tổng quan</Button>} /></div>;

  const ROLE_LABELS = { sales: 'Kinh doanh', crm_admin: 'Quản trị CRM', technician: 'Kỹ thuật', accountant: 'Kế toán', admin: 'Quản trị hệ thống' };
  const sessionUser = me ? { name: me.fullName, role: (me.roles || []).map((r) => ROLE_LABELS[r] || r).join(', ') || 'Chưa có vai trò' } : { name: 'Phiên API', role: 'Xác thực do máy chủ quyết định' };
  const sidebar = (extra) => <Sidebar items={NAV} active={route.page} onSelect={(id) => navigate('/' + id)} logoSrc={logo} user={API_ON ? sessionUser : { name: user.name, role: ROLES[user.role].label }} {...extra} />;
  // B1.5: trên điện thoại (≤ 768 px) nhãn chữ của nút thanh trên cùng ẩn bằng CSS (.sg-tb-label), chỉ còn biểu tượng; aria-label/title giữ tên nút.
  const logoutButton = session ? <Button size="sm" variant="secondary" icon="log-out" className="sg-tb-btn" aria-label="Đăng xuất" title="Đăng xuất" onClick={() => session.logout()}><span className="sg-tb-label">Đăng xuất</span></Button> : null;
  // PR 8: đổi mật khẩu của chính mình (chế độ API có phiên cookie). Thành công => toast; các thiết bị khác đã bị đăng xuất phía máy chủ.
  const [pwOpen, setPwOpen] = React.useState(false);
  const changePasswordButton = session ? <Button size="sm" variant="secondary" icon="key-round" className="sg-tb-btn" aria-label={CHANGE_PASSWORD_UI_TEXT.title} title={CHANGE_PASSWORD_UI_TEXT.title} onClick={() => setPwOpen(true)}><span className="sg-tb-label">{CHANGE_PASSWORD_UI_TEXT.title}</span></Button> : null;
  return (
    <div style={{ display: 'flex', height: '100%' }}>
      {mobile ? (navOpen ? (
        <div style={{ position: 'fixed', inset: 0, zIndex: 64, display: 'flex' }}>
          <div onClick={() => setNavOpen(false)} style={{ position: 'absolute', inset: 0, background: 'var(--overlay)', animation: 'sg-fade var(--dur-base)' }} />
          <div style={{ position: 'relative', height: '100%', animation: 'sg-fade-up var(--dur-slow) var(--ease-out)' }}>{sidebar({ onToggle: () => setNavOpen(false), className: 'sg-glass-strong' })}</div>
        </div>) : null) : sidebar({ collapsed, onToggle: () => setCollapsed(!collapsed) })}
      <main className="sg-scroll" style={{ flex: 1, minWidth: 0, overflow: 'auto', position: 'relative' }}>
        <Topbar title={title} breadcrumbs={crumbs} search={q} onSearch={setQ} notifications={API_ON ? bell : 5} onNotifications={TASKS ? bellTarget : undefined} onAskAI={API_ON ? undefined : () => setChat(true)} onMenu={mobile ? () => setNavOpen(true) : undefined}
          user={{ name: API_ON ? sessionUser.name : user.name }} actions={<>{API_ON ? null : <RoleSwitch user={user} setUserId={setUserId} />}<ThemeSwitch mode={mode} setMode={setMode} />{changePasswordButton}{logoutButton}</>} />
        <div role="note" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '7px var(--page-gutter)', font: 'var(--type-caption)', color: 'var(--warning-text)', background: 'var(--warning-soft)', borderBottom: '1px solid var(--warning-border)', flexWrap: 'wrap' }}>
          <Icon name={API_ON ? 'server' : 'flask-conical'} size={14} />
          {API_ON ? <span style={{ flex: 1, minWidth: 200 }}>{me ? 'Đang đăng nhập: ' + me.fullName + ' (' + me.code + ') — ' : 'Chế độ API — '}{OPPS ? 'khách hàng, hoạt động, công việc và cơ hội' : 'khách hàng, hoạt động và công việc'} lấy từ máy chủ. Các mô-đun khác {API_UNSUPPORTED_NOTE}; không hiển thị dữ liệu minh hoạ.</span>
            : <span style={{ flex: 1, minWidth: 200 }}>Bản demo giao diện — toàn bộ khách hàng và số liệu là <b>dữ liệu minh hoạ</b>, không phải hồ sơ kinh doanh thực tế. Thay đổi chỉ lưu trên trình duyệt này.</span>}
          {API_ON ? null : <DataTools ui={ui} getDb={() => dbRef.current} onRestoreText={(text) => { const next = parseBackupFile(text); backupNow('auto-restore'); replaceDb(next); }} onReset={() => { backupNow('auto-reset'); replaceDb(seedV2()); }} />}
        </div>
        {boot.report.error && ro ? <div role="alert" style={{ padding: '8px var(--page-gutter)', font: 'var(--type-caption)', color: 'var(--error-text)', background: 'var(--error-soft)', borderBottom: '1px solid var(--error-border)' }}><b>Chế độ chỉ đọc — không ghi dữ liệu.</b> {boot.report.error} Có thể dùng "Nhập sao lưu" hoặc "Khôi phục dữ liệu mẫu" (có sao lưu tự động) để tiếp tục.</div> : null}
        <div key={route.page + (route.id || route.sub || '')} style={{ padding: 'var(--page-gutter)', maxWidth: 'var(--content-max)', margin: '0 auto', animation: 'sg-fade-up var(--dur-page) var(--ease-out)' }}>{body}</div>
      </main>
      <SearchResults q={q} db={db} api={CUSTOMER_API} onPick={(id) => { setQ(''); navigate('/customers/' + id); }} />
      {chat && !API_ON ? (
        <div style={{ position: 'fixed', right: 16, top: 16, bottom: 16, width: 'min(420px, calc(100% - 32px))', zIndex: 66, animation: 'sg-toast-in var(--dur-slow) var(--ease-out)' }}>
          <ChatPanel height="100%" onClose={() => setChat(false)} agent={{ name: 'Trợ lý SISCOM', role: 'AI tổng hợp · bản demo', icon: 'sparkles' }}
            suggestions={['Khách hàng nào cần chăm sóc tuần này?', 'Tóm tắt công nợ quá hạn']}
            messages={[{ from: 'agent', text: 'Đây là trợ lý mô phỏng trong bản demo — câu trả lời được soạn sẵn từ dữ liệu minh hoạ, chưa kết nối mô hình AI thực.', time: '08:30' }]}
            onSend={(t) => new Promise((r) => setTimeout(() => r(/công nợ|nợ/i.test(t)
              ? { text: 'Theo dữ liệu minh hoạ: 6 hoá đơn quá hạn, tổng 2,1 tỷ. Lớn nhất là Sông Xanh Land (820 triệu, quá hạn 25 ngày).', sources: 'Nguồn: dữ liệu demo' }
              : { text: 'Theo dữ liệu minh hoạ: nên ưu tiên Hoàng Gia Riverside (cơ hội 12,6 tỷ đang đàm phán) và BV An Khang (báo giá chờ duyệt).', sources: 'Nguồn: dữ liệu demo' }), 1000))} />
        </div>
      ) : null}
      {session ? <ChangePasswordDialog open={pwOpen} session={session} onClose={() => setPwOpen(false)} onDone={() => { setPwOpen(false); toast({ tone: 'success', title: CHANGE_PASSWORD_UI_TEXT.title, message: CHANGE_PASSWORD_UI_TEXT.success }); }} /> : null}
      <Modal open={!!dlg} onClose={closeDlg} size="sm" icon={dlg && dlg.icon} tone={dlg && dlg.tone} title={dlg ? dlg.title : ''} description={dlg && dlg.description}
        footer={dlg ? <><Button variant="secondary" onClick={closeDlg}>{dlg.cancelLabel || 'Huỷ'}</Button><Button variant={dlg.tone === 'error' ? 'danger' : 'primary'} onClick={() => { const f = dlg.onConfirm; setDlg(null); f && f(); }}>{dlg.confirmLabel || 'Xác nhận'}</Button></> : null} />
      <div className="sg-toast-stack">{toasts.map((t) => <Toast key={t.id} {...t} onClose={() => setToasts((l) => l.filter((x) => x.id !== t.id))} />)}</div>
    </div>
  );
}
export default SiscomCrmApp;
