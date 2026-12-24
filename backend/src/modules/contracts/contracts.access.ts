import type { Prisma } from '../../generated/prisma/client';
import type { Actor, Permission, Scope } from '../../common/auth/actor';

// Hợp đồng đợt 1 — chính sách truy cập (đặc tả DAC-TA_HOP-DONG_2026-12-23 mục 8). Hàm THUẦN: chỉ biết MÃ QUYỀN + PHẠM VI HIỆU LỰC, không có nhánh
// theo tên vai trò. Phạm vi với HỢP ĐỒNG: ALL = mọi hợp đồng; OWN = hợp đồng mình PHỤ TRÁCH (contract.owner_id); DEPARTMENT chưa cấp => từ chối.
export type ScopeOf = (p: Permission) => Scope | null;
export interface ContractRef { ownerId: string }

const NONE: Prisma.ContractWhereInput = { id: { in: [] } };

// MỘT vị từ cho danh sách / chi tiết / theo khách / theo cơ hội / theo báo giá.
export function contractReadWhere(actor: Actor, scopeOf: ScopeOf): Prisma.ContractWhereInput {
  switch (scopeOf('contract.read')) {
    case 'ALL': return {};
    case 'OWN': return { ownerId: actor.employeeId };
    default: return NONE;
  }
}
export function readsContract(actor: Actor, scopeOf: ScopeOf, c: ContractRef): boolean {
  const s = scopeOf('contract.read');
  return s === 'ALL' || (s === 'OWN' && c.ownerId === actor.employeeId);
}

// MỖI thao tác kiểm ĐÚNG mã của nó. update (thông tin, đợt khi chưa thu) / pay (ghi tiền về): ALL, hoặc OWN và mình phụ trách hợp đồng.
// pay_void (huỷ lần thu) / manage (sửa giá trị, đợt sau khi đã thu, huỷ hợp đồng, đổi người phụ trách): CHỈ phạm vi ALL.
export type ContractWriteCode = 'contract.update' | 'contract.pay' | 'contract.pay_void' | 'contract.manage';
const ALL_ONLY: ReadonlySet<ContractWriteCode> = new Set<ContractWriteCode>(['contract.pay_void', 'contract.manage']);
export function allowsContract(actor: Actor, scopeOf: ScopeOf, code: ContractWriteCode, c: ContractRef): boolean {
  const s = scopeOf(code);
  if (s === 'ALL') return true;
  if (ALL_ONLY.has(code)) return false;
  return s === 'OWN' && c.ownerId === actor.employeeId;
}

// Tạo: ALL; hoặc OWN và mình phụ trách CƠ HỘI của hợp đồng (có cơ hội) / phụ trách KHÁCH (hợp đồng tạo tay không chọn cơ hội).
export function allowsContractCreate(actor: Actor, scopeOf: ScopeOf, base: { opportunityOwnerId: string | null; customerOwnerId: string | null }): boolean {
  const s = scopeOf('contract.create');
  if (s === 'ALL') return true;
  if (s !== 'OWN') return false;
  return base.opportunityOwnerId !== null ? base.opportunityOwnerId === actor.employeeId : base.customerOwnerId !== null && base.customerOwnerId === actor.employeeId;
}
