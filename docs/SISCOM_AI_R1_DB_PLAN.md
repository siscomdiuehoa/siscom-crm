# [SISCOM-AI-R1-1] Kế hoạch cơ sở dữ liệu — nhóm AI nền

> **Loại tài liệu:** kế hoạch trình Owner duyệt. **Chưa có migration, chưa có mã, chưa chạm cơ sở dữ liệu nào.**
> **Ngày:** 07/12/2026 · **Nền:** `main` tại `4c2d429` · **Kiến trúc gốc:** `docs/SISCOM_AI_ARCHITECTURE_R0.md` (Owner duyệt 07/12/2026, mục 18).
> Sau khi Owner duyệt tài liệu này mới viết PR migration (R1-2). Việc **chạy** migration trên cơ sở dữ liệu thật là bước duyệt riêng, không nằm trong việc merge.

**Thay đổi sau review PR279-R1** (so với bản tại `eedba28`):

| Mã review | Mức | Đã sửa ở đâu |
|---|---|---|
| PR279-R1-DOC-01 | P1 | R0 mục 10.1 (hợp đồng API dùng `ai.sales.use` / `ai.knowledge.use`, bỏ `ai.agent.use`) và R0 mục 11.1 (ma trận tách hai dòng); tài liệu này mục 5.1 không đổi; bài kiểm T15 |
| PR279-R1-SEC-01 | P1 | R0 mục 5.3a và 13.2; tài liệu này mục 3.5, 3.7, 3.8 (cột `source_refs`, `is_reusable`) và mục 3.11; bài kiểm T10–T14 |
| PR279-R1-DB-01 | P1 | Mục 3.6 (trạng thái `TIMED_OUT`, `ABANDONED`; cột hạn chót, nhịp báo, giữ chỗ, đối soát) và mục 3.6a; mục 3.8 (đề xuất bị gián đoạn); bài kiểm T1–T6 |
| PR279-R1-DB-02 | P2 | Mục 6.1; bài kiểm T7–T9 |
| PR279-R1-DOC-02 | P2 | Mục 2.1 và R0 mục 9.1; bài kiểm T18 |
| Yêu cầu 5 của Owner (đổi nhà cung cấp không mất trí nhớ) | — | Mục 3.12; bài kiểm T16–T17 |
| Yêu cầu 4 của Owner (thông số nội bộ) | — | Đã bỏ khỏi mục 9 của tài liệu này và mục 18 của R0; xem ghi chú trong gói REVIEW-R2 về lịch sử commit |

Trạng thái các mã trên do reviewer xác nhận ở vòng R2; tác giả không tự đánh dấu.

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

### 2.1. Đối chiếu với danh sách bảng của R0 (PR279-R1-DOC-02)

Báo cáo R0 mục 9.1 liệt kê 12 bảng "nhóm AI nền" ở mức kiến trúc. R1-1 chốt **9 bảng**. Ba bảng còn lại và toàn bộ nhóm Brain / Drive được xử lý như sau:

| Bảng trong R0 | Trong R1-1 | Lý do |
|---|---|---|
| `ai_model`, `ai_agent`, `ai_agent_version`, `ai_conversation`, `ai_message`, `ai_run`, `ai_tool_call`, `ai_approval`, `ai_budget` | **Có** (9 bảng) | Cần cho Provider Adapter, Agent Registry, Agent Execution, Approval Center, hạn mức |
| `ai_provider` | **Bỏ hẳn** | Nhà cung cấp là mã adapter + biến môi trường; một bảng riêng chỉ lặp lại `ai_model.provider_key` và tạo thêm chỗ có thể lệch với mã. Nếu sau này cần bật / tắt cả một nhà cung cấp từ giao diện thì thêm bằng kế hoạch riêng |
| `ai_feedback` | **Hoãn sang R2** | Phản hồi chỉ có nghĩa khi đã có Agent trả lời thật (Knowledge Agent ở R2); R1 chỉ chạy với adapter giả |
| `ai_job` | **Hoãn sang R2** | Hàng đợi việc nền phục vụ đồng bộ Drive và trích tài liệu; R1 không có việc nền nào ngoài bộ quét lượt chạy treo (mục 3.6a), vốn không cần bảng riêng |
| `drive_connection`, `kb_source`, `drive_sync_state`, `drive_sync_run`, `kb_document`, `kb_document_revision`, `kb_chunk`, `kb_item`, `kb_item_source`, `kb_supplier`, `kb_product`, `kb_selling_price_list`, `kb_selling_price`, `kb_purchase_price_list`, `kb_purchase_price` | **R2** | Thuộc Brain và Drive Connector; có kế hoạch cơ sở dữ liệu riêng (R2-1) |
| `kb_chunk_embedding` | **Chưa có kế hoạch** | Chỉ khi Owner duyệt tìm kiếm ngữ nghĩa (QĐ-07: chưa làm) |

