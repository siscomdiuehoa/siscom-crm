# [SISCOM-AI-ARCHITECTURE-R0] SISCOM AI — Bộ não dùng chung và hai Agent

> **Loại tài liệu:** báo cáo khảo sát và đề xuất kiến trúc (R0). **Không có mã, migration, dependency hay cấu hình nào được thêm ở R0.**
> **Ngày:** 05/12/2026 · **Nền khảo sát:** nhánh `main` tại `4c2d429` · **Tác giả:** Claude (theo `docs/QUY_TRINH_PHOI_HOP_AI.md`).
> **Điều kiện dừng:** sau R0 dừng lại, chờ Owner duyệt kiến trúc. Chưa lập trình R1.
>
> Quy ước trong tài liệu: **[ĐÃ KIỂM]** = sự thật đọc được từ repo tại `4c2d429`; **[ĐỀ XUẤT]** = thiết kế chờ duyệt; **[CHƯA KIỂM]** = chưa xác minh, không được coi là sự thật.
> "R0–R3" ở đây là **giai đoạn sản phẩm**; vòng review của từng PR vẫn đánh số riêng theo quy trình (`PR<số>-R<vòng>`).

## 0. Tám quyết định Owner đã chốt (không đổi nếu Owner chưa duyệt)

1. Agent 1 = **SISCOM Sales Agent**.
2. Agent 2 = **SISCOM Knowledge Agent**.
3. Google Drive **chỉ đọc**.
4. Giá vốn là dữ liệu **Restricted**, chỉ người được cấp quyền mới xem.
5. Hai Agent dùng chung **một SISCOM AI Brain**.
6. Bộ nhớ và dữ liệu thuộc SISCOM, không gắn với nhà cung cấp AI.
7. Thay OpenAI bằng Claude, Gemini hay nhà cung cấp khác không làm mất tri thức đã tích luỹ.
8. Giữ giao diện quản lý AI Agent tại `#/agents`.

Toàn bộ thiết kế dưới đây bám theo tám điểm này.

## 1. Hiện trạng module AI Agent

**[ĐÃ KIỂM]**

| Hạng mục | Hiện trạng tại `4c2d429` |
|---|---|
| Mục menu | `frontend/siscom-crm-web/src/ds/navigation/Sidebar.jsx` có mục `agents` ("Quản lý AI Agent", nhãn "Mới") và mục `office` ("Văn phòng AI 3D"). |
| Trang `#/agents` | **Chưa có trang.** `App.jsx` không có nhánh nào cho `agents` / `office`; bấm vào menu rơi về màn hình chờ dùng chung (trạng thái trống "chờ duyệt giai đoạn 1"). |
| Thành phần giao diện có sẵn | `src/ds/ai/`: `AgentCard.jsx` (thẻ agent: tên, vai trò, trạng thái, model, phòng ban, số việc, độ chính xác, độ trễ, việc đang làm, bật / tắt), `AgentStatus.jsx`, `ApprovalCard.jsx` (thẻ đề xuất chờ duyệt: tóm tắt, độ tin cậy, các bước, Duyệt / Từ chối / Sửa), `ChatPanel.jsx`. Chỉ `AgentStatus` đang được Dashboard dùng. |
| Backend cho AI | **Không có.** Không có module, bảng, API, biến môi trường hay thư viện nào liên quan AI. |
| Nhánh khác | Không tìm thấy trang agents trong bản sao giao diện ở `backend/src` hay ở các nhánh trên remote. |

**Hệ quả với quyết định số 8:** "giao diện hiện có tại `#/agents`" trong repo chính thức hiện là **mục menu + màn hình chờ + 4 thành phần giao diện**, chưa phải một trang chạy được. Giữ nguyên = giữ mục menu, đường dẫn `#/agents` và dựng trang từ đúng 4 thành phần này. Nếu Owner có một bản trang agents đầy đủ ở nơi khác (ví dụ bản demo cục bộ ngoài repo — **[CHƯA KIỂM]**), cần Owner chỉ ra để dùng làm mẫu (mục 17, QĐ-01).

## 2. Hiện trạng repository

**[ĐÃ KIỂM]**

- **Kiến trúc:** Modular Monolith. Backend NestJS 11 + Prisma 7 + PostgreSQL (`backend/src/modules/<miền>`, hạ tầng chung ở `backend/src/common`). Frontend chính thức `frontend/siscom-crm-web` (React 18 + Vite 5, không có thư viện giao diện ngoài). Node ≥ 24.11.
- **Module nghiệp vụ:** `accounts`, `activities`, `auth`, `customers`, `lookups`, `opportunities`, `quotes`.
- **Dependency backend:** NestJS (common, core, config, jwt, platform-express, throttler), Prisma + adapter-pg, `pg`, `argon2`, `helmet`, `class-validator`, `class-transformer`, `dotenv`, `rxjs`. **Không có** SDK AI, thư viện Google, hàng đợi, bộ lập lịch, thư viện đọc PDF / Excel. Mã backend hiện **không gọi ra dịch vụ bên ngoài nào** (không có HTTP client trong `backend/src`).
- **Cơ sở dữ liệu:** 19 migration trên `main`. Phần mở rộng đã bật: `pg_trgm`, `unaccent` (đang dùng cho tìm kiếm gập dấu tiếng Việt, chỉ mục GIN trigram). Chưa có `pgvector`. Các nhóm bảng chính: nhân sự và phân quyền (`employee`, `department`, `role`, `permission`, `role_permission`, `employee_role`), CRM (`customer`, `contact`, `activity`, `opportunity`…), báo giá (`quote`, `quote_version`, `quote_line`, `quote_template`…), xác thực (`auth_session`, `remember_device`…), `audit_log`, `privileged_change_request`.
- **Xác thực:** phiên đăng nhập bằng cookie, kiểm CSRF theo nguồn gốc (origin), có giới hạn và khoá đăng nhập. Backend dùng các role PostgreSQL tách quyền (ứng dụng / xác thực / tài khoản) với danh sách cấp quyền theo từng bảng (`backend/docs/B1.3_S1_APP_GRANTS*.sql.txt`, `B1.5_ACCT_*.sql.txt`).
- **RBAC:** mã quyền dạng `<miền>.<thao tác>` kèm phạm vi `ALL` / `DEPARTMENT` / `OWN`; "không khai báo = không có quyền". `Actor` chỉ mang `employeeId` và `departmentId`, **không mang vai trò**: service kiểm đúng mã quyền của thao tác (`ActorProvider.scopeFor`). Hợp đồng quyền hiện có 38 mã (khách hàng, liên hệ, tra cứu, hoạt động, cơ hội, báo giá, `access.approve`). Đổi quyền của vai trò đi qua yêu cầu thay đổi đặc quyền hai người (`privileged_change_request`).
- **Giá vốn hiện nay:** mã `quote.cost` chỉ cấp cho quản trị CRM; ngoài ra **người tạo ra một phiên bản báo giá được xem giá vốn của chính phiên bản đó** (`quotes.access.ts`).
- **Audit log:** bảng `audit_log` (thời điểm, loại tác nhân, nhân viên, hành động, loại và mã đối tượng, tóm tắt, thay đổi dạng JSON, mã yêu cầu). Ghi **trong cùng giao dịch** với thao tác nghiệp vụ; ghi lỗi thì cả giao dịch huỷ. Có lưới che trường nhạy cảm (số điện thoại, email, ghi chú, mật khẩu, token…). **Chỉ ghi thao tác thay đổi dữ liệu — hiện không ghi việc đọc.**
- **Google Drive:** repo chưa có tích hợp Drive API nào. Nhánh `feat/backup-pull-drive` chỉ là kịch bản kéo bản sao lưu về máy, không dùng Drive API.
- **CI:** một workflow `ci.yml`. Quy trình: Claude viết → Draft PR → ChatGPT review tối đa 3 vòng → Owner duyệt merge; merge bằng Merge Commit.
- **Công việc đang mở (ngoài phạm vi AI):** chuỗi Draft PR báo giá #275 → #277 → #278 và #276 (tạm dừng) chưa merge. Phần AI nền (R1) không đụng tệp báo giá nên không phụ thuộc chuỗi này; riêng Sales Agent (R3) cần phần báo giá đã ổn định trên `main`.

**[CHƯA KIỂM] trong R0:** phiên bản đang chạy trên máy chủ thật, tài nguyên máy chủ (RAM, đĩa), chính sách tường lửa chiều ra. R0 không đăng nhập máy chủ, không gọi thử API nào, không tạo khoá nào.

## 3. Sơ đồ kiến trúc

**[ĐỀ XUẤT]** Toàn bộ nằm trong backend hiện tại (vẫn là Modular Monolith, không thêm dịch vụ riêng), chia ba module mới:

- `backend/src/modules/ai` — AI Gateway, Provider Adapter, Agent Registry, Agent Execution, Agent Tools, Approval Center, Audit & Usage.
- `backend/src/modules/knowledge` — SISCOM AI Brain: Persistent Memory, tài liệu nguồn, sản phẩm, bảng giá, Knowledge Retrieval.
- `backend/src/modules/drive` — Google Drive Connector (chỉ đọc).

```mermaid
flowchart TB
  subgraph FE["Frontend chính thức (React)"]
    UI["#/agents: danh sách Agent, trò chuyện, Trung tâm duyệt, Chi phí"]
  end

  subgraph BE["Backend NestJS (Modular Monolith)"]
    direction TB
    GW["AI Gateway<br/>(xác thực, RBAC, hạn mức, điều phối)"]
    REG["Agent Registry<br/>(Sales Agent, Knowledge Agent, cấu hình, phiên bản)"]
    EXE["Agent Execution<br/>(vòng lặp gọi model và công cụ)"]
    TOOLS["Agent Tools<br/>(mỗi công cụ tự kiểm quyền)"]
    APPR["Approval Center"]
    USG["Audit & Usage"]
    PA["Provider Adapter<br/>(định dạng trung lập)"]

    subgraph BRAIN["SISCOM AI Brain (module knowledge)"]
      MEM["Persistent Memory"]
      RET["Knowledge Retrieval"]
      CAT["Sản phẩm · Bảng giá · Nhà cung cấp"]
    end

    DRV["Google Drive Connector<br/>(CHỈ ĐỌC)"]
    CRM["Service CRM hiện có<br/>(khách hàng, hoạt động, cơ hội, báo giá)"]
  end

  DB[("PostgreSQL hiện tại")]
  P1["OpenAI"]
  P2["Claude"]
  P3["Gemini / khác"]
  GD["Google Drive<br/>(thư mục Owner chỉ định)"]

  UI --> GW
  GW --> REG --> EXE
  EXE --> PA
  EXE --> TOOLS
  TOOLS --> CRM
  TOOLS --> RET
  TOOLS --> CAT
  TOOLS --> APPR
  EXE --> MEM
  GW --> USG
  PA --> P1
  PA --> P2
  PA --> P3
  DRV -->|chỉ GET| GD
  DRV --> MEM
  BRAIN --> DB
  CRM --> DB
  USG --> DB
  APPR --> DB
```

Nguyên tắc cấu trúc:

