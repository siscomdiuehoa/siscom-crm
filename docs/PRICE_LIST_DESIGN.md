# Bảng giá kín và mẫu báo giá theo bảng giá (VRV Daikin) — thiết kế

Trạng thái: bản thử, chưa merge, chưa deploy. Đặc tả nghiệp vụ được Owner duyệt ngày 11/12/2026 ("Duyệt, viết mã").
Mọi số liệu trong tài liệu, bài kiểm và dữ liệu mẫu là số giả.

## 1. Mục tiêu và phạm vi

- Người lập báo giá gõ mã model; CRM tự chèn các dòng cha (hệ thống → nhóm → loại) phía trên, theo đúng thứ tự trong tệp giá.
- Đơn giá do máy chủ tính từ giá nhập và hệ số lợi nhuận nhân viên nhập trên báo giá (Owner 14/12/2026, mục 2.4). Trình duyệt không nhận
  hệ số Quản trị, trừ người có quyền `quote.cost`. Giá nhập:
  Owner chốt 12/12/2026 cho Kinh doanh và Kế toán thấy để cân đối giá bán (mục 5). Giá nhập và hệ số không bao giờ gửi cho AI (QĐ-11).
- Bảng giá cập nhật bằng cách tải tệp Excel lên. CRM tạo bản nháp, Quản trị xem chênh lệch rồi bấm **Áp dụng**.
- Tờ in đánh số giống Excel: `-` cho hệ thống, `I.` `II.` cho nhóm, `1` `2` cho loại; dòng model không có số.

Chưa làm: đọc thẳng Drive, AI khớp model trong tệp khách, bảng đầy đủ để điền số lượng, phụ kiện tự tính theo số dàn lạnh,
trang tính Skyair và trang tính ẩn, xuất Excel.

## 2. Dữ liệu

### 2.1 Bảng

| Bảng | Ý nghĩa |
|---|---|
| `price_list` | Một bảng giá (mã `VRV_DAIKIN`), gắn với đúng một loại báo giá (`template_id`, duy nhất). |
| `price_list_version` | Mỗi lần tải tệp là một phiên bản: `DRAFT` → `ACTIVE` → `ARCHIVED`. Mỗi bảng giá có tối đa một `DRAFT` và một `ACTIVE` (chỉ mục duy nhất một phần). |
| `price_node` | Dòng cha của phiên bản: cấp 1..3, nhãn, `node_key`, số hàng trong tệp (`seq`). |
| `price_item` | Model: `item_key`, model, mô tả, kW, xuất xứ, đơn vị, **giá nhập** (`cost_vnd`), mức VAT (`vat_percent`: 8, 10 hoặc trống). |
| `price_factor` | Hệ số theo bảng giá: `ALL`, `N:<node_key>` hoặc `I:<item_key>`. Không gắn với phiên bản nên tải tệp mới vẫn giữ hệ số. |
| `price_factor_log` | Lịch sử đổi hệ số (giá trị cũ / mới, người đổi). Nhật ký chung chỉ ghi "đã đổi", không ghi giá trị. |

Dòng báo giá có thêm hai cột: `price_key` (khoá model hoặc dòng cha, hex 64 ký tự) và `section_level` (1..3, chỉ dòng tiêu đề).

### 2.2 Đọc tệp

- Trang tính đầu tiên không ẩn có hàng tiêu đề chứa "Chi tiết" và một cột giá nhập ("Giá mau vào", "Giá nhập", "Giá gốc"…).
  Mọi hàng phía trên hàng tiêu đề bị bỏ qua.