Không bảng nào của R3 được tạo ở R1; R3 chỉ thêm loại đề xuất mới vào cột `ai_approval.kind` (giá trị, không phải cấu trúc).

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
| `content_version` | smallint | Số phiên bản của định dạng trung lập (bắt đầu từ 1) để về sau đổi định dạng mà vẫn đọc được tin nhắn cũ |
| `data_classes` | text[] | Lớp dữ liệu của tin nhắn này |
| `source_refs` | jsonb | Danh sách đối tượng nguồn (mục 3.11) |
| `is_reusable` | boolean | `false` = không được nạp lại vào ngữ cảnh các lượt sau (mục 3.11) |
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
| `status` | enum `ai_run_status` | `RUNNING`, `SUCCEEDED`, `FAILED`, `REFUSED_BUDGET`, `CANCELLED`, `TIMED_OUT`, `ABANDONED` |
| `input_tokens`, `output_tokens` | integer | ≥ 0 |
| `cost_micro_usd` | bigint | Chi phí ước tính; ≥ 0 |
| `reserved_cost_micro_usd` | bigint | Phần hạn mức **giữ chỗ** khi lượt bắt đầu (trần chi phí tối đa của một lượt theo cấu hình); ≥ 0 |
| `deadline_at` | timestamptz | Hạn chót của lượt = lúc bắt đầu + thời gian chờ tối đa cho cả lượt; bắt buộc, bất biến |
| `heartbeat_at` | timestamptz | Lần gần nhất tiến trình xác nhận còn đang xử lý lượt này |
| `worker_id` | varchar(64) | Mã của tiến trình backend đang giữ lượt (sinh ngẫu nhiên mỗi lần khởi động; không phải tên máy) |
| `provider_request_id` | varchar(120), có thể rỗng | Mã yêu cầu phía nhà cung cấp của lần gọi cuối — chỉ dùng để đối soát, không dùng để nạp lại hội thoại |
| `closed_by` | varchar(12), có thể rỗng | `WORKER` (kết thúc bình thường) hoặc `SWEEPER` (bộ quét đóng thay) |
| `reconciled_at`, `reconciled_input_tokens`, `reconciled_output_tokens`, `reconciled_cost_micro_usd`, `reconcile_note` | có thể rỗng | Kết quả đối soát sau khi lượt đã đóng; **chỉ ghi được một lần** |
| `tool_rounds` | integer | Số vòng công cụ đã chạy |
| `data_classes` | text[] | Tập lớp dữ liệu đã đi vào ngữ cảnh (quy tắc "mực nước cao nhất") |
| `error_code` | varchar(60), có thể rỗng | Mã lỗi, không chứa nội dung nhạy cảm |
| `request_id` | varchar(64), có thể rỗng | Nối với `audit_log.request_id` |
| `started_at`, `finished_at` | | `finished_at` rỗng khi đang chạy |

Trigger bảo vệ: chỉ cho sửa khi dòng đang `RUNNING`; khi đã sang trạng thái kết thúc thì khoá hẳn, trừ **một lần** ghi nhóm cột đối soát (`reconciled_*`, `reconcile_note`) khi chúng còn rỗng; các cột định danh (`conversation_id`, `agent_version_id`, `employee_id`, `started_at`, `deadline_at`) bất biến; `status` chỉ đi một chiều từ `RUNNING` sang một trạng thái kết thúc; cấm xoá.

Ràng buộc thêm: mỗi cuộc trò chuyện chỉ có **một** lượt `RUNNING` tại một thời điểm (chỉ mục duy nhất có điều kiện); trạng thái kết thúc thì `finished_at` và `closed_by` phải có.

### 3.6a. Lượt chạy treo: timeout, phục hồi, đối soát (PR279-R1-DB-01)

**Vì sao lượt chạy có thể treo:** tiến trình backend bị dừng giữa chừng (khởi động lại, lỗi, mất điện), nhà cung cấp không trả lời, hoặc công cụ chạy quá lâu. Khi đó dòng `ai_run` nằm mãi ở `RUNNING`, giữ chỗ hạn mức và chặn cuộc trò chuyện (vì mỗi cuộc chỉ được một lượt đang chạy).

