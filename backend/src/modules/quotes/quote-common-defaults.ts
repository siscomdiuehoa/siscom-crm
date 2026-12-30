// Mặc định CHUNG của công ty cho mọi loại báo giá (Owner 30/12/2026, docs/QUOTES_DESIGN.md mục 37): Câu chào và Thông tin tài khoản.
// Mọi tài khoản, mọi loại báo giá đều được điền sẵn hai giá trị này khi lập báo giá mới; người lập sửa trên từng báo giá khi cần (chỉ áp dụng cho
// báo giá đó, không ghi nhớ). Thông tin tài khoản là nội dung in công khai ở cuối mọi báo giá gửi khách — không phải bí mật.
// Dùng ở: QuotesService.prefillIn (điền sẵn phía máy chủ) và GET /quotes/templates (trang "Tạo báo giá" đọc để điền bản nháp tại chỗ).
export const QUOTE_COMMON_DEFAULTS = Object.freeze({
  intro: 'Công ty SISCOM xin gửi Quý khách bảng báo giá như sau:',
  paymentInfo: 'Tên tài khoản: Công ty cổ phần thương mại kỹ thuật SISCOM - STK : 888859598888 Tại Ngân hàng Á Châu (ACB) - Chi nhánh Thăng Long',
});
