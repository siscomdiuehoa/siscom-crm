// Giao diện (Owner 14/12/2026): mặc định SÁNG. Lưu trong localStorage khoá THEME_KEY.
// Bản trước tự ghi "system" ngay lần mở đầu (người dùng chưa chọn) => giá trị "system" cũ đọc thành Sáng.
// Người dùng chủ động chọn "Theo hệ thống" từ nay lưu là "auto" để phân biệt.
export const THEME_KEY = 'siscom-crm-theme';
export function readTheme(stored) {
  if (stored === 'light' || stored === 'dark') return stored;
  if (stored === 'auto') return 'system';
  return 'light';
}
export const storedTheme = (mode) => (mode === 'system' ? 'auto' : mode);
