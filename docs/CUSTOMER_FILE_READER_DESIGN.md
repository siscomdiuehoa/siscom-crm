# Thiết kế: Đọc tệp của khách hàng để đề xuất dòng báo giá

Tài liệu gồm **Phần A** (đặc tả gốc) và **Phần B** (Bổ sung số 1). Chỗ nào Phần B nói khác Phần A thì theo Phần B. **Phần C** (thêm ngày 08/12/2026 theo review vòng 1, chưa được Owner duyệt) là phần hoàn thiện kỹ thuật; nó không sửa Phần A và Phần B. Báo cáo kiểm toán thư viện: `backend/docs/DEPS_AUDIT_FILE_READERS_20261207.md`.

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

---

# Phần C — Hoàn thiện kỹ thuật F-1 theo review vòng 1

- **Trạng thái:** soạn ngày 08/12/2026 để trả lời kết luận review vòng 1 của PR 281 (FAIL: 2 điểm P1, 3 điểm P2); sửa tiếp ngày 08/12/2026 theo review vòng 2 (FAIL: hai điểm P1 chưa đóng) ở C.1.2, C.1.3, C.1.4, C.1.6, C.1.7, C.2.4, C.2.4a, C.5 (K7) và C.8. **Chưa được Owner duyệt, trừ ba điểm ghi ở C.8.** Là thiết kế kỹ thuật; chưa có mã sản phẩm, chưa thêm thư viện nào.
- **Phạm vi:** chỉ **thêm**. Không sửa chữ nào của Phần A và Phần B; sáu quyết định của đặc tả gốc và quyết định "Duyệt cả ba" giữ nguyên. Phần C nói rõ **cách làm** những điều Phần A đã yêu cầu ở mức nguyên tắc.
- **Bằng chứng đo:** `backend/docs/evidence/file-readers-20261207/` (kịch bản, lệnh chạy lại, môi trường, nhật ký `results.txt`). Mọi con số đo trong phần này lấy từ nhật ký đó, đo trên Windows, Node 24.15.0.
- **Các con số giới hạn mới** trong phần này do em tự chọn, Owner đổi được; chúng được ghi ở mục C.7.

| Điểm review | Mục trả lời |
|---|---|
| PR281-R1-SEC-01 (P1) | C.1 |
| PR281-R1-SEC-02 (P1) | C.2 |
| PR281-R1-TEST-01 (P2) | C.3 |
| PR281-R1-ARCH-01 (P2) | C.4 |
| PR281-R1-OPS-01 (P2) | C.5 |

## C.1. Cổng kiểm trước khi gửi nhà cung cấp AI (PR281-R1-SEC-01)

**Lỗ hổng của bản vòng 1.** Phần A mục 8 viết "giá nhập và biên lợi nhuận không tham gia luồng này", và báo cáo kiểm toán mục 2.7 viết các dữ liệu đó "không có đường vào". Điều đó chỉ đúng với dữ liệu lấy từ CRM. Nó **không đúng với chính nội dung tệp**: nhân viên có thể tải nhầm báo giá của nhà cung cấp (trong đó đơn giá chính là giá nhập của SISCOM), một bảng tính nội bộ có cột giá vốn, hoặc tệp của khách có trang tính ẩn chứa số liệu tài chính. Bản vòng 1 không có bước nào chặn các nội dung này trước lời gọi AI.

**Nguyên tắc.** Theo kiến trúc R0, tài liệu chưa phân loại mặc định là Restricted. Áp vào đây: **bản trích vừa đọc xong là "chưa phân loại" và chưa được phép gửi**. Một khối chỉ được gửi sau khi cổng kiểm xác định được nó là dữ liệu khách hàng thông thường. Không xác định được thì **không gửi**. Cổng kiểm là mã backend, chạy sau bộ đọc tệp và trước lời gọi AI; AI không tham gia việc phân loại.

### C.1.1. Ba kết quả của mỗi khối

| Nhãn | Nghĩa | Gửi AI? |
|---|---|---|
| `GUI_DUOC` | Đã xác định là dữ liệu khách hàng thông thường theo luật C.1.2 | Có |
| `NGHI_RESTRICTED` | Trúng dấu hiệu giá vốn, biên lợi nhuận, tài chính, tài liệu nội bộ | Không |
| `KHONG_XAC_DINH` | Không đủ căn cứ để xếp vào một trong hai nhãn trên | Không |

Với bảng, nhãn được xét tới **từng cột**: một bảng có thể được gửi sau khi đã bỏ các cột không được phép.

### C.1.2. Luật xét, theo thứ tự

1. **Cả tệp.** Tệp có dấu hiệu tài liệu nội bộ (các cụm như "nội bộ", "lưu hành nội bộ", "không phổ biến", "confidential", "internal use") ở tiêu đề, đầu trang, tên trang tính: **giữ lại cả tệp**, không gọi AI.
2. **Trang tính.** Trang tính ẩn, hoặc tên trang tính trúng danh sách từ khoá ở điểm 6: cả trang tính không gửi. (Phần A mục 4.1 yêu cầu vẫn **đọc** trang tính ẩn và gắn cảnh báo; điều đó giữ nguyên, nhân viên vẫn xem được trên màn hình kiểm. Phần C chỉ thêm: không **gửi** chúng cho AI.) Hàng ẩn xử lý tương tự.
3. **Cột của bảng có dòng tiêu đề nhận ra được.**
   - Tiêu đề thuộc từ vựng được phép (số thứ tự, tên hàng / mô tả, quy cách, model, hãng, xuất xứ, đơn vị, số lượng, kích thước, ghi chú, và tên các cột riêng của loại báo giá đang chọn mà không bị gắn cờ "không gửi AI"): `GUI_DUOC`.
   - Tiêu đề trúng danh sách từ khoá ở điểm 6: cả cột `NGHI_RESTRICTED`, kể cả ô tiêu đề.
   - **Cột tiền** (tiêu đề là đơn giá, thành tiền, giá, tổng, VAT…; hoặc ô có định dạng tiền tệ; hoặc ô chữ có số kèm đơn vị tiền): **không gửi AI trong mọi trường hợp**. Hệ thống không phân biệt được "giá khách mong muốn" với "giá nhà cung cấp chào cho SISCOM", nên coi là `KHONG_XAC_DINH`. Xem C.1.3 về cách vẫn giữ đúng mục 6 của Phần A.
   - Tiêu đề không nhận ra: cột là `KHONG_XAC_DINH`, **dù là số hay chữ**, và không gửi. (Sửa ở vòng 3: bản vòng 2 cho cột chữ đi qua nếu không trúng từ khoá; cách đó coi kết quả quét âm tính là bằng chứng an toàn, là sai.)
