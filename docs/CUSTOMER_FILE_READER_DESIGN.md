# Thiết kế: Đọc tệp của khách hàng để đề xuất dòng báo giá

Tài liệu gồm **Phần A** (đặc tả gốc) và **Phần B** (Bổ sung số 1). Chỗ nào Phần B nói khác Phần A thì theo Phần B. Báo cáo kiểm toán thư viện: `backend/docs/DEPS_AUDIT_FILE_READERS_20261207.md`.

# Phần A — Đặc tả gốc

- **Trạng thái:** Owner duyệt 07/12/2026 theo các đáp án khuyến nghị (mục 11). Tài liệu thiết kế; chưa có mã, chưa thêm thư viện nào.
- **Ngày soạn:** 07/12/2026.
- **Bổ sung số 1** (Owner duyệt 07/12/2026): Phần B của tài liệu này — AI điền cột riêng theo loại báo giá, lưu "đề xuất và kết quả" để học, gợi ý thông tin đầu báo giá. Chỗ nào bản bổ sung nói khác bản này thì theo bản bổ sung.
- **Liên quan:** `docs/SISCOM_AI_ARCHITECTURE_R0.md` (mục 8.2, 8.3, 13.3, 13.4, 15, QĐ-05, QĐ-09, QĐ-11, QĐ-16), `docs/SISCOM_AI_R1_DB_PLAN.md`, `docs/QUOTES_DESIGN.md`.

## 1. Mục đích

Khách hàng thường gửi yêu cầu báo giá bằng tệp Excel, Word hoặc PDF. Hiện nhân viên phải mở tệp, đọc, rồi gõ lại từng dòng vào báo giá. Tính năng này để nhân viên tải tệp lên, hệ thống đọc và **đề xuất** các dòng hàng (tên hàng, đơn vị, số lượng, ghi chú); nhân viên kiểm lại rồi mới đưa vào báo giá nháp.

Lý do tự làm thay vì cài MinerU: khách gửi chủ yếu tệp gõ sẵn, loại này đọc trực tiếp được, không cần mô hình nhận dạng nặng. Ý duy nhất mượn từ MinerU là **mỗi khối nội dung đọc ra đều mang vị trí gốc** (trang tính + ô, trang PDF, số thứ tự đoạn) để dẫn nguồn. Không dùng dòng mã nào của MinerU.

## 2. Mục tiêu, ngoài phạm vi, điều tuyệt đối tránh

**Mục tiêu**
1. Đọc được `.xlsx`, `.docx` và PDF có chữ sẵn, kể cả tệp trình bày tự do (tiêu đề nhiều dòng, ô gộp, nhiều trang tính, bảng nằm giữa văn bản).
2. Mỗi dòng đề xuất chỉ ngược được về đúng chỗ trong tệp gốc để nhân viên đối chiếu.
3. Chạy được trên máy chủ hiện tại, không cần GPU, không cài dịch vụ riêng.
4. Bộ đọc tệp dùng lại được cho bước trích nội dung của Knowledge Agent (R2-4).

**Ngoài phạm vi bản đầu**
- Ảnh chụp và PDF dạng ảnh quét. Hệ thống báo rõ "tệp không có chữ, chưa đọc được", không đoán.
- Tệp đời cũ `.xls`, `.doc`: báo "hãy lưu lại dạng .xlsx / .docx rồi tải lên".
- Tự điền đơn giá (xem mục 6).
- Tự lưu, tự gửi báo giá. Đọc tệp từ Google Drive (thuộc R2).

**Điều tuyệt đối tránh**
- Số lượng hoặc tên hàng do AI "nghĩ ra" mà không có trong tệp.
- Nội dung trong tệp của khách điều khiển được AI (chèn lệnh).
- Tệp của khách sale A lọt tới sale B.
- Giá nhập, biên lợi nhuận đi vào luồng này dưới bất kỳ hình thức nào.

## 3. Luồng sử dụng