**Nguyên tắc: không xoá, không sửa lịch sử — chỉ đóng lượt bằng một trạng thái kết thúc nói đúng sự thật.**

| Cơ chế | Thiết kế |
|---|---|
| Hạn chót | Mỗi lượt có `deadline_at` đặt lúc tạo. Tiến trình đang xử lý tự dừng khi quá hạn và đóng lượt là `TIMED_OUT` (`closed_by = WORKER`). Mỗi lần gọi nhà cung cấp và mỗi công cụ có thời gian chờ riêng, luôn ngắn hơn phần còn lại của hạn chót. |
| Nhịp báo | Trong lúc xử lý, tiến trình cập nhật `heartbeat_at` theo chu kỳ ngắn. |
| Bộ quét | Chạy lúc backend khởi động và định kỳ. Lượt `RUNNING` được coi là treo khi **quá `deadline_at`**, hoặc **`heartbeat_at` đã cũ quá ngưỡng** (tiến trình giữ lượt đã chết). Bộ quét đóng lượt bằng **một câu lệnh cập nhật có điều kiện `status = 'RUNNING'`**: quá hạn ⇒ `TIMED_OUT`; mất nhịp ⇒ `ABANDONED`; `closed_by = SWEEPER`, có `finished_at` và `error_code`. |
| Tranh chấp | Tiến trình và bộ quét cùng muốn đóng một lượt: ai cập nhật trước thì thắng; bên sau thấy 0 dòng bị ảnh hưởng (hoặc bị trigger từ chối) và **bỏ kết quả của mình**, không ghi đè. Câu trả lời đến muộn sau khi lượt đã đóng không được ghi thành tin nhắn. |
| Dữ liệu đã ghi | Tin nhắn của người dùng và các dòng `ai_tool_call` đã ghi trước khi treo **giữ nguyên**. Tin nhắn trả lời của Agent chỉ được ghi trong cùng giao dịch với việc đóng lượt là `SUCCEEDED`, nên lượt treo không bao giờ để lại câu trả lời dở dang. |
| Hạn mức | Lượt `RUNNING` được tính vào hạn mức bằng `reserved_cost_micro_usd`, nên nhiều lượt treo không thể lách trần. Khi lượt đóng, phần giữ chỗ được thay bằng chi phí đã biết; với `TIMED_OUT` / `ABANDONED` mà chưa rõ chi phí thật thì **tính bằng toàn bộ phần giữ chỗ** (thà tính dư) cho tới khi đối soát. |
| Đối soát | Với lượt `TIMED_OUT` / `ABANDONED` có `provider_request_id`: người có quyền quản trị đối chiếu với số liệu sử dụng phía nhà cung cấp và ghi **một lần** vào nhóm cột `reconciled_*` (kèm ghi chú). Số liệu gốc không bị sửa; báo cáo chi phí ưu tiên số đã đối soát nếu có. Lượt không có `provider_request_id` (chết trước khi gọi) được đối soát bằng 0 và ghi chú lý do. |
| Sau phục hồi | Cuộc trò chuyện dùng lại được ngay; người dùng thấy lượt trước "hết thời gian" hoặc "bị gián đoạn" và tự hỏi lại. **Không tự chạy lại** lượt treo (tránh gọi công cụ hai lần và tốn tiền hai lần). |
| Đề xuất chờ duyệt | Đề xuất `APPROVED` mà việc thực thi bị gián đoạn: bộ quét chuyển sang `FAILED` kèm lý do, **không tự thực thi lại**. Việc thực thi và việc đánh dấu `EXECUTED` nằm trong cùng một giao dịch với thao tác nghiệp vụ, nên không có trạng thái "đã làm nhưng chưa ghi". Người dùng tạo đề xuất mới nếu vẫn cần. |
| Nhật ký | Mỗi lần bộ quét đóng một lượt hay một đề xuất đều ghi `audit_log` (hành động, mã lượt, lý do). |

