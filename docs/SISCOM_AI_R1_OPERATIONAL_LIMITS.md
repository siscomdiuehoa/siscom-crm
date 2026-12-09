# SISCOM AI R1 — Giới hạn vận hành và tiêu chí thử tải trước khi bật Agent thật

Trả lời review PR #286 mã **PR286-R1-PERF-01** (P2, chấp nhận tạm). Tài liệu này chỉ đặt **giới hạn** và **điều kiện**. Nó không đổi mã R1-5b-1. Agent thật chưa được bật; việc bật cần Owner duyệt riêng. Mọi con số dưới đây là đề xuất để Owner chốt.

## 1. Hai chỗ đọc chưa giới hạn trong R1-5b-1

| Chỗ | Đang làm gì | Tăng theo |
|---|---|---|
| `PrismaConversationStore.listMessages` (`backend/src/modules/ai/store/config-store.ts`) | Đọc **toàn bộ** tin nhắn của một cuộc trò chuyện, theo `seq` tăng dần | Độ dài một cuộc trò chuyện |
| `loadUsageRows` trong `PrismaRunStore.begin` (`backend/src/modules/ai/store/run-store.ts`) | Đọc mọi `ai_run` từ đầu kỳ hạn mức dài nhất đang bật (ngày hoặc tháng), **trong lúc giữ khoá tư vấn** `siscom.ai.run.begin` | Số lượt toàn hệ thống trong kỳ |

Chỗ thứ hai nặng hơn vì mọi lượt mới đều phải xếp hàng sau khoá. Thời gian đọc lượt dùng cộng thẳng vào độ trễ khi bắt đầu mỗi lượt.

## 2. Giới hạn vận hành (đề xuất, Owner chốt trước khi bật)

| Mã | Giới hạn | Đề xuất | Cách giữ |
|---|---|---|---|
| L1 | Số tin nhắn tối đa đưa vào một lượt | 40 tin gần nhất | R1-5b-2: đọc theo `seq` giảm dần + `take`. Phần cũ hơn không gửi nhà cung cấp |
| L2 | Số tin nhắn tối đa của một cuộc trò chuyện | 400 | R1-5b-2: hết chỗ thì bắt mở cuộc trò chuyện mới |
| L3 | Số lượt toàn hệ thống trong một tháng | ≤ 20.000 (khoảng 30 người × 20 lượt/ngày × 30 ngày) | Hạn mức `GLOBAL / MONTH` với `max_runs` |
| L4 | Thời gian giữ khoá `begin` (p95) | ≤ 50 ms | Đo ở bài thử tải mục 3 |
| L5 | `txMaxWaitMs` / `txTimeoutMs` của lớp lưu trữ | Giữ mặc định hiện tại; quá hạn thì trả lỗi, không treo | Đã có trong `PrismaRunStore` |

Nếu bài thử tải không đạt L4 ở quy mô L3, phải làm một trong hai việc trước khi bật. Cách một: thêm bảng tổng hợp lượt dùng theo kỳ. Cách hai: thêm chỉ mục phủ trên `started_at`. Cả hai đều là **migration mới**, trình Owner riêng. Không tự thêm.

## 3. Tiêu chí thử tải (chạy trên DB tạm, dữ liệu giả, adapter giả — không gọi nhà cung cấp)

1. Nạp sẵn `ai_run` bằng 1,5 × L3 (30.000 lượt trong tháng hiện tại), trải đều theo ngày. Mỗi cuộc trò chuyện dài tới L2.
2. Hai tiến trình (hai pool) gọi `begin` → `close` song song, 20 luồng mỗi tiến trình, trong 5 phút.
3. Đạt khi **tất cả** đúng:
   - `begin` p95 ≤ 200 ms và p99 ≤ 500 ms; thời gian giữ khoá p95 ≤ L4;
   - không lần nào tổng phần giữ chỗ vượt trần (bài kiểm đồng thời hiện có, chạy với dữ liệu đã nạp);
   - không có lỗi chờ hoặc quá hạn giao dịch của Prisma khi tải ≤ 2 × mức bình thường;
   - đọc L1 tin nhắn p95 ≤ 50 ms với cuộc trò chuyện dài L2.
4. Ghi kết quả (máy, phiên bản PostgreSQL, số liệu) vào báo cáo nghiệm thu của bước bật Agent thật.

## 4. Thứ tự

- R1-5b-1 (PR #286): giữ nguyên mã. Có tài liệu này.
- R1-5b-2: L1, L2 (đọc có giới hạn) cùng lớp API.
- Trước khi bật Agent thật: Owner chốt L1–L5, chạy mục 3, đạt thì mới xin bật.