1. Ở màn hình soạn báo giá (hoặc trong cơ hội), nhân viên bấm **"Đọc tệp của khách"** và chọn một tệp.
2. Máy chủ kiểm tệp (loại, kích thước, an toàn) rồi đọc thành **bản trích**: danh sách khối (bảng, đoạn văn, tiêu đề), mỗi khối có vị trí gốc.
3. Bản trích được đưa cho Sales Agent trong **một lời gọi không có công cụ**; AI trả về danh sách dòng đề xuất theo khuôn cố định.
4. Mã backend kiểm lại từng dòng (mục 7), dòng nào không đối chiếu được với tệp thì gắn nhãn **"cần kiểm"** hoặc bị loại.
5. Màn hình kiểm: bên trái là nội dung tệp, bên phải là các dòng đề xuất. Bấm vào một dòng thì chỗ tương ứng trong tệp được tô sáng. Nhân viên sửa, bỏ, chọn dòng.
6. Bấm **"Đưa vào báo giá"**: các dòng đã chọn được đổ vào bảng dòng hàng đang soạn, **chưa lưu**. Nhân viên điền giá và tự bấm Lưu như bình thường, bằng quyền của chính mình.

Nếu AI không sẵn sàng (hết hạn mức, nhà cung cấp lỗi), bước 2 vẫn chạy: nhân viên vẫn xem được bảng đã đọc và tự chép dòng vào báo giá.

## 4. Các phần cần làm

| Phần | Việc | Có AI? |
|---|---|---|
| A. Bộ đọc tệp | Nhận nội dung tệp, trả ra bản trích. Thuần mã, không gọi mạng, không đụng cơ sở dữ liệu. Dùng chung với R2-4. | Không |
| B. Nhận tệp | Đường tải lên, kiểm an toàn, giới hạn, kiểm quyền theo cơ hội / báo giá. | Không |
| C. Đề xuất | Lời gọi Sales Agent không công cụ, khuôn đầu ra cố định, bộ kiểm lại của backend. | Có |
| D. Giao diện | Nút tải tệp, màn hình kiểm hai cột, đổ vào bảng dòng hàng. | — |

### 4.1. Bản trích (đầu ra của phần A)

- Thông tin tệp: loại, mã băm, số trang tính / số trang, danh sách cảnh báo.
- Danh sách khối theo đúng thứ tự trong tệp. Mỗi khối có: mã khối, loại (bảng / đoạn văn / tiêu đề), vị trí gốc, nội dung.
- Vị trí gốc: Excel = tên trang tính + vùng ô; Word = số thứ tự đoạn hoặc bảng; PDF = số trang + số thứ tự khối trên trang.
- Với ô Excel giữ cả **giá trị gốc** (số, ngày) lẫn **chữ hiển thị**, để không phải đoán dấu chấm, dấu phẩy.

Cách đọc từng loại:
- **Excel:** mọi trang tính có dữ liệu; ô gộp được trải ra; công thức lấy giá trị đã tính sẵn trong tệp (không tự tính lại); trang tính ẩn, hàng ẩn vẫn đọc nhưng gắn cảnh báo.
- **Word:** đoạn văn, tiêu đề và bảng theo đúng thứ tự xuất hiện.
- **PDF:** chữ theo từng trang; bảng được dựng lại theo cột ở mức "cố gắng tốt nhất". Trang nào gần như không có chữ thì ghi "trang ảnh quét, chưa đọc được".

### 4.2. Khuôn dòng đề xuất (đầu ra của phần C)

Mỗi dòng: loại (dòng hàng / tiêu đề nhóm), mô tả, đơn vị, số lượng, ghi chú, **mã khối nguồn**, và cờ "cần kiểm" kèm lý do thuộc danh sách cố định (số lượng không rõ, đơn vị không rõ, nghi trùng dòng, không tìm thấy nguồn). Khuôn này khớp các trường `description`, `unit`, `quantity`, `note`, `kind` của dòng báo giá hiện có; **không có trường giá**.

## 5. Giới hạn và an toàn

