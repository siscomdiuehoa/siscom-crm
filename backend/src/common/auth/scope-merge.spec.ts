// B3 A5 — mergeScopes: một hàm thuần dùng chung cho SessionActorProvider (người đang đăng nhập) và effectiveAccessOf (người KHÁC, ví dụ
// người được giao việc). Hai nơi phải ra cùng kết quả cho cùng dữ liệu vai trò (docs/B3_ACTIVITIES_DESIGN.md §5 "Cách tính phạm vi của người khác").
import { effectiveAccessOf, KNOWN, mergeScopes, RoleGrantRow } from './scope-merge';

const role = (code: string, isConfirmed: boolean, perms: Array<[string, string]>): RoleGrantRow =>
  ({ role: { code, isConfirmed, permissions: perms.map(([c, s]) => ({ scope: s, permission: { code: c } })) } });

describe('mergeScopes', () => {
  it('không vai trò => không quyền nào (fail-closed)', () => {
    expect(mergeScopes([])).toEqual({ roles: [], scopes: {} });
  });
  it('nhiều vai trò: phạm vi RỘNG NHẤT thắng (ALL > DEPARTMENT > OWN), roles sắp xếp', () => {
    const r = mergeScopes([
      role('sales', true, [['customer.read', 'OWN'], ['activity.read', 'OWN']]),
      role('technician', true, [['customer.read', 'DEPARTMENT'], ['activity.update_own', 'DEPARTMENT']]),
      role('accountant', true, [['activity.read', 'ALL']]),
    ]);
    expect(r.roles).toEqual(['accountant', 'sales', 'technician']);
    expect(r.scopes).toEqual({ 'customer.read': 'DEPARTMENT', 'activity.read': 'ALL', 'activity.update_own': 'DEPARTMENT' });
  });
  it('vai trò CHƯA xác nhận không cấp quyền và không xuất hiện trong roles', () => {
    expect(mergeScopes([role('draft', false, [['customer.read', 'ALL']])])).toEqual({ roles: [], scopes: {} });
  });
  it('mã quyền lạ (không thuộc KNOWN) và phạm vi lạ bị bỏ qua', () => {
    const r = mergeScopes([role('x', true, [['employee.manage', 'ALL'], ['customer.read', 'GLOBAL'], ['activity.read', 'OWN']])]);
    expect(r.scopes).toEqual({ 'activity.read': 'OWN' });
  });
  it('KNOWN gồm 8 quyền B1 + 9 quyền activity.* (A4) + customer.export (FV-4A) + 10 quyền opportunity.* (Sales S5) + access.approve (P1) + 9 quyền quote.* (Báo giá Q3) + 6 quyền ai.* (AI R1-2) + 6 quyền contract.* (Hợp đồng đợt 1)', () => {
    expect(KNOWN.size).toBe(50);
    expect(KNOWN.has('contract.pay_void')).toBe(true);
    expect(KNOWN.has('ai.sales.use')).toBe(true);
    expect(KNOWN.has('knowledge.read')).toBe(false);
    expect(KNOWN.has('quote.cost')).toBe(true);
    expect(KNOWN.has('quote.approve')).toBe(false);
    // P1: access.approve (Quản trị CRM) phải tới được ứng dụng để gác trang Tài khoản; các mã quản trị khác vẫn KHÔNG lộ ra ứng dụng.
    expect(KNOWN.has('access.approve')).toBe(true);
    expect(KNOWN.has('access.request')).toBe(false);
    expect(KNOWN.has('role.manage')).toBe(false);
    expect(KNOWN.has('opportunity.read_assigned')).toBe(true);
    expect(KNOWN.has('opportunity.export')).toBe(false);
    expect(KNOWN.has('activity.assign_external')).toBe(true);
    expect(KNOWN.has('customer.export')).toBe(true);
  });
  it('U-02 (FV-4A): customer.export chỉ có khi vai trò được cấp; có customer.read ALL không suy ra quyền xuất', () => {
    expect(mergeScopes([role('accountant', true, [['customer.read', 'ALL']])]).scopes['customer.export']).toBeUndefined();
    expect(mergeScopes([role('crm_admin', true, [['customer.read', 'ALL'], ['customer.export', 'ALL']])]).scopes['customer.export']).toBe('ALL');
    expect(mergeScopes([role('x', true, [['customer.exportx', 'ALL']])]).scopes).toEqual({});
  });
  it('kết quả bị đóng băng (không ai sửa được phạm vi sau khi tính)', () => {
    const r = mergeScopes([role('sales', true, [['customer.read', 'OWN']])]);
    expect(Object.isFrozen(r.scopes)).toBe(true);
  });
});

describe('effectiveAccessOf (người khác, qua pool nghiệp vụ)', () => {
  const rows = [
    { id: 'e1', departmentId: 'd1', status: 'ACTIVE', deletedAt: null, roles: [role('technician', true, [['customer.read', 'DEPARTMENT'], ['activity.read', 'DEPARTMENT']])] },
    { id: 'e2', departmentId: 'd2', status: 'RESIGNED', deletedAt: null, roles: [role('sales', true, [['customer.read', 'OWN']])] },
    { id: 'e3', departmentId: null, status: 'ACTIVE', deletedAt: new Date(), roles: [] },
  ];
  const db = { employee: { findMany: jest.fn(async () => rows) } };
  it('trả phạm vi đã gộp + trạng thái hoạt động; nhân viên nghỉ việc / xoá mềm => active=false; id không tồn tại => không có trong Map', async () => {
    const m = await effectiveAccessOf(db as never, ['e1', 'e2', 'e3', 'khong-co']);
    expect(m.get('e1')).toEqual({ id: 'e1', departmentId: 'd1', active: true, scopes: { 'customer.read': 'DEPARTMENT', 'activity.read': 'DEPARTMENT' } });
    expect(m.get('e2')?.active).toBe(false);
    expect(m.get('e3')?.active).toBe(false);
    expect(m.has('khong-co')).toBe(false);
  });
  it('danh sách rỗng => không truy vấn DB', async () => {
    db.employee.findMany.mockClear();
    expect((await effectiveAccessOf(db as never, [])).size).toBe(0);
    expect(db.employee.findMany).not.toHaveBeenCalled();
  });
});

describe('mergeScopes — access.approve (P1)', () => {
  it('giữ access.approve của vai trò đã xác nhận; bỏ mã quản trị khác', () => {
    const rows = [{ role: { code: 'crm_admin', isConfirmed: true, permissions: [
      { scope: 'ALL', permission: { code: 'access.approve' } }, { scope: 'ALL', permission: { code: 'audit.read' } }, { scope: 'ALL', permission: { code: 'employee.read' } },
    ] } }];
    expect(mergeScopes(rows).scopes).toEqual({ 'access.approve': 'ALL' });
  });
  it('vai trò chưa xác nhận không cấp access.approve', () => {
    const rows = [{ role: { code: 'crm_admin', isConfirmed: false, permissions: [{ scope: 'ALL', permission: { code: 'access.approve' } }] } }];
    expect(mergeScopes(rows).scopes).toEqual({});
  });
});
