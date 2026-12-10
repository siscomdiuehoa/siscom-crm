# R1-7 — Chạy thử trang "Hỏi AI" trên máy phát triển (chặng 1, dữ liệu giả, adapter giả)

Tài liệu đi kèm R1-7a (trang "Hỏi AI" trên giao diện). Mục đích: để Owner **dùng thử và góp ý** trang chat trên một bản CRM chạy ở máy,
trước khi xin phép bất cứ bước nào trên staging hay với nhà cung cấp AI thật.

> Tài liệu này **không** phải quyền thực hiện. Mỗi bước có ghi cổng duyệt bên dưới; chưa có câu duyệt đúng nguyên văn thì không làm.

## 1. Cổng duyệt

| Cổng | Câu Owner gõ | Cho phép |
|---|---|---|
| G1 | `Cho phép viết mã R1-7a` | Viết mã trang "Hỏi AI" (PR Draft). Không dựng bản chạy thử. |
| G2 | `Duyệt chạy thử cục bộ R1-7` | Dựng bản chạy thử ở mục 3, **sau khi** Owner duyệt nguyên văn các câu SQL ở bước 3.4. |
| G2b | `Duyệt thử AI thật cục bộ` | (Chặng 2, tài liệu riêng) đổi adapter giả sang nhà cung cấp thật, chỉ với dữ liệu giả. |
| G3 | `Duyệt merge <số PR>` | Merge PR sau khi review đạt. |

Không có cổng nào ở đây cho phép: deploy, đổi cấu hình máy chủ hay Caddy, chạm database thật hoặc demo, chạy migration trên database
thật, bật AI trên production.

## 2. Giới hạn của bản chạy thử

- Chỉ nghe ở `127.0.0.1`; không mở ra mạng nội bộ hay Internet.
- Database riêng tên `siscom_crm_test_ai_thu` (đúng quy ước `siscom_crm_test_*` của AGENTS.md) trên cụm PostgreSQL thử cách ly.
  Không dùng database phát triển, demo hay production.
- Chỉ **một** tài khoản thử, vai trò `sales` (máy chủ cấp `ai.sales.use`). Không tạo tài khoản khác.
- Backend chạy `NODE_ENV=development`, `AI_CHAT_ENABLED=true`, `AI_FAKE_PROVIDER_ENABLED=true`, `AI_ANTHROPIC_ENABLED=false`.
  Adapter giả trả lời dạng `[fake] <câu hỏi>`, **không** gọi mạng ra ngoài, không tốn tiền.
- Chỉ gõ dữ liệu giả. Không nhập giá nhập, tiền lời, số liệu tài chính hay thông tin khách hàng thật (trang cũng nhắc câu này).
- Không có khoá nhà cung cấp AI nào trong cấu hình chặng 1.

## 3. Các bước (chỉ làm sau G2)

### 3.1 Database thử
1. Tạo database rỗng `siscom_crm_test_ai_thu` bằng công cụ tạo database thử có sẵn trong kho (từ chối tên đã tồn tại, không DROP/TRUNCATE).
2. Áp migration lên **database thử này** như job PostgreSQL của CI (tạo role, migration, kiểm cấu trúc), rồi nạp danh mục.
3. Áp gói quyền AI R1-2 lên database thử (gói SQL có sẵn trong `backend/docs`, đã qua review ở R1-2) để vai trò `sales` có `ai.sales.use`.

### 3.2 Tài khoản thử của Owner
1. **Owner tự chạy** công cụ quản trị tài khoản có sẵn để tạo một nhân viên vai trò `sales`. Công cụ sinh mật khẩu ngẫu nhiên vào một tệp
   mới chỉ người chạy mở được; Claude không mở tệp đó và không hỏi mật khẩu.
2. Owner đăng nhập lần đầu rồi đổi mật khẩu bằng nút "Đổi mật khẩu" trên giao diện.

### 3.3 Chạy backend và giao diện
1. Backend: build rồi chạy với các biến ở mục 2, trỏ vào database thử, chỉ nghe `127.0.0.1`.
2. Giao diện: Vite dev ở chế độ API + đăng nhập cookie (`VITE_CRM_API_ENABLED=true`, `VITE_CRM_AUTH_ENABLED=true`), proxy `/api` sang backend
   ở bước 1 (cùng origin, không cần CORS).
