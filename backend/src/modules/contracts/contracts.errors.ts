import { DomainException } from '../../common/errors/domain.exception';

// Hợp đồng đợt 1 — mã lỗi ổn định. Thông điệp tiếng Việt an toàn để trả về client (không lộ chi tiết nội bộ).
export const contractErrors = {
  validation: (details: unknown[]) => new DomainException(400, 'VALIDATION_FAILED', 'Dữ liệu gửi lên không hợp lệ.', details),
  // Ngoài phạm vi xem => 404, không lộ tồn tại.
  notFound: () => new DomainException(404, 'CONTRACT_NOT_FOUND', 'Không tìm thấy hợp đồng.'),
  quoteNotFound: () => new DomainException(404, 'QUOTE_NOT_FOUND', 'Không tìm thấy báo giá.'),
  customerNotFound: () => new DomainException(404, 'CUSTOMER_NOT_FOUND', 'Không tìm thấy khách hàng.'),
  opportunityNotFound: () => new DomainException(404, 'OPPORTUNITY_NOT_FOUND', 'Không tìm thấy cơ hội.'),
  paymentNotFound: () => new DomainException(404, 'CONTRACT_PAYMENT_NOT_FOUND', 'Không tìm thấy lần thu.'),
  forbidden: (message = 'Không có quyền thực hiện thao tác này trên hợp đồng.') => new DomainException(403, 'FORBIDDEN', message),
  state: (message: string) => new DomainException(409, 'CONTRACT_STATE', message),
  versionConflict: (currentVersion: number) => new DomainException(409, 'CONTRACT_VERSION_CONFLICT', 'Hợp đồng đã được người khác cập nhật. Vui lòng tải lại.', { currentVersion }),
  busy: () => new DomainException(409, 'CONTRACT_BUSY', 'Bản ghi đang được xử lý bởi thao tác khác. Vui lòng thử lại.'),
  duplicateNo: () => new DomainException(409, 'CONTRACT_NO_DUPLICATE', 'Số hợp đồng này đã có trong CRM.', { field: 'contractNo' }),
  quoteHasContract: () => new DomainException(409, 'CONTRACT_QUOTE_TAKEN', 'Báo giá này đã có hợp đồng.'),
};
