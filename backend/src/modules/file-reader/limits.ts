// Các trần của bộ đọc tệp (Phần A mục 5; Phần C mục C.2.2, C.2.3, C.7).
// Số nào ghi "em tự chọn ở F-2" là số chưa có trong tài liệu thiết kế; Owner đổi được.

const MB = 1024 * 1024;

export const LIMITS = {
  // Phần A mục 5.
  maxFileBytes: 10 * MB,
  maxSheets: 20,
  maxRowsPerSheet: 5000,
  maxPdfPages: 60,
  readTimeoutMs: 20_000,

  // Phần C mục C.7.
  childRssCapMb: 300,
  childHeapCapMb: 256,
  rssPollMs: 10,
  maxConcurrentReads: 2,
  maxQueuedReads: 5,
  queueWaitMs: 30_000,
  maxPdfCharsPerPage: 200_000,
  maxPdfCharsTotal: 2_000_000,
  maxExtractBytes: 5 * MB,

  // Em tự chọn ở F-2.
  maxColumnsPerSheet: 100,
  maxCellsPerFile: 200_000,
  maxZipEntries: 2000,
  maxZipEntryBytes: 64 * MB,
  maxZipTotalBytes: 128 * MB,
  maxXmlDepth: 64,
  maxSharedStrings: 500_000,
  maxCellTextChars: 2000,
  maxDocxBlocks: 20_000,
  maxHeaderScanRows: 30,
  // Trang PDF có chữ nhưng ít hơn chừng này ký tự nhìn thấy: vẫn giữ chữ, kèm cảnh báo "trang ít chữ"
  // (có thể là trang ảnh quét có vài chữ chèn thêm). Trang KHÔNG có chữ nào mới là trang ảnh quét.
  pdfSparsePageChars: 16,
} as const;

// Mã thoát của tiến trình con.
export const CHILD_EXIT = {
  ok: 0,
  rssExceeded: 97,
  badUsage: 64,
  // K7: Linux mà không tự nâng được oom_score_adj => không đọc tệp (child/oom.ts).
  oomGuard: 98,
} as const;
