import { randomUUID } from 'node:crypto';
import { BudgetRule, applicableBudgets, chargeableMicroUsd, costMicroUsd, countsAsRun, decideBudget, maxBillableAttempts, periodStart, reserveMicroUsd } from './budget';
import { MAX_SOURCE_REFS, Provenance, SourceRef, mergeProvenance, normalizeClasses, normalizeSourceRefs, sealProvenance, unionClasses } from './data-policy';

const ref = (type: SourceRef['type'] = 'customer'): SourceRef => ({ type, id: randomUUID() });

describe('lớp dữ liệu và đối tượng nguồn', () => {
  it('hợp lớp dữ liệu: bỏ trùng, thứ tự cố định', () => {
    expect(unionClasses(['SELLING_PRICE', 'CUSTOMER_DATA'], ['CUSTOMER_DATA', 'PUBLIC_KNOWLEDGE'])).toEqual(['PUBLIC_KNOWLEDGE', 'CUSTOMER_DATA', 'SELLING_PRICE']);
  });

  it('lớp không thuộc bảy lớp thì cả danh sách bị từ chối', () => {
    expect(normalizeClasses(['CUSTOMER_DATA', 'SECRET'])).toBeNull();
    expect(normalizeClasses('CUSTOMER_DATA')).toBeNull();
    expect(normalizeClasses(['constructor'])).toBeNull();
  });

  it('đối tượng nguồn: bỏ trùng; sai loại, sai mã, thừa trường, vượt số tối đa đều bị từ chối', () => {
    const a = ref();
    expect(normalizeSourceRefs([a, { ...a }])).toEqual([a]);
    expect(normalizeSourceRefs([{ type: 'employee', id: a.id }])).toBeNull();
    expect(normalizeSourceRefs([{ type: 'customer', id: 'khong-phai-uuid' }])).toBeNull();
    expect(normalizeSourceRefs([{ ...a, name: 'x' }])).toBeNull();
    expect(normalizeSourceRefs(null)).toBeNull();
    expect(normalizeSourceRefs(Array.from({ length: MAX_SOURCE_REFS }, () => ref()))).toHaveLength(MAX_SOURCE_REFS);
    expect(normalizeSourceRefs(Array.from({ length: MAX_SOURCE_REFS + 1 }, () => ref()))).toBeNull();
  });

  it('có CUSTOMER_DATA mà không có đối tượng nguồn thì không được tái dùng (luật cơ sở dữ liệu cũng chặn)', () => {
    expect(sealProvenance({ dataClasses: ['CUSTOMER_DATA'], sourceRefs: [], isReusable: true }).isReusable).toBe(false);
    expect(sealProvenance({ dataClasses: ['CUSTOMER_DATA'], sourceRefs: [ref()], isReusable: true }).isReusable).toBe(true);
    expect(sealProvenance({ dataClasses: ['PUBLIC_KNOWLEDGE'], sourceRefs: [], isReusable: true }).isReusable).toBe(true);
  });

  it('nội dung phái sinh thừa hưởng toàn bộ nguồn; một phần không tái dùng được thì cả kết quả không tái dùng được', () => {
    const a = ref();
    const b = ref('quote');
    const p1: Provenance = { dataClasses: ['CUSTOMER_DATA'], sourceRefs: [a], isReusable: true };
    const p2: Provenance = { dataClasses: ['SELLING_PRICE'], sourceRefs: [b, a], isReusable: true };
    expect(mergeProvenance([p1, p2])).toEqual({ dataClasses: ['CUSTOMER_DATA', 'SELLING_PRICE'], sourceRefs: [a, b], isReusable: true });
    expect(mergeProvenance([p1, { ...p2, isReusable: false }]).isReusable).toBe(false);
    expect(mergeProvenance([])).toEqual({ dataClasses: [], sourceRefs: [], isReusable: true });
  });

  it('hợp nguồn vượt số tối đa: không làm rơi bớt nguồn mà đánh dấu không tái dùng', () => {
    const many = (n: number): Provenance => ({ dataClasses: ['CUSTOMER_DATA'], sourceRefs: Array.from({ length: n }, () => ref()), isReusable: true });
    const merged = mergeProvenance([many(MAX_SOURCE_REFS), many(1)]);
    expect(merged.isReusable).toBe(false);
    expect(merged.sourceRefs).toEqual([]);
  });
});