- Cột STT quyết định cấp: `-` là hệ thống (1), số La Mã là nhóm (2), giá trị khác là loại (3).
- Hàng có giá nhập > 0 là model, thuộc dòng cha gần nhất phía trên. Hàng không STT, không giá thì bỏ qua và báo trong bản nháp.
- Model lấy từ chữ sau "Model:" nếu có, nếu không thì lấy cả ô. Mô tả nhiều dòng được nối thành một dòng.
- Cột "VAT%" (nếu có) cho mức VAT của từng model: 0,08 / 0,1 (ô định dạng %), 8 / 10 hoặc chữ "8%" đều được; trống hoặc mức khác thì để trống.
- Khoá = sha256 của đường nhãn dòng cha (+ model + mô tả với model). Khoá trùng được thêm hậu tố `#n`.
  Cùng một tệp tải lại cho ra cùng khoá, nhờ đó hệ số riêng và báo giá cũ vẫn khớp.
- Tệp gốc không được lưu: chỉ giữ trong bộ nhớ khi đọc. Giới hạn 10 MB, chỉ nhận `.xlsx`, dùng bộ đọc tệp F-2 (`QUOTE_FILE_READER_ENABLED`).

### 2.3 Quyền cơ sở dữ liệu

Ma trận quyền nằm trong `backend/docs/B1.3_S1_APP_GRANTS_V5.sql.txt` mục 2g (quy tắc M-3: bảng mới sửa ma trận trong cùng PR với migration),
kèm danh sách bảng được đọc `B1.3_S1_APP_SELECT_ALLOWLIST.sql.txt` và mục kiểm B1pl trong `B1.3_S1_VERIFY.sql.txt`:
`price_list` chỉ đọc; `price_list_version` và `price_factor` thêm và sửa; `price_node`, `price_item`, `price_factor_log` chỉ thêm.
Ứng dụng không có quyền xoá trên bảng `price_*` nào: bỏ hệ số là đặt `factor = NULL`. Owner duyệt riêng trước khi chạy trên CSDL thật.
Lệnh ghi của một bảng giá xếp hàng bằng `pg_advisory_xact_lock` theo từng bảng giá, không dùng `SELECT … FOR UPDATE`
(lệnh đó đòi quyền UPDATE trên `price_list`).

### 2.5 Nạp bảng giá trên VPS (Owner 14/12/2026)

Production chưa bật bộ đọc tệp trên web (`QUOTE_FILE_READER_ENABLED`, chờ K7). Trong lúc đó nạp bằng lệnh trên máy chủ, chạy bằng root:
`backend/scripts/linux/price-list-import.sh <MA_BANG_GIA> <tep.xlsx> <ma nhan vien Quan tri CRM>`. Cả tiến trình chạy trong một scope systemd
có giới hạn bộ nhớ cứng (`MemoryMax`, mặc định 1G, không swap) — tệp độc hại bị giết, máy chủ không ảnh hưởng. Lệnh dùng chung
`writePriceDraft` với nút tải trên web, ghi bằng tài khoản ứng dụng, chỉ tạo **bản nháp**; người đứng tên phải có `quote.cost`.
Chỉ in số đếm, không in giá. Quản trị vào trang Bảng giá xem rồi bấm Áp dụng như bình thường.

### 2.4 Tính giá