Các ngưỡng (chu kỳ nhịp báo, ngưỡng mất nhịp, chu kỳ quét) là cấu hình của backend, có giá trị mặc định trong mã và giới hạn trên dưới khi nạp cấu hình; không nằm trong cơ sở dữ liệu.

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
| `source_refs` | jsonb | Danh sách đối tượng công cụ đã trả về (mục 3.11) |
| `is_reusable` | boolean | `false` khi kết quả không liệt kê được đủ nguồn (mục 3.11) |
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
| `source_refs` | jsonb | Danh sách đối tượng nguồn của nội dung đề xuất (mục 3.11); **bất biến** |
| `status` | enum `ai_approval_status` | `PENDING`, `APPROVED`, `REJECTED`, `EXPIRED`, `EXECUTED`, `FAILED` |
| `requested_for` | uuid | → `employee` (người mà Agent làm thay) |
| `decided_by` | uuid, có thể rỗng | → `employee` |
| `decided_at`, `executed_at` | có thể rỗng | |
| `decision_note` | text, có thể rỗng | |
| `result_entity_type`, `result_entity_id` | có thể rỗng | Đối tượng được tạo ra khi thực thi |
| `created_at`, `expires_at` | | Hết hạn thì không duyệt được nữa |

Trigger bảo vệ chiều chuyển trạng thái: `PENDING` → `APPROVED` / `REJECTED` / `EXPIRED`; `APPROVED` → `EXECUTED` / `FAILED`; mọi chiều khác bị từ chối. `payload`, `payload_hash`, `source_refs`, `run_id`, `requested_for` bất biến. Cấm xoá.

**Đề xuất bị gián đoạn khi đang thực thi (PR279-R1-DB-01):** đề xuất ở `APPROVED` mà tiến trình thực thi chết giữa chừng thì bộ quét (mục 3.6a) chuyển sang `FAILED` kèm lý do; **không tự thực thi lại**. Việc thực thi và việc ghi `EXECUTED` + `result_entity_*` nằm trong cùng một giao dịch với thao tác nghiệp vụ, nên không có trạng thái "đã tạo đối tượng nhưng đề xuất chưa đóng". Muốn làm lại thì Agent tạo đề xuất mới và phải được duyệt lại.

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

### 3.11. Đối tượng nguồn và kiểm quyền lúc truy xuất (PR279-R1-SEC-01)

Hiện thực phần cơ sở dữ liệu của báo cáo R0 mục 5.3a cho các bảng R1.

**Cột `source_refs`** (trên `ai_message`, `ai_tool_call`, `ai_approval`): mảng JSON các phần tử `{ "type": <loại đối tượng>, "id": <uuid> }`. Loại đối tượng lấy từ một danh sách đóng (`customer`, `contact`, `activity`, `opportunity`, `quote`; R2 thêm loại của Brain). Hàm bất biến dùng chung kiểm hình dạng, loại hợp lệ, không trùng, và số phần tử tối đa.

**Cột `is_reusable`** (trên `ai_message`, `ai_tool_call`): `false` nghĩa là nội dung chỉ có giá trị trong đúng lượt chạy sinh ra nó.

**Ràng buộc trong cơ sở dữ liệu (chặn trường hợp mã quên ghi nguồn):**

- Dòng có `CUSTOMER_DATA` trong `data_classes` thì **hoặc** `source_refs` không rỗng, **hoặc** `is_reusable = false`. Vi phạm ⇒ từ chối ghi.
- `ai_approval` có `CUSTOMER_DATA` thì `source_refs` bắt buộc không rỗng (đề xuất luôn phải truy được về đối tượng cụ thể).
- `source_refs` của `ai_approval` bất biến như `payload`.

**Luật ở tầng ứng dụng (kiểm bằng bài kiểm tích hợp, mục 7):**