3. Mở `#/ai` (hoặc bấm "Trợ lý AI" trên thanh trên, hay mục "Hỏi AI" trong nhóm AI của thanh bên).

### 3.4 Bật Agent `sales` bằng SQL chạy tay (Owner duyệt nguyên văn trước)
Migration chỉ tạo sẵn hai Agent `sales` và `knowledge` ở trạng thái **tắt**, chưa có phiên bản cấu hình hay hạn mức. Bản chạy thử cần,
trên database thử và trong **một** giao dịch:

1. Một dòng `ai_model` cho adapter giả (`provider_key = 'fake'`), bật, giá 0.
2. Một dòng `ai_agent_version` cho Agent `sales`: dùng model ở bước 1, **không** có công cụ (`tool_codes` rỗng), giới hạn token và thời gian
   chờ ở mức thấp.
3. Đặt `ai_agent.current_version_id` sang phiên bản ở bước 2 và `is_enabled = true` — **chỉ** Agent `sales`; `knowledge` giữ nguyên tắt.
4. Hạn mức: một dòng `GLOBAL` (theo tháng) và một dòng `EMPLOYEE` cho tài khoản thử (theo ngày), số lượt nhỏ.

Em trình nguyên văn các câu SQL này cùng câu kiểm tra sau khi chạy (đếm dòng, xác nhận `knowledge` vẫn tắt) để Owner duyệt; chưa duyệt
thì không chạy. Hoàn tác: đặt `ai_agent.is_enabled = false` cho `sales` (hoặc xoá cả database thử).

## 4. Owner thử gì trên trang

| Thử | Kỳ vọng |
|---|---|
| Vào `#/ai` khi đã đăng nhập tài khoản thử | Thấy dòng lưu ý, danh sách cuộc trò chuyện (trống), nút "Cuộc trò chuyện mới · Sales Agent"; nút của Knowledge Agent bị khoá. |
| Tạo cuộc trò chuyện mới, gõ câu hỏi, Enter | Ô nhập khoá trong lúc chờ; câu hỏi và câu trả lời `[fake] …` hiện ra; ô nhập được xoá **sau khi** máy chủ nhận. |
| Shift+Enter | Xuống dòng, không gửi. |
| Gõ câu có "giá nhập" / "lợi nhuận" | Máy chủ từ chối; thông báo hiện trên ô nhập, **câu hỏi vẫn còn** để sửa; không tự gửi lại. |
| Gửi liên tục nhiều câu | Đến hạn mức thì ô nhập bị khoá kèm lý do; không tự gửi lại. |
| Tải lại trang | Cuộc trò chuyện và các tin vẫn còn (lấy từ máy chủ, trình duyệt không lưu gì). |
| Mở trên điện thoại (hoặc thu nhỏ cửa sổ) | Hai màn hình: danh sách → trò chuyện, có nút quay lại. |
| Tài khoản không có quyền AI gõ thẳng `#/ai` | "Không có quyền dùng AI", không gọi máy chủ AI. |

Góp ý của Owner được sửa trên cùng PR R1-7a và ghi vào gói review kế tiếp.

## 5. Dọn dẹp

1. Dừng backend và giao diện.
2. Xoá database thử `siscom_crm_test_ai_thu` **khi Owner bảo** (Owner tự chạy, cần mật khẩu quản trị PostgreSQL thử).
3. Không để lại tệp cấu hình có mật khẩu trong kho; tệp mật khẩu tài khoản thử do Owner tự giữ hoặc xoá.

## 6. Những điều trang "Hỏi AI" (R1-7a) cố ý **không** làm

- Không lưu câu hỏi, câu trả lời hay bản nháp vào `localStorage`, `sessionStorage`, IndexedDB hay cookie.
- Không hiện chi phí, token, tên model hay nhà cung cấp.
- Không tự gửi lại khi lỗi (API gửi tin chưa có khoá chống trùng); người dùng tự bấm gửi.
- Chỉ gọi đúng 5 đường dẫn `/ai` (lọc ở tầng API trước khi gọi mạng).
- Mọi kiểm tra quyền, nội dung câu hỏi, hạn mức đều do máy chủ quyết; giao diện chỉ hiển thị kết quả.