Tệp của khách là **dữ liệu không tin cậy**, cả về nội dung lẫn cấu trúc.

- Nhận diện loại tệp bằng nội dung, không tin đuôi tệp. Tên tệp chỉ để hiển thị.
- Giới hạn đề xuất (em tự chọn, Owner có thể đổi): 10 MB mỗi tệp; tối đa 20 trang tính, 5.000 hàng mỗi trang tính, 60 trang PDF; thời gian đọc tối đa 20 giây; một người một tệp tại một thời điểm.
- `.xlsx` và `.docx` là tệp nén: giới hạn dung lượng sau giải nén và số tệp con, chống "bom nén".
- Không bao giờ chạy macro, không mở liên kết ngoài, không tải ảnh hay dữ liệu từ địa chỉ nằm trong tệp. Tệp có mật khẩu: từ chối.
- Việc đọc chạy tách khỏi luồng xử lý chính, quá giờ thì huỷ, để một tệp xấu không làm treo CRM.
- Lỗi trả về người dùng là thông báo cố định theo mã; không lặp lại nội dung tệp trong thông báo lỗi hay nhật ký.

## 6. Về giá

CRM hiện chưa có danh mục sản phẩm hay bảng giá bán; phần này đến ở R2-5. Vì vậy ở bản đầu **AI không điền đơn giá**: cột giá để trống cho nhân viên nhập. Nếu tệp của khách có sẵn cột giá (giá khách mong muốn, giá của bên khác), hệ thống chỉ đưa vào **ghi chú** của dòng, không bao giờ coi đó là giá bán của SISCOM.

Khi R2 có bảng giá bán đã xác minh, bổ sung bước gợi ý giá kèm trạng thái xác minh và ngày hiệu lực — là đặc tả riêng.

## 7. Chống bịa và chống chèn lệnh

1. Lời gọi AI **không có công cụ nào**; dù tệp chứa câu lệnh, AI không có gì để thực thi (đúng nguyên tắc 13.3 của R0).
2. Nội dung tệp được đóng gói là "tài liệu tham khảo", tách khỏi chỉ dẫn hệ thống.
3. Đầu ra phải đúng khuôn 4.2; sai khuôn thì bỏ cả lượt, báo lỗi, không sửa hộ.
4. **Backend đối chiếu từng dòng:** mã khối nguồn phải tồn tại; số lượng phải xuất hiện trong khối nguồn (với Excel so bằng giá trị gốc của ô); mô tả phải có phần trùng với chữ trong khối nguồn. Không đạt thì gắn "cần kiểm" hoặc loại.
5. Số trong Word / PDF viết kiểu "1.000" hay "1,5" mà không xác định chắc được thì luôn gắn "cần kiểm", không đoán.
6. Không có gì được lưu vào báo giá nếu nhân viên chưa tự bấm Lưu.

## 8. Quyền và dữ liệu

- Người dùng phải có quyền dùng Agent (mã quyền của R1), quyền tạo báo giá, và nhìn thấy được cơ hội / báo giá đó theo phạm vi `OWN` / `DEPARTMENT` / `ALL` hiện có.
- Bản trích và dòng đề xuất thuộc lớp **dữ liệu khách hàng**, gắn với cơ hội nguồn; ai không còn thấy cơ hội thì không còn thấy chúng (kiểm quyền theo đối tượng nguồn, mục 5.3a của R0).
- Nội dung tệp **rời máy chủ tới nhà cung cấp AI** ở phần C. Cần Owner đồng ý (mục 11, câu 5). Giá nhập và biên lợi nhuận không tham gia luồng này.
- Mỗi lượt đọc và đề xuất ghi nhật ký: ai, tệp nào (tên + mã băm), cơ hội nào, bao nhiêu dòng đề xuất, bao nhiêu dòng được dùng. Không ghi nội dung tệp vào nhật ký.

## 9. Các cách làm đã cân nhắc