describe('chi phí ước tính', () => {
  const price = { inputMicroUsdPerMtok: 2_000_000n, outputMicroUsdPerMtok: 10_000_000n };

  it('tính bằng số nguyên và làm tròn lên', () => {
    expect(costMicroUsd(price, 1_000_000, 0)).toBe(2_000_000n);
    expect(costMicroUsd(price, 1_253, 292)).toBe(5_426n);
    expect(costMicroUsd({ inputMicroUsdPerMtok: 1n, outputMicroUsdPerMtok: 0n }, 1, 0)).toBe(1n);
    expect(costMicroUsd(price, 0, 0)).toBe(0n);
  });

  it('từ chối số token không nguyên hoặc âm, đơn giá âm', () => {
    expect(() => costMicroUsd(price, -1, 0)).toThrow(RangeError);
    expect(() => costMicroUsd(price, 1.5, 0)).toThrow(RangeError);
    expect(() => costMicroUsd({ inputMicroUsdPerMtok: -1n, outputMicroUsdPerMtok: 0n }, 1, 1)).toThrow(RangeError);
  });

  it('phần giữ chỗ = số lời gọi tối đa × lời gọi đắt nhất trong các model có thể dùng', () => {
    const cheap = { inputMicroUsdPerMtok: 1_000_000n, outputMicroUsdPerMtok: 1_000_000n };
    const o = { maxCalls: 4, maxInputTokensPerCall: 64_000, maxOutputTokensPerCall: 500 };
    expect(reserveMicroUsd([price], o)).toBe(4n * (128_000n + 5_000n));
    expect(reserveMicroUsd([cheap, price], o)).toBe(reserveMicroUsd([price], o));
    expect(() => reserveMicroUsd([], o)).toThrow(RangeError);
  });

  it('PR284-R1-COST-01 — số lần gửi có thể bị tính tiền gồm cả lần chuyển model dự phòng và các lần adapter tự gửi lại', () => {
    expect(maxBillableAttempts({ maxToolRounds: 3, hasFallback: false, attemptsPerCall: 1 })).toBe(4);
    expect(maxBillableAttempts({ maxToolRounds: 3, hasFallback: true, attemptsPerCall: 1 })).toBe(5);
    expect(maxBillableAttempts({ maxToolRounds: 3, hasFallback: true, attemptsPerCall: 3 })).toBe(15);
    expect(maxBillableAttempts({ maxToolRounds: 0, hasFallback: false, attemptsPerCall: 3 })).toBe(3);
    expect(() => maxBillableAttempts({ maxToolRounds: 1, hasFallback: false, attemptsPerCall: 0 })).toThrow(RangeError);
    expect(() => maxBillableAttempts({ maxToolRounds: -1, hasFallback: false, attemptsPerCall: 1 })).toThrow(RangeError);
  });

  it('số tiền một lượt chiếm trong hạn mức theo trạng thái (mục 3.6a)', () => {
    const base = { costMicroUsd: 100n, reservedCostMicroUsd: 500n, reconciledCostMicroUsd: null, costUncertain: false };
    expect(chargeableMicroUsd({ ...base, status: 'RUNNING' })).toBe(500n);
    expect(chargeableMicroUsd({ ...base, status: 'SUCCEEDED' })).toBe(100n);
    expect(chargeableMicroUsd({ ...base, status: 'FAILED' })).toBe(100n);
    expect(chargeableMicroUsd({ ...base, status: 'TIMED_OUT' })).toBe(500n);
    expect(chargeableMicroUsd({ ...base, status: 'ABANDONED', costMicroUsd: 900n })).toBe(900n);
    expect(chargeableMicroUsd({ ...base, status: 'REFUSED_BUDGET' })).toBe(0n);
    expect(chargeableMicroUsd({ ...base, status: 'TIMED_OUT', reconciledCostMicroUsd: 0n })).toBe(0n);
    // PR284-R1-COST-02: chi phí chưa xác định thì phần giữ chỗ không được nhả, dù lượt đã đóng FAILED hay SUCCEEDED.
    expect(chargeableMicroUsd({ ...base, status: 'FAILED', costUncertain: true })).toBe(500n);
    expect(chargeableMicroUsd({ ...base, status: 'SUCCEEDED', costUncertain: true })).toBe(500n);
    expect(chargeableMicroUsd({ ...base, status: 'FAILED', costUncertain: true, costMicroUsd: 700n })).toBe(700n);
    expect(chargeableMicroUsd({ ...base, status: 'FAILED', costUncertain: true, reconciledCostMicroUsd: 120n })).toBe(120n);
    expect(countsAsRun('REFUSED_BUDGET')).toBe(false);
    expect(countsAsRun('FAILED')).toBe(true);
  });
});