4. **Bảng không có dòng tiêu đề nhận ra được.** Mọi cột là `KHONG_XAC_DINH` và không gửi. AI không được gọi cho bảng này cho tới khi nhân viên xác nhận vai trò của cột theo C.1.4.
5. **Đoạn văn và tiêu đề nằm ngoài bảng** là dữ liệu tự do: mặc định `KHONG_XAC_DINH` và không gửi; chỉ được gửi khi nhân viên chọn khối đó theo C.1.4. Bảng trong PDF chỉ dựng lại cột ở mức "cố gắng tốt nhất" nên được xét theo cả khối như đoạn văn.
5a. **Lớp quét chỉ dùng để loại, không bao giờ dùng để cho qua.** Mọi ô chữ và khối đã đủ điều kiện gửi theo điểm 3 hoặc theo C.1.4 vẫn bị quét: trúng mẫu số tiền (số kèm `đ`, `VND`, `VNĐ`, `USD`, `triệu`, `tỷ`, hoặc ký hiệu tiền tệ) hoặc trúng từ khoá điểm 6 thì bị loại. Không trúng **không** làm một khối chưa xác định thành gửi được.
6. **Danh sách từ khoá** (so sau khi bỏ dấu tiếng Việt, đổi về chữ thường, gộp khoảng trắng; có cả dạng tiếng Anh): giá vốn, giá nhập, giá mua, giá gốc, giá đại lý, cost, biên lợi nhuận, lợi nhuận, lãi gộp, margin, markup, chiết khấu nội bộ, hoa hồng, công nợ, doanh thu, lãi lỗ, bảng lương, số tài khoản. Danh sách này là **một nguồn dùng chung** với bộ quét của dữ liệu học (điểm FILE-BS1-SEC-01 của bản hoàn thiện kỹ thuật số 2), không viết hai nơi.
7. **Cổng kiểm lỗi hoặc quá giờ:** coi như từ chối. Không có nhánh "lỗi thì cứ gửi".

### C.1.3. Những gì thực sự rời máy chủ

- Chỉ các khối / cột mang nhãn `GUI_DUOC`, mỗi khối gồm đúng: mã khối, loại khối, chữ của các ô được phép. Đây là danh sách trường được phép cố định; mã gửi không nhận nguyên đối tượng bản trích.
- **Không gửi:** tên tệp, thuộc tính tệp (tác giả, tiêu đề, công ty), chú thích ô, tên trang tính bị loại, nội dung khối bị loại. Khối bị loại được thay bằng một dấu giữ chỗ không mang nội dung, để mã khối của các khối còn lại không đổi.
- **Giá nằm sẵn trong tệp** (Owner quyết 08/12/2026, sau review vòng 2): cột tiền không bao giờ có trong lời gọi AI, và **hệ thống không tự chép** giá đó vào ghi chú hay bất kỳ ô nào của báo giá, vì không xác định được đó là giá của ai và ghi chú có thể hiện trên báo giá gửi khách. Giá chỉ **hiện ở màn hình kiểm để nhân viên tham khảo**, cạnh dòng tương ứng. Nhân viên bấm ở từng dòng mới đưa vào ghi chú, bằng quyền của mình. Điều này hẹp hơn nhưng không trái mục 6 của Phần A: ghi chú vẫn là nơi duy nhất giá đó có thể tới, và nó không bao giờ được coi là giá bán của SISCOM.
- Nếu sau khi lọc không còn khối nào được gửi, hoặc tệp bị giữ theo điểm 1: **không gọi AI**. Nhân viên vẫn xem được bản trích và tự chép dòng, đúng nhánh "AI không sẵn sàng" đã có ở mục 3 của Phần A.
- **Không có nút "vẫn gửi"** cho: khối `NGHI_RESTRICTED`, cột tiền, trang tính ẩn, hàng ẩn, tệp bị giữ theo điểm 1. Việc xác nhận ở C.1.4 chỉ áp cho `KHONG_XAC_DINH`.

### C.1.4. Quy trình phân loại và xác nhận phạm vi dữ liệu tự do được gửi

Dữ liệu tự do (chữ do người soạn tệp gõ tuỳ ý) chỉ được gửi khi **vai trò của nó đã được xác định**. Có đúng hai cách xác định; kết quả quét không phải là một trong hai.

| Bước | Ai làm | Nội dung |
|---|---|---|
| 1 | Nhân viên | Xác nhận loại tệp: "Đây là tệp khách hàng gửi để hỏi giá, không phải báo giá của nhà cung cấp hay tài liệu nội bộ." Chưa xác nhận thì không gọi AI |
| 2 | Hệ thống | Gán vai trò cho cột có tiêu đề thuộc từ vựng được phép (C.1.2 điểm 3). Mọi thứ còn lại là `KHONG_XAC_DINH` |
| 3 | Nhân viên | Trên màn hình kiểm, với từng cột `KHONG_XAC_DINH` của bảng: chọn **một vai trò trong danh sách cố định** (tên hàng / mô tả, quy cách, model, hãng, xuất xứ, đơn vị, số lượng, kích thước, ghi chú của khách, hoặc một cột riêng của loại báo giá) hoặc để nguyên "không gửi". Không có lựa chọn "gửi mà không nêu vai trò" |
| 4 | Nhân viên | Với đoạn văn và tiêu đề ngoài bảng: chọn từng khối là "nội dung yêu cầu của khách" thì mới gửi; mặc định là không |
| 5 | Hệ thống | Chạy lớp quét chỉ-loại (C.1.2 điểm 5a) trên phần vừa được xác nhận. Trúng thì loại, kể cả khi nhân viên đã chọn; nhân viên được báo lý do theo mã luật |
| 6 | Hệ thống | Hiện bản xem trước **đúng những gì sẽ gửi**; nhân viên bấm "Gửi cho AI" thì mới gọi |
| 7 | Hệ thống | Ghi nhật ký: ai xác nhận, cột / khối nào, vai trò nào, lúc nào. Không ghi nội dung |