| Cách | Mô tả | Kết luận |
|---|---|---|
| 1. Đọc tệp + AI đề xuất | Như đặc tả này | **Owner chọn 07/12/2026** |
| 2. Chỉ Excel, ghép cột bằng tay | Không AI, nhân viên chỉ cột | Không đọc được Word, PDF, Excel trình bày tự do. Phần xem bảng đã đọc ở mục 3 giữ lại được lợi ích của cách này. |
| 3. Gửi nguyên tệp cho AI | Không đọc ở backend | Tốn tiền theo dung lượng, dễ sai số với Excel lớn, phụ thuộc một nhà cung cấp, không dẫn nguồn được theo ô. |
| Cài MinerU | Chạy dịch vụ Python riêng | Nặng, cần GPU cho độ chính xác cao; thừa so với loại tệp khách hay gửi. |

## 10. Chia PR và thứ tự (đề xuất)

| PR | Nội dung | Phụ thuộc |
|---|---|---|
| F-1 | Đưa đặc tả này vào repo + báo cáo kiểm toán thư viện đọc tệp | Owner duyệt đặc tả |
| F-2 | Phần A: bộ đọc tệp + bài kiểm với tệp mẫu tự tạo | F-1, Owner duyệt thư viện |
| F-3 | Phần B: nhận tệp, giới hạn, quyền; trả bản trích cho giao diện | F-2 |
| F-4 | Phần C: đề xuất bằng Sales Agent + bộ đối chiếu | F-3, R1-4, R1-5 |
| F-5 | Phần D: giao diện | F-3 (xem bảng), F-4 (đề xuất); chuỗi PR báo giá #275 → #277 → #278 đã merge |

Mỗi PR đi đúng quy trình: Draft → ChatGPT review tối đa 3 vòng → Owner duyệt merge. Nếu cần bảng mới thì migration là PR `db/` riêng, chạy trên cơ sở dữ liệu thật là bước duyệt riêng.

Tệp mẫu trong bài kiểm đều **tự tạo, dữ liệu giả**; không đưa tệp thật của khách vào repo công khai.

## 11. Quyết định của Owner (07/12/2026 — "Duyệt theo khuyến nghị")

| # | Việc | Owner chốt |
|---|---|---|
| 1 | Thư viện đọc tệp | Dùng thư viện có sẵn cho cả ba loại (Excel, Word, PDF), **sau khi Owner xem báo cáo kiểm toán**. Việc thêm từng thư viện vẫn là một bước duyệt riêng. |
| 2 | Lưu tệp gốc | Không lưu tệp gốc; chỉ giữ nội dung đã đọc và mã băm. |
| 3 | Dòng đề xuất đi đâu | Đổ vào bảng dòng hàng đang soạn; nhân viên tự bấm Lưu. Không qua Trung tâm duyệt. |
| 4 | Thời điểm bắt đầu | Làm bộ đọc tệp (F-1, F-2) song song với R1, **sau khi PR 280 qua review**. |
| 5 | Gửi nội dung tệp cho nhà cung cấp AI | Đồng ý. Trước khi bật phải đọc điều khoản dữ liệu của nhà cung cấp được chọn. |
| 6 | Giá | Bản đầu AI không điền giá; nhân viên tự nhập. |

## 12. Tiêu chí xong

- Bộ tệp mẫu (Excel gọn, Excel ô gộp nhiều trang tính, Word có bảng, PDF gõ sẵn, PDF quét, tệp hỏng, bom nén, tệp chứa câu chèn lệnh) cho kết quả đúng như mong đợi, có bài kiểm tự động.
- Không dòng đề xuất nào thiếu nguồn; dòng không đối chiếu được luôn có nhãn "cần kiểm".
- Người không có quyền với cơ hội không tải được tệp và không xem được bản trích.
- Tệp xấu không làm chậm hay treo CRM.
- Không có gì vào báo giá khi nhân viên chưa bấm Lưu.

## 13. Điều em tự chọn (Owner đổi được)

- Các con số giới hạn ở mục 5.
- Từ chối `.xls` / `.doc` đời cũ thay vì hỗ trợ.
- Giá trong tệp của khách chỉ vào ghi chú.
- Khi AI không sẵn sàng vẫn cho xem bảng đã đọc.

