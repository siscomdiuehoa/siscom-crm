import type { Permission, Scope } from '../../common/auth/actor';
import { allowsContract, allowsContractCreate, contractReadWhere, readsContract } from './contracts.access';

// Hợp đồng đợt 1 — phân quyền (đặc tả mục 8). Không có nhánh theo tên vai trò: chỉ mã quyền + phạm vi.
const me = { employeeId: 'me', departmentId: null };
const scopes = (m: Partial<Record<Permission, Scope>>) => (p: Permission) => m[p] ?? null;
const SALES = scopes({ 'contract.read': 'OWN', 'contract.create': 'OWN', 'contract.update': 'OWN', 'contract.pay': 'OWN' });
const ACCOUNTANT = scopes({ 'contract.read': 'ALL', 'contract.pay': 'ALL', 'contract.pay_void': 'ALL' });
const ADMIN = scopes({ 'contract.read': 'ALL', 'contract.create': 'ALL', 'contract.update': 'ALL', 'contract.pay': 'ALL', 'contract.pay_void': 'ALL', 'contract.manage': 'ALL' });
const NOBODY = scopes({});
const mine = { ownerId: 'me' }; const theirs = { ownerId: 'other' };

describe('contracts.access', () => {
  it('xem: Kinh doanh chỉ hợp đồng của mình; Kế toán và Quản trị xem tất cả; không có mã thì không xem được gì', () => {
    expect(readsContract(me, SALES, mine)).toBe(true);
    expect(readsContract(me, SALES, theirs)).toBe(false);
    expect(readsContract(me, ACCOUNTANT, theirs)).toBe(true);
    expect(readsContract(me, NOBODY, mine)).toBe(false);
    expect(contractReadWhere(me, SALES)).toEqual({ ownerId: 'me' });
    expect(contractReadWhere(me, ADMIN)).toEqual({});
    expect(contractReadWhere(me, NOBODY)).toEqual({ id: { in: [] } });
    expect(contractReadWhere(me, scopes({ 'contract.read': 'DEPARTMENT' }))).toEqual({ id: { in: [] } }); // DEPARTMENT chưa cấp => từ chối
  });
  it('sửa và ghi tiền về: Kinh doanh trên hợp đồng của mình; Kế toán ghi tiền mọi hợp đồng nhưng không sửa', () => {
    expect(allowsContract(me, SALES, 'contract.update', mine)).toBe(true);
    expect(allowsContract(me, SALES, 'contract.update', theirs)).toBe(false);
    expect(allowsContract(me, SALES, 'contract.pay', mine)).toBe(true);
    expect(allowsContract(me, SALES, 'contract.pay', theirs)).toBe(false);
    expect(allowsContract(me, ACCOUNTANT, 'contract.pay', theirs)).toBe(true);
    expect(allowsContract(me, ACCOUNTANT, 'contract.update', theirs)).toBe(false);
  });
  it('huỷ lần thu và quản lý: chỉ phạm vi ALL — Kinh doanh không có kể cả trên hợp đồng của mình', () => {
    expect(allowsContract(me, SALES, 'contract.pay_void', mine)).toBe(false);
    expect(allowsContract(me, SALES, 'contract.manage', mine)).toBe(false);
    expect(allowsContract(me, ACCOUNTANT, 'contract.pay_void', theirs)).toBe(true);
    expect(allowsContract(me, ACCOUNTANT, 'contract.manage', theirs)).toBe(false);
    expect(allowsContract(me, ADMIN, 'contract.manage', theirs)).toBe(true);
    // Cấp nhầm phạm vi OWN cho mã chỉ-ALL cũng không có hiệu lực.
    expect(allowsContract(me, scopes({ 'contract.manage': 'OWN', 'contract.pay_void': 'OWN' }), 'contract.manage', mine)).toBe(false);
    expect(allowsContract(me, scopes({ 'contract.manage': 'OWN', 'contract.pay_void': 'OWN' }), 'contract.pay_void', mine)).toBe(false);
  });
  it('tạo: Quản trị tạo cho mọi khách; Kinh doanh chỉ khi phụ trách cơ hội (nếu có cơ hội) hoặc phụ trách khách (nếu không); Kế toán không tạo', () => {
    expect(allowsContractCreate(me, ADMIN, { opportunityOwnerId: 'other', customerOwnerId: 'other' })).toBe(true);
    expect(allowsContractCreate(me, SALES, { opportunityOwnerId: 'me', customerOwnerId: 'other' })).toBe(true);
    expect(allowsContractCreate(me, SALES, { opportunityOwnerId: 'other', customerOwnerId: 'me' })).toBe(false);
    expect(allowsContractCreate(me, SALES, { opportunityOwnerId: null, customerOwnerId: 'me' })).toBe(true);
    expect(allowsContractCreate(me, SALES, { opportunityOwnerId: null, customerOwnerId: null })).toBe(false);
    expect(allowsContractCreate(me, ACCOUNTANT, { opportunityOwnerId: 'me', customerOwnerId: 'me' })).toBe(false);
  });
});