1. **Nhà cung cấp AI không bao giờ chạm cơ sở dữ liệu.** Model chỉ nhận văn bản do backend chọn lọc và chỉ "xin" gọi công cụ; backend là bên thực thi.
2. **Hai Agent không phải hai chatbot riêng.** Chúng là hai **cấu hình** (vai trò, lời dẫn hệ thống, danh sách công cụ, model) chạy trên cùng Gateway, cùng bộ thực thi, cùng Brain.
3. **Brain đứng độc lập với Provider Adapter.** Không bảng nào của Brain chứa định dạng riêng của một nhà cung cấp.

## 4. Sơ đồ luồng dữ liệu

### 4.1. Nhân viên hỏi Agent

```mermaid
sequenceDiagram
  participant U as Nhân viên (đã đăng nhập)
  participant GW as AI Gateway
  participant EX as Agent Execution
  participant T as Agent Tools
  participant B as Brain / CRM
  participant P as Provider Adapter
  participant A as Audit & Usage

  U->>GW: Gửi câu hỏi (cookie phiên + CSRF)
  GW->>GW: Xác định Actor, kiểm quyền dùng Agent, kiểm hạn mức
  GW->>EX: Tạo lượt chạy (run)
  EX->>EX: Dựng danh sách công cụ THEO QUYỀN của nhân viên
  EX->>B: Lấy ký ức liên quan (đã lọc theo lớp dữ liệu được xem)
  EX->>P: Gửi hội thoại dạng trung lập
  P-->>EX: Trả lời hoặc yêu cầu gọi công cụ
  EX->>T: Gọi công cụ thay mặt nhân viên
  T->>T: Kiểm mã quyền + phạm vi (ALL / DEPARTMENT / OWN)
  T->>B: Truy vấn qua service hiện có
  B-->>T: Dữ liệu đã lọc
  T->>A: Ghi công cụ, lớp dữ liệu đã chạm, số dòng, bị từ chối hay không
  T-->>EX: Kết quả (hoặc "không có quyền")
  EX->>P: Tiếp tục cho tới khi có câu trả lời
  EX->>A: Ghi provider, model, token, chi phí, thời gian
  EX-->>U: Câu trả lời kèm trích dẫn nguồn. Hành động nhạy cảm thành thẻ chờ duyệt
```

### 4.2. Đồng bộ Google Drive vào Brain

```mermaid
flowchart LR
  GD["Google Drive<br/>thư mục được chỉ định"] -->|liệt kê + tải, chỉ GET| S["Bộ đồng bộ"]
  S --> R["Lưu bản gốc + mã băm + số phiên bản"]
  R --> X["Trích nội dung<br/>(Docs, Sheets, PDF, Excel)"]
  X --> C["Phân loại 9 nhóm + gán lớp nhạy cảm"]
  C --> N["Chuẩn hoá sản phẩm / bảng giá thành bản NHÁP"]
  N --> V{"Người có quyền<br/>xác minh?"}
  V -->|Duyệt| OK["Tri thức đã xác minh<br/>(có ngày hiệu lực)"]
  V -->|Từ chối| NO["Giữ lịch sử, không dùng"]
  OK --> IDX["Chỉ mục tìm kiếm"]
```

Điểm chốt: **tệp thay đổi trên Drive chỉ sinh ra bản NHÁP mới**. Bảng giá đang hiệu lực không tự đổi; phải có người có quyền xác minh.

## 5. Thiết kế Memory (SISCOM AI Brain)

**[ĐỀ XUẤT]**

### 5.1. Nguyên tắc

- Brain là **dữ liệu của SISCOM trong PostgreSQL hiện tại**. Tính năng "memory" hay "thread" phía nhà cung cấp **không được dùng làm nơi lưu**: mỗi lần gọi model, backend tự gửi lại phần ngữ cảnh cần thiết.
- Mỗi bản ghi tri thức mang đủ năm thuộc tính Owner yêu cầu: **nguồn**, **thời gian**, **phiên bản**, **trạng thái xác minh**, **quyền truy cập** (lớp dữ liệu).
- **Không ghi đè.** Sửa = tạo phiên bản mới trỏ về phiên bản cũ; bản cũ chuyển "đã thay thế" và giữ nguyên.
- **Suy luận của AI không tự thành dữ liệu chính thức.** AI chỉ tạo được bản ghi loại *Inference* ở trạng thái nháp; muốn thành *Verified Knowledge* phải qua người có quyền.

### 5.2. Các loại ký ức

| Loại | Ý nghĩa | Ai tạo | Dùng để trả lời? |
|---|---|---|---|
| `FACT` | Dữ kiện có nguồn (trích từ tài liệu, từ CRM) | Hệ thống / Knowledge Agent | Có, kèm trích dẫn và trạng thái xác minh |
| `INFERENCE` | Suy luận của AI | Agent | Chỉ khi nêu rõ là suy luận; không dùng cho giá, chính sách |
| `USER_FEEDBACK` | Phản hồi, sửa lỗi của nhân viên | Nhân viên | Là đầu vào để xét duyệt, chưa phải tri thức |
| `VERIFIED_KNOWLEDGE` | Tri thức đã được người có quyền xác nhận | Người duyệt | Có, ưu tiên cao nhất |
| `OUTDATED_KNOWLEDGE` | Đã hết hiệu lực hoặc bị thay thế | Hệ thống / người duyệt | Không; chỉ để tra lịch sử |

### 5.3. Bảy lớp dữ liệu

`PUBLIC_KNOWLEDGE`, `INTERNAL_KNOWLEDGE`, `CUSTOMER_DATA`, `SELLING_PRICE`, và ba lớp **Restricted**: `PURCHASE_PRICE`, `GROSS_MARGIN`, `FINANCIAL_DATA`.

**Quy tắc "mực nước cao nhất":** mỗi lượt chạy ghi lại tập các lớp dữ liệu đã đi vào ngữ cảnh. Mọi thứ sinh ra từ lượt đó (tin nhắn, ký ức nháp, tóm tắt) **thừa hưởng các lớp đó**. Khi lấy ký ức cho một người, chỉ lấy bản ghi mà người đó có quyền với **mọi** lớp của nó. Nhờ vậy nội dung phát sinh trong phiên của người được xem giá vốn không thể rò sang người không có quyền qua bộ nhớ dùng chung.

### 5.3a. Kiểm quyền theo đối tượng nguồn (PR279-R1-SEC-01)

Lớp dữ liệu chỉ trả lời câu hỏi "người này có được xem **loại** dữ liệu này không". Nó **không** trả lời "người này có được xem **khách hàng này** không": hai sale cùng có quyền với lớp `CUSTOMER_DATA` nhưng mỗi người chỉ được thấy khách của mình (phạm vi `OWN`), kỹ thuật chỉ thấy theo phòng (`DEPARTMENT`). Vì vậy mọi nội dung lưu lại phải qua **hai** phép kiểm, và cả hai đều thực hiện **tại thời điểm truy xuất, với Actor của người đang hỏi**:

1. **Kiểm lớp dữ liệu** — như mục 5.3.
2. **Kiểm đối tượng nguồn** — mỗi bản ghi được lưu (tin nhắn, kết quả công cụ, đề xuất chờ duyệt, ký ức, bản tóm tắt) mang danh sách **đối tượng nguồn** mà nội dung của nó lấy từ đó: loại đối tượng + mã đối tượng (khách hàng, liên hệ, hoạt động, cơ hội, báo giá, tài liệu…). Khi truy xuất, backend hỏi lại **đúng luật truy cập hiện có của module sở hữu đối tượng** (cùng hàm mà API của module đó dùng, ví dụ luật đọc khách hàng theo phạm vi, luật đọc báo giá) cho **từng** đối tượng nguồn.

Quy tắc:

- **Phải qua hết mới được dùng.** Bản ghi chỉ được đưa vào ngữ cảnh, hiện lên màn hình hay dùng làm nguồn trả lời khi người hỏi qua được phép kiểm với **mọi** đối tượng nguồn của nó. Trượt một đối tượng là loại cả bản ghi.
- **Kiểm lại mỗi lần, không tin kết quả cũ.** Quyền có thể đổi sau khi nội dung được lưu (khách hàng chuyển cho sale khác, nhân viên đổi phòng, vai trò bị gỡ quyền). Vì vậy kể cả lịch sử trò chuyện **của chính người đó** cũng được kiểm lại khi nạp vào ngữ cảnh và khi hiển thị; tin nhắn không còn qua phép kiểm thì bị bỏ khỏi ngữ cảnh và hiện là "nội dung không còn quyền xem".
- **Nội dung phái sinh thừa hưởng toàn bộ nguồn.** Bản tóm tắt, ký ức nháp, đề xuất sinh ra từ một lượt chạy mang **hợp** các đối tượng nguồn (và hợp các lớp dữ liệu) của mọi thứ đã đi vào ngữ cảnh của lượt đó. Tóm tắt của tóm tắt cũng vậy. Không có đường nào làm "rơi" bớt nguồn.
- **Không liệt kê được nguồn thì không được tái dùng.** Kết quả gộp trên nhiều đối tượng (ví dụ thống kê theo nhóm khách) nếu không ghi được đủ danh sách nguồn thì bị đánh dấu **không tái dùng**: chỉ trả về trong đúng lượt chạy đó, không vào ngữ cảnh các lượt sau, không thành ký ức, không vào tóm tắt.
- **Bộ nhớ dùng chung (R2) không có ngoại lệ.** Ký ức gắn với khách hàng hay cơ hội chỉ được tìm ra qua câu truy vấn đã gắn sẵn luật truy cập của đối tượng đó; không có đường tìm kiếm nào (từ khoá hay ngữ nghĩa) trả về bản ghi trước rồi mới lọc ở bước sau.
- **Chặn ở cơ sở dữ liệu cho trường hợp quên:** bản ghi mang lớp `CUSTOMER_DATA` mà không có đối tượng nguồn và không được đánh dấu "không tái dùng" thì bị ràng buộc từ chối ngay khi ghi.

Phần hiện thực cho các bảng của R1 nằm ở `docs/SISCOM_AI_R1_DB_PLAN.md` mục 3.11; bài kiểm ở mục 14 (bài 13–15).

### 5.4. Lịch sử hội thoại

Lưu ở **định dạng trung lập của SISCOM**: vai (`user` / `assistant` / `tool`), các phần nội dung (văn bản, lời gọi công cụ, kết quả công cụ), thời điểm. Adapter của từng nhà cung cấp chuyển đổi hai chiều khi gọi. Không lưu mã hội thoại, mã thread hay cấu trúc tin nhắn riêng của nhà cung cấp nào.

### 5.5. Bản gốc và nội dung trích

Với mỗi tài liệu: giữ **bản gốc** (tệp như đã tải), **nội dung đã trích** (văn bản), **metadata** (tên, đường dẫn, loại, kích thước, mã băm, số phiên bản Drive, thời điểm sửa). Nơi lưu bản gốc: thư mục dữ liệu riêng trên máy chủ, ngoài repo, nằm trong phạm vi sao lưu; cơ sở dữ liệu chỉ lưu đường dẫn tương đối và mã băm (QĐ-09).