describe('hạn mức', () => {
  const emp = randomUUID();
  const other = randomUUID();
  const rule = (o: Partial<BudgetRule>): BudgetRule => ({ id: randomUUID(), scopeType: 'GLOBAL', agentCode: null, employeeId: null, period: 'MONTH', maxCostMicroUsd: null, maxRuns: null, ...o });
  const who = { agentCode: 'sales', employeeId: emp };
  const none = (): { costMicroUsd: bigint; runs: number } => ({ costMicroUsd: 0n, runs: 0 });

  it('không có dòng toàn hệ thống thì từ chối chạy (R1-QĐ-05)', () => {
    expect(applicableBudgets([], who)).toBeNull();
    expect(decideBudget([rule({ scopeType: 'AGENT', agentCode: 'sales', maxRuns: 10 })], who, none, 1n)).toEqual({ ok: false, reason: 'NO_GLOBAL_BUDGET', ruleId: null });
  });

  it('chọn đúng dòng: toàn hệ thống, đúng Agent, dòng riêng của nhân viên thay dòng mặc định theo từng kỳ', () => {
    const g = rule({ maxRuns: 100 });
    const agentSales = rule({ scopeType: 'AGENT', agentCode: 'sales', maxRuns: 50 });
    const agentKb = rule({ scopeType: 'AGENT', agentCode: 'knowledge', maxRuns: 50 });
    const defDay = rule({ scopeType: 'EMPLOYEE_DEFAULT', period: 'DAY', maxRuns: 5 });
    const defMonth = rule({ scopeType: 'EMPLOYEE_DEFAULT', period: 'MONTH', maxRuns: 20 });
    const ownDay = rule({ scopeType: 'EMPLOYEE', employeeId: emp, period: 'DAY', maxRuns: 9 });
    const otherDay = rule({ scopeType: 'EMPLOYEE', employeeId: other, period: 'DAY', maxRuns: 1 });
    const got = applicableBudgets([g, agentSales, agentKb, defDay, defMonth, ownDay, otherDay], who);
    expect(new Set(got)).toEqual(new Set([g, agentSales, ownDay, defMonth]));
    expect(got).toHaveLength(4);
  });

  it('vượt trần chi phí (có tính phần giữ chỗ) hoặc trần số lượt thì từ chối, kèm mã dòng', () => {
    const g = rule({ maxCostMicroUsd: 1_000n, maxRuns: 3 });
    expect(decideBudget([g], who, () => ({ costMicroUsd: 400n, runs: 2 }), 600n)).toEqual({ ok: true });
    expect(decideBudget([g], who, () => ({ costMicroUsd: 401n, runs: 2 }), 600n)).toEqual({ ok: false, reason: 'BUDGET_EXCEEDED', ruleId: g.id });
    expect(decideBudget([g], who, () => ({ costMicroUsd: 0n, runs: 3 }), 1n)).toEqual({ ok: false, reason: 'BUDGET_EXCEEDED', ruleId: g.id });
  });

  it('dòng hẹp hơn chặn được dù dòng toàn hệ thống còn dư', () => {
    const g = rule({ maxCostMicroUsd: 1_000_000n });
    const own = rule({ scopeType: 'EMPLOYEE', employeeId: emp, period: 'DAY', maxRuns: 1 });
    const d = decideBudget([g, own], who, (r) => (r.id === own.id ? { costMicroUsd: 0n, runs: 1 } : none()), 1n);
    expect(d).toEqual({ ok: false, reason: 'BUDGET_EXCEEDED', ruleId: own.id });
  });

  it('đầu kỳ tính theo giờ Việt Nam', () => {
    // 08/12/2026 00:30 giờ Việt Nam = 07/12/2026 17:30 UTC.
    const t = new Date('2026-12-07T17:30:00.000Z');
    expect(periodStart('DAY', t).toISOString()).toBe('2026-12-07T17:00:00.000Z');
    expect(periodStart('MONTH', t).toISOString()).toBe('2026-11-30T17:00:00.000Z');
    // 30/11/2026 23:59 giờ Việt Nam vẫn thuộc tháng 11.
    expect(periodStart('MONTH', new Date('2026-11-30T16:59:00.000Z')).toISOString()).toBe('2026-10-31T17:00:00.000Z');
  });
});