`đơn giá = làm tròn lên hàng nghìn (giá nhập × hệ số)`, tính bằng số nguyên lớn: hệ số lưu ×10⁴, không qua số thực.
**Hệ số lợi nhuận của báo giá (Owner 14/12/2026 — thay hệ số Quản trị khi tính đơn giá dòng báo giá).** Báo giá có bảng giá có một ô
"Hệ số lợi nhuận" cho cả báo giá, nhân viên tự nhập, mặc định **1,02**, **không dưới 1**; nhập đúng 1 thì đơn giá = giá nhập (để xuất ra
xem tổng giá mua vào). Ô nhận dấu phẩy hoặc chấm, tối đa 2 chữ số nguyên và 4 chữ số thập phân. Trình duyệt tính lại đơn giá ngay khi
gõ; khi lưu máy chủ tính lại `đơn giá = làm tròn lên hàng nghìn (giá nhập × hệ số lợi nhuận)` (hệ số đúng 1 thì giữ nguyên giá nhập).
Hệ số lưu trên từng dòng model bảng giá ở cột `quote_line.price_factor numeric(6,4)` (migration `20261214000000_quote_line_price_factor`,
CHECK: chỉ dòng hàng có `price_key`, ≥ 1); không gửi thì máy chủ dùng 1.02. Mở lại báo giá: ô lấy hệ số của dòng model bảng giá đầu tiên.
Lỗi: `INVALID_PRICE_FACTOR` (sai mẫu), `PRICE_FACTOR_TOO_LOW` (dưới 1), `PRICE_FACTOR_NOT_ALLOWED` (dòng gõ tay gửi hệ số).
Hệ số lợi nhuận đi cùng giá vốn (chỉ dạng dòng CÓ giá vốn trả `priceFactor`), không bao giờ gửi AI (QĐ-11). Đã gửi thì dòng bị khoá như mọi cột khác.
Hệ số Quản trị (trang Bảng giá, gần model nhất: riêng model → dòng cha → chung) nay chỉ còn để tham khảo trên trang Bảng giá;
không còn chặn thêm model vào báo giá (`PRICE_NO_FACTOR` không còn phát sinh khi lưu). Đơn giá vượt 999.999.999.999 đ vẫn bị từ chối.
Khi lưu nháp, ô Công suất / Xuất xứ còn trống của dòng bảng giá được máy chủ điền từ bảng giá đang dùng
(cột nhận ra theo tên, giống giao diện); ô người lập đã gõ thì giữ (Owner 14/12/2026, dòng FXAQ20BVM lưu thiếu công suất).

### 2.5 Hàng đi kèm (Owner chốt 6 câu ngày 11/12/2026)

- Khi đọc tệp, CRM đọc thêm công thức của cột "Số lượng" (bộ đọc F-2 có tuỳ chọn `formulas`, mặc định tắt; chỉ bảng giá bật).
  Hàng có công thức cộng số lượng của các model khác là **hàng đi kèm** của các model đó. Ba dạng được đọc:
  `SUM(ô…)`, `SUMIF(cột mã, "điều kiện" hoặc ô, cột số lượng)` và `IF($A$n=TRUE, …, 0)` (ô chọn).
  Công thức không đọc được thì hàng đó vẫn là model thường và bản nháp báo "BAD_FORMULA".
- Chỗ công thức lệch với chữ trong ô thì theo chữ (câu 5) và bản nháp ghi rõ: ô chọn ở hàng khác thì dùng ô chọn của chính hàng;
  ô ghi đúng mã model thì chỉ các model đó; ô ghi họ model thì bỏ các họ không ghi.
- Quy tắc lưu ở cột `price_list_version.accessories` (JSON: khoá hàng đi kèm, khoá model nguồn, có ô chọn, mặc định bật, nhóm, chỗ đã chỉnh).
  Trang "Bảng giá" hiện danh sách này trong bản nháp để Quản trị xem trước khi Áp dụng.
- Người lập báo giá (`GET /price-lists/accessories?templateId=`) chỉ nhận khoá, mã model, mô tả, giá bán, giá nhập, VAT — không có hệ số.
- Trong trang báo giá: SL hàng đi kèm = tổng SL các model nguồn đang có, tự cập nhật; SL gõ tay được giữ, xoá trống thì tự tính lại,
  gõ 0 thì bỏ dòng. Tổng nguồn về 0 thì dòng tự bỏ. Quy tắc có ô chọn theo mặc định của tệp; các lựa chọn cùng nguồn
  (BRC1E63 / BRC2E61) là một nhóm "chọn một". Xoá dòng đi kèm là tắt nó. Hàng đi kèm nằm cùng chỗ với dòng cha của nó như trong tệp.

## 3. Trang "Bảng giá" (`#/quotes/price-lists`, chỉ `quote.cost`)

- Tải tệp Excel → bản nháp: số model, số dòng cha, hàng bị bỏ qua, chênh lệch so với bản đang dùng (model mới / bị bỏ / đổi giá nhập).
- **Áp dụng** (có hộp xác nhận): bản nháp thành bản đang dùng, bản cũ được lưu trữ. Báo giá đã lưu giữ nguyên giá.
- Hệ số: ô hệ số chung, mỗi dòng cha một ô, tìm model để đặt hệ số riêng. Ô nhận cả dấu phẩy thập phân.
- Bảng model hiện giá nhập, hệ số đang dùng (và nguồn của nó), giá bán.

