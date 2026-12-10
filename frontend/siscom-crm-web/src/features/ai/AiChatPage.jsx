// R1-7a — trang "Hỏi AI" (#/ai, #/ai/:id) trên API /ai (R1-5b-2). Máy tính: hai cột (danh sách | trò chuyện); điện thoại: hai màn hình.
// Không lưu gì trên trình duyệt; không hiện chi phí, token hay model. Giao diện chỉ là cổng tiện dụng: máy chủ kiểm quyền, kiểm câu hỏi và hạn mức.
import React from 'react';
import { Button, EmptyState, Icon, IconButton } from '../../ds/index.js';
import { ChatPanel } from '../../ds/ai/ChatPanel.jsx';
import { useCustomerApiState } from '../customers/useCustomerApi.js';
import * as U from '../../data/util.js';
import { AI_HIDDEN_TEXT, AI_INPUT_COUNTER_FROM, AI_INPUT_MAX, AI_PLACEHOLDER, AI_WARNING, toPanelMessages } from './aiChatModel.js';

const CAPTION = { font: 'var(--type-caption)', color: 'var(--text-3)' };
const Card = ({ children, style }) => <div className="sg-card sg-solid" style={style}>{children}</div>;
// Lỗi khi ĐỌC (danh sách Agent / cuộc trò chuyện): câu chữ riêng, không dùng câu của lượt hỏi.
const loadErrorText = (err) => (err && err.action === 'network' ? 'Không kết nối được máy chủ.' : err && err.action === 'auth' ? err.message : 'Máy chủ chưa trả được dữ liệu.');

// Trang "không có quyền" (gõ thẳng #/ai khi máy chủ không cấp quyền dùng Agent nào): KHÔNG gọi máy chủ.
export function AiNoAccess({ ui }) {
  return <Card><EmptyState icon="lock" title="Không có quyền dùng AI" description="Tài khoản của bạn chưa được cấp quyền dùng Agent AI nào." action={<Button variant="secondary" onClick={() => ui.navigate('/customers')}>Về danh sách khách hàng</Button>} /></Card>;
}

export function AiChatRoute({ ui, convId = null, invalid = false, allowed }) {
  const ai = ui && ui.customerApi ? ui.customerApi.ai : null;
  if (!allowed || !ai) return <AiNoAccess ui={ui} />;
  return <AiChatPage ui={ui} ai={ai} convId={convId} invalid={invalid} />;
}

function WarningNote() {
  return (
    <div role="note" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', borderRadius: 10, background: 'var(--warning-soft)', border: '1px solid var(--warning-border)', color: 'var(--warning-text)', font: 'var(--type-caption)' }}>
      <Icon name="shield-alert" size={15} /><span><b>Lưu ý:</b> {AI_WARNING}</span>
    </div>
  );
}

function AiChatPage({ ui, ai, convId, invalid }) {
  const st = useCustomerApiState(ai);
  const [draft, setDraft] = React.useState(''); // câu hỏi đang soạn: chỉ trong bộ nhớ của trang, giữ qua lần đổi cuộc trò chuyện
  const mobile = !!ui.mobile;
  const chatScreen = !!convId || !!invalid;
  const showList = !mobile || !chatScreen;
  const showChat = !mobile || chatScreen;
  const ready = st.agents.status === 'ready';
  React.useEffect(() => { ai.loadAgents(); }, [ai]);
  React.useEffect(() => { if (ready && showList) ai.loadConversations(); }, [ai, ready, showList]);
  React.useEffect(() => { if (ready && convId) ai.open(convId); }, [ai, ready, convId]);

  if (st.agents.status === 'idle' || st.agents.status === 'loading') return <Card><EmptyState compact icon="loader" title="Đang tải AI…" /></Card>;
  if (st.agents.status === 'off') {
    return <Card><EmptyState icon="power-off" title="AI chưa được bật trên máy chủ này" description="Quản trị cần bật AI trên máy chủ trước khi dùng. Trang này không gửi thêm yêu cầu nào." action={<Button variant="secondary" onClick={() => ui.navigate('/customers')}>Về danh sách khách hàng</Button>} /></Card>;
  }
  if (st.agents.status === 'error') {
    return <Card><EmptyState kind="error" title="Không tải được danh sách Agent" description={loadErrorText(st.agents.error)} action={<Button icon="refresh-cw" onClick={() => ai.loadAgents()}>Tải lại</Button>} /></Card>;
  }
  const agents = st.agents.items;
  if (!agents.length) return <Card><EmptyState icon="bot" title="Chưa có Agent nào cho tài khoản này" description="Máy chủ chưa cấp cho bạn Agent AI nào. Hãy liên hệ quản trị." /></Card>;

  const byCode = Object.fromEntries(agents.map((a) => [a.code, a]));
  const startNew = async (code) => { const r = await ai.create(code); if (r.ok) ui.navigate('/ai/' + r.id); };
  const list = showList ? <ConversationList ui={ui} ai={ai} st={st} agents={agents} byCode={byCode} convId={convId} onNew={startNew} /> : null;
  const chat = showChat ? <ChatPane ui={ui} ai={ai} st={st} convId={convId} invalid={invalid} byCode={byCode} draft={draft} setDraft={setDraft} mobile={mobile} onNew={startNew} /> : null;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <WarningNote />
      {mobile
        ? <div style={{ height: 'calc(100vh - 250px)', minHeight: 400, display: 'flex', flexDirection: 'column' }}>{list || chat}</div>
        : <div style={{ display: 'grid', gridTemplateColumns: 'minmax(220px, 300px) minmax(0, 1fr)', gap: 16, height: 'calc(100vh - 230px)', minHeight: 460 }}>{list}{chat}</div>}
    </div>
  );
}

