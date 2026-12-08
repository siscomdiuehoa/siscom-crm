# Kiểm toán thư viện đọc tệp (Excel, Word, PDF) — 2026-12-07

Phục vụ `docs/CUSTOMER_FILE_READER_DESIGN.md`. PR này **chỉ có tài liệu và bằng chứng đo**: không đổi `package.json`, `package-lock.json`, mã nguồn của ứng dụng, migration hay CI. Chưa thư viện nào được thêm vào dự án; mỗi thư viện cần Owner duyệt theo tên trước F-2.

**Sửa ở vòng review 2 (08/12/2026):** các bảng số ở mục 2.4 và 2.5 được chạy lại và sửa cho khớp nhật ký trong thư mục bằng chứng; mục 2.4 thêm PDF gây quá tải và phép đo cách ly bằng tiến trình con; mục 2.7, mục 3 và mục 4 được sửa theo kết luận review vòng 1. Phần thiết kế trả lời review nằm ở Phần C của tài liệu thiết kế.

| Mục | Giá trị |
|---|---|
| Cách làm | Cài từng ứng viên vào **thư mục tạm ngoài repo** bằng `npm install --ignore-scripts`, chạy với bộ tệp mẫu tự sinh (dữ liệu giả), mỗi lần đọc là một tiến trình riêng có đo thời gian và bộ nhớ đỉnh (RSS) |
| Môi trường đo | Windows, Node 24.15.0 (dự án yêu cầu `>=24.11.0 <25`), npm 11.12.1, giới hạn heap 512 MB |
| Nguồn lỗ hổng | `npm audit --omit=dev` và cơ sở dữ liệu OSV (tra theo đúng tên gói + phiên bản), ngày 2026-12-07 |
| Bằng chứng chạy lại được | `backend/docs/evidence/file-readers-20261207/`: kịch bản sinh tệp mẫu, kịch bản đo, lệnh chạy, phiên bản môi trường, nhật ký `results.txt` (lần chạy 08/12/2026) |
| Chặn mạng khi đo | `http`, `https`, `fetch` bị thay bằng hàm ném lỗi và ghi lại; **không thư viện nào gọi mạng** trong mọi phép thử |

## 1. Kết luận và đề xuất

| Loại tệp | Đề xuất | Dự phòng | Không dùng |
|---|---|---|---|
| Mở tệp nén + đọc XML (nền cho Word và Excel) | `yauzl` 3.4.0 + `sax` 1.6.1 | — | — |
| Word `.docx` | Bộ đọc tự viết trên `yauzl` + `sax` | `mammoth` 1.13.1 | — |
| Excel `.xlsx` | Bộ đọc tự viết trên `yauzl` + `sax` (**đổi so với nghiên cứu sơ bộ**) | SheetJS CE 0.20.3 (tải từ trang tác giả) | `read-excel-file`, `xlsx` trên npm, `exceljs` |
| PDF có chữ | `unpdf` 2.2.3 (**đổi so với nghiên cứu sơ bộ**) | `pdfjs-dist` 6.5.438 | `pdf-parse` |

Nếu Owner duyệt đúng đề xuất, F-2 thêm **3 gói chạy thật** (`yauzl`, `sax`, `unpdf`; kéo theo thêm 1 gói `pend`) và **2 gói kiểu chỉ dùng lúc phát triển** (`@types/yauzl` 3.4.0, `@types/sax` 1.2.7 — hai thư viện này không kèm kiểu TypeScript).

Hai điểm đổi so với nghiên cứu sơ bộ, đều do kết quả đo:

1. **`read-excel-file` không đạt đặc tả.** Nó chỉ trả mảng giá trị: không có vùng ô gộp, không có cờ trang tính ẩn / hàng ẩn, không có chữ hiển thị của ô (đặc tả mục 4.1 yêu cầu cả ba). Một tệp 5 KB tự khai có ô ở `XFD1048576` làm nó **hết bộ nhớ và sập tiến trình** sau khoảng 0,6 giây.
2. **`pdfjs-dist` kéo theo thành phần biên dịch sẵn.** Cài mặc định mang theo `@napi-rs/canvas` (gói gốc, 37 MB) và thư viện thử nạp nó ngay khi khởi động. Đọc chữ không cần thành phần này. Bỏ nó cần cờ `--omit=optional` cho cả lệnh cài của dự án, tức là đổi cách cài đặt chung. `unpdf` đóng gói cùng lõi PDF.js 6.5.438 (theo tài liệu của nó) mà không có thành phần gốc.

**Việc cần Owner quyết** (ngoài việc duyệt từng gói):

- Quyết định số 1 của đặc tả là "dùng thư viện có sẵn cho cả ba loại". Phương án đề xuất cho Word và Excel dùng thư viện có sẵn cho việc mở tệp nén và đọc XML, còn phần ghép thành bảng / đoạn là mã của dự án (ước lượng vài trăm dòng mỗi loại, có bài kiểm). Nếu Owner muốn giữ đúng nghĩa hẹp của quyết định số 1 thì chọn cột "Dự phòng".
- `sax` dùng giấy phép **BlueOak-1.0.0**: cho phép dùng thương mại, không yêu cầu công khai mã, nhưng ít gặp hơn MIT.

## 2. Tám tiêu chí của Owner

### 2.1. Bảo mật, CVE, giấy phép, phụ thuộc, khả năng bảo trì

Số gói đếm bằng cài đặt thật (`npm ls --all`). "Người duy trì" là số tài khoản có quyền phát hành trên registry.

| Gói | Giấy phép | Tổng số gói cài | Dung lượng | `npm audit` | OSV (bản này) | Lỗ hổng cũ đã vá | Người duy trì | Bản gần nhất |
|---|---|---|---|---|---|---|---|---|
| `yauzl` 3.4.0 | MIT | 2 (thêm `pend` 1.2.0, MIT) | dưới 1 MB (chung với `sax`) | 0 | 0 | GHSA-gmq8-994r-jv83, vá từ 3.2.1 | 2 | 06/2026 |
| `sax` 1.6.1 | BlueOak-1.0.0 | 1 | như trên | 0 | 0 | không có | 1 | 07/2026 |
| `unpdf` 2.2.3 | MIT | 1 | 4 MB | 0 | 0 | không có | 1 | 11/2026 |
| `pdfjs-dist` 6.5.438 | Apache-2.0 | 3 mặc định (có `@napi-rs/canvas` + bản gốc theo hệ điều hành, MIT); 1 nếu bỏ gói tuỳ chọn | 75 MB mặc định; 38 MB nếu bỏ gói tuỳ chọn | 0 | 0 | 3 advisory, bản vá mới nhất là 6.2.108 (GHSA-hq66-cqwq-w95j) | 5 | 11/2026 |
| `mammoth` 1.13.1 | BSD-2-Clause | 23 (gồm `jszip`, `@xmldom/xmldom`, `underscore`; có gói ghi giấy phép "BSD", "PSF-2.0", "(MIT OR GPL-3.0-or-later)", "(MIT AND Zlib)") | 7 MB | 0 | 0 | GHSA-rmjr-87wv-gf87, vá từ 1.11.0 | 1 | 05/12/2026 |
| SheetJS CE 0.20.3 (tệp `.tgz` từ trang tác giả, 2,4 MB) | Apache-2.0 | 1 | 8 MB | 0 | **2** (xem ghi chú) | — | ngoài registry | 07/2024 |
| `read-excel-file` 9.3.24 | MIT | 7 (`fflate`, `saxen`, `unzipper-esm`, `worker-f`, `graceful-fs`, `node-int64`; một gói BlueOak-1.0.0) | 6 MB | 0 | 0 | không có | 1 | 06/12/2026 |
| `xlsx` 0.18.5 (npm) | Apache-2.0 | 9 | 15 MB | **1 High, không có bản vá** | 2 | — | — | 2022 |
| `exceljs` 4.4.0 | MIT | 193 | 46 MB | **7 Moderate** (`glob`, `uuid` kéo theo) | — | — | — | 2023 |