| Tình huống | Luật |
|---|---|
| Công cụ trả kết quả | Công cụ **bắt buộc** khai báo danh sách đối tượng đã trả về; khung công cụ ghi vào `ai_tool_call.source_refs`. Công cụ không liệt kê được (kết quả gộp, vượt số phần tử tối đa) ⇒ khung tự đặt `is_reusable = false`. |
| Ghi tin nhắn trả lời | `source_refs` của tin nhắn = **hợp** nguồn của mọi kết quả công cụ và mọi tin nhắn cũ đã nằm trong ngữ cảnh của lượt đó. Nếu trong ngữ cảnh có phần không tái dùng được ⇒ tin nhắn trả lời cũng `is_reusable = false`. |
| Nạp lịch sử vào ngữ cảnh lượt mới | Chỉ lấy tin nhắn `is_reusable = true`, qua phép kiểm lớp dữ liệu, **và** người đang hỏi qua được luật truy cập hiện có của module sở hữu với **mọi** phần tử của `source_refs` — kiểm lại ở mỗi lượt, bằng Actor hiện tại. |
| Hiển thị lịch sử cho chính chủ | Cùng phép kiểm; tin nhắn không qua thì trả về dạng che "nội dung không còn quyền xem" (vẫn giữ nguyên trong cơ sở dữ liệu). |
| Duyệt đề xuất | Người duyệt phải qua phép kiểm với mọi `source_refs` của đề xuất **tại lúc duyệt**, ngoài `ai.approval.decide` và quyền nghiệp vụ của hành động. |
| Xem nhật ký (`ai.audit.read`) | Thấy loại và số lượng đối tượng, lớp dữ liệu, công cụ; **không** thấy nội dung tin nhắn hay tham số chi tiết của người khác (R1-QĐ-03). |
| Tóm tắt hội thoại (khi có) | Là một tin nhắn như mọi tin nhắn khác: mang hợp nguồn của phần được tóm tắt và chịu đúng các luật trên. R1 chưa có chức năng tóm tắt; luật đặt sẵn để R2 / R3 không mở đường vòng. |

Phép kiểm theo đối tượng **dùng lại hàm truy cập của module sở hữu** (cùng hàm mà API của module đó dùng), không viết lại luật phạm vi trong module AI — để khi luật của CRM đổi thì AI đổi theo, và không có hai bản luật lệch nhau.

**Phần thuộc R2 (ngoài PR migration R1):** bảng ký ức `kb_item` + `kb_item_source` và mọi câu truy vấn tìm kiếm của Brain phải gắn luật truy cập đối tượng ngay trong câu truy vấn. Yêu cầu này được ghi thành điều kiện bắt buộc của kế hoạch cơ sở dữ liệu R2.

### 3.12. Rà soát: đổi nhà cung cấp không mất trí nhớ

Rà từng cột có liên quan tới nhà cung cấp trong 9 bảng:

| Cột | Vai trò | Đổi nhà cung cấp thì sao |
|---|---|---|
| `ai_model.provider_key`, `ai_model.model_id` | Cấu hình | Thêm dòng model mới; dòng cũ giữ nguyên để các phiên bản cấu hình cũ còn truy được |
| `ai_agent_version.model_id`, `fallback_model_id` | Cấu hình | Tạo phiên bản cấu hình mới trỏ model mới; lời dẫn hệ thống và danh sách công cụ là của SISCOM, mang sang nguyên vẹn |
| `ai_run.provider_key`, `model_id_text`, `provider_request_id`, số token | **Nhật ký** | Chỉ ghi lại "lượt này đã gọi ai"; không được đọc lại để dựng ngữ cảnh |
| `ai_message.content` + `content_version` | **Trí nhớ** | Định dạng trung lập của SISCOM; adapter mới đọc được ngay toàn bộ lịch sử |
| `ai_message.source_refs`, `data_classes`, `is_reusable` | Trí nhớ (kiểm soát truy cập) | Không liên quan nhà cung cấp |
| `ai_tool_call.*`, `ai_approval.*`, `ai_conversation.*`, `ai_budget.*` | Dữ liệu SISCOM | Không có cột nào của nhà cung cấp |

Các điều cấm để giữ tính độc lập (mỗi điều có bài kiểm ở mục 7):

- Không lưu và không dùng trạng thái phía nhà cung cấp: không mã hội thoại / thread, không mã tệp đã tải lên, không "memory" hay bộ nhớ đệm lời dẫn làm nơi lưu duy nhất. Ngữ cảnh của mỗi lượt **luôn dựng lại từ cơ sở dữ liệu của SISCOM**.
- Mã định danh lời gọi công cụ trong `content` do SISCOM sinh; mã do nhà cung cấp trả về chỉ sống trong adapter, trong phạm vi một lần gọi.
- Tên công cụ, khuôn tham số, vai của tin nhắn là của SISCOM; adapter chuyển đổi hai chiều.
- Không cột nào ngoài nhóm nhật ký ở trên tham chiếu `provider_key`; không khoá ngoại nào từ dữ liệu trí nhớ tới `ai_model`.
- Hạn mức tính theo chi phí quy đổi và số lượt, không theo đơn vị riêng của một nhà cung cấp.