Phạm vi dữ liệu tự do được gửi vì thế là: chữ trong các cột có vai trò thuộc danh sách cố định (do tiêu đề hoặc do nhân viên chọn) và các khối văn bản nhân viên đã chọn, sau khi qua lớp quét chỉ-loại. Việc xác nhận gắn với một tệp và một lượt đọc; không được ghi nhớ thành quy tắc cho tệp khác.

### C.1.5. Nhật ký

Mỗi lượt ghi: số khối được gửi, số khối bị loại theo từng mã luật, tệp có bị giữ cả hay không. **Không ghi nội dung** khối, không ghi từ khoá đã trúng kèm ngữ cảnh.

### C.1.6. Bài kiểm nghiệm thu (thuộc F-4; phần nhận diện cột thuộc F-2)

Dùng bộ nhà cung cấp AI giả của R1-3 để bắt đúng dữ liệu sẽ gửi đi, rồi khẳng định:

| Tệp mẫu (dữ liệu giả) | Kết quả phải có |
|---|---|
| Excel có cột "Giá vốn", "Biên LN", "Margin" | Không giá trị nào của ba cột có trong dữ liệu gửi đi |
| Từ khoá viết không dấu, viết hoa, có khoảng trắng thừa, nằm trong ô tiêu đề gộp hai tầng | Vẫn bị loại |
| Báo giá nhà cung cấp (có "Đơn giá", "Thành tiền") | Không số tiền nào được gửi; tên hàng và số lượng vẫn gửi |
| Trang tính ẩn, hàng ẩn chứa số liệu | Không được gửi |
| Tệp có chữ "LƯU HÀNH NỘI BỘ" ở đầu | Không có lời gọi AI nào |
| Bảng không tiêu đề, chưa ai xác nhận | Không cột nào được gửi; không có lời gọi AI |
| Cột chữ tiêu đề lạ, chứa giá vốn viết **không** kèm từ khoá và **không** kèm đơn vị tiền, chưa ai xác nhận | Không được gửi (cột chưa xác định mặc định không gửi) |
| Nhân viên chọn vai trò cho một cột `KHONG_XAC_DINH` | Chỉ cột đó được gửi; nhật ký có người xác nhận và vai trò, không có nội dung |
| Nhân viên chọn vai trò cho cột có ô trúng từ khoá hoặc mẫu số tiền | Ô / cột đó vẫn bị loại |
| Thử xác nhận cho cột `NGHI_RESTRICTED`, cột tiền, trang tính ẩn | Giao diện không cho; gọi thẳng API cũng bị từ chối |
| Đoạn văn ngoài bảng, chưa được chọn | Không được gửi |
| Đoạn văn Word / PDF có "tổng giá trị 1,2 tỷ", đã được chọn | Khối đó vẫn không được gửi |
| Tệp có cột đơn giá | Sau khi "Đưa vào báo giá", không ô nào của dòng (kể cả ghi chú) chứa giá đó nếu nhân viên chưa bấm ở dòng ấy |
| Tên tệp và thuộc tính tệp chứa chuỗi đánh dấu | Chuỗi không có trong dữ liệu gửi đi |
| Cổng kiểm bị ép ném lỗi | Không có lời gọi AI nào |
| Cột riêng bị gắn cờ "không gửi AI" | Tên cột và giá trị không được gửi |
| Kiểm tổng quát | Mọi chuỗi trong dữ liệu gửi đi đều truy được về một ô / khối mang nhãn `GUI_DUOC` |

### C.1.7. Giới hạn nói rõ

- Quét từ khoá và mẫu số tiền **không bắt được mọi cách viết**, nên thiết kế **không dựa vào nó để cho qua** bất kỳ thứ gì. Một khối không trúng quét vẫn không được gửi nếu vai trò của nó chưa được xác định.
- Dữ liệu chỉ rời máy chủ khi vai trò đã được xác định bằng tiêu đề thuộc từ vựng được phép hoặc bằng xác nhận của nhân viên (C.1.4). Cột tiền, trang tính ẩn, khối nghi Restricted không gửi trong mọi trường hợp.
- Rủi ro còn lại, nói rõ: một ô **nằm trong cột đã xác định vai trò** (ví dụ cột mô tả) vẫn có thể chứa một con số nhạy cảm viết không kèm từ khoá và đơn vị tiền. Lớp chặn cho ca này là con người: nhân viên xem bản xem trước đúng những gì sẽ gửi (C.1.4 bước 6) trước khi bấm gửi. Không có biện pháp tự động nào loại hết được ca này; Owner cần biết khi quyết định bật tính năng (quyết định số 5 của Phần A).
- Cái giá về tiện dụng: tệp trình bày tự do và bảng không tiêu đề cần nhân viên chọn vai trò cột trước khi AI đề xuất được. Số lần phải xác nhận tay được đo trên bộ tệp mẫu ở F-4 và báo cho Owner.

## C.2. Giới hạn tài nguyên và cách ly bộ đọc tệp (PR281-R1-SEC-02)

**Điều bản vòng 1 làm sai.** Báo cáo kiểm toán mục 3 điểm 6 ghi "chạy trong luồng phụ có trần heap và hạn giờ". Phép đo cho thấy cách đó **không** bảo vệ được bộ nhớ của tiến trình:

| Phép thử (đọc trực tiếp hoặc trong luồng phụ, **không** cách ly) | Kết quả đo |
|---|---|
| SheetJS đọc bom nén trong luồng phụ có trần heap 256 MB | Bộ nhớ cả tiến trình lên **2.116 MB**; luồng phụ kết thúc bình thường. Trần heap không có tác dụng vì dữ liệu giải nén nằm ngoài heap |
| PDF một trang, 1 MB, luồng nén nở thành 1 GB khoảng trắng | `unpdf` **2.185 MB**, `pdfjs-dist` **2.193 MB**, 5–8 giây, trả về 0 ký tự |
| PDF một trang, 0,6 MB, 200 MB lệnh vẽ chữ | Cả hai **sập tiến trình** (mã thoát 134, hết bộ nhớ) |

