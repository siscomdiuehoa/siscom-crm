import { fromMessageContent, normalizeServedModels, provenanceFromDb, providerRequestIdForDb, toDbRole, toMessageContent, unionInOrder } from './store-mapping';
import { needsReconcile, reconcilableByOneRequest, validateReconcileInput } from './reconcile';
import { usageFor } from './run-store';

describe('R1-5b-1 store-mapping — ánh xạ thuần giữa lõi Agent và bảng ai_*', () => {
  it('tin nhắn: vai trò nằm ở cột role, content chỉ giữ parts; đọc lại y nguyên', () => {
    const m = { role: 'assistant' as const, parts: [{ type: 'text' as const, text: 'xin chào' }] };
    expect(toDbRole(m.role)).toBe('ASSISTANT');
    expect(toMessageContent(m)).toEqual({ parts: m.parts });
    expect(fromMessageContent('ASSISTANT', JSON.parse(JSON.stringify(toMessageContent(m))), 1)).toEqual(m);
  });

  it('phiên bản nội dung lạ hoặc sai dạng: KHÔNG sửa hộ (parts không hợp lệ => bộ chạy loại khỏi ngữ cảnh)', () => {
    expect(fromMessageContent('USER', { parts: [] }, 2).parts).toBeUndefined();
    expect(fromMessageContent('USER', [1, 2], 1).parts).toBeUndefined();
    expect(fromMessageContent('USER', null, 1).parts).toBeUndefined();
  });

  it('nguồn gốc đọc từ DB sai dạng: không nguồn và KHÔNG tái dùng (fail-closed)', () => {
    const ref = { type: 'customer', id: '6c000000-0000-4000-8000-000000000031' };
    expect(provenanceFromDb(['CUSTOMER_DATA'], [ref], true)).toEqual({ dataClasses: ['CUSTOMER_DATA'], sourceRefs: [ref], isReusable: true });
    expect(provenanceFromDb(['CUSTOMER_DATA'], [{ type: 'x', id: 'y' }], true)).toEqual({ dataClasses: ['CUSTOMER_DATA'], sourceRefs: [], isReusable: false });
    expect(provenanceFromDb(['LA'], [], true).isReusable).toBe(false);
  });

  it('model thực tế: bỏ giá trị không ghi được và đánh dấu "chưa biết"; không trùng; tối đa 10', () => {
    expect(normalizeServedModels(['a', 'b', 'a'], false)).toEqual({ servedModels: ['a', 'b'], servedModelUnknown: false });
    expect(normalizeServedModels(['a', ' b', '', 'c'.repeat(121), 42], false)).toEqual({ servedModels: ['a'], servedModelUnknown: true });
    expect(normalizeServedModels([], true)).toEqual({ servedModels: [], servedModelUnknown: true });
    const many = Array.from({ length: 12 }, (_v, i) => `m${i}`);
    expect(normalizeServedModels(many, false)).toEqual({ servedModels: many.slice(0, 10), servedModelUnknown: true });
  });

  it('mã yêu cầu của nhà cung cấp dài quá cột thì không ghi (không cắt)', () => {
    expect(providerRequestIdForDb('req_1')).toBe('req_1');
    expect(providerRequestIdForDb('r'.repeat(121))).toBeNull();
    expect(providerRequestIdForDb('')).toBeNull();
    expect(providerRequestIdForDb(null)).toBeNull();
  });

  it('tập lớp dữ liệu của cuộc trò chuyện chỉ thêm, giữ thứ tự', () => {
    expect(unionInOrder(['SELLING_PRICE'], ['CUSTOMER_DATA', 'SELLING_PRICE'])).toEqual(['SELLING_PRICE', 'CUSTOMER_DATA']);
  });
});