## 4. Ô "Thêm model" trong trang báo giá

- Hiện khi loại báo giá đang chọn có bảng giá đang dùng.
- Tìm từ 2 ký tự, tối đa 20 kết quả; mỗi kết quả có model, dòng cha gần nhất, kW, giá bán. API tìm trả giá bán và giá nhập (Owner 12/12/2026), không trả hệ số; giá hiện trong danh sách = giá nhập × hệ số lợi nhuận đang nhập (mục 2.4). Dòng chèn vào có sẵn giá vốn = giá nhập để người lập xem lãi gộp ngay khi soạn.
- Chọn model: chèn các dòng cha còn thiếu và dòng model, đúng thứ tự theo số hàng trong tệp, đặt trước các dòng gõ tay ở cuối;
  điền kW / xuất xứ vào cột riêng của loại báo giá (tìm theo tên cột); con trỏ nhảy tới ô số lượng.
  Model đã có thì không thêm lần nữa. Thứ tự của các dòng đã có lấy qua `POST /price-lists/positions`.
- Cách nhanh (Owner 11/12/2026): gõ mã model ngay trong ô Nội dung của một dòng gõ tay rồi bấm Enter. Trùng đúng mã (không phân biệt hoa
  thường, bỏ khoảng trắng) hoặc chỉ có một kết quả thì dòng đó được thay bằng model + dòng cha như trên, giữ SL nếu đã gõ;
  nhiều kết quả hoặc không có thì báo và giữ nguyên chữ đã gõ (dòng gõ tay). Hàng trống của bảng không được đánh số.
- Loại báo giá tính VAT theo từng dòng: dòng model nhận mức VAT của model; ô VAT của dòng đó bị khoá.
- Đơn giá và giá vốn của dòng model chỉ đọc. Xoá model cuối cùng của một dòng cha thì bỏ luôn dòng cha đó.
  Dòng gõ tay không giữ dòng cha của bảng giá lại (nó được đánh số như một "loại" ngang hàng, mục 6).

### 4.1 Dàn lạnh có ở hai hệ (Owner 12/12/2026, đổi 14/12/2026)

- Nhiều mã dàn lạnh có ở cả hệ "mini VRV-S" và hệ "VRV", giá khác nhau. **Owner 14/12/2026: "Đơn giá dàn lạnh em lấy theo VRV
  không cần theo dàn nóng VRV S"** — gõ mã hoặc chọn trong "Thêm model" luôn lấy bản hệ VRV (dòng cha cấp 1 không có "mini" / "VRV-S";
  không nhận ra thì bản đứng sau trong tệp), dù báo giá có dàn nóng hệ nào. Thay quy tắc "theo dàn nóng" của 12/12.
- Báo giá cũ còn dàn lạnh bản VRV-S: khi thêm hoặc bỏ dàn nóng, dòng đó tự đổi sang bản hệ VRV (giữ SL, ghi chú). Mở lại báo giá đã lưu thì không tự đổi.
- Thứ tự dòng luôn theo tệp: trong mỗi hệ, dàn nóng đứng trên dàn lạnh.

## 5. Lưu báo giá và quyền giá vốn

- Khi lưu, dòng có `priceKey` bị bỏ qua đơn giá và giá vốn trình duyệt gửi; máy chủ tra bảng giá đang dùng của loại báo giá rồi điền
  đơn giá và giá vốn (= giá nhập). Loại báo giá tính VAT theo từng dòng: model có mức VAT trong bảng giá thì máy chủ dùng mức đó
  (bỏ qua mức gửi lên); VAT cho cả báo giá thì mức của model bị bỏ qua. Lỗi: `PRICE_LIST_MISSING`, `PRICE_ITEM_NOT_FOUND`, `PRICE_FACTOR_TOO_LOW`, `AMOUNT_OUT_OF_RANGE` (mục 2.4).