Cả hai tệp PDF đều nằm trong giới hạn của Phần A mục 5 (dưới 10 MB, 1 trang). Vậy **giới hạn số trang và dung lượng tệp không đủ**, và với PDF không có cách biết trước kích thước sau giải nén như với tệp nén. Nếu bộ đọc chạy trong tiến trình của CRM, một tệp như vậy làm sập CRM.

### C.2.1. Thiết kế: mỗi lượt đọc là một tiến trình con

1. **Tiến trình con riêng cho mỗi tệp.** Backend khởi chạy bằng lệnh và tham số cố định, không qua shell. Nội dung tệp đi vào qua đường ống; bản trích đi ra qua đường ống. Không ghi tệp gốc ra đĩa (giữ quyết định số 2 của Phần A).
2. **Tiến trình con không mang theo gì của CRM:** biến môi trường rỗng (không có chuỗi kết nối cơ sở dữ liệu, không có khoá), không mở kết nối cơ sở dữ liệu, không có lý do gọi mạng.
3. **Bên trong tiến trình con**, việc đọc chạy ở luồng phụ; luồng chính của tiến trình con đo bộ nhớ **toàn tiến trình** (RSS) mỗi 10 ms và tự thoát khi vượt trần. Trần heap V8 đặt thêm ở 256 MB.
4. **Tiến trình cha** đặt hạn giờ cứng (20 giây, đúng Phần A mục 5); quá hạn thì buộc dừng tiến trình con. Cha cũng buộc dừng khi bản trích trả về vượt trần dung lượng (C.7).
5. **Mọi kết thúc bất thường** (vượt trần, quá giờ, sập, đầu ra sai khuôn) đều thành một mã lỗi cố định cho người dùng; không lặp lại nội dung tệp.
6. **Yêu cầu của người dùng bị huỷ** (đóng trình duyệt, mất kết nối): tiến trình con bị dừng theo, không để lại tiến trình mồ côi.

Kết quả đo của thiết kế này (trần RSS 300 MB, hạn 20 giây; `iso.cjs`):

| Tệp | Thư viện | Tiến trình con bị dừng ở | Sau | Bộ nhớ đỉnh của tiến trình cha |
|---|---|---|---|---|
| Bom nén 1 MB → 1 GB | SheetJS | 307 MB | 567 ms | 52 MB |
| Bom nén 1 MB → 1 GB | `read-excel-file` | 320 MB | 567 ms | 52 MB |
| Tự khai ô ở `XFD1048576` | `read-excel-file` | 312 MB | 349 ms | 52 MB |
| PDF 1 GB khoảng trắng | `unpdf` | 304 MB | 525 ms | 52 MB |
| PDF 200 MB lệnh vẽ chữ | `unpdf` | 301 MB | 533 ms | 52 MB |
| Excel ô gộp hợp lệ | SheetJS | không dừng; đỉnh 94 MB | 182 ms | 52 MB |
| PDF 60 trang hợp lệ | `unpdf` | không dừng; đỉnh 88 MB | 238 ms | 52 MB |
| Word có bảng hợp lệ | bản thử `yauzl` + `sax` | không dừng; đỉnh 68 MB | 95 ms | 52 MB |

Tiến trình cha không bị ảnh hưởng trong mọi trường hợp. Chi phí khởi chạy tiến trình con với tệp hợp lệ ở mức 0,1–0,25 giây.

### C.2.2. Số tác vụ đồng thời

- **Toàn máy chủ:** tối đa **2** tiến trình đọc cùng lúc. Bộ nhớ xấu nhất của bộ đọc = 2 × (trần RSS + phần vượt) ≈ 0,7 GB.
- **Mỗi người dùng:** 1 (đã có ở Phần A mục 5).
- **Hàng chờ:** tối đa 5 lượt, chờ tối đa 30 giây; quá thì trả mã lỗi cố định "hệ thống đang bận, thử lại sau". Không xếp hàng vô hạn.
- **Nhịp:** mỗi người dùng tối đa 10 tệp trong 10 phút.
- Con số 2 **chưa được đối chiếu với bộ nhớ thật của máy chủ**; việc đọc cấu hình máy chủ cần Owner cho phép (C.5, K6). Trước khi bật tính năng trên máy chủ thật, con số này phải được xác nhận lại.

### C.2.3. Các trần áp trước và trong khi đọc

| Lớp | Trần | Áp ở đâu |
|---|---|---|
| Tệp tải lên | 10 MB (Phần A) | Tiến trình cha, trước khi khởi chạy con |
| Tệp nén (`.xlsx`, `.docx`) | Số tệp con, dung lượng khai báo từng tệp con và tổng; đếm byte thật khi giải nén | Tiến trình con, **trước** khi đưa cho bất kỳ bước đọc nào |
| XML | Từ chối `DOCTYPE`; trần độ sâu thẻ | Tiến trình con |
| Excel | 20 trang tính, 5.000 hàng mỗi trang tính (Phần A), trần số cột; bỏ ô ngoài trần | Tiến trình con |
| PDF | 60 trang (Phần A); trần số ký tự mỗi trang và tổng số ký tự | Tiến trình con, đếm trong lúc đọc |
| Bản trích trả về | Trần dung lượng | Tiến trình cha, đếm trên đường ống |
| Bộ nhớ, thời gian | RSS 300 MB; 20 giây | Con tự canh; cha buộc dừng |

### C.2.4. Giới hạn nói rõ

- Luồng canh đo mỗi 10 ms, nên tiến trình con có thể vượt trần một đoạn trước khi dừng: đo được 301–320 MB với trần 300 MB. Một lần cấp phát rất lớn giữa hai lần đo có thể vượt nhiều hơn.
- Vì vậy tiến trình con cộng canh RSS là lớp giảm thiệt hại, **không phải giới hạn bộ nhớ cứng**. Giới hạn cứng là giới hạn ở mức hệ điều hành cho tiến trình con (nhóm tài nguyên của Linux, hoặc trần bộ nhớ của dịch vụ). Việc đó là **đổi cấu hình máy chủ**, cần Owner duyệt riêng và **không** thuộc PR này hay F-2.
- Mọi con số trên đo trên Windows. Cách tính RSS và cách dừng tiến trình trên Linux có thể khác; kiểm chứng ở C.5.