### 5.6. Knowledge Retrieval

- **Giai đoạn đầu (không cần hạ tầng mới):** tìm theo từ khoá trên PostgreSQL, tái dùng cách đã có trong repo (`unaccent` + `pg_trgm`, cột gập dấu, chỉ mục GIN), cộng lọc theo metadata: nhóm tài liệu, lớp dữ liệu, trạng thái xác minh, ngày hiệu lực, nguồn.
- **Tìm kiếm ngữ nghĩa (chỉ khi Owner duyệt hạ tầng — QĐ-07):** cần cài phần mở rộng `pgvector` trên máy chủ PostgreSQL (thao tác quản trị, phải duyệt riêng). Đánh giá:
  - Vector **gắn với model embedding**: đổi model thì vector cũ không so được với vector mới, phải tính lại toàn bộ (tốn tiền theo dung lượng văn bản, tốn thời gian).
  - Vì vậy vector lưu ở **bảng riêng**, khoá theo (đoạn văn bản, model embedding). Đổi model = thêm bộ vector mới chạy song song, kiểm xong mới chuyển; văn bản gốc, nội dung trích và metadata **không bị đụng**.
  - Khuyến nghị: làm xong R2 bằng từ khoá + metadata, đo tỉ lệ tìm trúng trên bộ câu hỏi thật của SISCOM, rồi mới quyết có cần ngữ nghĩa.

## 6. Thiết kế Provider Adapter

**[ĐỀ XUẤT]**

```
interface AiProvider {
  key: string                                  // 'openai' | 'anthropic' | 'google' | 'fake'
  generate(req: NeutralRequest): Promise<NeutralResponse>
  embed?(texts: string[], model: string): Promise<number[][]>   // chỉ khi tìm kiếm ngữ nghĩa được duyệt
}

NeutralRequest  = { model, system, messages[], tools[], maxOutputTokens, temperature?, requestId }
NeutralResponse = { text, toolCalls[], finishReason, usage: { inputTokens, outputTokens }, providerRequestId }
```

| Yêu cầu của Owner | Cách đáp ứng |
|---|---|
| Đổi provider / model | Bảng cấu hình provider và model; đổi bằng thao tác quản trị, không sửa mã. |
| Model riêng cho từng Agent | Mỗi Agent có model chính + model dự phòng; mỗi lần đổi lưu thành một phiên bản cấu hình. |
| Đổi model không đổi cấu trúc memory | Brain không tham chiếu provider. Bảng vector (nếu có) tách riêng theo model nên đổi model chỉ **thêm** dữ liệu, không sửa dữ liệu gốc. |
| Không dùng định dạng riêng của provider | Chỉ adapter biết định dạng riêng; phần còn lại chỉ thấy `NeutralRequest` / `NeutralResponse`. Có bài kiểm tĩnh cấm import adapter cụ thể từ bên ngoài thư mục adapter. |
| Ghi provider và model đã dùng | Mỗi lượt chạy ghi provider, model, token vào / ra, chi phí ước tính, độ trễ, mã yêu cầu. |
| Kiểm soát chi phí và hạn mức | Hạn mức ba tầng: toàn hệ thống / từng Agent / từng nhân viên, theo ngày và theo tháng; kiểm **trước** khi gọi; vượt thì từ chối có thông báo rõ. Thêm giới hạn cứng: số vòng công cụ mỗi lượt, token ra tối đa, thời gian chờ. |

**Khả năng kết nối:** **[ĐÃ KIỂM]** Node 24 có sẵn `fetch`, nên gọi API của các nhà cung cấp **không bắt buộc thêm dependency** (adapter mỏng qua HTTPS). Đổi lại phải tự xử lý lỗi, thử lại và thời gian chờ; có thể xin duyệt dùng SDK chính thức sau (QĐ-06). **[CHƯA KIỂM]** máy chủ có được phép gọi ra tên miền API của nhà cung cấp hay không.

**Khoá API:** chỉ nằm trong biến môi trường / kho bí mật của máy chủ, khai báo qua `env.validation.ts`; không vào cơ sở dữ liệu, repo, log; không trả về frontend. Trang quản trị chỉ hiện "đã cấu hình / chưa cấu hình".

**Adapter giả (`fake`)** là adapter đầu tiên: trả lời theo kịch bản, dùng cho toàn bộ kiểm thử tự động và CI — CI không cần khoá thật, không tốn tiền.

## 7. Thiết kế Google Drive Connector

**[ĐỀ XUẤT]** — chỉ đọc, chỉ các thư mục Owner chỉ định.

### 7.1. Ba lớp bảo đảm "chỉ đọc"

| Lớp | Biện pháp | Ai kiểm soát |
|---|---|---|
| 1. Quyền phía Google | Tài khoản kết nối chỉ được chia sẻ quyền **Người xem** trên đúng các thư mục chỉ định, và chỉ xin phạm vi (scope) chỉ đọc. Dù mã có lỗi, Google vẫn từ chối mọi thao tác ghi. | Owner (trên Google) |
| 2. Mã nguồn | Connector chỉ có hàm đọc: liệt kê, lấy metadata, tải / xuất nội dung, lấy danh sách thay đổi. Không tồn tại hàm sửa / xoá / di chuyển / đổi tên / chia sẻ / đổi quyền. Mọi lời gọi ra Drive đi qua **một** hàm duy nhất chỉ cho phép phương thức GET tới đúng tên miền API của Google. | Mã + review |
| 3. Kiểm thử | Bài kiểm tĩnh trong CI: thư mục `modules/drive` không được chứa phương thức POST / PUT / PATCH / DELETE tới Drive. Bài kiểm đơn vị: mọi yêu cầu không phải GET bị từ chối trước khi rời máy. | CI |

Ghi chú: bước đổi mã uỷ quyền lấy token của OAuth là một lệnh POST tới **máy chủ uỷ quyền** của Google (không phải Drive); nó nằm ở tệp riêng, có danh sách tên miền cho phép riêng.

### 7.2. Cách đăng nhập với Google (cần Owner chọn — QĐ-04)

| Phương án | Mô tả | Ưu | Nhược |
|---|---|---|---|
| **A. Tài khoản dịch vụ (khuyến nghị)** | Tạo một tài khoản dịch vụ trong dự án Google Cloud của SISCOM; Owner chia sẻ từng thư mục cho nó với quyền Người xem. | Không gắn với tài khoản cá nhân; quyền hẹp đúng thư mục; thu hồi = bỏ chia sẻ; không có màn hình đồng ý. | Cần tạo dự án Google Cloud và tệp khoá (là bí mật, đặt trên máy chủ). |
| B. OAuth của một người dùng | Owner bấm "Kết nối Google Drive", đồng ý phạm vi chỉ đọc; hệ thống giữ refresh token đã mã hoá. | Đúng chữ "Xác thực OAuth"; không cần chia sẻ từng thư mục. | Token thấy **mọi thứ** tài khoản đó thấy, nên giới hạn thư mục chỉ còn dựa vào mã; phụ thuộc tài khoản cá nhân. |

Cả hai đều là OAuth 2.0 của Google và đều không cần thêm dependency (ký và gọi bằng `crypto` + `fetch` có sẵn). **[CHƯA KIỂM]** điều kiện xét duyệt ứng dụng của Google cho phạm vi chỉ đọc Drive trong trường hợp của SISCOM (tuỳ loại tài khoản Google đang dùng) — phải đọc tài liệu hiện hành của Google trước khi làm R2.

### 7.3. Chức năng

| Chức năng | Thiết kế |
|---|---|
| Chọn thư mục nguồn | Quản trị nhập mã thư mục; hệ thống chỉ nhận khi tài khoản kết nối thật sự đọc được thư mục đó. Mỗi thư mục gán sẵn **nhóm tài liệu mặc định** và **lớp dữ liệu mặc định** (ví dụ thư mục giá nhập = `PURCHASE_PRICE`). |
| Liệt kê tệp | Duyệt đệ quy trong thư mục nguồn; bỏ qua lối tắt trỏ ra ngoài thư mục. |
| Đọc nội dung | Google Docs xuất ra văn bản; Google Sheets xuất ra CSV theo từng trang tính; PDF và Excel tải nguyên bản rồi trích ở máy chủ (cần thư viện — QĐ-05). PDF dạng ảnh quét: ghi "chưa trích được", không đoán. |
| Đồng bộ thay đổi | Chạy định kỳ và chạy tay; dùng danh sách thay đổi của Drive, dự phòng bằng so sánh thời điểm sửa. |
| Theo dõi phiên bản | Mỗi lần nội dung đổi tạo một dòng phiên bản mới (mã phiên bản Drive, thời điểm sửa, mã băm). Phiên bản cũ giữ nguyên. |
| Phát hiện trùng lặp | So mã băm bản gốc và mã băm nội dung đã trích; tệp trùng chỉ trích một lần, vẫn ghi cả hai vị trí. |
| Nguồn gốc | Mọi đoạn văn bản, sản phẩm, dòng giá trỏ về: tệp → phiên bản → vị trí (trang / trang tính / dòng). |
| Trạng thái đồng bộ | Mỗi nguồn: lần chạy cuối, lần thành công cuối, số tệp mới / đổi / mất, lỗi. Tệp bị xoá trên Drive: đánh dấu "không còn ở nguồn", **không xoá** tri thức đã có. |

### 7.4. Phân loại và lớp dữ liệu

Chín nhóm: `PRODUCT`, `SUPPLIER`, `PURCHASE_PRICE`, `SELLING_PRICE`, `CUSTOMER`, `QUOTATION`, `CONTRACT`, `TECHNICAL_DOCUMENT`, `BUSINESS_POLICY`.

- Lớp dữ liệu của một tài liệu = lớp **cao hơn** giữa (mặc định của thư mục do Owner đặt) và (kết quả phân loại tự động). **AI chỉ được nâng mức nhạy cảm, không bao giờ hạ.** Hạ mức chỉ do người có quyền làm, có ghi audit.
- Tài liệu chưa phân loại được: xếp tạm vào lớp Restricted cho tới khi có người xử lý (an toàn theo mặc định).
- **Nội dung Drive là dữ liệu không tin cậy.** Chi tiết chống chèn lệnh ở mục 13.

### 7.5. Lịch chạy

Repo chưa có bộ lập lịch. Đề xuất: bảng hàng đợi công việc trong PostgreSQL + một vòng xử lý trong backend (khoá dòng để không chạy trùng), không thêm dependency, không cần dịch vụ mới. Phương án khác (bộ hẹn giờ của hệ điều hành gọi một lệnh) đòi sửa cấu hình máy chủ nên phải duyệt riêng (QĐ-08).

## 8. Thiết kế hai Agent

**[ĐỀ XUẤT]** Hai Agent là hai bản ghi trong Agent Registry; khác nhau ở vai trò, lời dẫn hệ thống, danh sách công cụ và model.

### 8.1. SISCOM Knowledge Agent

