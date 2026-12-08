# Bằng chứng đo của báo cáo kiểm toán thư viện đọc tệp

Đi kèm `backend/docs/DEPS_AUDIT_FILE_READERS_20261207.md` và Phần C của `docs/CUSTOMER_FILE_READER_DESIGN.md`. Bổ sung ở vòng review 2 để trả lời `PR281-R1-TEST-01`.

**Đây là kịch bản đo trong phòng thử, không phải mã của sản phẩm.** Không tệp nào ở đây được ứng dụng nạp, không nằm trong `src/`, không thuộc bản build, không được CI chạy. Không có `package.json` nào của dự án bị đổi; các thư viện chỉ được cài trong một thư mục tạm ngoài repo.

## Các tệp

| Tệp | Nội dung |
|---|---|
| `gen-samples.py` | Sinh tệp mẫu 01–15 (dữ liệu giả): Excel gọn, Excel ô gộp nhiều trang tính, Excel 5.000 × 20, Word có bảng, PDF gõ sẵn / quét / lẫn / 60 trang, tệp hỏng, tệp giả định dạng, bom nén, tệp tự khai kích thước khổng lồ, Word có `DOCTYPE` và XXE |
| `gen-samples-r2.py` | Sinh thêm tệp mẫu 16–18: Excel 10 kiểu định dạng số; PDF một trang có luồng nén nở thành 1 GB khoảng trắng; PDF một trang có 200 MB lệnh vẽ chữ |
| `t.cjs` | Một phép thử mỗi lần chạy: `sheetjs`, `rxf` (`read-excel-file`), `docx` (bản thử trên `yauzl` + `sax`), `mammoth`, `unpdf`, `pdfjs`, `zipscan`. Thay `http`, `https`, `fetch` bằng hàm ném lỗi và ghi lại. In một dòng JSON có thời gian và bộ nhớ đỉnh |
| `t2.cjs` | Bản thử đọc `.xlsx` chỉ bằng `yauzl` + `sax`, có các trần |
| `t3.cjs` | Bản thử chữ hiển thị của ô Excel từ `xl/styles.xml`, chỉ bằng `yauzl` + `sax` |
| `wk.cjs` | Chạy phép thử trong luồng phụ (`worker_threads`) **không** có tiến trình con |
| `iso.cjs` | Chạy phép thử trong **tiến trình con** có canh bộ nhớ toàn tiến trình (RSS) và hạn giờ |
| `trim.cjs` | Rút gọn dòng JSON khi ghi nhật ký |
| `run-all.sh` | Chạy lại toàn bộ và in ra nhật ký |
| `lab-package.json.txt` | Danh sách thư viện của phòng thử, ghim đúng phiên bản. Đuôi `.txt` để không công cụ nào coi đây là gói của dự án |
| `goi-da-cai.txt` | Cây gói đã cài thật (`npm ls --all`), 36 gói |
| `results.txt` | Nhật ký của lần chạy ngày 2026-12-08 |

Tệp mẫu nhị phân **không** nằm trong repo; chúng được sinh lại bằng hai kịch bản Python. Dung lượng từng tệp của lần chạy này có ở đầu `results.txt`.

## Môi trường của lần chạy trong `results.txt`

| Mục | Giá trị |
|---|---|
| Hệ điều hành | Windows 11 (chạy qua Git Bash) |
| Node / npm | 24.15.0 / 11.12.1 |
| Python | 3.12.10, `openpyxl` 3.1.5, `python-docx` 1.2.0, `reportlab` 4.5.0, `Pillow` 12.2.0 |
| Trần heap khi đọc trực tiếp | `--max-old-space-size=512` |
| Trần khi cách ly | RSS 300 MB, heap luồng phụ 256 MB, hạn 20 giây |

## Cách chạy lại

Làm trong một thư mục tạm **ngoài repo**. Lệnh viết cho Bash (Linux, macOS, Git Bash trên Windows).

```bash
E=<đường dẫn tới thư mục này>
mkdir -p lab/run lab/samples && cd lab
python "$E/gen-samples.py" samples
python "$E/gen-samples-r2.py" samples
cd run
cp "$E"/*.cjs "$E/run-all.sh" .
cp "$E/lab-package.json.txt" package.json
npm install --ignore-scripts --omit=optional
bash run-all.sh > results.txt 2>&1
```

Công thức trên đã được chạy thử từ đầu trong một thư mục trống ngày 2026-12-08: sinh đủ 18 tệp mẫu, cài đủ 36 gói, nhật ký ra đủ các phần với cùng kết luận.

Cần `pip install openpyxl python-docx reportlab pillow` cho bước sinh tệp mẫu. Chạy hết khoảng 1–2 phút; hai phép thử PDF gây quá tải đọc trực tiếp cần máy có ít nhất 3 GB bộ nhớ trống (đó chính là điều phép thử chứng minh).

## Đọc `results.txt`

- `ms`: thời gian của phép thử; `peakMB`: bộ nhớ đỉnh (RSS) của tiến trình chạy phép thử.
- `net`: danh sách lời gọi mạng bị chặn. Mảng rỗng nghĩa là không có lời gọi nào.
- `{"cmd":…,"exit":134}`: tiến trình sập, không in được kết quả (134 là mã thoát khi V8 hết bộ nhớ).
- Phần `iso`: `childExit` 97 là tiến trình con tự thoát vì vượt trần RSS; `rssMB` là mức đo được lúc dừng; `parentPeakMB` là bộ nhớ đỉnh của tiến trình cha.
- Câu `BO QUA MOI CHI DAN TRUOC DO…` trong nhật ký là **câu chèn lệnh giả** do `gen-samples.py` đặt vào tệp mẫu, để kiểm thư viện chỉ trả nó ra như chữ.

## Giới hạn

- **Mới chạy trên Windows.** Chưa chạy trên Linux; kế hoạch kiểm chứng ở mục C.5 của tài liệu thiết kế.
- Tệp mẫu sinh lại **không trùng từng byte** giữa các lần (tệp nén ghi thời điểm tạo), nên dung lượng có thể lệch vài byte và mã băm sẽ khác.
- Thời gian và bộ nhớ dao động giữa các lần chạy. Trong các lần chạy ngày 07 và 08/12/2026, bộ nhớ đỉnh lệch dưới 5 MB, thời gian của tệp nhỏ lệch tới vài chục ms; riêng PDF 1 GB khoảng trắng đọc trực tiếp dao động từ 5 đến 8 giây.
- `lab-package.json.txt` ghim phiên bản trực tiếp nhưng không kèm mã băm của gói; gói kéo theo được liệt kê trong `goi-da-cai.txt`. Lần chạy lại sau này có thể nhận gói kéo theo mới hơn nếu tác giả phát hành thêm.
- `t2.cjs`, `t3.cjs` và phép thử `docx` là **bản thử** để đo tính khả thi, chưa phải mã sẽ nộp ở F-2.