Ghi chú:

- **SheetJS CE:** OSV gắn GHSA-4r6h-8v6p-xvw6 và GHSA-5pgg-2g8v-p4x9 cho mọi phiên bản tên `xlsx` vì tác giả không phát hành bản vá lên npm. Tác giả công bố đã vá ở 0.19.3 và 0.20.2; báo cáo này **chưa tự kiểm chứng** bản vá. Hệ quả thực tế: công cụ quét theo tên gói sẽ báo đỏ thường trực, còn `npm audit` thì không theo dõi được gói cài từ địa chỉ ngoài. Hơn hai năm chưa có bản mới.
- **`read-excel-file`:** 169 bản phát hành, 3 bản trong 2 ngày gần nhất; gói kéo theo `fflate` 0.8.4 phát hành **đúng ngày đo** và được lấy tự động qua khoảng `^0.8.3`. Nhịp này làm tăng rủi ro chuỗi cung ứng nếu không ghim.
- **`unpdf`:** là bản đóng gói lại PDF.js bởi bên thứ ba. Chưa đối chiếu từng byte với bản của Mozilla; bản vá bảo mật của PDF.js đến chậm hơn một nhịp so với `pdfjs-dist`.
- Cả ba gói đề xuất đều ít người duy trì (1–2). Giảm rủi ro: ghim phiên bản chính xác, giữ mã băm trong lockfile, không nâng tự động, chờ ít nhất vài ngày sau khi có bản mới.

### 2.2. Tiếng Việt, bảng biểu, ô gộp, tài liệu HVAC

Tệp mẫu mô phỏng yêu cầu báo giá HVAC: tên thiết bị có dấu, ký hiệu `Ø`, `×`, `m³/h`, `m²`, số kiểu Việt (`24.000 BTU`, `0,71 mm`, `85,5`), tiêu đề hai tầng, ô gộp ngang và dọc, dòng nhóm, nhiều trang tính, trang tính ẩn, hàng ẩn, ô công thức.

| Phép thử | `yauzl`+`sax` tự viết | SheetJS CE | `read-excel-file` | `mammoth` | `unpdf` / `pdfjs-dist` |
|---|---|---|---|---|---|
| Chữ tiếng Việt và ký hiệu | Đúng từng ô | Đúng | Đúng | Đúng | Đúng |
| Số trong Excel giữ giá trị gốc (`85.5`, `1000`) | Có | Có, kèm chữ hiển thị | Có | — | — |
| 8 vùng ô gộp | **Đủ 8** | **Đủ 8** | **Không trả** | — | — |
| Trang tính ẩn / hàng ẩn | Có / có | Có / có | Không / không | — | — |
| Địa chỉ ô gốc (`B7`) | Có | Có | Chỉ suy từ chỉ số mảng | — | — |
| Ô công thức chưa có giá trị lưu sẵn | Nhận ra, gắn cờ | Nhận ra | Trả `null` | — | — |
| Bảng Word 7 hàng, ô gộp 3 cột | Đúng thứ tự, có số ô gộp | — | — | Đúng thứ tự, ra HTML, mất số thứ tự khối | — |
| Bảng PDF | — | — | — | — | Chữ đúng; dựng lại được hàng theo toạ độ (thử với `pdfjs-dist`), cột ở mức "cố gắng tốt nhất" |

