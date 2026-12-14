// Bộ đọc tệp của khách (F-2): Excel, Word, PDF gõ sẵn -> bản trích có vị trí gốc.
// Mã phục vụ yêu cầu chỉ được dùng FileReaderRunner (mỗi lượt đọc một tiến trình con riêng, mục C.2.1);
// không gọi thẳng các bộ đọc bên trong. Chưa nối vào NestJS: điểm cuối, công tắc tính năng và giới hạn
// theo người dùng thuộc F-3; cổng kiểm trước khi gửi AI thuộc F-4.
export { FileReaderRunner } from './runner';
export type { RunDiagnostics, RunnerOptions } from './runner';
export { LIMITS } from './limits';
export { classifyHeader, hasRestrictedKeyword, INTERNAL_DOCUMENT_SIGNS, isMoneyText, normalizeForMatch, RESTRICTED_KEYWORDS } from './classify';
export { EXTRACT_VERSION } from './types';
export type * from './types';
