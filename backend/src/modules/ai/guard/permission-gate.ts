import type { Actor, ActorProvider, Permission, Scope } from '../../../common/auth/actor';
import { AI_PERMISSIONS } from '../../../common/auth/actor';
import type { DataClass } from '../execution/data-policy';
import type { PermissionGate } from '../execution/tool';

// PermissionGate thật (R1-5b-2). Đọc quyền qua ActorProvider của hệ thống — cùng nguồn với mọi API khác (SessionActorProvider
// đọc lại vai trò từ CSDL ở MỖI request, nên quyền bị thu hồi có hiệu lực ngay ở request kế tiếp). Không viết lại luật phạm vi.
//
// canSeeClass theo docs/SISCOM_AI_ARCHITECTURE_R0.md mục 11.2, dùng các mã quyền ĐÃ CÓ (PR này không thêm mã quyền nào):
//   - PUBLIC_KNOWLEDGE, INTERNAL_KNOWLEDGE: có quyền dùng ít nhất một Agent (ai.sales.use / ai.knowledge.use). Mã knowledge.read
//     của mục 11.1 chưa tồn tại; quyền dùng Agent là điều kiện hẹp nhất hiện có.
//   - CUSTOMER_DATA: có customer.read (phạm vi theo từng đối tượng do SourceAccessPort quyết — R1-5b-2 là deny-all).
//   - SELLING_PRICE: KHÔNG cấp (knowledge.price.selling chưa tồn tại; ô chưa chốt mặc định không cấp).
//   - PURCHASE_PRICE, GROSS_MARGIN, FINANCIAL_DATA (Restricted): KHÔNG cấp cho ai trong R1.
const AI_USE: readonly Permission[] = ['ai.sales.use', 'ai.knowledge.use'];

export class ActorPermissionGate implements PermissionGate {
  constructor(private readonly provider: Pick<ActorProvider, 'scopeFor'>) {}

  scopeFor(actor: Actor, permissionCode: string): Scope | null {
    // Chỉ các mã quyền AI được hỏi qua cổng này; mã lạ = không có quyền.
    if (!(AI_PERMISSIONS as readonly string[]).includes(permissionCode) && permissionCode !== 'customer.read') return null;
    return this.provider.scopeFor(actor, permissionCode as Permission);
  }

  canSeeClass(actor: Actor, dataClass: DataClass): boolean {
    switch (dataClass) {
      case 'PUBLIC_KNOWLEDGE':
      case 'INTERNAL_KNOWLEDGE':
        return AI_USE.some((p) => this.provider.scopeFor(actor, p) !== null);
      case 'CUSTOMER_DATA':
        return this.provider.scopeFor(actor, 'customer.read') !== null;
      default:
        return false;
    }
  }
}
