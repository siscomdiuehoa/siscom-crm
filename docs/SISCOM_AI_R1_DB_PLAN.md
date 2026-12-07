# [SISCOM-AI-R1-1] Kế hoạch cơ sở dữ liệu — nhóm AI nền

> **Loại tài liệu:** kế hoạch trình Owner duyệt. **Chưa có migration, chưa có mã, chưa chạm cơ sở dữ liệu nào.**
> **Ngày:** 07/12/2026 · **Nền:** `main` tại `4c2d429` · **Kiến trúc gốc:** `docs/SISCOM_AI_ARCHITECTURE_R0.md` (Owner duyệt 07/12/2026, mục 18).
> Sau khi Owner duyệt tài liệu này mới viết PR migration (R1-2). Việc **chạy** migration trên cơ sở dữ liệu thật là bước duyệt riêng, không nằm trong việc merge.

## 1. Phạm vi

**Trong phạm vi R1:** 9 bảng mới cho AI nền, 6 mã quyền `ai.*`, cấp quyền cho role cơ sở dữ liệu của ứng dụng, tệp rollback và các tệp kiểm thử SQL.

**Ngoài phạm vi (để R2 / R3):** mọi bảng `kb_*`, `drive_*`, hàng đợi việc nền, phản hồi người dùng, các mã quyền `knowledge.*`. Lý do: R1 chưa dùng tới; thêm sớm là thêm bề mặt phải bảo vệ mà chưa có mã kiểm.

**Không đổi:** không sửa cấu trúc bảng nào đã nghiệm thu. Thay đổi duy nhất chạm đối tượng cũ là hàm phân loại quyền `fn_auth_perm_class` (mục 5.2), theo đúng cách các đợt Sales và Báo giá đã làm.

## 2. Danh sách bảng

Quy ước chung theo repo: khoá chính `uuid` sinh bằng `gen_random_uuid()`; thời điểm `timestamptz(3)`; tên bảng và cột chữ thường có gạch dưới; khoá ngoại tới `employee` dùng `ON DELETE RESTRICT`; số tiền là số nguyên.

| # | Bảng | Mục đích | Sửa / xoá |
|---|---|---|---|
| 1 | `ai_model` | Danh mục model dùng được | Sửa được (bật / tắt, đơn giá); không xoá |
| 2 | `ai_agent` | Agent Registry: `sales`, `knowledge` | Sửa trạng thái và phiên bản hiện hành; không xoá |
| 3 | `ai_agent_version` | Lịch sử cấu hình từng Agent | **Chỉ thêm** |
| 4 | `ai_conversation` | Cuộc trò chuyện của một nhân viên với một Agent | Chỉ sửa tiêu đề và tập lớp dữ liệu; không xoá |
| 5 | `ai_message` | Tin nhắn ở định dạng trung lập | **Chỉ thêm** |
| 6 | `ai_run` | Một lượt chạy (một lần hỏi) | Thêm; **chỉ được kết thúc một lần**; không xoá |
| 7 | `ai_tool_call` | Nhật ký từng lần Agent gọi công cụ | **Chỉ thêm** |
| 8 | `ai_approval` | Đề xuất chờ duyệt (Approval Center) | Chỉ đổi trạng thái theo đúng chiều; nội dung bất biến; không xoá |
| 9 | `ai_budget` | Hạn mức token và chi phí | Sửa được; không xoá (tắt bằng cờ) |

Không có bảng nào chứa khoá API hay bí mật. Nhà cung cấp AI được khai báo trong mã (adapter) và biến môi trường, không có bảng riêng.

## 3. Chi tiết từng bảng

### 3.1. `ai_model`

| Cột | Kiểu | Ghi chú |
|---|---|---|
| `id` | uuid | Khoá chính |
| `provider_key` | varchar(40) | Mã adapter, ví dụ `fake`; kiểm dạng chữ thường |
| `model_id` | varchar(120) | Tên model phía nhà cung cấp |
| `display_name` | varchar(120) | Tên hiện trên giao diện |
| `supports_tools` | boolean | Model có gọi công cụ được không |
| `input_price_micro_usd_per_mtok` | bigint | Đơn giá token vào, tính bằng phần triệu USD cho mỗi triệu token; ≥ 0 |
| `output_price_micro_usd_per_mtok` | bigint | Đơn giá token ra; ≥ 0 |
| `is_enabled` | boolean | Mặc định tắt |
| `created_at`, `updated_at`, `updated_by` | | `updated_by` → `employee` |