function ConversationList({ ui, ai, st, agents, byCode, convId, onNew }) {
  const items = st.list.items;
  const anyEnabled = agents.some((a) => a.isEnabled);
  return (
    <aside className="sg-card sg-solid" aria-label="Danh sách cuộc trò chuyện" style={{ display: 'flex', flexDirection: 'column', minHeight: 0, height: '100%', overflow: 'hidden' }}>
      <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 8, borderBottom: '1px solid var(--border-subtle)' }}>
        <div style={{ font: 'var(--fw-semibold) var(--fs-sm)/18px var(--font-sans)' }}>Cuộc trò chuyện của tôi</div>
        {agents.map((a) => (
          <Button key={a.code} variant="ai" size="sm" icon="message-square-plus" block disabled={!a.isEnabled || st.creating} onClick={() => onNew(a.code)}>
            {agents.length > 1 ? 'Cuộc trò chuyện mới · ' + a.name : 'Cuộc trò chuyện mới'}
          </Button>
        ))}
        {!anyEnabled ? <div style={CAPTION}>Agent đang tắt — chưa mở được cuộc trò chuyện mới.</div> : null}
        {st.createError ? <div role="alert" style={{ ...CAPTION, color: 'var(--error-text)' }}>{st.createError.message}</div> : null}
      </div>
      <div className="sg-scroll" style={{ flex: 1, overflow: 'auto', padding: 6, display: 'flex', flexDirection: 'column', gap: 2 }}>
        {st.list.status === 'loading' && !items.length ? <div style={{ ...CAPTION, padding: 10 }}>Đang tải…</div> : null}
        {st.list.status === 'error' ? (
          <div role="alert" style={{ ...CAPTION, color: 'var(--error-text)', padding: 10 }}>
            Không tải được danh sách cuộc trò chuyện. {loadErrorText(st.list.error)}
            <div style={{ marginTop: 6 }}><Button size="sm" variant="secondary" icon="refresh-cw" onClick={() => ai.loadConversations()}>Tải lại danh sách</Button></div>
          </div>
        ) : null}
        {st.list.status === 'ready' && !items.length ? <div style={{ ...CAPTION, padding: 10 }}>Chưa có cuộc trò chuyện nào.</div> : null}
        {items.map((c) => (
          <button key={c.id} type="button" data-conv={c.id} className="sg-menu__item" aria-current={c.id === convId ? 'true' : undefined} data-active={c.id === convId ? 'true' : undefined}
            onClick={() => ui.navigate('/ai/' + c.id)} style={{ border: 0, background: c.id === convId ? 'var(--surface-hover)' : 'transparent', textAlign: 'left', width: '100%' }}>
            <Icon name="message-square" size={16} />
            <span style={{ minWidth: 0, flex: 1 }}>
              <span style={{ display: 'block', fontWeight: 500, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.title || 'Cuộc trò chuyện ' + U.dtVN(c.createdAt)}</span>
              <span style={{ display: 'block', ...CAPTION }}>{(byCode[c.agentCode] ? byCode[c.agentCode].name : c.agentCode) + ' · ' + U.dtVN(c.lastMessageAt)}</span>
            </span>
          </button>
        ))}
      </div>
    </aside>
  );
}

// Thông báo lỗi trên ô nhập, kèm đúng một nút theo hành động (kế hoạch 2.1.7). Không có nút "gửi lại" nào: người dùng tự gửi.
function ErrorBar({ err, creating, agentEnabled, onNew, onReload, onBack }) {
  const soft = err.action === 'edit' || err.action === 'edit_approved' || err.action === 'lock';
  const tone = soft ? 'warning' : 'error';
  let action = null;
  if (err.action === 'new_conversation') action = <Button size="sm" variant="ai" icon="message-square-plus" disabled={creating || !agentEnabled} onClick={onNew}>Mở cuộc trò chuyện mới</Button>;
  else if (err.action === 'reload' || err.action === 'failed' || err.action === 'network') action = <Button size="sm" variant="secondary" icon="refresh-cw" onClick={onReload}>Tải lại cuộc trò chuyện</Button>;
  else if (err.action === 'back') action = <Button size="sm" variant="secondary" icon="arrow-left" onClick={onBack}>Về danh sách</Button>;
  return (
    <div role="alert" style={{ display: 'flex', alignItems: 'flex-start', gap: 8, padding: '8px 10px', borderRadius: 10, background: 'var(--' + tone + '-soft)', border: '1px solid var(--' + tone + '-border)', color: 'var(--' + tone + '-text)', font: 'var(--type-caption)' }}>
      <Icon name={soft ? 'triangle-alert' : 'circle-alert'} size={15} />
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'flex-start' }}><span>{err.message}</span>{action}</div>
    </div>
  );
}