- Bản nháp lưu lại sau khi áp dụng bảng giá mới sẽ nhận giá mới; bản đã gửi không đổi.
- Phiên bản có dòng từ bảng giá: **Owner chốt 12/12/2026 — Kinh doanh và Kế toán thấy giá vốn để cân đối giá bán.** Mọi người đã đọc
  được phiên bản (`quote.read` + phạm vi cơ hội, xét trước: Quản trị CRM, Kinh doanh phụ trách cơ hội, Kế toán) thấy giá vốn từng dòng
  và lãi gộp tạm tính của cả phiên bản, kể cả giá vốn dòng gõ tay trong phiên bản đó. Kỹ thuật viên không có `quote.read` nên không thấy.
  Hệ số Quản trị vẫn chỉ `quote.cost` (trang Bảng giá); hệ số lợi nhuận của báo giá (mục 2.4) theo quyền giá vốn này. Bản in / PDF gửi khách không có cột giá vốn. Phiên bản không có dòng từ bảng giá: giữ
  quy tắc QB23 (người tạo phiên bản hoặc `quote.cost`). **Lưu ý:** cấp `quote.read` cho vai trò mới thì vai trò đó cũng thấy giá nhập.

## 6. Số thứ tự và bản in

- Đánh số chỉ bật khi báo giá có dòng tiêu đề của bảng giá; báo giá cũ giữ cách đánh số hiện nay.
- `-` hệ thống (đếm lại nhóm), `I.` `II.` nhóm (đếm lại loại), `1` `2` loại. Dòng model không số. Dòng gõ tay đếm tiếp số loại.
- Bố cục in `siscom-pl1` là bản chép của `siscom-v1` (tệp đó đã chốt mã băm, không sửa) và chỉ khác ở ô TT của dòng tiêu đề.
  Máy chủ chọn `siscom-pl1` khi tạo phiên bản cho loại báo giá có bảng giá.

## 7. Kiểm thử

- Máy chủ: đọc tệp (`price-list.parse.spec`), tính giá (`price-list.price.spec`), tham số đường dẫn qua ValidationPipe
  (`price-list.controller.spec`), khoá tư vấn (`price-list.lock.spec`), lưu dòng từ bảng giá và quyền giá vốn (`quotes.price-lines.spec`).
- Giao diện: chèn / xoá / đánh số (`tests/priceListModel.test.mjs`), thanh trang con, bố cục in `siscom-pl1`.
- Đã chạy thử trên CSDL thử với tệp giá giả và tệp thật (chỉ kiểm số đếm và dòng cha, không in giá).

## 8. Bảng giá theo kích thước — Cửa gió nhựa (Owner chốt 18/12/2026)

Đặc tả: `siscom-tien-do/DAC-TA_CUA-GIO-NHUA_2026-12-18.md` (Q1=B, Q2=A, Q3=B, Q4=A, Q5=A, Q6=A, Q7=1,3).

- **Đọc tệp** (`price-list.parse-sized.ts`): dùng khi bộ đọc VRV không nhận ra tiêu đề. Nhận các cột: STT, Mã sản phẩm, Tên sản phẩm,
  Kích thước mặt / KT phủ bì, Kích thước cổ, Giá mua vào / Giá áp dụng, Giá tối thiểu / Giá bán lẻ, Giá lưới. Ô gộp được bỏ bản sao.
  Mỗi dòng có giá lưới sinh thêm một mã `LUOI <mã cửa>` (mô tả "Lưới lọc bụi", hệ số riêng mặc định 1,2). Sheet phi tiêu chuẩn sinh thêm
  bản Eco/Plus (×1,2) và Luxury (×1,3) theo giá Standard. Hàng có mã mà không có giá mua ghi lý do `NO_COST` (bỏ qua).