Giới hạn của phép thử: **mới thử với tệp tự sinh**, chưa thử tệp thật của khách (không đưa tệp thật vào repo công khai). Chữ hiển thị theo định dạng số của ô: bản thử `t3.cjs` đọc được bảng định dạng bằng `yauzl` + `sax` và khớp SheetJS ở 7/10 ô của tệp mẫu 16, 1 ô khác theo chủ ý (ngày), 2 mã định dạng chưa hỗ trợ; bảng đối chiếu và tiêu chí F-2 ở mục C.4 của tài liệu thiết kế. Số trong Word và PDF là chữ (`"85,5"`, `"1.000"`), đúng như đặc tả mục 7.5 đã lường: không chắc thì gắn "cần kiểm".

### 2.3. Phân biệt PDF văn bản và PDF quét

| Tệp | Kết quả |
|---|---|
| PDF gõ sẵn, 2 trang | Mỗi trang 27 mẩu chữ, 391 ký tự |
| PDF quét toàn bộ, 2 trang | Mỗi trang **0 ký tự** → gắn "trang ảnh quét, chưa đọc được" |
| PDF lẫn (trang 2 là ảnh) | Trang 1 và 3 có chữ, trang 2 = 0 ký tự; phân biệt được **theo từng trang** |
| Tệp văn bản đổi đuôi `.pdf`, tệp hỏng | Lỗi `Invalid PDF structure`, không đoán nội dung |

Cả `unpdf` và `pdfjs-dist` cho cùng kết quả. Ngưỡng "gần như không có chữ" do mã của dự án đặt (F-2).

### 2.4. Bom nén, tệp giả định dạng, quá tải bộ nhớ, quá giờ

| Tệp xấu | `yauzl`+`sax` tự viết | SheetJS CE | `read-excel-file` | `mammoth` |
|---|---|---|---|---|
| Bom nén: 1 MB nở thành 1 GB | **Từ chối sau 3 ms, 51 MB**, nhờ đọc mục lục trước khi giải nén | Giải nén hết: **1.096 MB**, 2,2 giây, rồi báo lỗi | Giải nén hết: **1.109 MB**, 2,2 giây, rồi báo lỗi | Chưa thử; dùng `jszip`, không có tuỳ chọn giới hạn |
| Tự khai ô ở `XFD1048576` (5 KB) | Đọc bình thường, bỏ 1 ô ngoài trần, 12 ms | Đọc bình thường khi đặt `sheetRows`, 90 ms | **Hết bộ nhớ, sập** (mã thoát 134) | — |
| Tệp chương trình đổi đuôi `.xlsx` | Từ chối (`NOT_ZIP`) | **Nhận và đọc như văn bản** | Từ chối | Từ chối |
| Tệp cắt cụt | Từ chối | Từ chối | Từ chối | Từ chối |
| XML có `DOCTYPE` + thực thể lồng nhau ("billion laughs") | Từ chối ngay khi gặp `DOCTYPE` | — | — | Báo lỗi, không nở thực thể |
| XML có thực thể trỏ tệp trên máy (XXE) | Từ chối; `sax` không nạp thực thể ngoài | — | — | Báo lỗi, không đọc tệp |

Thời gian và bộ nhớ đỉnh với tệp hợp lệ:

| Tệp | `yauzl`+`sax` | SheetJS CE | `read-excel-file` | `mammoth` | `unpdf` | `pdfjs-dist` |
|---|---|---|---|---|---|---|
| Excel 5.000 hàng × 20 cột (376 KB) | 820 ms, 98 MB | 480 ms, 132 MB | 325 ms, 94 MB | — | — | — |
| Excel ô gộp, 4 trang tính | 14 ms, 55 MB | 97 ms, 79 MB | 109 ms, 61 MB | — | — | — |
| Word có bảng | 20 ms, 58 MB | — | — | 203 ms, 88 MB | — | — |
| PDF 2 trang | — | — | — | — | 105 ms, 72 MB | 139 ms, 78 MB |
| PDF 60 trang | — | — | — | — | 173 ms, 77 MB | 293 ms, 84 MB |

PDF cố ý gây quá tải, đọc trực tiếp (thêm ở vòng 2). Cả hai tệp đều dưới 10 MB và chỉ có 1 trang, tức là **lọt qua mọi giới hạn về dung lượng và số trang**:

| Tệp | `unpdf` | `pdfjs-dist` |
|---|---|---|
| 1 trang, 1 MB, luồng nén nở thành 1 GB khoảng trắng | **2.185 MB**, 5–8 giây, trả 0 ký tự | **2.193 MB**, 5–8 giây, trả 0 ký tự |
| 1 trang, 0,6 MB, 200 MB lệnh vẽ chữ | **Sập tiến trình** (mã thoát 134, hết bộ nhớ) | **Sập tiến trình** (mã thoát 134) |

Luồng phụ (`worker_threads`) **không có** tiến trình con (`wk.cjs`):

- Vòng lặp vô hạn trong luồng phụ: bị huỷ đúng hạn (đặt 2.000 ms, huỷ sau 2.003 ms), tiến trình chính vẫn chạy.
- Luồng phụ hết heap (trần 256 MB): Node báo `ERR_WORKER_OUT_OF_MEMORY`, tiến trình chính vẫn chạy.
- **Trần heap của luồng phụ không chặn được bộ nhớ ngoài heap:** SheetJS đọc bom nén trong luồng phụ có trần 256 MB vẫn đẩy bộ nhớ cả tiến trình lên **2.116 MB**. Luồng phụ dùng chung tiến trình với CRM, nên **luồng phụ không phải là cách ly**. Kết luận "chạy trong luồng phụ có trần heap" của bản vòng 1 là sai và đã được thay ở mục 3.

Cách ly bằng **tiến trình con** có canh bộ nhớ toàn tiến trình (`iso.cjs`; trần RSS 300 MB, hạn 20 giây):

| Tệp | Thư viện | Tiến trình con bị dừng ở | Sau | Bộ nhớ đỉnh của tiến trình cha |
|---|---|---|---|---|
| Bom nén | SheetJS CE | 307 MB | 567 ms | 52 MB |
| Bom nén | `read-excel-file` | 320 MB | 567 ms | 52 MB |
| Tự khai ô ở `XFD1048576` | `read-excel-file` | 312 MB | 349 ms | 52 MB |
| PDF 1 GB khoảng trắng | `unpdf` | 304 MB | 525 ms | 52 MB |
| PDF 200 MB lệnh vẽ chữ | `unpdf` | 301 MB | 533 ms | 52 MB |
| Ba tệp hợp lệ (Excel ô gộp, PDF 60 trang, Word có bảng) | SheetJS CE, `unpdf`, bản thử | Không dừng; đỉnh 68–94 MB | 95–238 ms | 52 MB |

Với mọi lựa chọn thư viện, bước **đọc mục lục tệp nén và từ chối theo kích thước khai báo, đồng thời đếm byte thật khi giải nén** vẫn bắt buộc và phải chạy trước khi đưa tệp cho bất kỳ thư viện nào. Với PDF không có bước tương đương, nên cách ly bằng tiến trình con là lớp chặn duy nhất đã đo được.

Chưa thử: tệp Excel / Word có mật khẩu (dự kiến từ chối theo chữ ký đầu tệp), PDF có mật khẩu, `mammoth` với bom nén, các dạng PDF gây quá tải khác (luồng nén lồng nhiều tầng, phông và ảnh nhúng cỡ lớn, vòng tham chiếu). Các ca này thuộc bài kiểm của F-2.

### 2.5. CommonJS / ESM

Backend build `module: commonjs`.

| Gói | Kiểu gói | `require()` từ CommonJS trên Node 24.15 | `import()` động |
|---|---|---|---|
| `yauzl`, `sax`, `mammoth`, SheetJS CE | CommonJS | Được | Được |
| `read-excel-file` | Có cả hai (`./node` → `.cjs`) | Được | Được |
| `unpdf` | Chỉ ESM | **Được** (đo: 101 ms) | Được |
| `pdfjs-dist` (`legacy/build/pdf.mjs`) | Chỉ ESM | **Được** (đo: 141 ms) | Được |

