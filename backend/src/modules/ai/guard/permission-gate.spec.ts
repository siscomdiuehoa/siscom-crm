import type { Actor, Permission, Scope } from '../../../common/auth/actor';
import { BIZ, BootstrapRoleCode } from '../../auth/bootstrap';
import { DATA_CLASSES, DataClass } from '../execution/data-policy';
import { ActorPermissionGate } from './permission-gate';

// PermissionGate thật (R1-5b-2) theo 4 vai trò nghiệp vụ của ma trận quyền THẬT (bootstrap.ts BIZ — cùng nguồn với DB mới).
type BizRole = Exclude<BootstrapRoleCode, 'sysadmin'>;
const ROLES: BizRole[] = ['admin', 'sale', 'technician', 'accountant'];
const scopesOf = (role: BizRole): Partial<Record<string, Scope>> => Object.fromEntries(Object.entries(BIZ).flatMap(([code, m]) => (m[role] ? [[code, m[role]]] : [])));

// ActorProvider giả: phạm vi theo vai trò; đổi được giữa chừng (mô phỏng thu hồi quyền trong CSDL).
class RoleProvider {
  readonly byEmployee = new Map<string, Partial<Record<string, Scope>>>();
  scopeFor(actor: Actor, permission: Permission): Scope | null {
    return this.byEmployee.get(actor.employeeId)?.[permission] ?? null;
  }
}
const actorOf = (id: string): Actor => ({ employeeId: id, departmentId: null });

describe('ActorPermissionGate — 4 vai trò theo ma trận thật', () => {
  const p = new RoleProvider();
  for (const r of ROLES) p.byEmployee.set(r, scopesOf(r));
  const gate = new ActorPermissionGate(p);

  // Kỳ vọng: [ai.sales.use, ai.knowledge.use, lớp được xem]
  const EXPECT: Record<BizRole, { sales: boolean; knowledge: boolean; classes: DataClass[] }> = {
    admin: { sales: true, knowledge: true, classes: ['PUBLIC_KNOWLEDGE', 'INTERNAL_KNOWLEDGE', 'CUSTOMER_DATA'] },
    sale: { sales: true, knowledge: true, classes: ['PUBLIC_KNOWLEDGE', 'INTERNAL_KNOWLEDGE', 'CUSTOMER_DATA'] },
    technician: { sales: false, knowledge: true, classes: ['PUBLIC_KNOWLEDGE', 'INTERNAL_KNOWLEDGE', 'CUSTOMER_DATA'] },
    accountant: { sales: false, knowledge: true, classes: ['PUBLIC_KNOWLEDGE', 'INTERNAL_KNOWLEDGE', 'CUSTOMER_DATA'] },
  };

  it.each(ROLES)('vai trò %s: quyền dùng Agent và lớp dữ liệu được xem đúng bảng', (role) => {
    const a = actorOf(role);
    const e = EXPECT[role];
    expect(gate.scopeFor(a, 'ai.sales.use') !== null).toBe(e.sales);
    expect(gate.scopeFor(a, 'ai.knowledge.use') !== null).toBe(e.knowledge);
    expect(DATA_CLASSES.filter((c) => gate.canSeeClass(a, c))).toEqual(e.classes);
  });

  it('không vai trò nào được xem SELLING_PRICE hay lớp Restricted (giá nhập, lợi nhuận, tài chính) trong R1', () => {
    for (const r of ROLES) for (const c of ['SELLING_PRICE', 'PURCHASE_PRICE', 'GROSS_MARGIN', 'FINANCIAL_DATA'] as DataClass[]) expect(gate.canSeeClass(actorOf(r), c)).toBe(false);
  });

  it('người không có vai trò nào: không dùng được Agent, không xem được lớp nào', () => {
    const a = actorOf('khong-vai-tro');
    expect(gate.scopeFor(a, 'ai.sales.use')).toBeNull();
    expect(DATA_CLASSES.filter((c) => gate.canSeeClass(a, c))).toEqual([]);
  });

  it('chỉ trả lời mã quyền AI và customer.read; mã khác (kể cả có trong vai trò) => null', () => {
    const a = actorOf('admin');
    expect(gate.scopeFor(a, 'customer.read')).toBe('ALL');
    expect(gate.scopeFor(a, 'customer.update')).toBeNull();
    expect(gate.scopeFor(a, 'quote.read')).toBeNull();
    expect(gate.scopeFor(a, 'khong.ton.tai')).toBeNull();
  });

  it('A7 — thu hồi quyền có hiệu lực ngay ở lần hỏi kế tiếp (cổng không giữ bộ nhớ đệm)', () => {
    const q = new RoleProvider();
    q.byEmployee.set('nv', scopesOf('sale'));
    const g = new ActorPermissionGate(q);
    const a = actorOf('nv');
    expect(g.scopeFor(a, 'ai.sales.use')).toBe('ALL');
    expect(g.canSeeClass(a, 'INTERNAL_KNOWLEDGE')).toBe(true);
    q.byEmployee.set('nv', {});
    expect(g.scopeFor(a, 'ai.sales.use')).toBeNull();
    expect(g.canSeeClass(a, 'INTERNAL_KNOWLEDGE')).toBe(false);
    expect(g.canSeeClass(a, 'CUSTOMER_DATA')).toBe(false);
  });
});