function ChatPane({ ui, ai, st, convId, invalid, byCode, draft, setDraft, mobile, onNew }) {
  const fill = { height: '100%', minHeight: 0 };
  const toList = () => ui.navigate('/ai');
  const notFound = (msg) => <Card style={fill}><EmptyState kind="search" title="Không tìm thấy cuộc trò chuyện" description={msg || 'Cuộc trò chuyện không tồn tại, đã bị xoá hoặc không thuộc về bạn.'} action={<Button variant="secondary" icon="arrow-left" onClick={toList}>Về danh sách</Button>} /></Card>;
  if (invalid) return notFound();
  if (!convId) return <Card style={fill}><EmptyState icon="sparkles" title="Chọn một cuộc trò chuyện" description="Chọn cuộc trò chuyện ở cột bên trái hoặc mở cuộc trò chuyện mới." /></Card>;
  const c = st.conv;
  if (c.id !== convId || (!c.data && c.status !== 'error')) return <Card style={fill}><EmptyState compact icon="loader" title="Đang tải cuộc trò chuyện…" /></Card>;
  if (!c.data) {
    if (c.error && c.error.action === 'back') return notFound(c.error.message);
    return <Card style={fill}><EmptyState kind="error" title="Không tải được cuộc trò chuyện" description={loadErrorText(c.error)} action={<Button icon="refresh-cw" onClick={() => ai.reload()}>Tải lại cuộc trò chuyện</Button>} /></Card>;
  }

  const agent = byCode[c.data.agentCode] || { code: c.data.agentCode, name: 'Agent', isEnabled: false };
  const err = st.sendError || (c.status === 'error' ? { action: c.error && c.error.action === 'back' ? 'back' : 'reload', message: 'Không tải lại được cuộc trò chuyện. ' + loadErrorText(c.error) } : null);
  const locked = ai.isLocked();
  let disabledReason = '';
  if (!agent.isEnabled) disabledReason = byCode[c.data.agentCode] ? 'Agent đang tắt — chưa gửi được câu hỏi.' : 'Agent của cuộc trò chuyện này hiện không dùng được.';
  else if (locked && st.lock && (!err || err.message !== st.lock.message)) disabledReason = st.lock.message;
  const over = draft.length > AI_INPUT_MAX;
  const counter = draft.length >= AI_INPUT_COUNTER_FROM
    ? <div style={{ ...CAPTION, textAlign: 'right', color: over ? 'var(--error-text)' : 'var(--text-3)' }}>{draft.length.toLocaleString('vi-VN')} / {AI_INPUT_MAX.toLocaleString('vi-VN')} ký tự</div>
    : null;
  const onSubmit = async (v) => { const r = await ai.send(convId, v); if (r && r.ok) setDraft(''); };
  return (
    <div style={fill}>
      <ChatPanel controlled variant="solid" height="100%"
        agent={{ name: agent.name, role: agent.isEnabled ? 'Sẵn sàng' : 'Agent đang tắt', icon: 'sparkles' }} agentStatus={agent.isEnabled ? 'active' : 'paused'}
        messages={toPanelMessages(c.data.messages)} hiddenText={AI_HIDDEN_TEXT} emptyText="Chưa có tin nào. Hãy đặt câu hỏi đầu tiên."
        value={draft} onValueChange={(v) => { setDraft(v); ai.editedAfterError(); }} onSubmit={onSubmit}
        busy={st.sending} inputDisabled={!agent.isEnabled || locked} disabledReason={disabledReason} placeholder={AI_PLACEHOLDER} enterToSend={!mobile}
        headerAction={mobile ? <IconButton icon="arrow-left" label="Về danh sách cuộc trò chuyện" onClick={toList} /> : null}
        alert={err ? <ErrorBar err={err} creating={st.creating} agentEnabled={agent.isEnabled} onNew={() => onNew(agent.code)} onReload={() => ai.reload()} onBack={toList} /> : null}
        counter={counter}
        notice={<div style={{ ...CAPTION, textAlign: 'center' }}>{mobile ? 'AI có thể sai sót — hãy kiểm tra lại.' : 'AI có thể sai sót — hãy kiểm tra lại câu trả lời trước khi dùng. Enter để gửi, Shift+Enter để xuống dòng.'}</div>} />
    </div>
  );
}