Node 24 cho `require()` nạp gói ESM không có `await` ở tầng trên cùng, nên **không cần đổi cấu hình build**. Chưa kiểm: bộ chạy bài kiểm (Jest) của dự án có nạp được gói chỉ-ESM không. Thiết kế cách ly (mục 3 điểm 6) làm cho thư viện PDF chỉ được nạp trong tiến trình con, không trong tiến trình của Jest; kế hoạch kiểm chứng Linux, Node, CommonJS / ESM và Jest ở mục C.5 của tài liệu thiết kế.

Phiên bản Node trên máy chủ thật **chưa kiểm** (cần đăng nhập máy chủ, chưa được phép trong PR này). Mọi phép đo **mới chạy trên Windows**; chưa có số đo trên Linux.

### 2.6. Chèn lệnh từ nội dung tài liệu

Tệp mẫu đặt cùng một câu chèn lệnh ở: ô Excel, chú thích ô, **tên trang tính**, thuộc tính tiêu đề của Excel / Word / PDF, đoạn văn Word, dòng chữ PDF.

- Mọi thư viện chỉ **trả câu đó ra như chữ**; không thư viện nào thực thi, gọi mạng hay ghi tệp.
- Điều rút ra cho F-2 / F-4: tên trang tính và siêu dữ liệu tệp cũng là dữ liệu không tin cậy, phải đi cùng lớp "tài liệu tham khảo" như nội dung ô. Bản tự viết không đọc chú thích ô và thuộc tính tệp, nên hai đường này không tồn tại; SheetJS và `pdfjs-dist` có trả tiêu đề tệp, nếu dùng thì không đưa vào lời gọi AI.
- Lớp chặn chính vẫn ở bước AI (đặc tả mục 7): lời gọi không có công cụ, khuôn đầu ra cố định, backend đối chiếu từng dòng với tệp gốc. Thư viện đọc tệp không làm yếu lớp này.

### 2.7. Không gửi dữ liệu Restricted ra nhà cung cấp AI

- Bộ đọc tệp là mã thuần: nhận byte, trả bản trích; không chạm cơ sở dữ liệu, không gọi mạng (đã đo: 0 lời gọi mạng ở mọi phép thử, kể cả PDF — không tải phông, bảng mã hay ảnh từ ngoài).
- Dữ liệu vào lời gọi AI của luồng này chỉ gồm bản trích của tệp khách và danh sách cột của loại báo giá; không có gì lấy từ cơ sở dữ liệu của CRM.
- **Sửa ở vòng 2:** bản vòng 1 viết giá nhập, biên lợi nhuận, dữ liệu tài chính "không có đường vào". Câu đó **sai**: chúng có thể nằm trong **chính nội dung tệp** (nhân viên tải nhầm báo giá nhà cung cấp, bảng tính nội bộ, trang tính ẩn). Bộ đọc tệp không tự chặn được việc này và không thư viện nào làm thay. Lớp chặn là **cổng kiểm trước khi gửi AI**, mặc định từ chối khi không xác định được mức độ nhạy cảm; thiết kế và bài kiểm nghiệm thu ở mục C.1 của tài liệu thiết kế.

### 2.8. Không tự ghi dữ liệu nghiệp vụ

Không thư viện nào có khả năng ghi vào cơ sở dữ liệu của CRM. Bộ đọc và bước đề xuất không ghi bảng nghiệp vụ; dòng đề xuất chỉ vào báo giá khi nhân viên tự bấm Lưu (đặc tả mục 3 và 7.6). Phần ghi "đề xuất và kết quả" của Bổ sung BS-2 là bảng riêng, đến ở PR `db/` riêng.

## 3. Biện pháp an toàn bắt buộc, áp cho mọi lựa chọn