### C.2.4a. Điều kiện bắt buộc trước khi bật trên production (thêm ở vòng 3)

1. Tính năng đọc tệp có **công tắc cấu hình riêng, mặc định TẮT** ở mọi môi trường. Mã được merge và triển khai không làm tính năng tự bật.
2. Trên production, công tắc **chỉ được bật khi K7 đã đạt**: tiến trình con chạy dưới một giới hạn bộ nhớ ở mức hệ điều hành, và đã có bằng chứng trên staging rằng hệ điều hành dừng tiến trình con khi vượt trần mà CRM không bị ảnh hưởng.
3. Chưa có giới hạn ở mức hệ điều hành thì tính năng **ở trạng thái tắt trên production**, kể cả khi mọi PR của tính năng đã merge.
4. Bật công tắc trên production là một bước Owner duyệt riêng, sau khi xem bằng chứng K6 và K7.
5. Khi công tắc tắt: đường tải tệp trả mã lỗi cố định "tính năng chưa bật", không khởi chạy tiến trình con nào; giao diện không hiện nút "Đọc tệp của khách".

Bài kiểm của F-3: công tắc tắt thì không có tiến trình con nào được tạo và đường tải tệp trả đúng mã; giá trị mặc định khi thiếu cấu hình là tắt.

### C.2.5. Tiêu chí nghiệm thu thêm cho F-2

Tất cả chạy tự động trong bài kiểm của backend, tức là chạy trên Linux trong CI hiện có:

