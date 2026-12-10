import { randomUUID } from 'node:crypto';
import type { Actor } from '../../../../common/auth/actor';
import { AgentRunDeps, AgentRunResult, runAgentTurn } from '../../execution/agent-run';
import type { SourceRef } from '../../execution/data-policy';
import { MemoryWorld, agentVersion, modelRef } from '../../execution/testing/memory-ports';
import { ToolRegistry } from '../../execution/tool';
import { AiProviderRegistry } from '../ai-provider';
import { FakeAiProvider, decodeFakeWire } from './fake.adapter';

// T17 (docs/SISCOM_AI_R1_DB_PLAN.md mục 3.12, 7.1): đổi nhà cung cấp giữa chừng một cuộc trò chuyện.
// Tệp này nằm trong thư mục adapters vì nó dùng adapter giả cụ thể với hai định dạng dây khác hẳn nhau (bài kiểm tĩnh T16
// cấm tệp ngoài thư mục này import adapter cụ thể).

describe('T17 — đổi nhà cung cấp giữa cuộc trò chuyện', () => {
  it('lịch sử (có cả lời gọi công cụ) được gửi nguyên vẹn sang nhà cung cấp mới; dữ liệu đã lưu không đổi một byte', async () => {
    const w = new MemoryWorld();
    const actor: Actor = { employeeId: randomUUID(), departmentId: null };
    const ref: SourceRef = { type: 'customer', id: randomUUID() };
    w.grant(actor.employeeId, 'ai.sales.use');
    w.grant(actor.employeeId, 'customer.read', 'OWN');
    // Như cổng thật: người dùng được Agent xem được INTERNAL_KNOWLEDGE; tin chưa phân loại xem như lớp này (PR290-R1-SEC-03).
    w.allowClasses(actor.employeeId, ['INTERNAL_KNOWLEDGE', 'CUSTOMER_DATA']);
    w.setReaders(ref, [actor.employeeId]);
    w.budgets = [{ id: 'g', scopeType: 'GLOBAL', agentCode: null, employeeId: null, period: 'MONTH', maxCostMicroUsd: 1_000_000_000n, maxRuns: null }];
    const conv = w.addConversation('sales', actor.employeeId);

    const tools = new ToolRegistry();
    tools.register<{ q: string }>({
      code: 'crm.customer_search',
      description: 'Tìm khách hàng',
      inputSchema: { type: 'object', properties: { q: { type: 'string' } } },
      permissionCode: 'customer.read',
      dataClasses: ['CUSTOMER_DATA'],
      hasSideEffects: false,
      parseArgs: (input) => (typeof input.q === 'string' ? { q: input.q } : null),
      execute: async () => ({ output: 'Công ty Thử Nghiệm A — "ngoặc kép", xuống\ndòng, ký tự đặc biệt ≥ ½', dataClasses: ['CUSTOMER_DATA'], sourceRefs: [ref], rowCount: 1 }),
    });

    const alpha = new FakeAiProvider({ key: 'nha-a', wire: 'alpha', script: [{ text: 'Để em tra.', toolCalls: [{ name: 'crm_customer_search', input: { q: 'Thử Nghiệm', nested: { n: 1, list: [true, null] } } }] }, { text: 'Có một khách: Công ty Thử Nghiệm A.' }] });
    const beta = new FakeAiProvider({ key: 'nha-b', wire: 'beta', script: [{ text: 'Vâng, vẫn là khách đó.' }] });
    const providers = new AiProviderRegistry();
    providers.register(alpha);
    providers.register(beta);
    const deps: AgentRunDeps = { agents: w.agentPort, conversations: w.conversationPort, access: w, permissions: w, inputGuard: w.inputGuard, runs: w, tools, providers, workerId: 'w-1', now: w.now };
    const ask = (text: string): Promise<AgentRunResult> => runAgentTurn(deps, { actor, agentCode: 'sales', conversationId: conv.id, text, requestId: null });

    // Lượt một với nhà cung cấp A.
    w.agents.set('sales', { code: 'sales', isEnabled: true, currentVersion: agentVersion({ versionNo: 1, toolCodes: ['crm.customer_search'], model: modelRef({ providerKey: 'nha-a', modelId: 'model-a' }) }) });
    expect((await ask('Tìm khách Thử Nghiệm')).status).toBe('SUCCEEDED');
    const hashesBefore = w.messageHashes(conv.id);
    const storedBefore = structuredClone(w.messages);
    expect(hashesBefore).toHaveLength(4);

    // Owner đổi sang nhà cung cấp B bằng một phiên bản cấu hình mới — không chạm vào lịch sử.
    w.agents.set('sales', { code: 'sales', isEnabled: true, currentVersion: agentVersion({ versionNo: 2, toolCodes: ['crm.customer_search'], model: modelRef({ providerKey: 'nha-b', modelId: 'model-b' }) }) });
    const second = await ask('Khách đó còn hoạt động không?');
    expect(second).toMatchObject({ status: 'SUCCEEDED', text: 'Vâng, vẫn là khách đó.', servedModel: 'model-b', costUncertain: false, dataClasses: ['CUSTOMER_DATA'], sourceRefs: [ref] });

    // Nhà cung cấp B nhận đúng lịch sử trung lập của lượt một, kể cả lời gọi công cụ và kết quả.
    const sent = beta.requests[0].messages;
    expect(sent.slice(0, 4)).toEqual(storedBefore.map((m) => m.message));
    expect(sent[4]).toEqual({ role: 'user', parts: [{ type: 'text', text: 'Khách đó còn hoạt động không?' }] });
    // Giải mã bản ghi dây của B ra lại đúng nội dung trung lập: bộ chuyển đổi không làm mất thông tin.
    expect(decodeFakeWire('beta', beta.wirePayloads[0]).messages).toEqual(sent);
    // Định dạng dây của hai nhà cung cấp khác hẳn nhau.
    expect(Array.isArray(alpha.wirePayloads[0])).toBe(false);
    expect(Array.isArray(beta.wirePayloads[0])).toBe(true);

    // Dữ liệu đã lưu của lượt một không đổi một byte.
    expect(w.messageHashes(conv.id).slice(0, 4)).toEqual(hashesBefore);
    expect(w.messages.slice(0, 4)).toEqual(storedBefore);
    // Mỗi lượt ghi đúng nhà cung cấp và model của nó.
    expect([...w.runsById.values()].map((r) => [r.providerKey, r.modelIdText])).toEqual([['nha-a', 'model-a'], ['nha-b', 'model-b']]);
    expect(alpha.requests).toHaveLength(2);
    expect(beta.requests).toHaveLength(1);
  });
});