Ràng buộc: duy nhất theo (`provider_key`, `model_id`). Đơn giá do quản trị nhập theo bảng giá hiện hành của nhà cung cấp; hệ thống chỉ dùng để **ước tính** chi phí.

### 3.2. `ai_agent`

| Cột | Kiểu | Ghi chú |
|---|---|---|
| `id` | uuid | Khoá chính |
| `code` | varchar(40) | Duy nhất; chỉ nhận `sales`, `knowledge` |
| `name` | varchar(120) | |
| `is_enabled` | boolean | Mặc định **tắt** — Agent không chạy cho tới khi quản trị cấu hình và bật |
| `current_version_id` | uuid, có thể rỗng | → `ai_agent_version`; phải thuộc đúng Agent này |
| `created_at`, `updated_at`, `updated_by` | | |

Migration thêm sẵn hai dòng `sales` và `knowledge` (dữ liệu hệ thống, không phải dữ liệu kinh doanh), ở trạng thái tắt, chưa có phiên bản cấu hình.

### 3.3. `ai_agent_version` (chỉ thêm)

| Cột | Kiểu | Ghi chú |
|---|---|---|
| `id` | uuid | |
| `agent_id` | uuid | → `ai_agent` |
| `version_no` | integer | Tăng dần theo từng Agent; duy nhất theo (`agent_id`, `version_no`) |
| `model_id` | uuid | → `ai_model` (model chính) |
| `fallback_model_id` | uuid, có thể rỗng | → `ai_model` (model dự phòng) |
| `system_prompt` | text | Lời dẫn hệ thống; giới hạn độ dài |
| `tool_codes` | text[] | Danh sách công cụ Agent được phép dùng |
| `max_tool_rounds` | integer | Số vòng gọi công cụ tối đa mỗi lượt; 1–20 |
| `max_output_tokens` | integer | > 0 |
| `timeout_seconds` | integer | 5–300 |
| `created_at`, `created_by` | | Người đổi cấu hình |

Đổi cấu hình = thêm một dòng mới rồi trỏ `ai_agent.current_version_id` sang. Dòng cũ không bao giờ đổi, nên mọi lượt chạy cũ luôn truy được đúng cấu hình đã dùng.

### 3.4. `ai_conversation`

| Cột | Kiểu | Ghi chú |
|---|---|---|
| `id` | uuid | |
| `agent_id` | uuid | → `ai_agent` |
| `employee_id` | uuid | → `employee`; chủ cuộc trò chuyện, **bất biến** |
| `title` | varchar(200), có thể rỗng | |
| `subject_type` | varchar(40), có thể rỗng | Ví dụ `customer`, `opportunity` |
| `subject_id` | uuid, có thể rỗng | Có cùng lúc với `subject_type` hoặc cùng rỗng |
| `data_classes` | text[] | Tập lớp dữ liệu đã đi vào cuộc trò chuyện; **chỉ được thêm, không được bớt** |
| `created_at`, `last_message_at` | | |

Chỉ mục: (`employee_id`, `last_message_at` giảm dần).

### 3.5. `ai_message` (chỉ thêm)

| Cột | Kiểu | Ghi chú |
|---|---|---|
| `id` | uuid | |
| `conversation_id` | uuid | → `ai_conversation` |
| `seq` | integer | Thứ tự trong cuộc trò chuyện; duy nhất theo (`conversation_id`, `seq`) |
| `run_id` | uuid, có thể rỗng | → `ai_run` |
| `role` | enum `ai_message_role` | `USER`, `ASSISTANT`, `TOOL` |
| `content` | jsonb | Định dạng trung lập của SISCOM (văn bản, lời gọi công cụ, kết quả công cụ); giới hạn kích thước |
| `data_classes` | text[] | Lớp dữ liệu của tin nhắn này |
| `created_at` | | |

Không có cột nào mang mã hội thoại, mã thread hay cấu trúc riêng của một nhà cung cấp.

### 3.6. `ai_run`