Kết luận rà soát: với 9 bảng này, thay nhà cung cấp hay model chỉ **thêm** dòng cấu hình; không có dòng trí nhớ nào phải sửa, chuyển đổi hay bỏ.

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
| `backend/docs/AI_R1_ROLLBACK.sql.txt` | Gỡ toàn bộ, **chỉ sau khi qua hết các phép kiểm ở mục 6.1** |
| `backend/docs/AI_R1_ROLLBACK_REFUSE_TEST.sql.txt` | Chứng minh rollback từ chối đúng ở **từng** điều kiện của mục 6.1 |
| `backend/docs/AI_R1_STRUCTURE_TESTS.sql.txt` | Kiểm ràng buộc và trigger: chỉ thêm, chiều chuyển trạng thái, cột bất biến, lớp dữ liệu hợp lệ, hạn mức |
| `backend/docs/AI_R1_PERMISSIONS.sql.txt`, `..._REMOVE`, `..._TEST` | Cấp, gỡ và diễn tập cấp 6 mã quyền |
| Ma trận cấp quyền, danh sách bảng được đọc, tệp kiểm | Như mục 5.4 |
| `actor.ts`, `scope-merge.ts`, `bootstrap.ts` + bài kiểm | 6 mã quyền mới |

Không thêm dependency. Không có mã nghiệp vụ AI trong PR này (để ở R1-3 trở đi).

### 6.1. Rollback: kiểm toàn bộ trước khi phá schema (PR279-R1-DB-02)

Tệp rollback chạy trong **một giao dịch**, khoá các bảng liên quan trước, **kiểm hết rồi mới gỡ**; bất kỳ phép kiểm nào trượt ⇒ dừng với thông báo nêu rõ điều kiện, không thay đổi gì.

| # | Phép kiểm trước khi gỡ | Từ chối khi |
|---|---|---|
| 1 | **Cả 9 bảng `ai_*`**, từng bảng một | Có bất kỳ dòng nào trong `ai_run`, `ai_message`, `ai_tool_call`, `ai_approval`, `ai_conversation`, `ai_agent_version`, `ai_model`, `ai_budget`; hoặc `ai_agent` khác đúng hai dòng gốc do migration thêm (thêm dòng, hoặc dòng gốc đã bị bật / trỏ phiên bản) |
| 2 | Quyền nghiệp vụ | Còn dòng `role_permission` nào trỏ tới mã `ai.*` (phải gỡ trước bằng tệp gỡ quyền hai người); còn yêu cầu đặc quyền đang chờ liên quan mã `ai.*` |
| 3 | Mã quyền | Sau bước 2, mã `ai.*` trong `permission` được gỡ trong chính giao dịch này; từ chối nếu có vai trò quản trị hệ thống đang giữ mã khiến việc trả `fn_auth_perm_class` về bản cũ vi phạm ràng buộc tách nhiệm vụ |
| 4 | Phụ thuộc từ đối tượng khác | Có bảng, khoá ngoại, view, hàm hay trigger **ngoài** nhóm R1 phụ thuộc vào bảng hoặc kiểu enum `ai_*` (tra danh mục hệ thống của PostgreSQL). Ví dụ: các bảng R2 đã tồn tại ⇒ phải rollback R2 trước |
| 5 | Migration mới hơn | Bảng lịch sử migration có migration áp **sau** migration AI mà chưa được rollback |
| 6 | Quyền của role | Role ứng dụng còn quyền trên bảng `ai_*` ngoài ma trận ⇒ báo để người chạy áp lại ma trận bản trước; tệp rollback tự thu quyền trên các bảng nó sắp gỡ |
| 7 | Nhật ký hệ thống | **Không từ chối, nhưng báo số lượng:** các dòng `audit_log` có loại đối tượng `ai_*` được **giữ nguyên** (nhật ký không bao giờ bị xoá); tệp in ra số dòng để người chạy biết lịch sử vẫn còn sau rollback |

Thứ tự gỡ sau khi qua kiểm: thu quyền role → gỡ trigger → gỡ bảng theo thứ tự phụ thuộc (bảng con trước) → trả `fn_auth_perm_class` về đúng bản trước migration → gỡ hàm kiểm và kiểu enum → gỡ dòng trong bảng lịch sử migration. Cuối tệp có bước tự kiểm: không còn đối tượng `ai_*` nào, và `fn_auth_perm_class` cho kết quả như trước migration trên bộ mã mẫu.

Hệ quả có chủ ý: **khi AI đã được dùng thật thì rollback cấu trúc không còn là lối thoát** — đúng như các đợt Báo giá. Lối thoát lúc đó là tắt Agent (cờ `is_enabled`) và gỡ quyền `ai.*`; dữ liệu và lịch sử ở nguyên chỗ.