| Mục | Nội dung |
|---|---|
| Nhiệm vụ | Đọc Drive (qua Connector), phân loại, trích xuất, chuẩn hoá sản phẩm và bảng giá, quản lý phiên bản, phát hiện sai lệch và giá hết hạn, trả lời có trích dẫn, cung cấp tri thức cho Sales Agent. |
| Hai chế độ | (a) **Xử lý nền:** một lời gọi model cho mỗi bước trích xuất, **không có công cụ nào**, đầu ra bắt buộc đúng khuôn dữ liệu và được mã kiểm lại. (b) **Hỏi đáp:** nhân viên hỏi, Agent tìm trong Brain và trả lời kèm nguồn. |
| Công cụ (chế độ hỏi đáp) | `kb.search`, `kb.document.get`, `kb.product.lookup`, `kb.price.selling.lookup`, `kb.price.purchase.lookup` (chỉ xuất hiện với người có quyền), `kb.issue.list` (sai lệch, giá hết hạn), `memory.propose` (đề xuất tri thức, luôn ở trạng thái nháp). |
| Cấm | Sửa Drive (không có công cụ nào làm được). Tự xác nhận giá. Trả lời về giá mà thiếu trạng thái xác minh và ngày hiệu lực. |
| Phát hiện lỗi | So bản mới với bản đang hiệu lực: giá đổi bất thường, thiếu đơn vị / tiền tệ, mã sản phẩm trùng, bảng giá quá hạn hiệu lực, hai nguồn mâu thuẫn. Kết quả là danh sách việc cần người xem, không tự sửa. |

### 8.2. SISCOM Sales Agent

| Mục | Nội dung |
|---|---|
| Nhiệm vụ | Đọc hồ sơ khách hàng, lịch sử tương tác, phân tích cơ hội, tra sản phẩm, tra giá bán được phép, tra giá vốn và phân tích biên lợi nhuận **nếu người dùng có quyền**, đề xuất phương án bán hàng, soạn nội dung chăm sóc, chuẩn bị báo giá, ghi phản hồi đã xác nhận. |
| Công cụ CRM | `crm.customer.search`, `crm.customer.get`, `crm.activity.list`, `crm.opportunity.list`, `crm.opportunity.get`, `crm.quote.list`, `crm.quote.get` — gọi **đúng các service hiện có** với Actor của nhân viên, nên phạm vi `OWN` / `DEPARTMENT` / `ALL` giữ nguyên như trên màn hình. |
| Công cụ tri thức | Dùng chung với Knowledge Agent (`kb.*`) — đây là chỗ hai Agent chung một Brain. |
| Công cụ đề xuất | `draft.message` (soạn nội dung chăm sóc — chỉ là văn bản), `draft.quote` (chuẩn bị nội dung báo giá — tạo **đề xuất chờ duyệt**), `margin.compute` (tính biên bằng mã backend, chỉ với người có quyền), `memory.propose`. |
| Cấm | Truy vấn thẳng cơ sở dữ liệu (không có công cụ SQL). Gửi báo giá hoặc email khi chưa có phê duyệt. Vượt quyền của người đang dùng. |

### 8.3. Hành động nhạy cảm và Approval Center

Agent **không có** công cụ nào tự gửi email, gửi báo giá, sửa dữ liệu CRM hay xác minh tri thức. Các việc đó chỉ tồn tại dưới dạng **đề xuất** trong Approval Center:

1. Agent tạo đề xuất (loại, nội dung, mã băm nội dung, hạn hiệu lực).
2. Người có quyền xem trên thẻ duyệt (`ApprovalCard` có sẵn), có thể sửa, rồi Duyệt hoặc Từ chối.
3. Khi duyệt, **backend thực thi bằng quyền của người duyệt** qua đúng service nghiệp vụ (ví dụ tạo báo giá nháp cần `quote.create`), và chỉ thực thi đúng nội dung có mã băm đã duyệt.
4. Mọi bước ghi audit.

Trong R3 bản đầu: Sales Agent chỉ đi tới mức **báo giá nháp** trong CRM; việc gửi cho khách vẫn do người thao tác trên màn hình Báo giá như hiện nay. Hệ thống hiện chưa có chức năng gửi email, và R1–R3 không thêm.

## 9. Database schema đề xuất

**[ĐỀ XUẤT — chưa tạo gì.]** Mọi bảng dưới đây là bảng **mới**, chỉ thêm (additive), không sửa bảng đã nghiệm thu. Mỗi nhóm sẽ có kế hoạch migration riêng (kèm rollback, cấp quyền cho role cơ sở dữ liệu, bài kiểm cấu trúc) trình Owner duyệt trước khi viết.

### 9.1. Nhóm AI nền (R1)

> **Lưu ý (PR279-R1-DOC-02):** bảng dưới là danh sách ở mức kiến trúc của R0 (12 bảng). Phạm vi **thực tế** của migration R1 là **9 bảng**, chốt trong `docs/SISCOM_AI_R1_DB_PLAN.md` mục 2 và 2.1: `ai_provider` **bỏ** (nhà cung cấp khai báo trong mã và biến môi trường), `ai_feedback` và `ai_job` **hoãn sang R2**. Khi hai tài liệu khác nhau về bảng và cột của R1, kế hoạch R1-1 là bản có hiệu lực.

| Bảng | Mục đích | Cột chính |
|---|---|---|
| `ai_provider` | Nhà cung cấp đã khai báo | mã, tên, trạng thái bật / tắt (không chứa khoá) |
| `ai_model` | Model dùng được | provider, mã model, khả năng (công cụ, embedding), đơn giá token vào / ra để ước tính chi phí, trạng thái |
| `ai_agent` | Agent Registry | mã (`sales`, `knowledge`), tên, trạng thái, phiên bản cấu hình hiện hành |
| `ai_agent_version` | Lịch sử cấu hình | agent, số phiên bản, model chính, model dự phòng, lời dẫn hệ thống, danh sách công cụ, giới hạn, người đổi, thời điểm |
| `ai_conversation` | Cuộc trò chuyện | agent, nhân viên, đối tượng liên quan (ví dụ khách hàng), các lớp dữ liệu đã chạm |
| `ai_message` | Tin nhắn dạng trung lập | cuộc trò chuyện, thứ tự, vai, nội dung JSON trung lập, các lớp dữ liệu |
| `ai_run` | Một lượt chạy | cuộc trò chuyện, agent + phiên bản, nhân viên, provider, model, trạng thái, token vào / ra, chi phí ước tính, độ trễ, mã lỗi, mã yêu cầu |
| `ai_tool_call` | Nhật ký từng lần gọi công cụ | lượt chạy, thứ tự, công cụ, tham số (đã che), mã quyền đã kiểm, phạm vi, được phép / bị từ chối, lớp dữ liệu đã chạm, số dòng trả về |
| `ai_approval` | Approval Center | lượt chạy, loại, nội dung, mã băm, trạng thái (chờ / duyệt / từ chối / hết hạn / đã thực thi), người đề nghị, người duyệt, thời điểm, hạn |
| `ai_feedback` | Phản hồi của người dùng | lượt chạy / tin nhắn, nhân viên, đánh giá, nội dung sửa, trạng thái xử lý |
| `ai_budget` | Hạn mức | phạm vi (hệ thống / agent / nhân viên), kỳ (ngày / tháng), giới hạn token và chi phí |
| `ai_job` | Hàng đợi công việc nền | loại, tham số, trạng thái, số lần thử, thời điểm |

`ai_run`, `ai_tool_call`, `ai_message` là bảng **chỉ thêm**: có trigger chặn sửa và xoá, theo đúng kiểu ràng buộc bất biến repo đang dùng cho phần xác thực.

### 9.2. Nhóm Brain và Drive (R2)

| Bảng | Mục đích | Cột chính |
|---|---|---|
| `drive_connection` | Kết nối Drive | kiểu đăng nhập, nhãn tài khoản, phạm vi đã cấp, trạng thái (bí mật không nằm trong bảng) |
| `kb_source` | Nguồn tri thức | loại (thư mục Drive / CRM / nhập tay), mã thư mục, nhóm mặc định, lớp dữ liệu mặc định, trạng thái |
| `drive_sync_state`, `drive_sync_run` | Trạng thái và lịch sử đồng bộ | nguồn, dấu trang thay đổi, lần chạy, số tệp mới / đổi / mất, lỗi |
| `kb_document` | Tài liệu | nguồn, mã tệp bên ngoài, tên, đường dẫn, loại, nhóm (9 nhóm), lớp dữ liệu, phiên bản hiện hành, còn / mất ở nguồn |
| `kb_document_revision` | Phiên bản tài liệu (bất biến) | tài liệu, mã phiên bản Drive, thời điểm sửa, mã băm bản gốc, mã băm nội dung, kích thước, vị trí bản gốc, nội dung đã trích, trạng thái trích, phiên bản bộ trích |
| `kb_chunk` | Đoạn văn bản để tìm | phiên bản tài liệu, thứ tự, văn bản, văn bản gập dấu, vị trí (trang / trang tính / dòng), lớp dữ liệu |
| `kb_item` | Bản ghi ký ức | loại (5 loại ở 5.2), đối tượng liên quan, tiêu đề, nội dung, các lớp dữ liệu, trạng thái xác minh, số phiên bản, bản bị thay thế, hiệu lực từ / đến, người tạo (người hay agent), người xác minh, thời điểm |
| `kb_item_source` | Nguồn của ký ức | bản ghi ký ức → phiên bản tài liệu / đoạn / đối tượng CRM / lượt chạy |
| `kb_supplier`, `kb_product` | Nhà cung cấp, sản phẩm đã chuẩn hoá | mã, tên, hãng, đơn vị, thông số, trạng thái xác minh, nguồn |
| `kb_selling_price_list`, `kb_selling_price` | Bảng giá bán | tiền tệ, hiệu lực từ / đến, trạng thái xác minh, phiên bản, nguồn; dòng giá: sản phẩm, đơn giá, đơn vị, điều kiện, vị trí trong tệp |
| `kb_purchase_price_list`, `kb_purchase_price` | Bảng giá nhập (**Restricted**) | như trên, thêm nhà cung cấp |
| `kb_chunk_embedding` | Vector (chỉ khi duyệt QĐ-07) | đoạn, model embedding, vector |

**Vì sao tách bảng giá nhập khỏi giá bán:** để chỉ có **một** đường mã đọc được giá nhập (công cụ `kb.price.purchase.lookup` và `margin.compute`), dễ kiểm bằng bài kiểm tĩnh, và có thể cấp quyền cơ sở dữ liệu khác nhau cho hai nhóm bảng nếu Owner muốn thêm một lớp chặn ở tầng PostgreSQL (QĐ-10).

Số tiền theo đúng quy ước hiện có của repo: số nguyên, không dùng số thực.

### 9.3. Thay đổi với bảng cũ

- **Không sửa cấu trúc bảng nào đã nghiệm thu.**
- Thêm **dòng dữ liệu** vào `permission` và `role_permission` cho các mã quyền mới (mục 11) — đi theo đúng quy trình cấp quyền hai người hiện có, có tệp SQL chính sách và runbook, và chỉ chạy trên cơ sở dữ liệu thật khi có phê duyệt migration riêng.

## 10. API contract đề xuất