describe('R1-5b-1 usageFor — cùng công thức với bản tham chiếu trong bộ nhớ', () => {
  const at = new Date('2026-12-09T03:00:00.000Z');
  const row = (o: Partial<Parameters<typeof usageFor>[1][number]>) => ({ status: 'SUCCEEDED' as const, employeeId: 'e1', agentCode: 'sales', startedAt: at, costMicroUsd: 10n, reservedCostMicroUsd: 100n, reconciledCostMicroUsd: null, costUncertain: false, ...o });
  const rule = (o: Partial<Parameters<typeof usageFor>[0]>) => ({ id: 'r', scopeType: 'GLOBAL' as const, agentCode: null, employeeId: null, period: 'MONTH' as const, maxCostMicroUsd: null, maxRuns: null, ...o });

  it('tính phần giữ chỗ của lượt đang chạy và lượt chi phí chưa chắc; lượt bị từ chối không tính', () => {
    const rows = [row({ status: 'RUNNING' }), row({ costUncertain: true }), row({}), row({ status: 'REFUSED_BUDGET', reservedCostMicroUsd: 0n, costMicroUsd: 0n }), row({ costUncertain: true, reconciledCostMicroUsd: 7n })];
    expect(usageFor(rule({}), rows, { employeeId: 'e1' }, at)).toEqual({ costMicroUsd: 100n + 100n + 10n + 0n + 7n, runs: 4 });
  });

  it('lọc theo Agent, nhân viên, đầu kỳ (giờ Việt Nam)', () => {
    const rows = [row({ agentCode: 'knowledge' }), row({ employeeId: 'e2' }), row({ startedAt: new Date('2026-11-30T16:59:59.000Z') }), row({ startedAt: new Date('2026-11-30T17:00:00.000Z') })];
    expect(usageFor(rule({ scopeType: 'AGENT', agentCode: 'sales' }), rows, { employeeId: 'e1' }, at).runs).toBe(2);
    expect(usageFor(rule({ scopeType: 'EMPLOYEE_DEFAULT' }), rows, { employeeId: 'e1' }, at).runs).toBe(2);
    expect(usageFor(rule({ scopeType: 'EMPLOYEE', employeeId: 'e2' }), rows, { employeeId: 'e1' }, at).runs).toBe(1);
    expect(usageFor(rule({ period: 'DAY' }), rows, { employeeId: 'e1' }, at).runs).toBe(2);
  });
});

describe('R1-5b-1 reconcile — luật thuần', () => {
  it('chỉ lượt đã kết thúc mà chi phí chưa chắc, hoặc hết giờ / bỏ dở, mới cần đối soát', () => {
    expect(needsReconcile({ status: 'SUCCEEDED', costUncertain: true })).toBe(true);
    expect(needsReconcile({ status: 'TIMED_OUT', costUncertain: false })).toBe(true);
    expect(needsReconcile({ status: 'ABANDONED', costUncertain: false })).toBe(true);
    expect(needsReconcile({ status: 'SUCCEEDED', costUncertain: false })).toBe(false);
    expect(needsReconcile({ status: 'RUNNING', costUncertain: true })).toBe(false);
    expect(needsReconcile({ status: 'REFUSED_BUDGET', costUncertain: true })).toBe(false);
  });

  it('kiểm dữ liệu đối soát: số nguyên không âm trong giới hạn cột, ghi chú 1..500 ký tự sau khi cắt khoảng trắng', () => {
    const ok = { runId: 'x', actorEmployeeId: 'y', inputTokens: 1, outputTokens: 2, costMicroUsd: 3n, note: 'ghi chú', at: new Date(), providerRequestId: 'req_1', providerRequestCount: 1 };
    expect(validateReconcileInput(ok)).toBe(true);
    expect(validateReconcileInput({ ...ok, inputTokens: 1.5 })).toBe(false);
    expect(validateReconcileInput({ ...ok, outputTokens: 2_147_483_648 })).toBe(false);
    expect(validateReconcileInput({ ...ok, costMicroUsd: -1n })).toBe(false);
    expect(validateReconcileInput({ ...ok, note: ' '.repeat(3) })).toBe(false);
    expect(validateReconcileInput({ ...ok, note: 'a'.repeat(501) })).toBe(false);
    expect(validateReconcileInput({ ...ok, at: new Date('x') })).toBe(false);
    expect(validateReconcileInput({ ...ok, providerRequestId: '  ' })).toBe(false);
    expect(validateReconcileInput({ ...ok, providerRequestCount: 1.5 })).toBe(false);
  });

  it('PR286-R1-COST-02: chỉ đối soát bằng một mã yêu cầu khi lượt do tiến trình đóng, gửi CHẮC CHẮN đúng 1 lần và có mã yêu cầu', () => {
    const ok = { closedBy: 'WORKER', attempts: 1, attemptsExact: true, providerRequestId: 'req_1' };
    expect(reconcilableByOneRequest(ok)).toBe(true);
    expect(reconcilableByOneRequest({ ...ok, attempts: 2 })).toBe(false);
    expect(reconcilableByOneRequest({ ...ok, attemptsExact: false })).toBe(false);
    expect(reconcilableByOneRequest({ ...ok, closedBy: 'SWEEPER' })).toBe(false);
    expect(reconcilableByOneRequest({ ...ok, providerRequestId: null })).toBe(false);
    expect(reconcilableByOneRequest({ ...ok, attempts: 0 })).toBe(false);
  });
});