---

# Phần B — Bổ sung số 1

- **Trạng thái:** Owner duyệt 07/12/2026 — "Duyệt cả ba" (BS-1, BS-2 và BS-3). Là một phần của đặc tả.
- **Ngày soạn:** 07/12/2026.
- **Đặc tả gốc (đã duyệt, giữ nguyên):** Phần A. Bản này chỉ **thêm**, không sửa sáu quyết định ngày 07/12/2026.
- **Lý do:** Owner yêu cầu ngày 07/12/2026: ngoài ống gió vải, AI phải hỗ trợ báo giá nhiều hạng mục khác nhau, và phải thông minh lên theo thời gian.

## BS-1. AI điền cả các cột riêng theo loại báo giá

**Hiện trạng.** Mỗi loại báo giá trong CRM tự khai báo tối đa 10 cột riêng (tên cột và đơn vị), ví dụ loại "Ống gió vải" có Đường kính (mm) và Chiều dài (m). Giá trị cột riêng của mỗi dòng là chữ, tối đa 200 ký tự. Đặc tả gốc mới cho AI điền bốn cột chung: nội dung, đơn vị, số lượng, ghi chú.

**Bổ sung.**

1. Nhân viên **chọn loại báo giá trước** rồi mới đọc tệp. AI nhận danh sách cột riêng của đúng loại đó (tên cột, đơn vị) và đề xuất giá trị cho từng cột của từng dòng.
2. Không viết riêng cho hạng mục nào. Thêm một hạng mục mới = thêm một loại báo giá trên màn hình quản lý loại báo giá; AI tự theo danh sách cột mới, không phải sửa mã.
3. Mỗi giá trị cột riêng cũng phải **đối chiếu được với tệp gốc** như số lượng: backend kiểm giá trị đó có trong khối nguồn; không có thì để trống hoặc gắn "cần kiểm".
4. **Không tự đổi đơn vị.** Nếu tệp ghi đơn vị khác với đơn vị của cột (ví dụ tệp ghi cm, cột là mm), AI giữ nguyên giá trị trong tệp và gắn "cần kiểm: khác đơn vị". Nhân viên tự quyết.
5. Cột không tìm thấy thông tin trong tệp thì để trống, không suy đoán.
6. Dòng trong tệp **không hợp với loại báo giá đang chọn** (ví dụ tệp lẫn cả ống gió và thiết bị) vẫn được đề xuất nhưng gắn "cần kiểm: không khớp loại báo giá", để nhân viên bỏ ra hoặc lập báo giá khác. AI không tự đổi loại, không tự tách báo giá.
7. Dòng tiêu đề nhóm không có cột riêng (đúng ràng buộc hiện có).
8. Các ô do CRM tự tính (ví dụ phần tự tính giá ống gió vải) vẫn do công thức của CRM tính; AI không tính thay.
9. Đổi loại báo giá sau khi đã đọc tệp thì phải đề xuất lại, vì danh sách cột đã khác.

**Khuôn dòng đề xuất** (mục 4.2 của đặc tả gốc) thêm một phần: giá trị các cột riêng, khoá theo đúng mã cột của loại báo giá, mỗi giá trị kèm khối nguồn riêng. Lý do "cần kiểm" thêm hai mã: khác đơn vị, không khớp loại báo giá.

**Vẫn giữ nguyên:** AI không điền đơn giá; giá vốn không bao giờ đi qua AI.

## BS-2. Lưu lại "đề xuất và kết quả" làm nguyên liệu cho việc học

**Nguyên tắc** (theo mục 12 của kiến trúc AI đã duyệt): "học" là tích luỹ tri thức có kiểm soát vào bộ não chung, không phải huấn luyện lại mô hình. Tính năng đọc tệp chỉ **ghi lại nguyên liệu**; việc rút thành tri thức và xác nhận thuộc bước R3-4.

**Ghi lại gì, cho mỗi lượt đọc tệp:**

