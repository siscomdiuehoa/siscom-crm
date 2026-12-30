import type { Request } from 'express';

// 8 quyền đã chốt (N5). Việc CẤP quyền (vai trò, ma trận) thuộc B1.3; ở đây chỉ định nghĩa hợp đồng.
export type Permission =
  | 'customer.read' | 'customer.create' | 'customer.update' | 'customer.delete' | 'customer.restore'
  | 'contact.read' | 'contact.create' | 'lookup.read'
  // B3 A4 (docs/B3_ACTIVITIES_DESIGN.md §5): luật theo vai trò tách thành mã quyền riêng — Actor KHÔNG mang vai trò.
  | 'activity.read' | 'activity.create' | 'activity.create_tech' | 'activity.update' | 'activity.update_own'
  | 'activity.assign' | 'activity.delete' | 'activity.assign_external' | 'activity.transfer_request'
  // FV-4A (đặc tả FV4A bản 5 §1): quyền xuất riêng; phạm vi xuất = phạm vi HẸP hơn giữa customer.read và customer.export.
  | 'customer.export'
  // Sales S5 (docs/SALES_DESIGN.md §5.2, §5.4): MỖI mã cấp riêng — service kiểm đúng mã của thao tác, không suy move_stage/close/assign từ update.
  | 'opportunity.read' | 'opportunity.read_assigned' | 'opportunity.create' | 'opportunity.update' | 'opportunity.move_stage'
  | 'opportunity.close' | 'opportunity.assign' | 'opportunity.reopen' | 'opportunity.delete' | 'opportunity.restore'
  // Báo giá Q3 (docs/QUOTES_DESIGN.md mục 7.1): MỖI mã cấp riêng. template = quản lý loại báo giá [QB19]; cost = xem giá vốn của mọi báo giá [QB23].
  | 'quote.read' | 'quote.create' | 'quote.update' | 'quote.send' | 'quote.decide' | 'quote.delete' | 'quote.export' | 'quote.template' | 'quote.cost'
  // P1 (docs/P1_ACCOUNT_ADMIN_DESIGN.md §6.1): quyền DUYỆT của Quản trị CRM — gác trang và API quản lý tài khoản. Mã quản trị khác
  // (access.request, role.manage, employee.manage…) KHÔNG đưa vào ứng dụng: chỉ tài khoản hệ thống giữ, không ai thao tác qua giao diện.
  | 'access.approve'
  // AI R1-2 (docs/SISCOM_AI_R1_DB_PLAN.md mục 5.1): MỖI mã cấp riêng. use = được trò chuyện với Agent; agent.manage = cấu hình Agent / model / hạn mức;
  // approval.decide = duyệt đề xuất của AI; audit.read = xem nhật ký AI đầy đủ; usage.read = xem số liệu dùng / chi phí (không nội dung).
  | 'ai.sales.use' | 'ai.knowledge.use' | 'ai.agent.manage' | 'ai.approval.decide' | 'ai.audit.read' | 'ai.usage.read'
  // Hợp đồng đợt 1 (đặc tả DAC-TA_HOP-DONG_2026-12-23 mục 8): MỖI mã cấp riêng. pay = ghi nhận tiền về; pay_void = huỷ một lần thu;
  // manage = sửa giá trị / đợt sau khi đã thu, huỷ hợp đồng, đổi người phụ trách.
  | 'contract.read' | 'contract.create' | 'contract.update' | 'contract.pay' | 'contract.pay_void' | 'contract.manage';
// B3 A4: 9 mã quyền hoạt động (dùng cho kiểm nhất quán KNOWN / ALL_PERMS / BIZ / script cấp quyền 2 người).
export const ACTIVITY_PERMISSIONS: readonly Permission[] = ['activity.read', 'activity.create', 'activity.create_tech', 'activity.update', 'activity.update_own', 'activity.assign', 'activity.delete', 'activity.assign_external', 'activity.transfer_request'];
// Sales S5: 10 mã quyền cơ hội (kiểm nhất quán Permission / KNOWN / BIZ / script cấp quyền 2 người). opportunity.export KHÔNG tồn tại ở đợt này (§5.2).
export const OPPORTUNITY_PERMISSIONS: readonly Permission[] = ['opportunity.read', 'opportunity.read_assigned', 'opportunity.create', 'opportunity.update', 'opportunity.move_stage', 'opportunity.close', 'opportunity.assign', 'opportunity.reopen', 'opportunity.delete', 'opportunity.restore'];
// Báo giá Q3: 9 mã quyền báo giá (kiểm nhất quán Permission / KNOWN / BIZ / script cấp quyền 2 người). Không có mã duyệt (QB1).
export const QUOTE_PERMISSIONS: readonly Permission[] = ['quote.read', 'quote.create', 'quote.update', 'quote.send', 'quote.decide', 'quote.delete', 'quote.export', 'quote.template', 'quote.cost'];
// AI R1-2: 6 mã quyền AI (kiểm nhất quán Permission / KNOWN / BIZ / AGENT_USE_PERMISSION / script cấp quyền 2 người - ai-permissions.spec.ts).
export const AI_PERMISSIONS: readonly Permission[] = ['ai.sales.use', 'ai.knowledge.use', 'ai.agent.manage', 'ai.approval.decide', 'ai.audit.read', 'ai.usage.read'];
// Hợp đồng đợt 1: 6 mã quyền hợp đồng (kiểm nhất quán Permission / KNOWN / BIZ / script cấp quyền 2 người - contract-permissions.spec.ts).
export const CONTRACT_PERMISSIONS: readonly Permission[] = ['contract.read', 'contract.create', 'contract.update', 'contract.pay', 'contract.pay_void', 'contract.manage'];
export type Scope = 'ALL' | 'DEPARTMENT' | 'OWN';

export interface Actor {
  employeeId: string;
  departmentId: string | null;
}
export interface RequestCtx {
  actor: Actor;
  requestId?: string;
}
export type AuthedRequest = Request & { actor?: Actor; requestId?: string };

export interface ActorProvider {
  // null = chưa xác thực.
  resolve(req: Request): Promise<Actor | null>;
  // null = không có quyền. Không khai báo = không có quyền (fail-closed).
  scopeFor(actor: Actor, permission: Permission): Scope | null;
}
export const ACTOR_PROVIDER = Symbol('ACTOR_PROVIDER');