## 7. Kiểm thử

- Các tệp kiểm SQL chạy trong CI trên cơ sở dữ liệu tạm, trong giao dịch rồi huỷ — như các đợt trước.
- Bộ kiểm hiện có (`tsc`, `npm run test:unit`, kiểm tích hợp trên cơ sở dữ liệu thử) phải giữ xanh; số bảng và số mã quyền trong các bài kiểm nhất quán được cập nhật.
- Diễn tập đủ vòng trên cơ sở dữ liệu tạm: áp migration → cấp quyền role → cấp quyền hai người → kiểm → rollback → áp lại.

### 7.1. Bài kiểm bổ sung sau review PR279-R1

Tất cả chạy trên cơ sở dữ liệu tạm và adapter giả. Cột "PR" là nơi bài kiểm được viết.

| Mã | Vấn đề | Bài kiểm | Đạt khi | PR |
|---|---|---|---|---|
| T1 | DB-01 | Lượt `RUNNING` quá `deadline_at`, chạy bộ quét | Lượt thành `TIMED_OUT`, `closed_by = SWEEPER`, có `finished_at`; tin nhắn người dùng và `ai_tool_call` cũ còn nguyên; có dòng `audit_log` | R1-5 |
| T2 | DB-01 | Lượt `RUNNING` có `heartbeat_at` cũ, chưa quá hạn | Thành `ABANDONED`; lượt có nhịp báo mới **không** bị đụng | R1-5 |
| T3 | DB-01 | Tiến trình và bộ quét cùng đóng một lượt (hai kết nối) | Đúng một bên thắng; bên kia không ghi đè; không sinh tin nhắn trả lời cho lượt đã đóng | R1-5 |
| T4 | DB-01 | Sửa lượt đã đóng; xoá lượt; đổi `deadline_at`; ghi `reconciled_*` lần hai | Cả bốn bị cơ sở dữ liệu từ chối; ghi `reconciled_*` lần đầu được | R1-2 |
| T5 | DB-01 | Nhiều lượt treo liên tiếp với hạn mức thấp | Phần giữ chỗ được tính: lượt mới bị `REFUSED_BUDGET` trước khi adapter được gọi; sau khi quét, hạn mức tính theo luật ở mục 3.6a | R1-5 |
| T6 | DB-01 | Hai lượt `RUNNING` cùng một cuộc trò chuyện; đề xuất `APPROVED` bị gián đoạn khi thực thi | Lượt thứ hai bị từ chối; sau khi quét cuộc trò chuyện dùng lại được; đề xuất thành `FAILED`, không tự thực thi lại, không tạo đối tượng nghiệp vụ nào | R1-2, R1-6 |
| T7 | DB-02 | Rollback khi **từng** bảng trong 9 bảng có một dòng (chín lần chạy riêng) | Lần nào cũng bị từ chối, không đối tượng nào bị gỡ | R1-2 |
| T8 | DB-02 | Rollback khi còn `role_permission` mã `ai.*`; khi có bảng ngoài phụ thuộc; khi `ai_agent` gốc đã bị bật | Bị từ chối đúng điều kiện, thông báo nêu rõ lý do | R1-2 |
| T9 | DB-02 | Rollback trên cơ sở dữ liệu sạch rồi áp lại migration | Gỡ hết đối tượng `ai_*`; `fn_auth_perm_class` trả về bản trước; dòng `audit_log` cũ còn nguyên; áp lại thành công | R1-2 |
| T10 | SEC-01 | Ghi tin nhắn / kết quả công cụ có `CUSTOMER_DATA` mà không có `source_refs` và `is_reusable = true`; `source_refs` sai hình dạng hoặc sai loại | Cơ sở dữ liệu từ chối | R1-2 |
| T11 | SEC-01 | Lịch sử có tin nhắn về khách X; đổi chủ khách X; hỏi tiếp | Ngữ cảnh gửi adapter giả không chứa nội dung về X; API lịch sử trả dạng che; dòng trong cơ sở dữ liệu không đổi | R1-5 |
| T12 | SEC-01 | Công cụ giả trả kết quả không kèm danh sách nguồn | Khung tự đặt `is_reusable = false`; lượt sau không thấy nội dung đó; tin nhắn trả lời cũng không tái dùng | R1-5 |
| T13 | SEC-01 | Người có `ai.approval.decide` phạm vi `ALL` nhưng không có quyền nghiệp vụ; người duyệt không qua được một `source_refs` | Cả hai không duyệt được | R1-6 |
| T14 | SEC-01 | Người có `ai.audit.read` gọi API nhật ký và API trò chuyện của người khác | Thấy nhật ký không kèm nội dung; API trò chuyện trả từ chối | R1-5 |
| T15 | DOC-01 | Kiểm tĩnh: tập mã `ai.*` trong `actor.ts`, `scope-merge.ts`, `bootstrap.ts`, tệp cấp quyền SQL và các điểm kiểm trong controller | Trùng nhau đúng 6 mã; chuỗi `ai.agent.use` không xuất hiện trong mã | R1-2, R1-5 |
| T16 | Độc lập nhà cung cấp | Kiểm tĩnh: ngoài thư mục adapter không có import adapter cụ thể; không có trường mang mã hội thoại / thread / tệp của nhà cung cấp trong định dạng trung lập | Đạt | R1-3 |
| T17 | Độc lập nhà cung cấp | Trò chuyện có gọi công cụ với adapter giả A; đổi Agent sang adapter giả B (định dạng dây khác hẳn); hỏi tiếp | B nhận đủ lịch sử kể cả lời gọi và kết quả công cụ; so mã băm mọi dòng `ai_message` trước và sau: không đổi | R1-5 |
| T18 | DOC-02 | Kiểm cấu trúc: sau migration có đúng 9 bảng `ai_*`, không có `ai_provider`, `ai_feedback`, `ai_job`, không có bảng `kb_*` / `drive_*` | Đạt | R1-2 |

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
| 3 | Bảng nhật ký lớn dần vì giữ lâu dài | Với quy mô sử dụng ban đầu (Owner đã chốt, ghi ở tài liệu nội bộ không công khai), dung lượng nhỏ; có chỉ mục theo thời gian; xem lại khi số người dùng tăng. |
| 4 | `content` và `payload` dạng JSON chứa dữ liệu nhạy cảm | Có cột lớp dữ liệu trên từng dòng; đọc ra luôn lọc theo quyền; nằm trong phạm vi sao lưu hiện có nên bản sao lưu cũng phải được bảo vệ như hiện nay. |
| 5 | Đơn giá model nhập sai làm chi phí ước tính lệch | Chi phí chỉ là ước tính để chặn hạn mức; đối chiếu định kỳ với hoá đơn nhà cung cấp. |