| Thời điểm | Nội dung ghi |
|---|---|
| Khi AI đề xuất | Loại báo giá, các dòng đề xuất (kèm khối nguồn và nhãn "cần kiểm"), phiên bản Agent đã dùng |
| Khi nhân viên bấm "Đưa vào báo giá" | Dòng nào được chọn, dòng nào bị bỏ |
| Khi nhân viên bấm "Lưu báo giá" | Với từng dòng đã đưa vào: giữ nguyên, hay sửa ô nào thành gì; và các dòng nhân viên tự thêm tay |

**Dùng để làm gì:**
- Chỉ số theo từng loại báo giá: tỉ lệ dòng được giữ nguyên, tỉ lệ bị sửa, tỉ lệ bị bỏ, tỉ lệ phải thêm tay. Đây là thước đo "có thông minh lên thật không".
- Ở R3-4: từ các lần sửa lặp lại, hệ thống lập **đề xuất tri thức ở trạng thái nháp** (ví dụ một cách viết tắt của khách tương ứng với mặt hàng nào). Chỉ khi người có quyền xác nhận, tri thức mới được dùng chung.

**Giới hạn:**
- Không ghi đơn giá, thành tiền, giá vốn vào phần này.
- Dữ liệu thuộc lớp dữ liệu khách hàng, gắn với cơ hội nguồn; ai không còn thấy cơ hội thì không thấy dữ liệu này.
- Sửa của một nhân viên **không** tự động thành quy tắc cho cả công ty.
- AI không tự ghi vào tri thức đã xác minh; nó chỉ tạo được bản nháp.
- Giữ lâu dài theo QĐ-17.

**Hệ quả kỹ thuật:** cần chỗ lưu mới trong cơ sở dữ liệu, tức là một PR migration riêng (tiền tố `db/`, có kế hoạch và rollback); chạy trên cơ sở dữ liệu thật là bước duyệt riêng. Thiết kế bảng sẽ trình trong kế hoạch của PR đó.

## BS-3. Gợi ý thông tin đầu báo giá (Owner chọn làm, 07/12/2026)

Tệp của khách thường có tên công ty, dự án, địa chỉ, người liên hệ. Ở bản đầu:

- AI gợi ý các ô Khách hàng, Công ty, Dự án, Địa chỉ, Điện thoại, Email từ tệp, mỗi gợi ý kèm khối nguồn.
- Hiện thành **gợi ý cạnh ô**, nhân viên bấm mới áp dụng; không ghi đè ô đã có nội dung.
- AI không tự tạo khách hàng mới, không tự gắn với khách có sẵn; việc đó vẫn theo luồng hiện có của trang "Tạo báo giá".

## Ảnh hưởng tới chia PR

| PR | Thay đổi so với đặc tả gốc |
|---|---|
| F-1 | Đưa cả bản bổ sung này vào tài liệu trong repo |
| F-2, F-3 | Không đổi |
| F-4 | Thêm: nhận danh sách cột riêng, đối chiếu giá trị cột riêng, hai mã "cần kiểm" mới |
| PR `db/` mới | Chỗ lưu "đề xuất và kết quả" (BS-2); đứng trước F-4 |
| F-5 | Thêm: điền cột riêng vào bảng dòng hàng; ghi lại kết quả khi "Đưa vào báo giá" và khi "Lưu"; gợi ý ở các ô đầu báo giá (BS-3) |

**Bài kiểm bổ sung:** hai loại báo giá khác bộ cột cho cùng một tệp ra kết quả theo đúng cột của từng loại; giá trị cột riêng không có trong tệp thì bị loại hoặc gắn "cần kiểm"; khác đơn vị không bị tự đổi; phần ghi lại không chứa giá; người không còn quyền với cơ hội không đọc được dữ liệu đã ghi.

## Quyết định của Owner (07/12/2026)

"Duyệt cả ba": BS-1, BS-2 và BS-3 đều làm ở bản đầu. Sáu quyết định của đặc tả gốc giữ nguyên.