| Cột | Kiểu | Ghi chú |
|---|---|---|
| `id` | uuid | |
| `conversation_id` | uuid | → `ai_conversation` |
| `agent_version_id` | uuid | → `ai_agent_version` (cấu hình đã dùng) |
| `employee_id` | uuid | → `employee` (ai hỏi) |
| `provider_key` | varchar(40) | Nhà cung cấp thực tế đã gọi |
| `model_id_text` | varchar(120) | Model thực tế đã gọi (kể cả khi rơi về dự phòng) |
| `status` | enum `ai_run_status` | `RUNNING`, `SUCCEEDED`, `FAILED`, `REFUSED_BUDGET`, `CANCELLED` |
| `input_tokens`, `output_tokens` | integer | ≥ 0 |
| `cost_micro_usd` | bigint | Chi phí ước tính; ≥ 0 |
| `tool_rounds` | integer | Số vòng công cụ đã chạy |
| `data_classes` | text[] | Tập lớp dữ liệu đã đi vào ngữ cảnh (quy tắc "mực nước cao nhất") |
| `error_code` | varchar(60), có thể rỗng | Mã lỗi, không chứa nội dung nhạy cảm |
| `request_id` | varchar(64), có thể rỗng | Nối với `audit_log.request_id` |
| `started_at`, `finished_at` | | `finished_at` rỗng khi đang chạy |

Trigger bảo vệ: chỉ cho sửa khi dòng đang `RUNNING`; khi đã sang trạng thái kết thúc thì khoá hẳn; các cột định danh (`conversation_id`, `agent_version_id`, `employee_id`, `started_at`) bất biến; cấm xoá.

Chỉ mục: (`employee_id`, `started_at`), (`conversation_id`), (`started_at`) cho báo cáo chi phí.

### 3.7. `ai_tool_call` (chỉ thêm)

| Cột | Kiểu | Ghi chú |
|---|---|---|
| `id` | bigint tự tăng | |
| `run_id` | uuid | → `ai_run` |
| `seq` | integer | Duy nhất theo (`run_id`, `seq`) |
| `tool_code` | varchar(60) | |
| `permission_code` | varchar(80), có thể rỗng | Mã quyền đã kiểm |
| `scope` | varchar(12), có thể rỗng | `ALL` / `DEPARTMENT` / `OWN` |
| `allowed` | boolean | `false` = bị từ chối (vẫn ghi) |
| `args_redacted` | jsonb | Tham số đã che trường nhạy cảm; giới hạn kích thước |
| `data_classes` | text[] | Lớp dữ liệu công cụ trả về |
| `entity_type`, `entity_id` | có thể rỗng | Đối tượng đã chạm, nếu là một đối tượng cụ thể |
| `row_count` | integer | Số dòng trả về |
| `duration_ms` | integer | |
| `occurred_at` | | |

Đây là phần nhật ký "đọc" mà `audit_log` hiện chưa có.

### 3.8. `ai_approval`

| Cột | Kiểu | Ghi chú |
|---|---|---|
| `id` | uuid | |
| `run_id` | uuid | → `ai_run` (đề xuất sinh ra từ lượt nào) |
| `kind` | varchar(40) | Loại hành động; R1 chỉ có loại thử nghiệm, R3 thêm loại báo giá nháp |
| `title` | varchar(200) | |
| `payload` | jsonb | Nội dung đề xuất; **bất biến**; giới hạn kích thước |
| `payload_hash` | varchar(64) | SHA-256 của `payload`; **bất biến** |
| `data_classes` | text[] | Lớp dữ liệu của nội dung đề xuất |
| `status` | enum `ai_approval_status` | `PENDING`, `APPROVED`, `REJECTED`, `EXPIRED`, `EXECUTED`, `FAILED` |
| `requested_for` | uuid | → `employee` (người mà Agent làm thay) |
| `decided_by` | uuid, có thể rỗng | → `employee` |
| `decided_at`, `executed_at` | có thể rỗng | |
| `decision_note` | text, có thể rỗng | |
| `result_entity_type`, `result_entity_id` | có thể rỗng | Đối tượng được tạo ra khi thực thi |
| `created_at`, `expires_at` | | Hết hạn thì không duyệt được nữa |

Trigger bảo vệ chiều chuyển trạng thái: `PENDING` → `APPROVED` / `REJECTED` / `EXPIRED`; `APPROVED` → `EXECUTED` / `FAILED`; mọi chiều khác bị từ chối. `payload`, `payload_hash`, `run_id`, `requested_for` bất biến. Cấm xoá.

Chỉ mục: (`status`, `expires_at`), (`requested_for`, `created_at`).

### 3.9. `ai_budget`