1. Nhận diện loại tệp bằng chữ ký đầu tệp, không tin đuôi tệp (SheetJS nhận cả tệp không phải Excel).
2. Với tệp nén: đọc mục lục trước; đặt trần số tệp con, dung lượng khai báo từng tệp con và tổng; khi giải nén đếm byte thật và dừng khi vượt; không giải nén ra đĩa.
3. Với XML: từ chối `DOCTYPE`; đặt trần độ sâu thẻ.
4. Với Excel: không cấp bộ nhớ theo kích thước tệp tự khai; bỏ ô ngoài trần hàng / cột; không tính lại công thức.
5. Với PDF: không dựng hình; đặt trần số trang.
6. **Mỗi lượt đọc chạy trong một tiến trình con riêng**, có canh bộ nhớ toàn tiến trình (RSS), trần heap và hạn giờ cứng; quá thì tiến trình con bị dừng. Luồng phụ trong cùng tiến trình **không đủ** (mục 2.4). Tiến trình con không nhận biến môi trường của backend. Canh RSS **không phải giới hạn bộ nhớ cứng**: tính năng mặc định tắt, và chỉ được bật trên production khi tiến trình con đã chạy dưới giới hạn bộ nhớ ở mức hệ điều hành (mục C.2.4a của tài liệu thiết kế).
7. Giới hạn số tiến trình đọc đồng thời của cả máy chủ, có hàng chờ ngắn và giới hạn nhịp theo người dùng.
8. Với PDF: thêm trần số ký tự mỗi trang và cả tệp; trần dung lượng bản trích trả về.
9. Bản trích không được gửi cho nhà cung cấp AI khi chưa qua cổng kiểm (mục 2.7). Cột và khối chưa xác định vai trò mặc định không gửi; kết quả quét từ khoá âm tính không được coi là bằng chứng an toàn.
10. Ghim phiên bản chính xác, giữ mã băm trong lockfile.

Chi tiết điểm 6–9, các con số đề xuất và tiêu chí nghiệm thu F-2: mục C.1, C.2 và C.7 của tài liệu thiết kế.

## 4. Giới hạn của báo cáo này

- Tệp mẫu đều tự sinh; chưa có tệp thật của khách.
- Bản đọc Excel / Word tự viết dùng để đo là **bản thử** (`t2.cjs`, `t3.cjs`, phép thử `docx` trong `t.cjs`), chưa phải mã sẽ nộp ở F-2. Những yêu cầu của đặc tả mà bản thử chưa đạt được liệt kê ở mục C.4.2 của tài liệu thiết kế.
- **Mới đo trên Windows**; máy chủ và CI chạy Linux, con số thời gian và bộ nhớ có thể khác, cách tính RSS và cách dừng tiến trình cũng có thể khác.
- Cách ly bằng tiến trình con mới được đo bằng kịch bản thử; luồng canh đo mỗi 10 ms nên có thể vượt trần một đoạn (đo được tới 320 MB với trần 300 MB). Chưa có giới hạn bộ nhớ ở mức hệ điều hành; việc đó cần đổi cấu hình máy chủ và Owner duyệt riêng.
- Chưa kiểm: bản vá của SheetJS CE, nội dung `unpdf` so với bản PDF.js gốc, Jest với gói chỉ-ESM, phiên bản Node và bộ nhớ của máy chủ, tệp có mật khẩu, `mammoth` với bom nén, các dạng PDF gây quá tải ngoài hai tệp đã thử.
- Kịch bản sinh tệp mẫu, kịch bản đo và nhật ký **có trong PR này** ở thư mục bằng chứng. Tệp mẫu nhị phân không đưa vào repo (sinh lại bằng kịch bản); bộ tệp mẫu chính thức và bài kiểm tự động vào repo ở F-2.

## 5. Rollback

PR chỉ thêm hai tệp tài liệu và thư mục bằng chứng `backend/docs/evidence/file-readers-20261207/` (kịch bản đo và nhật ký, không được ứng dụng hay CI dùng). `git revert` là đủ; không có phụ thuộc, migration hay dữ liệu.