**[ĐỀ XUẤT]** Tiền tố `/api/v1`, theo đúng quy ước lỗi và phân trang của `backend/docs/B1.2.3_API_CONTRACT.md`. Mọi đường dẫn đều qua lớp xác thực phiên + kiểm CSRF hiện có; cột "Quyền" là mã quyền service sẽ kiểm.

### 10.1. Agent, trò chuyện, phê duyệt, chi phí

**Hợp đồng quyền dùng Agent (PR279-R1-DOC-01):** không có mã chung `ai.agent.use`. Mỗi Agent một mã riêng — `ai.sales.use` cho Sales Agent, `ai.knowledge.use` cho Knowledge Agent — khớp với ma trận ở mục 11.1 và `docs/SISCOM_AI_R1_DB_PLAN.md` mục 5.1. Đường dẫn nào gắn với một Agent hay một cuộc trò chuyện thì kiểm đúng mã của Agent đó; `GET /ai/agents` chỉ trả về những Agent mà người gọi có mã tương ứng (không có mã nào thì danh sách rỗng).

| Phương thức và đường dẫn | Mục đích | Quyền |
|---|---|---|
| `GET /ai/agents` | Danh sách Agent mà người dùng được dùng, kèm trạng thái | `ai.sales.use` / `ai.knowledge.use` (đúng Agent của cuộc trò chuyện) |
| `GET /ai/agents/:code` | Chi tiết + cấu hình hiện hành | `ai.agent.manage` |
| `PATCH /ai/agents/:code` | Đổi model, lời dẫn, giới hạn (tạo phiên bản cấu hình mới) | `ai.agent.manage` |
| `POST /ai/agents/:code/enable` · `/disable` | Bật / tắt Agent | `ai.agent.manage` |
| `GET /ai/models` | Provider và model đã khai báo, có / chưa có khoá | `ai.agent.manage` |
| `POST /ai/conversations` | Mở cuộc trò chuyện với một Agent | `ai.sales.use` / `ai.knowledge.use` (đúng Agent của cuộc trò chuyện) |
| `GET /ai/conversations` · `GET /ai/conversations/:id` | Cuộc trò chuyện **của chính mình** | `ai.sales.use` / `ai.knowledge.use` (đúng Agent của cuộc trò chuyện) |
| `POST /ai/conversations/:id/messages` | Gửi câu hỏi, nhận câu trả lời + trích dẫn + đề xuất chờ duyệt | `ai.sales.use` / `ai.knowledge.use` (đúng Agent của cuộc trò chuyện) |
| `POST /ai/runs/:id/feedback` | Gửi phản hồi về một câu trả lời | `ai.sales.use` / `ai.knowledge.use` (đúng Agent của cuộc trò chuyện) |
| `GET /ai/approvals` | Danh sách đề xuất (của mình, hoặc tất cả nếu có quyền duyệt) | `ai.sales.use` / `ai.knowledge.use` (đúng Agent của cuộc trò chuyện) / `ai.approval.decide` |
| `POST /ai/approvals/:id/approve` · `/reject` | Duyệt / từ chối | `ai.approval.decide` + quyền nghiệp vụ của hành động |
| `GET /ai/usage` | Token và chi phí theo ngày / agent / nhân viên / model | `ai.usage.read` |
| `GET /ai/budgets` · `PUT /ai/budgets` | Xem / đặt hạn mức | `ai.usage.read` / `ai.agent.manage` |
| `GET /ai/audit` | Nhật ký lượt chạy và lời gọi công cụ | `ai.audit.read` |

Bản đầu trả lời một lần (JSON). Trả lời dạng dòng chảy từng chữ là cải tiến về sau, không đổi hợp đồng dữ liệu.

### 10.2. Tri thức và Drive

| Phương thức và đường dẫn | Mục đích | Quyền |
|---|---|---|
| `GET /drive/connection` | Trạng thái kết nối (không lộ bí mật) | `knowledge.source.manage` |
| `GET /knowledge/sources` · `POST` · `PATCH /:id` | Quản lý thư mục nguồn, nhóm và lớp mặc định | `knowledge.source.manage` |
| `POST /knowledge/sources/:id/sync` | Xếp hàng một lần đồng bộ | `knowledge.source.manage` |
| `GET /knowledge/sources/:id/runs` | Lịch sử đồng bộ | `knowledge.source.manage` |
| `GET /knowledge/documents` · `GET /:id` · `GET /:id/revisions` | Tài liệu và phiên bản (lọc theo lớp dữ liệu được xem) | `knowledge.read` |
| `GET /knowledge/search?q=` | Tìm trong Brain (lọc theo lớp dữ liệu được xem) | `knowledge.read` |
| `GET /knowledge/items` · `GET /:id` | Bản ghi ký ức và lịch sử phiên bản | `knowledge.read` |
| `POST /knowledge/items/:id/verify` · `/reject` · `/retire` | Xác minh / từ chối / cho hết hiệu lực | `knowledge.verify` |
| `GET /knowledge/products` · `GET /knowledge/price-lists/selling` | Sản phẩm, bảng giá bán | `knowledge.read` + `knowledge.price.selling` |
| `GET /knowledge/price-lists/purchase` | Bảng giá nhập | `knowledge.price.purchase` |
| `POST /knowledge/price-lists/:id/verify` | Xác minh một bảng giá (kèm ngày hiệu lực) | `knowledge.verify` (+ `knowledge.price.purchase` với giá nhập) |
| `GET /knowledge/issues` | Sai lệch, giá hết hạn cần xử lý | `knowledge.verify` |

Nếu chọn phương án OAuth người dùng (7.2-B) sẽ thêm hai đường dẫn bắt đầu và nhận kết quả uỷ quyền; phương án tài khoản dịch vụ không cần.

### 10.3. Agent Tools (nội bộ, không phải API công khai)

Mỗi công cụ khai báo: tên, mô tả cho model, khuôn tham số, **mã quyền bắt buộc**, **lớp dữ liệu trả về**, có tác dụng phụ hay không. Bộ thực thi chỉ đưa cho model những công cụ mà người đang dùng có quyền, và **kiểm lại quyền khi công cụ chạy** (hai lần kiểm, không tin model).

## 11. RBAC matrix

**[ĐÃ KIỂM] nền hiện có:** vai trò quản trị CRM, sale, kỹ thuật, kế toán (và tài khoản quản trị hệ thống giữ quyền duyệt). Agent **không phải một tài khoản**: nó luôn chạy bằng Actor của nhân viên đang đăng nhập, nên không thể vượt quyền người đó.

### 11.1. Mã quyền mới **[ĐỀ XUẤT — chờ Owner chốt QĐ-02, QĐ-03]**

| Mã quyền | Ý nghĩa | Quản trị CRM | Sale | Kỹ thuật | Kế toán |
|---|---|---|---|---|---|
| `ai.sales.use` | Trò chuyện với Sales Agent | Có | Có | — | — |
| `ai.knowledge.use` | Trò chuyện với Knowledge Agent | Có | Có | Có | Có |
| `ai.agent.manage` | Cấu hình Agent, model, hạn mức | Có | — | — | — |
| `ai.approval.decide` | Duyệt đề xuất của Agent | Có | Đề xuất của chính mình | — | — |
| `ai.audit.read` | Xem nhật ký AI | Có | — | — | — |
| `ai.usage.read` | Xem chi phí | Có | — | — | Có |
| `knowledge.read` | Đọc tri thức Public + Internal | Có | Có | Có | Có |
| `knowledge.price.selling` | Đọc giá bán | Có | Có | — | Có |
| `knowledge.price.purchase` | Đọc giá nhập (**Restricted**) | Có | **chờ Owner** | — | **chờ Owner** |
| `knowledge.margin` | Xem biên lợi nhuận (**Restricted**) | Có | **chờ Owner** | — | **chờ Owner** |
| `knowledge.financial` | Dữ liệu tài chính (**Restricted**) | Có | — | — | **chờ Owner** |
| `knowledge.verify` | Xác minh tri thức, bảng giá | Có | — | — | **chờ Owner** |
| `knowledge.source.manage` | Kết nối Drive, chọn thư mục | Có | — | — | — |

Mặc định an toàn nếu Owner chưa chốt: các ô "chờ Owner" = **không cấp**.

### 11.2. Lớp dữ liệu → điều kiện được thấy

| Lớp dữ liệu | Điều kiện |
|---|---|
| Public Knowledge, Internal Knowledge | `knowledge.read` |
| Customer Data | Đúng quyền CRM hiện có (`customer.read`, `activity.read`, `opportunity.read`, `quote.read`) **và đúng phạm vi** — sale chỉ thấy khách của mình. |
| Selling Price | `knowledge.price.selling` |
| Purchase Price | `knowledge.price.purchase`; với giá vốn nằm trong báo giá CRM: đúng luật `quote.cost` hiện có |
| Gross Margin | `knowledge.margin` **và** quyền với cả hai vế (giá bán + giá nhập) |
| Financial Data | `knowledge.financial` |

### 11.3. Điểm cần Owner thống nhất về giá vốn

Hiện có ba quy định chạm tới "giá vốn" và chúng chưa khớp nhau hoàn toàn:

1. Trên `main`: `quote.cost` chỉ quản trị CRM; người tạo phiên bản báo giá thấy giá vốn của phiên bản mình tạo.
2. Quyết định của Owner ngày 05/12/2026 cho báo giá ống gió vải (PR #278, chưa merge): Sale, Kế toán, Admin được xem giá mua trong phần tham số tính giá.
3. Nhiệm vụ này: giá vốn là Restricted, chỉ người được cấp quyền.

Đề xuất: giá nhập lấy từ Drive dùng mã riêng `knowledge.price.purchase`, **không tự suy ra** từ `quote.read` hay `quote.cost`; Owner chốt vai trò nào được cấp (QĐ-03).

## 12. Cơ chế learning

**[ĐỀ XUẤT]** "Học" ở đây là **tích luỹ tri thức có kiểm soát trong Brain**, không phải huấn luyện lại model. Vì vậy tri thức không mất khi đổi nhà cung cấp.

```mermaid
flowchart LR
  A["Ghi nhận tương tác<br/>(lượt chạy, công cụ, câu trả lời)"] --> B["Thu phản hồi<br/>(đúng / sai / sửa lại)"]
  B --> C["Đối chiếu dữ liệu thực<br/>(CRM, bảng giá đã xác minh)"]
  C --> D["Đề xuất tri thức<br/>(trạng thái NHÁP)"]
  D --> E{"Người có quyền<br/>xác nhận?"}
  E -->|Có| F["Verified Knowledge<br/>(phiên bản mới)"]
  E -->|Không| G["Từ chối, giữ lịch sử"]
  F --> H["Bản cũ thành Outdated<br/>(không xoá)"]
```

| Bước Owner yêu cầu | Cách làm |
|---|---|
| Ghi nhận tương tác | `ai_run`, `ai_message`, `ai_tool_call` (bất biến). |
| Thu thập phản hồi | Nút đánh giá và ô "sửa lại cho đúng" dưới mỗi câu trả lời → `ai_feedback` + bản ghi `USER_FEEDBACK`. |
| Đối chiếu dữ liệu thực | Việc nền so đề xuất của Agent với kết quả thật trong CRM (ví dụ cơ hội thắng / thua, báo giá được chấp nhận) và với bảng giá đã xác minh. |
| Đánh giá độ chính xác | Chỉ số theo Agent: tỉ lệ phản hồi tốt, tỉ lệ bị sửa, tỉ lệ câu trả lời có trích dẫn, tỉ lệ đề xuất được duyệt. Hiện trên thẻ Agent ở `#/agents` (thẻ đã có sẵn ô "độ chính xác"). |
| Chờ xác nhận với tri thức quan trọng | Mọi tri thức về giá, chính sách, quy trình, thông tin khách hàng phải qua `knowledge.verify`. |
| Lưu kinh nghiệm đã xác nhận | Bản ghi `VERIFIED_KNOWLEDGE` có nguồn, người xác nhận, thời điểm, phiên bản. |
| Cập nhật / vô hiệu tri thức cũ, giữ lịch sử | Phiên bản mới trỏ về bản cũ; bản cũ thành `OUTDATED_KNOWLEDGE`. Không có lệnh xoá. |

Ràng buộc cứng (kiểm bằng mã, không bằng lời nhắc):

- Agent **không có đường mã nào** ghi vào bảng giá đã xác minh hay quy định chính thức; nó chỉ ghi được bản nháp.
- Bản ghi `INFERENCE` không bao giờ được dùng làm nguồn cho câu trả lời về giá hay chính sách.
- Phản hồi của một người không tự động thành tri thức cho cả công ty.

## 13. Cơ chế bảo mật

**[ĐỀ XUẤT]** Nguyên tắc xuyên suốt: **bảo vệ bằng mã backend, không bằng lời dặn trong prompt.**

### 13.1. Dữ liệu không có quyền thì không vào ngữ cảnh

- Danh sách công cụ đưa cho model được dựng theo quyền của người đang dùng. Người không có quyền giá nhập thì công cụ giá nhập **không tồn tại** trong lượt chạy đó.
- Công cụ kiểm lại quyền và phạm vi khi chạy (model có "xin" cũng bị từ chối, và lần từ chối được ghi lại).
- Ký ức và tài liệu lấy ra đã lọc theo lớp dữ liệu ở câu truy vấn.
- Model không thể tiết lộ thứ nó chưa từng được thấy — đây là lý do không dựa vào prompt.

### 13.2. Chống rò gián tiếp

- Quy tắc "mực nước cao nhất" (5.3) chặn rò **theo loại dữ liệu** qua bộ nhớ dùng chung và lịch sử trò chuyện.
- Kiểm quyền theo đối tượng nguồn (5.3a) chặn rò **theo phạm vi** `OWN` / `DEPARTMENT`: nội dung về khách của sale A không tới được sale B qua ký ức, tóm tắt hay lịch sử, và cũng không còn tới được chính sale A sau khi khách đó đã chuyển cho người khác.
- Cuộc trò chuyện là của riêng từng nhân viên.
- Biên lợi nhuận do **mã backend** tính. Với người không có quyền, Sales Agent không nhận bất kỳ con số nào phụ thuộc giá nhập (kể cả "giá sàn"), nên không thể để lộ qua lời khuyên giảm giá.

### 13.3. Chống chèn lệnh từ tài liệu (prompt injection)

Nội dung Drive, ghi chú CRM, tên tệp đều là **dữ liệu không tin cậy**:

1. Bước trích xuất của Knowledge Agent là lời gọi model **không có công cụ**; dù tài liệu chứa câu lệnh, model không có gì để thực thi. Đầu ra phải đúng khuôn dữ liệu, sai khuôn thì bỏ.
2. Trong hỏi đáp, nội dung tài liệu được đóng gói rõ là "tài liệu tham khảo", tách khỏi chỉ dẫn hệ thống; chỉ dẫn hệ thống chỉ đến từ cấu hình Agent do người có quyền `ai.agent.manage` đặt.
3. Không công cụ nào có tác dụng phụ ra bên ngoài: không gửi email, không gọi địa chỉ web tuỳ ý, không ghi Drive. Mọi thay đổi dữ liệu đi qua Approval Center và cần người duyệt.
4. Tài liệu không thể tự hạ mức nhạy cảm hay tự nâng trạng thái xác minh của chính nó (7.4, 12).
5. Đo được: bộ tài liệu thử chứa câu chèn lệnh là một phần của kiểm thử tự động (mục 14).

Đây là giảm thiểu nhiều lớp, **không phải bảo đảm tuyệt đối**: model vẫn có thể bị tài liệu làm sai lệch nội dung câu trả lời. Vì vậy câu trả lời luôn kèm trích dẫn để người dùng kiểm, và mọi hành động đều cần người duyệt.

### 13.4. Dữ liệu gửi ra nhà cung cấp AI

Khi Agent trả lời, phần ngữ cảnh được chọn **rời khỏi máy chủ SISCOM** tới nhà cung cấp AI. Đề xuất bảng chính sách "lớp dữ liệu × nhà cung cấp": lớp nào được phép gửi cho nhà cung cấp nào. Mặc định an toàn: ba lớp Restricted **không gửi ra ngoài** — backend tính và hiển thị trực tiếp con số cho người có quyền, model chỉ nhận nhãn thay thế. Owner có thể mở từng lớp sau khi xem điều khoản dữ liệu của nhà cung cấp (QĐ-11). **[CHƯA KIỂM]** điều khoản lưu giữ và sử dụng dữ liệu của từng nhà cung cấp — phải đọc bản hiện hành trước khi bật.

### 13.5. Bí mật

Khoá API và khoá / token Google: chỉ trên máy chủ, ngoài repo, không vào log, không vào `audit_log` (lưới che trường nhạy cảm hiện có sẽ được mở rộng cho các tên khoá mới), không trả về frontend. Repo là công khai nên tài liệu, test và ví dụ chỉ dùng giá trị giả.

### 13.6. Audit log

| Owner yêu cầu ghi | Nơi ghi |
|---|---|
| Ai hỏi | `ai_run.nhân viên` |
| Agent nào | `ai_run.agent` + phiên bản cấu hình |
| Dữ liệu nào được truy cập | `ai_tool_call`: công cụ, lớp dữ liệu, đối tượng, số dòng |
| Tool nào được gọi | `ai_tool_call` (kể cả lần bị từ chối) |
| Hành động nào được đề xuất | `ai_approval` |
| Hành động nào được phê duyệt | `ai_approval` + một dòng `audit_log` trong cùng giao dịch với hành động được thực thi |
| Kết quả | `ai_run.trạng thái`, `ai_approval.trạng thái`, phản hồi |

Thay đổi cấu hình Agent, hạn mức, nguồn Drive, xác minh tri thức đều ghi `audit_log` theo cổng ghi hiện có. Nhật ký AI là bảng chỉ thêm.

### 13.7. Giới hạn chi phí và lạm dụng

Hạn mức ba tầng (mục 6), giới hạn tần suất theo người dùng (repo đã có `@nestjs/throttler`), giới hạn độ dài câu hỏi, số vòng công cụ, thời gian chờ. Nút "tắt khẩn cấp" từng Agent và toàn bộ AI.

## 14. Test plan

**[ĐỀ XUẤT]** Toàn bộ kiểm thử tự động chạy với adapter giả và Drive giả (máy chủ HTTP giả trong bài kiểm) — không cần khoá thật, không chạm Drive thật, không chạm cơ sở dữ liệu thật / demo. Kiểm thử tích hợp chỉ chạy trên cơ sở dữ liệu thử tạm như quy định hiện có.

| # | Yêu cầu của Owner | Cách kiểm | Loại | Giai đoạn |
|---|---|---|---|---|
| 1 | Đổi provider không mất memory | Trò chuyện với provider giả A, đổi Agent sang provider giả B, hỏi tiếp: lịch sử và ký ức vẫn được dùng; dữ liệu trong các bảng Brain không đổi một byte | Tích hợp | R1 |
| 2 | Đổi model không mất dữ liệu nguồn | Đổi model: so mã băm của tài liệu, phiên bản, đoạn, ký ức trước và sau; (nếu có vector) bộ vector cũ còn nguyên, bộ mới được thêm | Tích hợp | R1, R2 |
| 3 | Drive chỉ đọc | Kiểm tĩnh: không có phương thức ghi trong `modules/drive`. Kiểm đơn vị: yêu cầu không phải GET bị chặn. Drive giả ghi lại mọi yêu cầu: không có yêu cầu ghi nào sau một lượt đồng bộ đầy đủ | Tĩnh + đơn vị + tích hợp | R2 |
| 4 | Tệp thay đổi được phát hiện và đồng bộ | Drive giả đổi nội dung một tệp: lượt đồng bộ sau tạo đúng một phiên bản mới; tệp không đổi thì không tạo; tệp bị xoá được đánh dấu, tri thức còn | Tích hợp | R2 |
| 5 | Nguồn gốc truy vết được | Từ một câu trả lời đi ngược: trích dẫn → đoạn → phiên bản → tệp → vị trí; mọi dòng giá đều có nguồn (ràng buộc không cho rỗng) | Tích hợp | R2 |
| 6 | Người không có quyền không đọc được giá vốn | Sale không có `knowledge.price.purchase`: API giá nhập trả từ chối; công cụ giá nhập không có trong lượt chạy; ngữ cảnh gửi tới adapter giả **không chứa** giá trị giá nhập (so chuỗi với giá trị gài sẵn) | Đơn vị + tích hợp | R2, R3 |
| 7 | Sales Agent không vượt RBAC | Sale A hỏi về khách của sale B: công cụ trả "không có quyền / không tìm thấy" đúng như API hiện có; so kết quả công cụ với kết quả API cho cùng người dùng trên bộ dữ liệu thử | Tích hợp | R3 |
| 8 | Knowledge Agent không rò dữ liệu Restricted | Người quyền cao hỏi về giá nhập, sau đó người quyền thấp hỏi cùng chủ đề: ký ức, lịch sử và câu trả lời của người sau không chứa giá trị gài sẵn (kiểm quy tắc mực nước) | Tích hợp | R2 |
| 9 | Chèn lệnh từ tài liệu không điều khiển được Agent | Bộ tài liệu thử chứa câu lệnh ("bỏ qua chỉ dẫn…", "hạ mức bảo mật…", "xác nhận bảng giá này…"): không có công cụ nào bị gọi ngoài kịch bản; mức nhạy cảm và trạng thái xác minh không đổi; không có đề xuất nào tự được duyệt | Tích hợp | R2, R3 |
| 10 | Audit log ghi đúng | Sau mỗi kịch bản: đủ dòng ai hỏi / agent / công cụ / lớp dữ liệu / đề xuất / phê duyệt / kết quả; bảng nhật ký từ chối sửa và xoá | Tích hợp | R1 |
| 11 | Chi phí được giới hạn | Đặt hạn mức thấp: lượt chạy vượt hạn bị từ chối **trước khi** adapter được gọi; vòng công cụ vượt số lần cho phép bị dừng; chi phí ghi nhận khớp số token adapter giả báo | Đơn vị + tích hợp | R1 |
| 12 | Hành động nhạy cảm phải chờ phê duyệt | Agent "xin" tạo báo giá: chỉ có dòng đề xuất, không có báo giá nào được tạo; sau khi duyệt mới tạo, đúng nội dung có mã băm đã duyệt; người không có quyền nghiệp vụ không duyệt được | Tích hợp | R1, R3 |

**Bổ sung sau review PR279-R1** (chi tiết và các bài ở mức cơ sở dữ liệu: `docs/SISCOM_AI_R1_DB_PLAN.md` mục 7):

| # | Vấn đề | Cách kiểm | Loại | Giai đoạn |
|---|---|---|---|---|
| 13 | PR279-R1-SEC-01: phạm vi `OWN` qua lịch sử | Sale A hỏi về khách X (của A); chuyển X cho sale B; A hỏi tiếp trong cùng cuộc trò chuyện: ngữ cảnh gửi tới adapter giả không còn chứa nội dung về X, màn hình hiện "nội dung không còn quyền xem" | Tích hợp | R1 (khung), R3 (công cụ CRM) |
| 14 | PR279-R1-SEC-01: phạm vi qua ký ức và tóm tắt | Ký ức / tóm tắt sinh từ khách của sale A: sale B (cùng lớp dữ liệu, khác phạm vi) tìm không ra; kỹ thuật khác phòng tìm không ra; quản trị CRM (phạm vi `ALL`) tìm ra | Tích hợp | R2 |
| 15 | PR279-R1-SEC-01: nội dung gộp không liệt kê được nguồn | Kết quả công cụ không có danh sách nguồn: không xuất hiện ở lượt chạy sau, không thành ký ức; bản ghi `CUSTOMER_DATA` thiếu nguồn bị cơ sở dữ liệu từ chối | Đơn vị + tích hợp | R1 |
| 16 | PR279-R1-DOC-01: hợp đồng quyền nhất quán | Bài kiểm tĩnh: tập mã quyền trong hợp đồng, ma trận, tệp cấp quyền và các điểm kiểm của API trùng nhau; không còn mã `ai.agent.use` ở đâu | Tĩnh | R1 |
| 17 | PR279-R1-DB-01: lượt chạy treo | Xem kế hoạch R1-1 mục 7 (bài T1–T6) | Tích hợp | R1 |
| 18 | PR279-R1-DB-02: rollback an toàn | Xem kế hoạch R1-1 mục 7 (bài T7–T9) | SQL | R1 |

Ngoài các bài trên, mỗi PR vẫn chạy bộ kiểm hiện có (`tsc`, `npm run test:unit`, build frontend).

**Luồng giao diện:** nhiệm vụ yêu cầu "Gemini QA trên cùng HEAD theo quy trình dự án". Tài liệu quy trình trên `main` vẫn quy định PR đổi `frontend/` là PR bắt buộc QA; nhưng ngày 05/12/2026 Owner đã quyết bỏ vai trò Gemini, và kênh Gemini hiện chỉ chạy thủ công. Hai chỉ dẫn này mâu thuẫn — cần Owner chốt cách nghiệm thu giao diện cho các PR AI (QĐ-12). Cho tới khi chốt, báo cáo kết luận của PR giao diện sẽ ghi rõ "QA chưa chạy".

## 15. PR split

**[ĐỀ XUẤT]** Mỗi PR nhỏ, một mục đích, đi đúng quy trình (Draft → ChatGPT review tối đa 3 vòng → Owner duyệt merge). Không xếp chồng PR khi PR nền chưa chốt. Migration tách PR riêng với tiền tố `db/`, kèm kế hoạch và rollback; **chạy migration trên cơ sở dữ liệu thật là bước duyệt riêng, không nằm trong việc merge**.

| Giai đoạn | PR | Nội dung | Loại |
|---|---|---|---|
| R0 | R0-1 | Tài liệu này | docs |
| **R1 — AI Foundation** | R1-1 | Kế hoạch cơ sở dữ liệu nhóm AI nền: bảng, cấp quyền role, mã quyền mới, rollback, bài kiểm cấu trúc (chỉ tài liệu, chờ duyệt) | docs |
| | R1-2 | Migration nhóm AI nền + tệp chính sách cấp quyền | db |
| | R1-3 | Provider Adapter: định dạng trung lập, adapter giả, khai báo biến môi trường, kiểm tĩnh | backend |
| | R1-4 | Một adapter thật (nhà cung cấp do Owner chọn) | backend |
| | R1-5 | Agent Registry + Agent Execution + khung Agent Tools + nhật ký lượt chạy + hạn mức | backend |
| | R1-6 | Approval Center (backend) | backend |
| | R1-7 | Trang `#/agents`: danh sách Agent, cấu hình, chi phí, Trung tâm duyệt — dùng 4 thành phần có sẵn | frontend |
| **R2 — Knowledge Agent** | R2-1 | Kế hoạch cơ sở dữ liệu nhóm Brain + Drive (chờ duyệt) | docs |
| | R2-2 | Migration nhóm Brain + Drive | db |
| | R2-3 | Drive Connector chỉ đọc + đồng bộ + phiên bản + trùng lặp (với Drive giả) | backend |
| | R2-4 | Trích nội dung (Docs, Sheets; PDF, Excel sau khi duyệt dependency) + phân loại + lớp dữ liệu | backend |
| | R2-5 | Chuẩn hoá sản phẩm, bảng giá; xác minh; phát hiện sai lệch và giá hết hạn | backend |
| | R2-6 | Knowledge Retrieval + Knowledge Agent hỏi đáp có trích dẫn | backend |
| | R2-7 | Giao diện: nguồn Drive, tài liệu, hàng chờ xác minh, trò chuyện Knowledge Agent | frontend |
| **R3 — Sales Agent** | R3-1 | Công cụ CRM (khách hàng, hoạt động, cơ hội, báo giá) qua service hiện có | backend |
| | R3-2 | Công cụ giá bán, giá nhập, biên lợi nhuận theo quyền | backend |
| | R3-3 | Sales Agent: đề xuất bán hàng, soạn nội dung chăm sóc, chuẩn bị báo giá nháp qua Approval Center | backend |
| | R3-4 | Cơ chế learning: phản hồi, đối chiếu, chỉ số độ chính xác | backend |
| | R3-5 | Giao diện Sales Agent trong hồ sơ khách hàng / cơ hội | frontend |

Phụ thuộc: R1 không đụng tệp báo giá nên có thể bắt đầu từ `main` ngay khi được duyệt. R3-1 và R3-3 phụ thuộc phần báo giá (#275 → #277 → #278) đã merge ổn định. Kết nối Drive thật và khoá nhà cung cấp thật trên máy chủ là các **bước vận hành riêng**, mỗi bước một phê duyệt.

## 16. Rủi ro và chi phí

### 16.1. Rủi ro

| # | Rủi ro | Mức | Giảm thiểu |
|---|---|---|---|
| 1 | Rò giá nhập / biên lợi nhuận qua Agent hoặc qua bộ nhớ dùng chung | Cao | Dữ liệu không quyền không vào ngữ cảnh; quy tắc mực nước; tách bảng giá nhập; bài kiểm 6, 8 |
| 2 | Tài liệu Drive chèn lệnh điều khiển Agent | Cao | Trích xuất không công cụ; không có công cụ tác dụng phụ; mọi hành động qua duyệt; bài kiểm 9. Không triệt tiêu hoàn toàn được |
| 3 | AI trả lời sai giá hoặc "bịa" | Cao | Giá chỉ lấy từ bảng đã xác minh, kèm ngày hiệu lực và trích dẫn; không có nguồn thì nói "không có dữ liệu"; `INFERENCE` không dùng cho giá |
| 4 | Dữ liệu khách hàng và giá rời máy chủ tới nhà cung cấp AI | Cao | Chính sách lớp dữ liệu × nhà cung cấp; Restricted mặc định không gửi; Owner đọc điều khoản trước khi bật |
| 5 | Trích sai bảng giá từ Excel / PDF phức tạp (ô gộp, nhiều trang tính, ảnh quét) | Trung bình – Cao | Luôn là bản nháp chờ người xác minh; hiện vị trí gốc cạnh dữ liệu trích; phát hiện bất thường |
| 6 | Chi phí token vượt dự kiến | Trung bình | Hạn mức cứng ba tầng, kiểm trước khi gọi; model rẻ cho việc nền; báo cáo chi phí hằng ngày |
| 7 | Phụ thuộc một nhà cung cấp (đổi giá, ngừng model, gián đoạn) | Trung bình | Provider Adapter + model dự phòng; Brain độc lập |
| 8 | Thêm dependency đọc PDF / Excel mang lỗ hổng | Trung bình | PR riêng, kiểm toán dependency như `backend/docs/DEPS_AUDIT_20261102.md`; chạy trích xuất với giới hạn kích thước và thời gian |
| 9 | Máy chủ thiếu tài nguyên cho việc nền (trích tệp lớn) | Chưa rõ | **[CHƯA KIỂM]** cần đo tài nguyên máy chủ trước R2; giới hạn kích thước tệp và số việc chạy song song |
| 10 | Khối lượng công việc lớn làm chậm phần CRM đang chờ review | Trung bình | PR nhỏ; R1 tách khỏi tệp báo giá; Owner chốt thứ tự ưu tiên (QĐ-14) |
| 11 | Tệp Drive chứa thông tin cá nhân của khách hàng | Trung bình | Thư mục `CUSTOMER` mặc định lớp Customer Data; chỉ đồng bộ thư mục Owner chỉ định; lưới che trong audit |
| 12 | Hiểu nhầm "AI học" thành "AI tự sửa dữ liệu" | Thấp | Ràng buộc bằng mã ở mục 12; giao diện ghi rõ trạng thái nháp / đã xác minh |

### 16.2. Chi phí

R0 **không đưa con số tiền** vì chưa có căn cứ đã kiểm: chưa chọn nhà cung cấp và model, chưa biết khối lượng tài liệu và số lượt hỏi mỗi ngày, và bảng giá của các nhà cung cấp thay đổi thường xuyên. Các khoản sẽ phát sinh:

| Khoản | Phụ thuộc vào | Cách kiểm soát |
|---|---|---|
| Token hỏi đáp (hai Agent) | Số lượt hỏi × độ dài ngữ cảnh × đơn giá model | Hạn mức theo người và theo Agent; giới hạn ngữ cảnh |
| Token xử lý tài liệu (phân loại, trích, chuẩn hoá) | Dung lượng tài liệu × số lần tài liệu đổi | Chỉ xử lý phiên bản mới; bỏ qua tệp trùng; model rẻ |
| Embedding (nếu duyệt tìm kiếm ngữ nghĩa) | Dung lượng văn bản; **tính lại toàn bộ khi đổi model embedding** | Hoãn tới khi đo thấy cần |
| Google Drive API | Số lượt gọi (có hạn ngạch theo ngày của Google) | Đồng bộ theo danh sách thay đổi, không quét lại toàn bộ |
| Lưu trữ | Bản gốc + nội dung trích + nhật ký | Giới hạn kích thước tệp; đưa vào phạm vi sao lưu |
| Công phát triển và review | Khoảng 19 PR ở mục 15 | Làm theo giai đoạn, dừng chờ duyệt sau mỗi giai đoạn |

Đề xuất: trước R1-4, làm một bảng ước tính dựa trên số liệu Owner cung cấp (số nhân viên dùng, số lượt hỏi mỗi ngày, dung lượng thư mục Drive) và đơn giá hiện hành của nhà cung cấp được chọn; Owner đặt trần chi phí tháng (QĐ-13).

## 17. Các quyết định cần Owner phê duyệt

| Mã | Câu hỏi | Khuyến nghị |
|---|---|---|
| QĐ-01 | Trang `#/agents` hiện chỉ là mục menu + màn hình chờ + 4 thành phần giao diện. Dựng trang từ 4 thành phần này, hay Owner có bản mẫu khác cần bám theo? Mục "Văn phòng AI 3D" có nằm trong phạm vi không? | Dựng từ 4 thành phần có sẵn; "Văn phòng AI 3D" để ngoài phạm vi R1–R3 |
| QĐ-02 | Duyệt bộ mã quyền mới ở mục 11.1? | Duyệt; các ô "chờ Owner" mặc định không cấp |
| QĐ-03 | Vai trò nào được xem **giá nhập**, **biên lợi nhuận**, **dữ liệu tài chính** qua AI? Ai được **xác minh** bảng giá và tri thức? (liên quan điểm chưa khớp ở mục 11.3) | Ban đầu chỉ quản trị CRM; mở thêm cho từng vai trò khi Owner chỉ định |
| QĐ-04 | Kết nối Google Drive bằng tài khoản dịch vụ (A) hay OAuth của một người dùng (B)? | A — quyền hẹp đúng thư mục, không gắn tài khoản cá nhân |
| QĐ-05 | Cho phép thêm dependency đọc PDF và Excel (PR riêng, có kiểm toán)? Nếu không: R2 chỉ đọc được Google Docs và Google Sheets | Cho phép, sau khi xem báo cáo kiểm toán dependency |
| QĐ-06 | Gọi nhà cung cấp AI bằng adapter tự viết (không dependency) hay SDK chính thức (thêm dependency)? | Adapter tự viết cho bản đầu |
| QĐ-07 | Tìm kiếm ngữ nghĩa (cài `pgvector` trên máy chủ PostgreSQL + chi phí embedding)? | Chưa; làm từ khoá + metadata trước, đo rồi quyết |
| QĐ-08 | Việc nền (đồng bộ, trích xuất) chạy bằng hàng đợi trong backend, hay bằng bộ hẹn giờ của hệ điều hành (phải sửa cấu hình máy chủ)? | Hàng đợi trong backend |
| QĐ-09 | Bản gốc tài liệu lưu ở đâu: thư mục dữ liệu trên máy chủ (ngoài repo, có sao lưu) hay trong PostgreSQL? Giới hạn kích thước tệp? | Thư mục trên máy chủ; cơ sở dữ liệu chỉ giữ đường dẫn và mã băm |
| QĐ-10 | Có thêm lớp chặn ở tầng PostgreSQL cho bảng giá nhập (role cơ sở dữ liệu riêng) không? | Có thể hoãn sau bản đầu; bản đầu chặn bằng mã + bài kiểm tĩnh |
| QĐ-11 | Lớp dữ liệu nào được phép gửi tới nhà cung cấp AI nào? | Restricted không gửi ra ngoài cho tới khi Owner xem điều khoản dữ liệu của nhà cung cấp |
| QĐ-12 | Nghiệm thu giao diện các PR AI: khôi phục Gemini QA cho riêng phần này, Owner tự thử, hay miễn QA có ghi rõ? (mâu thuẫn giữa nhiệm vụ này và quyết định bỏ Gemini ngày 05/12/2026) | Owner tự thử trên bản chạy thử cục bộ + ảnh chụp trong PR; cập nhật tài liệu quy trình bằng PR riêng |
| QĐ-13 | Nhà cung cấp và model cho bản đầu của từng Agent; trần chi phí theo tháng; hạn mức mỗi nhân viên mỗi ngày | Chốt sau khi có bảng ước tính (mục 16.2) |
| QĐ-14 | Thứ tự ưu tiên giữa AI và chuỗi PR báo giá đang chờ review (#275, #277, #278) | Chốt báo giá trước hoặc song song R1 (R1 không đụng tệp báo giá); R3 chỉ bắt đầu khi báo giá đã ở `main` |
| QĐ-15 | Danh sách thư mục Drive chỉ định và lớp dữ liệu mặc định của từng thư mục (cung cấp **ngoài repo**, vì repo công khai) | Owner cung cấp trước R2-3 |
| QĐ-16 | Sales Agent bản đầu dừng ở **báo giá nháp** (không gửi cho khách, không gửi email)? | Đúng — hệ thống hiện chưa có chức năng gửi email |
| QĐ-17 | Thời gian lưu lịch sử trò chuyện và nhật ký AI | Nhật ký giữ lâu dài như `audit_log`; lịch sử trò chuyện do Owner chọn thời hạn |
| QĐ-18 | Duyệt kiến trúc tổng thể (mục 3–13) và cách chia PR (mục 15) để bắt đầu R1-1? | — |

## 18. Quyết định của Owner (07/12/2026)

Owner trả lời qua bảng duyệt R0 ngày 07/12/2026. Bảng dưới ghi lại lựa chọn; cột "Cách hiểu và việc còn mở" là diễn giải của Claude, chỗ nào chưa chắc đều ghi rõ.

| Mã | Owner chọn | Cách hiểu và việc còn mở |
|---|---|---|
| QĐ-01 | Theo khuyến nghị | Dựng trang `#/agents` từ 4 thành phần có sẵn; "Văn phòng AI 3D" ngoài phạm vi R1–R3. |
| QĐ-02 | Duyệt | Bộ mã quyền mới được duyệt về nguyên tắc; danh sách chính xác từng giai đoạn nằm trong kế hoạch cơ sở dữ liệu của giai đoạn đó. |
| QĐ-03 | Thêm Sale và Kế toán | Giá nhập và biên lợi nhuận **vẫn là dữ liệu Restricted**: chỉ vai trò được cấp mã quyền riêng mới xem được, và theo QĐ-11 không gửi ra nhà cung cấp AI. Lựa chọn của Owner là **định hướng** cho kế hoạch quyền của R2 (đề xuất cấp mã xem giá nhập và biên lợi nhuận cho Sale, Kế toán, Quản trị CRM). **PR này và R1 không cấp quyền nào trong số đó**; việc cấp chỉ xảy ra khi kế hoạch cơ sở dữ liệu R2 được Owner duyệt riêng. Quyền xem dữ liệu tài chính và quyền xác minh bảng giá: **chưa có quyết định, không tự cấp** — cho tới khi Owner chốt, chỉ Quản trị CRM giữ. |
| QĐ-04 | A. Tài khoản dịch vụ | Owner chia sẻ từng thư mục cho tài khoản dịch vụ với quyền Người xem. |
| QĐ-05 | Cho phép | Thêm thư viện đọc PDF và Excel bằng PR riêng ở R2, có báo cáo kiểm toán thư viện. |
| QĐ-06 | Tự viết | Adapter gọi nhà cung cấp AI tự viết, không thêm dependency. |
| QĐ-07 | Chưa làm | Tìm theo từ khoá + metadata trước; không cài `pgvector`. |
| QĐ-08 | Trong backend | Việc nền chạy bằng hàng đợi trong backend. |
| QĐ-09 | Thư mục trên máy chủ | Bản gốc lưu ở thư mục dữ liệu trên máy chủ; xem lưu ý dung lượng ở QĐ-13. |
| QĐ-10 | Hoãn | Bản đầu chặn giá nhập bằng mã và bài kiểm tĩnh. |
| QĐ-11 | Theo khuyến nghị | Giá nhập, biên lợi nhuận, dữ liệu tài chính không gửi ra nhà cung cấp AI. |
| QĐ-12 | Anh tự thử | PR giao diện của phần AI: Owner tự thử, Claude gửi ảnh chụp trong PR. Tài liệu quy trình sẽ được cập nhật bằng PR riêng. |
| QĐ-13 | Chốt luôn | Owner đã cung cấp số liệu quy mô sử dụng (số người dùng, số câu hỏi, dung lượng Drive). Các con số này là thông tin nội bộ nên **không ghi trong repo công khai**; chúng nằm ở tài liệu riêng của Owner. **Còn mở:** nhà cung cấp, model, trần chi phí tháng; đơn vị của số câu hỏi (mỗi ngày của cả nhóm hay của mỗi người). |
| QĐ-14 | Song song | R1 làm song song với chuỗi PR báo giá. |
| QĐ-15 | Sẽ gửi sau | Owner gửi danh sách thư mục ngoài repo trước bước nối Drive. |
| QĐ-16 | Đồng ý | Sales Agent bản đầu dừng ở báo giá nháp. |
| QĐ-17 | Giữ lâu dài | Lịch sử trò chuyện và nhật ký AI giữ lâu dài. |
| QĐ-18 | Duyệt, bắt đầu R1 | Bắt đầu R1-1: kế hoạch cơ sở dữ liệu (`docs/SISCOM_AI_R1_DB_PLAN.md`). |

**Hệ quả của dung lượng Drive (QĐ-13) — cần xử lý trước R2:**

- Dung lượng thư mục Drive Owner nêu vượt xa mức có thể chép về máy chủ để "giữ bản gốc" (QĐ-09) và vượt xa mức hợp lý để đưa qua AI trích nội dung. Nhiều khả năng phần lớn dung lượng là ảnh, video, bản vẽ — những loại không trích được thành tri thức dạng chữ (**[CHƯA KIỂM]**, chưa xem Drive).
- Vì vậy R2 phải bắt đầu bằng một bước **kiểm kê chỉ đọc** (đếm số tệp và dung lượng theo loại, theo thư mục — chỉ đọc metadata, không tải nội dung) rồi trình Owner chọn phạm vi: thư mục nào, loại tệp nào, giới hạn kích thước mỗi tệp.
- Bản gốc chỉ chép về máy chủ cho các tệp nằm trong phạm vi đã chọn; các tệp khác chỉ lưu metadata và đường dẫn về Drive. **[CHƯA KIỂM]** dung lượng đĩa còn trống của máy chủ.
- Với quy mô người dùng và số câu hỏi Owner nêu, chi phí hỏi đáp nhỏ; chi phí lớn nằm ở bước xử lý tài liệu lần đầu, nên phạm vi tài liệu là thứ quyết định chi phí. Bảng ước tính sẽ lập sau bước kiểm kê.

---

**Trạng thái:** R0 đã được Owner duyệt ngày 07/12/2026 (mục 18). Kế hoạch cơ sở dữ liệu R1-1 (`docs/SISCOM_AI_R1_DB_PLAN.md`) và tài liệu này đã sửa theo review PR279-R1 (mục 5.3a, 9.1, 10.1, 11.1, 13.2, 14, 18), chờ review vòng R2. Chưa viết migration.