| Cột | Kiểu | Ghi chú |
|---|---|---|
| `id` | uuid | |
| `scope_type` | enum `ai_budget_scope` | `GLOBAL`, `AGENT`, `EMPLOYEE_DEFAULT`, `EMPLOYEE` |
| `agent_id` | uuid, có thể rỗng | Bắt buộc khi `AGENT` |
| `employee_id` | uuid, có thể rỗng | Bắt buộc khi `EMPLOYEE` |
| `period` | enum `ai_budget_period` | `DAY`, `MONTH` |
| `max_cost_micro_usd` | bigint, có thể rỗng | Trần chi phí |
| `max_runs` | integer, có thể rỗng | Trần số lượt hỏi |
| `is_active` | boolean | |
| `updated_at`, `updated_by` | | |

Ràng buộc: phải có ít nhất một trong hai trần; mỗi (phạm vi, đối tượng, kỳ) chỉ một dòng đang bật. `EMPLOYEE_DEFAULT` là hạn mức áp cho mọi nhân viên chưa có dòng riêng.

**Mặc định an toàn:** nếu không có dòng `GLOBAL` nào đang bật thì hệ thống **từ chối chạy** (không có trần = không gọi AI). Migration không tự đặt con số nào; Owner đặt hạn mức khi bật AI lần đầu.

### 3.10. Lớp dữ liệu

Các cột `data_classes` chỉ nhận giá trị trong bảy lớp của kiến trúc R0: `PUBLIC_KNOWLEDGE`, `INTERNAL_KNOWLEDGE`, `CUSTOMER_DATA`, `SELLING_PRICE`, `PURCHASE_PRICE`, `GROSS_MARGIN`, `FINANCIAL_DATA`. Kiểm bằng một hàm bất biến dùng chung trong ràng buộc CHECK (cùng kiểu với các hàm kiểm JSON của phần báo giá).

## 4. Tính bất biến và nhật ký

- `ai_message`, `ai_tool_call`, `ai_agent_version`: trigger chặn sửa, xoá và xoá toàn bảng, tái dùng hàm `fn_block_mutation` đang bảo vệ `audit_log`.
- `ai_run`, `ai_approval`, `ai_conversation`: trigger bảo vệ riêng như mô tả ở mục 3.
- Các thay đổi do con người làm (đổi cấu hình Agent, bật / tắt, đổi hạn mức, duyệt / từ chối đề xuất) ghi thêm `audit_log` qua cổng ghi hiện có, trong cùng giao dịch.
- Theo quyết định QĐ-17: lịch sử trò chuyện và nhật ký AI giữ lâu dài; không có việc dọn tự động.

## 5. Quyền

### 5.1. Sáu mã quyền của R1

Tên vai trò theo `backend/src/modules/auth/bootstrap.ts`. Vai trò quản trị hệ thống không giữ mã nào (tách nhiệm vụ, như các nhóm quyền nghiệp vụ khác).

| Mã quyền | Ý nghĩa | `crm_admin` | `sales` | `technician` | `accountant` |
|---|---|---|---|---|---|
| `ai.sales.use` | Trò chuyện với Sales Agent | ALL | ALL | — | — |
| `ai.knowledge.use` | Trò chuyện với Knowledge Agent | ALL | ALL | ALL | ALL |
| `ai.agent.manage` | Cấu hình Agent, model, hạn mức | ALL | — | — | — |
| `ai.approval.decide` | Duyệt / từ chối đề xuất của Agent | ALL | OWN | — | — |
| `ai.audit.read` | Xem nhật ký AI | ALL | — | — | — |
| `ai.usage.read` | Xem token và chi phí | ALL | — | — | ALL |

Tổng cộng 12 dòng `role_permission`.

Ghi chú:

- Phạm vi `OWN` của `ai.approval.decide` = chỉ duyệt đề xuất Agent tạo ra cho chính mình. Khi thực thi, backend vẫn kiểm thêm quyền nghiệp vụ của hành động (ví dụ `quote.create`).
- Cuộc trò chuyện **luôn** là của riêng từng người, kể cả với người có phạm vi `ALL`. Người có `ai.audit.read` xem được nhật ký (ai hỏi, công cụ nào, lớp dữ liệu nào), không xem nội dung trò chuyện của người khác trong R1.
- Các mã `knowledge.*` (đọc tri thức, giá bán, giá nhập, biên lợi nhuận, tài chính, xác minh, quản lý nguồn Drive) thuộc kế hoạch cơ sở dữ liệu của R2. Quyết định QĐ-03 (Sale và Kế toán được xem giá nhập và biên lợi nhuận) sẽ được hiện thực ở đó.

