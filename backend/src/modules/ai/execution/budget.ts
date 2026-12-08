// Chi phí ước tính và hạn mức (docs/SISCOM_AI_R1_DB_PLAN.md mục 3.6, 3.6a, 3.9). Chỉ có hàm thuần và số nguyên (bigint):
// lớp lưu trữ (làm sau migration R1-2) dùng đúng các hàm này để quyết định trong giao dịch; không tính tiền bằng số thực.

export interface ModelPrice {
  // Phần triệu USD cho mỗi triệu token.
  inputMicroUsdPerMtok: bigint;
  outputMicroUsdPerMtok: bigint;
}

const MTOK = 1_000_000n;
const ceilDiv = (a: bigint, b: bigint): bigint => (a + b - 1n) / b;
const tokens = (n: number): bigint => {
  if (!Number.isInteger(n) || n < 0) throw new RangeError('token');
  return BigInt(n);
};

// Chi phí ước tính của một lời gọi, làm tròn LÊN (thà tính dư).
export function costMicroUsd(price: ModelPrice, inputTokens: number, outputTokens: number): bigint {
  if (price.inputMicroUsdPerMtok < 0n || price.outputMicroUsdPerMtok < 0n) throw new RangeError('price');
  return ceilDiv(tokens(inputTokens) * price.inputMicroUsdPerMtok + tokens(outputTokens) * price.outputMicroUsdPerMtok, MTOK);
}

// Phần hạn mức giữ chỗ khi lượt bắt đầu = trần chi phí của cả lượt theo cấu hình: số lời gọi tối đa × lời gọi đắt nhất.
export function reserveMicroUsd(prices: readonly ModelPrice[], o: { maxCalls: number; maxInputTokensPerCall: number; maxOutputTokensPerCall: number }): bigint {
  if (!Number.isInteger(o.maxCalls) || o.maxCalls < 1 || prices.length === 0) throw new RangeError('reserve');
  let perCall = 0n;
  for (const p of prices) {
    const c = costMicroUsd(p, o.maxInputTokensPerCall, o.maxOutputTokensPerCall);
    if (c > perCall) perCall = c;
  }
  return perCall * BigInt(o.maxCalls);
}

export const RUN_STATUSES = ['RUNNING', 'SUCCEEDED', 'FAILED', 'REFUSED_BUDGET', 'CANCELLED', 'TIMED_OUT', 'ABANDONED'] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

export interface RunCostView {
  status: RunStatus;
  costMicroUsd: bigint;
  reservedCostMicroUsd: bigint;
  reconciledCostMicroUsd: bigint | null;
}

// Số tiền một lượt chiếm trong hạn mức (mục 3.6a):
//   - đã đối soát: dùng số đối soát;
//   - đang chạy: toàn bộ phần giữ chỗ (nhiều lượt treo không lách được trần);
//   - hết thời gian / bị bỏ dở mà chưa đối soát: số lớn hơn giữa chi phí đã biết và phần giữ chỗ (thà tính dư);
//   - bị từ chối vì hạn mức: 0 (chưa gọi nhà cung cấp);
//   - còn lại: chi phí đã ghi.
export function chargeableMicroUsd(run: RunCostView): bigint {
  if (run.reconciledCostMicroUsd !== null) return run.reconciledCostMicroUsd;
  if (run.status === 'RUNNING') return run.reservedCostMicroUsd;
  if (run.status === 'REFUSED_BUDGET') return 0n;
  if (run.status === 'TIMED_OUT' || run.status === 'ABANDONED') return run.costMicroUsd > run.reservedCostMicroUsd ? run.costMicroUsd : run.reservedCostMicroUsd;
  return run.costMicroUsd;
}

// Lượt bị từ chối vì hạn mức không tính vào trần số lượt hỏi.
export const countsAsRun = (status: RunStatus): boolean => status !== 'REFUSED_BUDGET';

export type BudgetScope = 'GLOBAL' | 'AGENT' | 'EMPLOYEE_DEFAULT' | 'EMPLOYEE';
export type BudgetPeriod = 'DAY' | 'MONTH';

// Chỉ các dòng ĐANG BẬT được đưa vào đây.
export interface BudgetRule {
  id: string;
  scopeType: BudgetScope;
  agentCode: string | null;
  employeeId: string | null;
  period: BudgetPeriod;
  maxCostMicroUsd: bigint | null;
  maxRuns: number | null;
}

export interface BudgetUsage {
  costMicroUsd: bigint;
  runs: number;
}

export type BudgetDecision = { ok: true } | { ok: false; reason: 'NO_GLOBAL_BUDGET' | 'BUDGET_EXCEEDED'; ruleId: string | null };

// Các dòng hạn mức áp cho một lượt: toàn hệ thống, Agent đó, và nhân viên đó. Với mỗi kỳ, dòng riêng của nhân viên
// thay cho dòng mặc định của nhân viên. Trả null khi không có dòng toàn hệ thống nào (R1-QĐ-05: không có trần = không chạy).
export function applicableBudgets(rules: readonly BudgetRule[], who: { agentCode: string; employeeId: string }): BudgetRule[] | null {
  const global = rules.filter((r) => r.scopeType === 'GLOBAL');
  if (global.length === 0) return null;
  const agent = rules.filter((r) => r.scopeType === 'AGENT' && r.agentCode === who.agentCode);
  const own = rules.filter((r) => r.scopeType === 'EMPLOYEE' && r.employeeId === who.employeeId);
  const ownPeriods = new Set(own.map((r) => r.period));
  const fallback = rules.filter((r) => r.scopeType === 'EMPLOYEE_DEFAULT' && !ownPeriods.has(r.period));
  return [...global, ...agent, ...own, ...fallback];
}

// Quyết định TRƯỚC khi gọi nhà cung cấp. usageOf trả mức đã dùng của đúng phạm vi và kỳ của dòng đó, đã gồm phần giữ chỗ
// của các lượt đang chạy (xem chargeableMicroUsd).
export function decideBudget(rules: readonly BudgetRule[], who: { agentCode: string; employeeId: string }, usageOf: (rule: BudgetRule) => BudgetUsage, reserveCost: bigint): BudgetDecision {
  const applicable = applicableBudgets(rules, who);
  if (applicable === null) return { ok: false, reason: 'NO_GLOBAL_BUDGET', ruleId: null };
  for (const rule of applicable) {
    const used = usageOf(rule);
    if (rule.maxRuns !== null && used.runs + 1 > rule.maxRuns) return { ok: false, reason: 'BUDGET_EXCEEDED', ruleId: rule.id };
    if (rule.maxCostMicroUsd !== null && used.costMicroUsd + reserveCost > rule.maxCostMicroUsd) return { ok: false, reason: 'BUDGET_EXCEEDED', ruleId: rule.id };
  }
  return { ok: true };
}

// Đầu kỳ theo giờ Việt Nam (UTC+7, không đổi giờ theo mùa).
const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
export function periodStart(period: BudgetPeriod, now: Date): Date {
  const local = new Date(now.getTime() + VN_OFFSET_MS);
  const day = period === 'DAY' ? local.getUTCDate() : 1;
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), day) - VN_OFFSET_MS);
}
