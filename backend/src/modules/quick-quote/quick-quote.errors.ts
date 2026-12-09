import { DomainException } from '../../common/errors/domain.exception';

// BIZ-02 (kế hoạch bản 3, mục 3.2.1 và 3.3.1).
export const quickErrors = {
  // Khoá đã có báo giá nhưng người gửi không được nhận lại: không phải người tạo, báo giá đã xoá, hoặc hiện không còn xem được.
  // Không kèm nội dung báo giá, không nói lý do cụ thể. Lưu ý (BIZ02-V3 ghi chú 4): mã 409 vẫn cho biết khoá đã được dùng —
  // nó chỉ giữ kín nội dung và lý do, không che hoàn toàn việc khoá tồn tại. Khoá là UUID v4 do trình duyệt sinh nên không đoán được.
  keyConflict: () => new DomainException(409, 'QUICK_KEY_CONFLICT', 'Mã lập báo giá này đã được dùng. Hãy mở lại báo giá từ danh sách.'),
  // Hết lượt thử lại sau xung đột / khoá chết, hoặc chờ khoá quá lâu. Trình duyệt gửi lại ĐÚNG khoá cũ là an toàn.
  retryLater: () => new DomainException(503, 'QUICK_RETRY_LATER', 'Hệ thống đang bận, chưa lưu được. Vui lòng thử lại.', { retryable: true }),
};