### 5.2. Phân loại quyền

Migration cập nhật `fn_auth_perm_class` để tiền tố `ai.` (và sẵn cho R2: `knowledge.`) thuộc nhóm `BIZ`. Nhờ vậy ràng buộc tách nhiệm vụ hiện có tự động cấm vai trò quản trị hệ thống giữ các mã này. Cách làm, thứ tự khoá và bước từ chối khi đã có dòng vi phạm theo đúng mẫu của migration báo giá.

### 5.3. Cách cấp quyền

- **Cơ sở dữ liệu mới tinh / CI:** thêm 6 mã vào hợp đồng quyền (`actor.ts`), tập mã đã biết (`scope-merge.ts`) và ma trận trong `bootstrap.ts`, kèm bài kiểm nhất quán giữa ba nơi như các nhóm quyền trước.
- **Cơ sở dữ liệu đã chạy (staging / thật):** tệp chính sách `AI_R1_PERMISSIONS.sql.txt` đi qua **yêu cầu đặc quyền hai người** (mỗi dòng một yêu cầu: tạo → duyệt → thực thi), chạy lại không sinh trùng; kèm `AI_R1_PERMISSIONS_REMOVE.sql.txt` và `AI_R1_PERMISSIONS_TEST.sql.txt`. Theo đúng mẫu `QUOTES_Q3_PERMISSIONS*.sql.txt`.

### 5.4. Quyền của role cơ sở dữ liệu

Role ứng dụng (`siscom_app`) được cấp ở mức tối thiểu; role xác thực và role tài khoản **không** được cấp gì trên các bảng `ai_*`.

| Bảng | SELECT | INSERT | UPDATE | DELETE |
|---|---|---|---|---|
| `ai_model`, `ai_agent`, `ai_budget` | Có | Có | Có | Không |
| `ai_agent_version`, `ai_message`, `ai_tool_call` | Có | Có | Không | Không |
| `ai_conversation`, `ai_run`, `ai_approval` | Có | Có | Có (trigger giới hạn) | Không |

Không cấp `TRUNCATE` cho bảng nào. Sequence của `ai_tool_call`: `USAGE` + `SELECT`.

Các tệp phải sửa cùng PR migration: ma trận cấp quyền (bản mới kế tiếp, bản hiện tại giữ làm đường rollback), danh sách bảng được đọc (`B1.3_S1_APP_SELECT_ALLOWLIST.sql.txt`), tệp kiểm (`B1.3_S1_VERIFY.sql.txt`).

## 6. Tệp sẽ có trong PR migration (R1-2)

| Tệp | Nội dung |
|---|---|
| `backend/prisma/migrations/<thời điểm>_ai_foundation/migration.sql` | 5 kiểu enum, 9 bảng, ràng buộc, chỉ mục, trigger, hai dòng Agent, cập nhật `fn_auth_perm_class`, chú thích bảng và cột |
| `backend/prisma/schema.prisma` | 9 model + 5 enum tương ứng |
| `backend/docs/AI_R1_ROLLBACK.sql.txt` | Gỡ toàn bộ; **từ chối chạy nếu đã có dữ liệu** trong `ai_run`, `ai_message`, `ai_approval` hoặc còn dòng quyền `ai.*` |
| `backend/docs/AI_R1_ROLLBACK_REFUSE_TEST.sql.txt` | Chứng minh rollback từ chối đúng khi có dữ liệu |
| `backend/docs/AI_R1_STRUCTURE_TESTS.sql.txt` | Kiểm ràng buộc và trigger: chỉ thêm, chiều chuyển trạng thái, cột bất biến, lớp dữ liệu hợp lệ, hạn mức |
| `backend/docs/AI_R1_PERMISSIONS.sql.txt`, `..._REMOVE`, `..._TEST` | Cấp, gỡ và diễn tập cấp 6 mã quyền |
| Ma trận cấp quyền, danh sách bảng được đọc, tệp kiểm | Như mục 5.4 |
| `actor.ts`, `scope-merge.ts`, `bootstrap.ts` + bài kiểm | 6 mã quyền mới |

Không thêm dependency. Không có mã nghiệp vụ AI trong PR này (để ở R1-3 trở đi).