## 10. Việc cần Owner quyết ở bước này

| Mã | Câu hỏi | Khuyến nghị | Owner trả lời (review PR279-R1) |
|---|---|---|---|
| R1-QĐ-01 | Duyệt 9 bảng và các ràng buộc ở mục 2–4? | Duyệt | **Duyệt có điều kiện:** sau khi sửa xong các điểm cơ sở dữ liệu (DB-01, DB-02) |
| R1-QĐ-02 | Duyệt ma trận 6 mã quyền ở mục 5.1? Đặc biệt: Sale dùng cả hai Agent; Kỹ thuật và Kế toán chỉ dùng Knowledge Agent; Kế toán xem được chi phí AI. | Duyệt | **Duyệt có điều kiện:** sau khi thống nhất hợp đồng quyền (DOC-01) |
| R1-QĐ-03 | Người có `ai.audit.read` chỉ xem nhật ký, không xem nội dung trò chuyện của người khác? | Đúng, cho R1 | **Đồng ý** |
| R1-QĐ-04 | Thứ tự với PR #278: chờ #278 merge rồi mới mở PR migration, trong lúc chờ làm R1-3 trước? | Đúng | **Đồng ý:** chờ #278 merge rồi mới mở PR migration; R1-3 có thể chuẩn bị độc lập |
| R1-QĐ-05 | Không có hạn mức toàn hệ thống thì từ chối chạy AI? | Đúng | **Đồng ý** |

Giữ nguyên theo quyết định của Owner: giá nhập và biên lợi nhuận vẫn là lớp Restricted; tài liệu này và R1 **không** cấp thêm quyền tài chính hay quyền xác minh bảng giá cho vai trò nào.

---

**Trạng thái:** đã sửa theo review PR279-R1, chờ ChatGPT review vòng R2. Hai điều kiện của R1-QĐ-01 và R1-QĐ-02 chỉ coi là đạt khi reviewer xác nhận. Chưa viết migration; chưa bắt đầu R1-3 (chờ quyết định riêng của Owner).