- **CSDL** (migration `20261218000000_price_item_sizes`, chỉ thêm cột): `price_item.face_size / neck_size / min_sell_vnd / markup`,
  `quote_line.min_price_vnd / price_markup`. Rollback viết sẵn `docs/PRICE_ITEM_SIZES_ROLLBACK.sql.txt` (chỉ DB thử / khôi phục).
- **Tính giá** (`price-list.sized.ts`): KT mặt có trong bảng → lấy đúng mã đó. Không có → lấy cửa dài 1000 cùng loại, cùng chiều cao:
  giá mua = giá cửa 1000 × (dài / 1000), nhân thêm 1,07 khi dài ≥ 3800 mm; KT cổ = dài + (cổ − mặt của cửa 1000). Khác chiều cao
  → lỗi `PRICE_SIZE_MISMATCH`; không có cửa 1000 → `PRICE_SIZE_NO_BASE`. Giá tối thiểu cũng tính theo chiều dài như trên.
  Chiều cao không có trong bảng (Owner 18/12/2026 C1=A): lấy chiều cao nhỏ hơn gần nhất cùng họ (1000x130 → giá 1000x125, 200 → 150);
  KT cổ giữ độ chênh cổ − mặt của mã gốc (1004x129 → 1004x134); thấp hơn mọi chiều cao → `PRICE_SIZE_MISMATCH`.
  **Owner 18/12/2026: đơn giá cửa = "Giá tối thiểu bán ra cho khách hàng trực tiếp" × hệ số lợi nhuận, làm tròn lên nghìn** (`sizedSellPrice`);
  lưới = ROUNDUP(giá mua × hệ số lưới, −3), KHÔNG nhân hệ số lợi nhuận; ô "Hệ số lưới" cho cả báo giá, mặc định 1,2 (Owner 18/12/2026, thay 1,3), gửi lên trong
  `priceFactor` của dòng lưới, máy chủ lưu hệ số đã dùng vào `price_markup` (Owner 18/12/2026 C3/C4). Hệ số lợi nhuận mặc định 1 cho bảng giá này (báo giá mới);
  người lập nâng hệ số thì đơn giá tăng theo; đơn giá dưới giá tối thiểu chỉ cảnh báo đỏ, vẫn lưu.
- **Trang báo giá**: cửa chèn kèm dòng cha cấp 1–2 (dòng sản phẩm, loại cửa; bỏ dòng cha trùng tên hàng), nằm trong nhóm của nó. Ô tìm hiểu "mã/tên + KT mặt" (cửa dài ngoài bảng hiện "tính từ 1000×H"); ô "Kèm lưới lọc bụi" thêm lưới cùng KT,
  SL = nửa SL cửa, lẻ thì giảm 1, ít nhất 1 (Owner 18/12/2026), ngay sau cửa (SL cửa đổi thì lưới theo nếu người lập chưa sửa tay SL lưới; xoá cửa thì lưới bỏ theo; liên kết này chỉ trong lúc soạn, mở lại báo giá thì lưới thành dòng độc lập); sửa KT mặt trong bảng thì CRM tra lại giá và KT cổ.
  Cửa mới chèn ngay sau dòng cùng loại gần nhất trong nhóm. Gõ mã trong ô Nội dung rồi Enter: đủ mã → dòng model kèm dòng cha; chỉ
  họ mã (ví dụ `AMS-NB`) → dòng cha + dòng chờ KT mặt của họ đó (họ đúng bằng chữ gõ, không có thì họ đứng trước trong bảng giá, báo các
  họ khác); nhập KT mặt thì CRM tra giá, KT cổ (và lưới nếu đang bật "Kèm lưới"). Tên nhóm do bộ đọc đặt không lộ công thức giá; tiêu đề bảng bỏ "BẢNG GIÁ" và năm. Không in mã AMIV.
- **Kiểm thử**: `price-list.parse-sized.spec`, `price-list.sized.spec`, `quotes.price-lines.spec` (cửa gió), `tests/priceListSized.test.mjs`.
  Đã chạy thử với tệp thật trên CSDL thử: 134 dòng cha, 1.354 mã (667 lưới), bỏ qua 49 hàng không có giá (đèn LED).