## 7. Kiểm thử

- Các tệp kiểm SQL chạy trong CI trên cơ sở dữ liệu tạm, trong giao dịch rồi huỷ — như các đợt trước.
- Bộ kiểm hiện có (`tsc`, `npm run test:unit`, kiểm tích hợp trên cơ sở dữ liệu thử) phải giữ xanh; số bảng và số mã quyền trong các bài kiểm nhất quán được cập nhật.
- Diễn tập đủ vòng trên cơ sở dữ liệu tạm: áp migration → cấp quyền role → cấp quyền hai người → kiểm → rollback → áp lại.

## 8. Thứ tự áp lên cơ sở dữ liệu thật (mỗi bước một phê duyệt riêng)

1. Sao lưu và kiểm tra khôi phục.
2. Áp migration — cần đúng câu phê duyệt migration của Owner, ghi rõ cơ sở dữ liệu đích.
3. Áp ma trận cấp quyền role bản mới.
4. Chạy tệp cấp 6 mã quyền qua yêu cầu hai người.
5. Chạy tệp kiểm.

Sau bước 5 hệ thống **vẫn chưa có AI chạy**: hai Agent ở trạng thái tắt, chưa có model, chưa có hạn mức, chưa có khoá. Migration này không làm thay đổi hành vi nào của CRM hiện tại.

## 9. Rủi ro và phụ thuộc

| # | Vấn đề | Xử lý |
|---|---|---|
| 1 | **Đụng tệp dùng chung với PR #278.** PR #278 (chưa merge) cũng sửa ma trận cấp quyền, danh sách bảng được đọc, tệp kiểm và `schema.prisma`. Hai PR cùng sửa sẽ xung đột. | Theo quy tắc không xếp chồng: PR migration R1-2 chỉ mở **sau khi #278 merge**, hoặc Owner cho phép đi trước và #278 chịu phần hợp nhất. Trong lúc chờ, làm trước R1-3 (Provider Adapter + adapter giả) vì nó không đụng cơ sở dữ liệu và không đụng tệp dùng chung nào. |
| 2 | Thứ tự thời điểm migration giữa nhánh AI và nhánh báo giá (PR #278 có ba migration mang thời điểm sớm hơn) | Đặt thời điểm migration AI **sau** ba migration đó; nếu AI lên `main` trước, phải kiểm lại cách Prisma xử lý migration mang thời điểm cũ hơn trước khi merge (**[CHƯA KIỂM]**). Cách đơn giản nhất: để #278 merge trước. |
| 3 | Bảng nhật ký lớn dần vì giữ lâu dài | Với 3 người dùng và vài chục câu hỏi mỗi ngày, dung lượng nhỏ; có chỉ mục theo thời gian; xem lại khi số người dùng tăng. |
| 4 | `content` và `payload` dạng JSON chứa dữ liệu nhạy cảm | Có cột lớp dữ liệu trên từng dòng; đọc ra luôn lọc theo quyền; nằm trong phạm vi sao lưu hiện có nên bản sao lưu cũng phải được bảo vệ như hiện nay. |
| 5 | Đơn giá model nhập sai làm chi phí ước tính lệch | Chi phí chỉ là ước tính để chặn hạn mức; đối chiếu định kỳ với hoá đơn nhà cung cấp. |

## 10. Việc cần Owner quyết ở bước này

| Mã | Câu hỏi | Khuyến nghị |
|---|---|---|
| R1-QĐ-01 | Duyệt 9 bảng và các ràng buộc ở mục 2–4? | Duyệt |
| R1-QĐ-02 | Duyệt ma trận 6 mã quyền ở mục 5.1? Đặc biệt: Sale dùng cả hai Agent; Kỹ thuật và Kế toán chỉ dùng Knowledge Agent; Kế toán xem được chi phí AI. | Duyệt |
| R1-QĐ-03 | Người có `ai.audit.read` chỉ xem nhật ký, không xem nội dung trò chuyện của người khác? | Đúng, cho R1 |
| R1-QĐ-04 | Thứ tự với PR #278: chờ #278 merge rồi mới mở PR migration, trong lúc chờ làm R1-3 trước? | Đúng |
| R1-QĐ-05 | Không có hạn mức toàn hệ thống thì từ chối chạy AI? | Đúng |

---

**Trạng thái:** kế hoạch chờ Owner duyệt. Chưa viết migration.