1. Bốn tệp gây quá tải (bom nén; tự khai kích thước khổng lồ; **PDF 1 GB khoảng trắng; PDF 200 MB lệnh vẽ chữ**) và một vòng lặp vô hạn giả lập: mỗi tệp kết thúc trong hạn giờ bằng mã lỗi cố định, **trừ tệp tự khai kích thước khổng lồ (xem điểm 1a)**.
   1a. *(Owner chốt 09/12/2026, điểm Q1 của PR #282.)* Tệp Excel tự khai vùng dữ liệu vượt trần (ví dụ ô ở `XFD1048576`) **không bị từ chối cả tệp**: bộ đọc chỉ đọc phần trong trần (5.000 hàng, 100 cột mỗi trang tính, 200.000 ô mỗi tệp), bỏ phần thừa và gắn cảnh báo cắt bớt (`ROWS_TRUNCATED`, `COLUMNS_TRUNCATED`, `CELLS_TRUNCATED`, `MERGE_CLIPPED`). Điều kiện: đọc xong trong hạn giờ, bộ nhớ của tiến trình cha tăng không quá 50 MB như điểm 2, và bản trích luôn có cảnh báo cắt bớt để người dùng biết tệp không được đọc trọn. Lý do: bộ đọc tự viết không cấp phát theo kích thước khai báo nên tệp này không gây quá tải; từ chối cả tệp sẽ loại cả các tệp thật có vùng định dạng thừa.
2. Trong lúc đó bộ nhớ của tiến trình cha tăng không quá 50 MB.
3. Tiến trình con bị dừng khi chưa vượt quá 120% trần RSS.
4. Ngay sau mỗi tệp xấu, một tệp hợp lệ vẫn đọc đúng.
5. Gửi đồng thời 5 tệp xấu: không lúc nào có quá 2 tiến trình con; các lượt còn lại được xếp hàng hoặc từ chối đúng mã.
6. Huỷ yêu cầu giữa chừng: không còn tiến trình con nào sau đó.
7. Tiến trình con không nhận được biến môi trường nào của backend.

Với phương án bộ đọc tự viết, bom nén bị từ chối ngay ở bước đọc mục lục (đo: 3 ms, 51 MB) nên không chạm tới trần RSS; cách ly vẫn bắt buộc vì nó là lớp cuối cho mọi ca chưa lường tới, và là lớp duy nhất đã đo được cho PDF.

## C.3. Bằng chứng kiểm toán có thể tái lập (PR281-R1-TEST-01)

Thư mục `backend/docs/evidence/file-readers-20261207/` có:

| Yêu cầu của reviewer | Có ở đâu |
|---|---|
| Tệp mẫu giả lập | Hai kịch bản sinh tệp `gen-samples.py` (01–15) và `gen-samples-r2.py` (16–18). Tệp nhị phân không đưa vào repo; sinh lại bằng kịch bản |
| Kịch bản đo | `t.cjs`, `t2.cjs`, `t3.cjs`, `wk.cjs`, `iso.cjs`, `run-all.sh` |
| Lệnh chạy | `README.md`, mục "Cách chạy lại" |
| Phiên bản môi trường | `README.md` và ba dòng đầu của `results.txt`; thư viện ở `lab-package.json.txt` và `goi-da-cai.txt` |
| Kết quả | `results.txt` (lần chạy 08/12/2026) |

Các kịch bản này là công cụ đo, không phải mã sản phẩm: không nằm trong `src/`, không được ứng dụng nạp, không được CI chạy, không làm đổi `package.json` hay `package-lock.json` của dự án.

Giới hạn: mới chạy trên Windows; tệp mẫu sinh lại không trùng từng byte; thời gian và bộ nhớ dao động giữa các lần chạy (chi tiết trong `README.md`). Các bảng số trong báo cáo kiểm toán đã được sửa cho khớp `results.txt`.

## C.4. Đối chiếu phương án bộ đọc tự viết với đặc tả (PR281-R1-ARCH-01)

Bản vòng 1 đề xuất bộ đọc Excel / Word tự viết trên `yauzl` + `sax` nhưng chỉ có bản thử khoảng 60 dòng và ghi "chưa có chữ hiển thị". Mục này đối chiếu từng yêu cầu của Phần A với trạng thái thật và tiêu chí F-2. **Owner chưa duyệt phương án này**; bảng dưới đây để Owner và reviewer quyết.

### C.4.1. Chữ hiển thị của ô Excel

Sự thật kỹ thuật cần nêu trước: tệp `.xlsx` **không lưu** chữ hiển thị. Nó lưu giá trị gốc và mã định dạng; chữ người dùng nhìn thấy do Excel dựng lúc mở, theo vùng miền của máy đó. Cùng ô `1234.5` với mã `#,##0.00`, máy cài tiếng Việt hiện `1.234,50`, máy cài tiếng Anh hiện `1,234.50`. Vì vậy **không bộ đọc nào** (kể cả SheetJS) trả được đúng chữ người gửi đã thấy; chúng chỉ dựng lại theo một quy ước. Mục đích mà Phần A mục 4.1 nêu ("để không phải đoán dấu chấm, dấu phẩy") được bảo đảm bằng **giá trị gốc**, là thứ luôn có và luôn là căn cứ đối chiếu số lượng (Phần A mục 7.4).

Quy ước đề xuất cho F-2:

- Mỗi ô có `giá trị gốc`, `mã định dạng`, và `chữ hiển thị` dựng theo **một quy ước cố định** (dấu phẩy nhóm nghìn, dấu chấm thập phân, ngày viết `YYYY-MM-DD`), ghi rõ là "dựng lại, không phải ảnh chụp màn hình của khách".
- Mã định dạng ngoài tập hỗ trợ: `chữ hiển thị` để trống kèm cờ; **không đoán**. Giá trị gốc vẫn có.
- Chữ nằm trong mã định dạng (ví dụ `0" bộ"`) được tách thành gợi ý đơn vị, vì với tài liệu HVAC đơn vị hay nằm ở đó.

Bản thử `t3.cjs` (30 dòng, chỉ `yauzl` + `sax`) so với SheetJS trên tệp mẫu 16:

| Ô | Giá trị gốc | Mã định dạng | Bản thử | SheetJS | Khớp |
|---|---|---|---|---|---|
| B2 | 1234.5 | `#,##0.00` | `1,234.50` | `1,234.50` | Có |
| B3 | 0.125 | `0.00%` | `12.50%` | `12.50%` | Có |
| B4 | 85.5 | `General` | `85.5` | `85.5` | Có |
| B5 | 1000 | `#,##0` | `1,000` | `1,000` | Có |
| B6 | 46363 | `dd/mm/yyyy` | `2026-12-07` | `07/12/2026` | Khác theo chủ ý (ngày viết dạng không mơ hồ) |
| B7 | 12 | `0" bộ"` | trống + cờ | `12 bộ` | **Chưa hỗ trợ** |
| B8 | 1234567.891 | `#,##0.000` | `1,234,567.891` | `1,234,567.891` | Có |
| B9 | 24000 | `0` | `24000` | `24000` | Có |
| B10 | chữ | `General` | nguyên văn | nguyên văn | Có |
| B11 | -1500 | `#,##0;(#,##0)` | trống + cờ | `(1,500)` | **Chưa hỗ trợ** |

Kết luận trung thực: đọc được bảng định dạng và dựng chữ hiển thị bằng `yauzl` + `sax` là **khả thi** (7/10 ô khớp, 1 ô khác theo chủ ý), nhưng bản thử **chưa đủ**: thiếu chữ trong mã định dạng và phần số âm, là hai thứ F-2 bắt buộc phải có.

### C.4.2. Bảng đối chiếu yêu cầu

"Đã đo" nghĩa là có trong `results.txt` với bản thử, không phải mã sản phẩm.

| Yêu cầu (nguồn) | Trạng thái bản thử | Tiêu chí nghiệm thu F-2 |
|---|---|---|
| Giá trị gốc của số (A 4.1) | Đã đo | Đúng từng ô trên tệp mẫu; số không qua chuỗi làm tròn |
| Giá trị gốc của ngày (A 4.1) | Đã đo một ca (số sê-ri → ngày) | Thêm hệ ngày 1904, ô kiểu ngày ISO, ngày có giờ |
| Chữ hiển thị (A 4.1) | Đã đo 10 mã, đạt 7, 1 khác chủ ý, 2 chưa hỗ trợ | Bộ ít nhất 25 mã định dạng hay gặp (số, phần trăm, nhóm nghìn, số âm, chữ trong mã, tiền tệ, ngày, giờ, phân số, khoa học, `@`): khớp SheetJS ở mọi mã thuộc tập hỗ trợ, trừ ngày viết theo quy ước riêng; mã ngoài tập: trống + cờ, không ném lỗi, không đoán |
| Ô gộp được trải ra (A 4.1) | Đã đo: đủ 8/8 vùng | Thêm vùng gộp chờm ra ngoài trần hàng / cột; vùng gộp chồng nhau (tệp sai) bị từ chối hoặc gắn cờ |
| Mọi trang tính có dữ liệu, đúng thứ tự (A 4.1) | Đã đo: 4 trang tính | Thứ tự theo sổ làm việc, không theo tên tệp con |
| Trang tính ẩn, hàng ẩn có cảnh báo (A 4.1) | Đã đo | Thêm cột ẩn, trang tính "rất ẩn", hàng bị lọc |
| Công thức lấy giá trị lưu sẵn, không tính lại (A 4.1) | Đã đo; ô chưa có giá trị được gắn cờ | Thêm ô lỗi (`#N/A`, `#REF!`), công thức mảng |
| Địa chỉ ô gốc (A 4.1; vị trí tới mức ô theo HT-BS1-02 của bản kỹ thuật số 2) | Đã đo | Mỗi ô trong bản trích mang trang tính + địa chỉ |
| Chuỗi dùng chung, chuỗi nhiều kiểu chữ, chuỗi nội tuyến, ô đúng / sai | Chỉ đo chuỗi dùng chung đơn giản | Đủ bốn loại; bỏ phần phiên âm trong chuỗi |
| Trần 20 trang tính, 5.000 hàng (A 5) | Đã đo trần hàng và ô ngoài trần | Thêm trần trang tính, trần cột |
| Bom nén, tệp giả định dạng, tệp hỏng (A 5) | Đã đo | Như C.2.5 |
| Tệp có mật khẩu bị từ chối (A 5) | **Chưa đo** | Excel / Word có mật khẩu không phải tệp nén → từ chối theo chữ ký; có bài kiểm |
| Không macro, không liên kết ngoài (A 5) | Bản thử chỉ mở các tệp con cần đọc | Danh sách tệp con được mở là cố định; có bài kiểm với tệp có macro và liên kết ngoài |
| Word: đoạn, tiêu đề, bảng đúng thứ tự (A 4.1) | Đã đo: bảng 7 hàng, ô gộp ngang | Thêm ô gộp dọc, bảng lồng, hộp chữ, đầu / chân trang, chú thích, danh sách đánh số |
| Word: chữ đã bị xoá khi bật theo dõi thay đổi | **Chưa đo** | Chữ đã xoá không được đọc ra như nội dung |
| `DOCTYPE`, XXE (A 5) | Đã đo: từ chối | Giữ |
| Nhận diện cột tiền, tiêu đề cột, cờ ẩn cho cổng kiểm (C.1) | Chưa có | Bản trích mang đủ các cờ C.1.2 cần |

### C.4.3. Khi nào bỏ phương án tự viết

Nếu trong F-2 phương án tự viết không đạt **bất kỳ** tiêu chí nào của bảng C.4.2 hoặc C.2.5, hoặc phần chữ hiển thị vượt quá khoảng 400 dòng mã, em dừng và báo Owner để chọn phương án dự phòng (SheetJS CE cho Excel, `mammoth` cho Word). Phương án dự phòng **cũng** chạy sau cùng lớp cách ly C.2 và cùng cổng kiểm C.1; số đo ở C.2.1 cho thấy lớp cách ly chặn được SheetJS với bom nén (`mammoth` với bom nén chưa đo). Đổi phương án là quyết định của Owner, không phải của em.

## C.5. Kế hoạch kiểm chứng Linux, Node, CommonJS / ESM và Jest (PR281-R1-OPS-01)

Trạng thái thật hôm nay: **mọi phép đo mới chạy trên Windows**. Máy soạn tài liệu không có môi trường Linux; em không được phép đổi workflow CI hay đăng nhập máy chủ trong PR này. Kế hoạch dưới đây dùng **môi trường cách ly đã có sẵn**: máy chạy CI của GitHub (Linux, Node 24, npm 11, dựng mới cho mỗi lần chạy), thông qua bài kiểm của chính F-2, **không cần sửa workflow**.

| Mã | Điều cần kiểm chứng | Cách làm | Ở đâu | Đạt khi | Cần duyệt gì |
|---|---|---|---|---|---|
| K1 | Bộ đọc và lớp cách ly chạy đúng trên Linux + Node 24 | Các tiêu chí C.2.5 và C.4.2 viết thành bài kiểm của backend | Bước `test:unit` của CI hiện có | CI xanh; nhật ký bài kiểm in phiên bản Node và hệ điều hành | Owner duyệt thư viện và cho bắt đầu F-2 |
| K2 | Dừng tiến trình con và đo RSS hoạt động như thiết kế trên Linux | Bài kiểm C.2.5 điểm 1, 2, 3, 6 | Như K1 | Đạt các ngưỡng C.2.5; không còn tiến trình con sau bài kiểm | Như K1 |
| K3 | Mã CommonJS đã build nạp được gói chỉ-ESM (`unpdf`) | Sau bước build, chạy tiến trình con thật từ thư mục build đọc một PDF mẫu | Như K1 (CI build trước rồi mới chạy bài kiểm) | Đọc đúng PDF mẫu; không cần đổi `tsconfig` | Như K1 |
| K4 | Jest 29 + ts-jest với gói chỉ-ESM | Thiết kế C.2 làm cho thư viện PDF **chỉ được nạp trong tiến trình con**, không bao giờ trong tiến trình của Jest. Bài kiểm khởi chạy tiến trình con thật | Như K1 | `npm run test:unit` đạt mà **không** đổi cấu hình Jest, không thêm cờ thử nghiệm của Node | Như K1 |
| K5 | Không gói biên dịch sẵn nào bị cài theo | So `npm ls --all` trước và sau khi thêm thư viện; kiểm không có `@napi-rs/canvas` | Máy phát triển và CI | Chỉ thêm đúng các gói đã được duyệt theo tên | Như K1 |
| K6 | Phiên bản Node và bộ nhớ của máy chủ thật | Chỉ đọc: phiên bản Node, tổng bộ nhớ, bộ nhớ trống lúc cao điểm | Máy chủ staging rồi production | Node `>=24.11.0 <25`; bộ nhớ đủ cho C.2.2 | **Owner cho phép đăng nhập chỉ đọc**; chưa làm |
| K7 | Giới hạn bộ nhớ ở mức hệ điều hành (C.2.4). **Điều kiện bắt buộc trước khi bật trên production** (C.2.4a) | Đề xuất cấu hình, thử trên staging với các tệp gây quá tải của C.2.5 | Máy chủ staging, rồi production | Tiến trình con bị hệ điều hành dừng khi vượt trần; CRM không bị ảnh hưởng; có bằng chứng ghi lại | **Owner duyệt đổi cấu hình máy chủ**; chưa làm, không thuộc F-1 hay F-2. Chưa đạt thì tính năng tắt trên production |

Về K4, nói rõ điều chưa biết: em **chưa chạy** Jest với gói chỉ-ESM. Bộ nạp mô-đun của Jest khác của Node, nên việc Node 24 `require()` được gói ESM (đã đo: `unpdf` 101 ms, `pdfjs-dist` 141 ms) không bảo đảm Jest cũng nạp được. Thiết kế tiến trình con làm cho câu hỏi đó không còn cần trả lời. Nếu trong F-2 cách này không chạy được, em dừng và báo, không tự đổi cấu hình Jest.

Nếu Owner muốn có số đo Linux **trước** khi duyệt thư viện, có hai cách, cả hai cần lời cho phép riêng và em chưa làm: chạy bộ kịch bản trong thư mục bằng chứng trên một máy Linux dùng một lần, hoặc trên máy chủ staging ở một thư mục tạm.

## C.6. Đối chiếu với bản hoàn thiện kỹ thuật số 2

"Bản hoàn thiện kỹ thuật số 2" là tài liệu ngoài repo, trong đó Owner đã chốt năm điểm ngày 07/12/2026 và đang chờ ChatGPT thẩm định lại. **Phần C không đưa nội dung bản đó vào repo** và không thay nó; việc bản đó vào repo bằng cách nào vẫn là lựa chọn của Owner. Bảng dưới chỉ để chứng minh Phần C không mâu thuẫn và không đổi quyết định nào.

| Quyết định của Owner (07/12/2026) | Phần C có đụng tới? |
|---|---|
| 1. PR 281 giữ Draft, chờ review vòng 1 | PR vẫn là Draft. Review vòng 1 đã có kết luận FAIL; HEAD thay đổi là do sửa theo review, đúng quy trình phối hợp AI |
| 2. Bản trích giữ 90 ngày sau khi báo giá chốt; 30 ngày nếu không có báo giá nào được lưu | Không đổi. Khối bị cổng kiểm loại vẫn thuộc bản trích và theo cùng thời hạn |
| 3. Xoá cơ hội / khách hàng nguồn thì xoá hẳn nội dung dữ liệu học, chỉ giữ số đếm | Không đụng |
| 4. Ngưỡng 20 lượt; nháp tri thức chỉ lập khi mẫu có ở từ hai khách hàng khác nhau | Không đụng |
| 5. Cờ "không gửi AI, không lưu để học" trên cột của loại báo giá, làm trong PR `db/` riêng | Không đổi. Cổng kiểm C.1 **dùng** cờ này: cột bị gắn cờ không có trong danh sách cột gửi AI |

| Điểm của bản kỹ thuật số 2 | Quan hệ với Phần C |
|---|---|
| FILE-BS1-SEC-01 (chặn Restricted trong dữ liệu học, ghi chú, cột riêng) | Cùng nguyên tắc, khác chiều dữ liệu: bản đó chặn ở chiều **ghi dữ liệu học**; C.1 chặn ở chiều **gửi bản trích cho AI**. Dùng chung một danh sách từ khoá |
| FILE-BS1-SEC-02, DB-01, DB-02, BIZ-01, DOC-01 | Không đụng; thuộc PR `db/` và R3-4 |
| HT-BS1-02 (vị trí nguồn tới mức ô / hàng-cột) | C.4.2 đưa thành tiêu chí của F-2; C.1.3 cần nó để hiện giá trong tệp cạnh đúng dòng trên màn hình kiểm |
| HT-BS1-01, 03, 04; HT-BS3-01 đến 03 | Không đụng |

## C.7. Các con số em tự chọn trong Phần C (Owner đổi được)

| Con số | Giá trị đề xuất |
|---|---|
| Trần RSS của tiến trình con | 300 MB |
| Trần heap V8 của tiến trình con | 256 MB |
| Chu kỳ đo bộ nhớ | 10 ms |
| Số tiến trình đọc đồng thời toàn máy chủ | 2 |
| Hàng chờ | 5 lượt, chờ tối đa 30 giây |
| Nhịp mỗi người dùng | 10 tệp / 10 phút |
| Trần ký tự PDF | 200.000 ký tự mỗi trang; 2.000.000 ký tự cả tệp |
| Trần dung lượng bản trích trả về | 5 MB |
| Ngưỡng bỏ phương án tự viết | Khoảng 400 dòng mã cho phần chữ hiển thị |

Các giới hạn của Phần A mục 5 (10 MB, 20 trang tính, 5.000 hàng, 60 trang PDF, 20 giây, một người một tệp) **giữ nguyên**.

## C.8. Ảnh hưởng tới chia PR và những điều Owner cần biết

| PR | Thêm so với Phần A và Phần B |
|---|---|
| F-1 (PR này) | Phần C; thư mục bằng chứng đo; báo cáo kiểm toán sửa theo số đo mới |
| F-2 | Lớp cách ly C.2 và tiêu chí C.2.5; bảng đối chiếu C.4.2; bản trích mang các cờ mà cổng kiểm cần; các bài kiểm K1–K5 |
| F-3 | Số tác vụ đồng thời, hàng chờ, nhịp (C.2.2); công tắc mặc định tắt (C.2.4a) |
| F-4 | Cổng kiểm C.1, quy trình xác nhận C.1.4 phía backend, bài kiểm C.1.6 |
| F-5 | Màn hình xác nhận C.1.4 (chọn vai trò cột, chọn khối, xem trước dữ liệu sẽ gửi); hiện giá trong tệp để tham khảo và nút đưa vào ghi chú theo từng dòng; hiện rõ khối nào không được gửi AI và vì sao (theo mã luật) |

Ba điểm Phần C chọn **cách làm** cho điều Phần A đã quyết, và quyết định của Owner ngày 08/12/2026:

| # | Điểm | Quyết định của Owner |
|---|---|---|
| 1 | Giá nằm sẵn trong tệp của khách | Không gửi cho AI. Sau review vòng 2, Owner chọn **"chỉ hiện để xem"**: hệ thống không tự chép vào ghi chú; nhân viên bấm từng dòng mới đưa vào (C.1.3). Thay cho cách "backend tự chép" của bản vòng 2 |
| 2 | Trang tính ẩn và hàng ẩn | Đồng ý: vẫn đọc và hiện cho nhân viên, không gửi cho AI (C.1.2) |
| 3 | Bảng không có dòng tiêu đề | Đồng ý nguyên tắc "không xác định được thì không gửi". Vòng 3 siết thêm theo review: mọi cột chưa xác định đều không gửi cho tới khi nhân viên chọn vai trò (C.1.4) |

Ghi nhận thêm ý của Owner ngày 08/12/2026, **ngoài phạm vi F-1**: khi CRM đã có bảng giá của SISCOM thì hệ thống tự điền giá, nhân viên chỉ kiểm. Việc này thuộc đặc tả riêng của bước gợi ý giá (Phần A mục 6, đoạn cuối) và không đổi quyết định số 6 của bản đầu.

Các phần còn lại của Phần C chưa được Owner duyệt. Chưa làm và vẫn chờ lời cho phép riêng: duyệt từng thư viện; bắt đầu F-2; đọc cấu hình máy chủ (K6); đổi cấu hình máy chủ (K7); bật công tắc trên production.
