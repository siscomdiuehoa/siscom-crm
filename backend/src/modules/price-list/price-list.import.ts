// Nạp bảng giá trên VPS (Owner 14/12/2026): lệnh chạy dưới giới hạn bộ nhớ của hệ điều hành (scripts/linux/price-list-import.sh),
// thay cho nút tải trên web khi production chưa bật bộ đọc tệp. Chỉ tạo bản NHÁP; Quản trị xem rồi bấm Áp dụng trên trang Bảng giá.
export interface ImportArgs { code: string; file: string; employeeCode: string }

const USAGE = 'Dung: price-list-import <MA_BANG_GIA> <tep.xlsx> <ma nhan vien, vd NV-0001>';

export function parseImportArgs(argv: readonly string[]): ImportArgs {
  if (argv.length !== 3) throw new Error(USAGE);
  const [code, file, employeeCode] = argv;
  if (!/^[A-Z0-9_]{2,30}$/.test(code)) throw new Error('Ma bang gia sai (chu in hoa, so, gach duoi; vd VRV_DAIKIN). ' + USAGE);
  if (!/\.xlsx$/i.test(file)) throw new Error('Bang gia phai la tep .xlsx. ' + USAGE);
  if (!/^[A-Z]{1,10}-\d{1,10}$/.test(employeeCode)) throw new Error('Ma nhan vien sai (vd NV-0001). ' + USAGE);
  return { code, file, employeeCode };
}

export function importTargetRefusal(dbName: string): string | null {
  return /^siscom_crm_(prod|staging|test_\d{8}_\d{6})$/.test(dbName) ? null : 'TU CHOI: chi nap bang gia vao siscom_crm_prod / siscom_crm_staging / ban thu (dang tro "' + dbName + '").';
}
