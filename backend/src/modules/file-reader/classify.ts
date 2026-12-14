import { LIMITS } from './limits';
import type { Cell, ColumnClass, ColumnInfo, ColumnRole, Row } from './types';

// Nhận diện dòng tiêu đề và phân loại sơ bộ từng cột (mục C.1.2 điểm 3, 4, 6 của tài liệu thiết kế).
// Đây là NGUỒN DUY NHẤT của danh sách từ khoá; cổng kiểm F-4 và bộ quét dữ liệu học dùng lại, không viết hai nơi.
// Bộ đọc chỉ gắn cờ. Quyết định gửi hay không gửi cho AI thuộc cổng kiểm, không thuộc tệp này.

// Bỏ dấu tiếng Việt, về chữ thường, mọi ký tự không phải chữ / số thành một khoảng trắng.
export function normalizeForMatch(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

// Mục C.1.2 điểm 6. "bien ln" là cách viết tắt hay gặp của "biên lợi nhuận".
export const RESTRICTED_KEYWORDS: readonly string[] = [
  'gia von', 'gia nhap', 'gia mua', 'gia goc', 'gia dai ly', 'cost', 'bien loi nhuan', 'bien ln', 'loi nhuan',
  'lai gop', 'margin', 'markup', 'chiet khau noi bo', 'hoa hong', 'cong no', 'doanh thu', 'lai lo',
  'bang luong', 'so tai khoan',
];

// Mục C.1.2 điểm 1: dấu hiệu tài liệu nội bộ. Bộ đọc không dùng; xuất ra cho cổng kiểm.
export const INTERNAL_DOCUMENT_SIGNS: readonly string[] = [
  'noi bo', 'luu hanh noi bo', 'khong pho bien', 'confidential', 'internal use',
];

const MONEY_HEADERS: readonly string[] = [
  'don gia', 'thanh tien', 'gia', 'gia ban', 'gia tri', 'tri gia', 'tong', 'tong cong', 'tong tien', 'so tien',
  'vat', 'thue', 'chiet khau', 'giam gia', 'price', 'unit price', 'amount', 'total', 'discount', 'vnd', 'usd',
];

const ALLOWED_HEADERS: Readonly<Record<ColumnRole, readonly string[]>> = {
  ordinal: ['stt', 'tt', 'so tt', 'so thu tu', 'no', 'item', 'muc'],
  description: [
    'ten hang', 'ten hang hoa', 'ten san pham', 'ten vat tu', 'ten thiet bi', 'ten', 'hang muc', 'mo ta', 'dien giai',
    'noi dung', 'noi dung cong viec', 'san pham', 'vat tu', 'thiet bi', 'chung loai', 'description', 'hang hoa',
    'chi tiet',
  ],
  specification: ['quy cach', 'thong so', 'thong so ky thuat', 'dac tinh', 'tieu chuan', 'spec', 'specification', 'cong suat'],
  model: ['model', 'ma hang', 'ma san pham', 'ma hieu', 'ky hieu', 'ma', 'code', 'part no'],
  brand: ['hang', 'hang san xuat', 'nha san xuat', 'nhan hieu', 'thuong hieu', 'brand'],
  origin: ['xuat xu', 'nuoc san xuat', 'origin'],
  unit: ['dvt', 'don vi', 'don vi tinh', 'dv', 'unit'],
  quantity: ['so luong', 'sl', 'khoi luong', 'kl', 'qty', 'quantity'],
  dimension: ['kich thuoc', 'chieu dai', 'chieu rong', 'chieu cao', 'duong kinh', 'dai', 'rong', 'cao', 'size', 'dimension'],
  note: ['ghi chu', 'note', 'remark', 'remarks', 'yeu cau'],
};

function hasPhrase(normalized: string, phrase: string): boolean {
  if (` ${normalized} `.includes(` ${phrase} `)) return true;
  // Cụm nhiều từ viết liền ("giávốn") vẫn phải trúng; từ đơn thì chỉ trúng khi đứng riêng.
  return phrase.includes(' ') && normalized.replace(/ /g, '').includes(phrase.replace(/ /g, ''));
}

export function hasRestrictedKeyword(text: string): boolean {
  const n = normalizeForMatch(text);
  return n !== '' && RESTRICTED_KEYWORDS.some((k) => hasPhrase(n, k));
}

// Chữ có số kèm đơn vị tiền (mục C.1.2 điểm 5a): "1.200.000 đ", "15 triệu", "$1,200", "1,2 tỷ".
const MONEY_TEXT = /(\d[\d.,]*\s*(đ|₫|vnd|vnđ|usd|eur|triệu|trieu|tỷ|tỉ|ty)(?![\p{L}\d]))|([$₫€£¥]\s*\d)|(\d\s*[$₫€£¥])/iu;

export function isMoneyText(text: string): boolean {
  return MONEY_TEXT.test(text);
}

export interface HeaderClass {
  cls: ColumnClass;
  role?: ColumnRole;
}

export function classifyHeader(text: string): HeaderClass {
  const n = normalizeForMatch(text);
  if (n === '') return { cls: 'unknown' };
  if (RESTRICTED_KEYWORDS.some((k) => hasPhrase(n, k))) return { cls: 'restricted' };
  let best: { role: ColumnRole; len: number } | undefined;
  for (const role of Object.keys(ALLOWED_HEADERS) as ColumnRole[]) {
    for (const term of ALLOWED_HEADERS[role]) {
      if ((!best || term.length > best.len) && ` ${n} `.includes(` ${term} `)) best = { role, len: term.length };
    }
  }
  const money = MONEY_HEADERS.filter((k) => ` ${n} `.includes(` ${k} `)).reduce((m, k) => Math.max(m, k.length), 0);
  // "Đơn giá" là tiền dù có chữ "đơn"; "Đơn vị" là đơn vị. Cụm dài hơn thắng; bằng nhau thì coi là tiền.
  if (money > 0 && (!best || money >= best.len)) return { cls: 'money' };
  if (best) return { cls: 'allowed', role: best.role };
  return { cls: 'unknown' };
}

const isHeaderLike = (cell: Cell): boolean =>
  cell.rawType === 'string' && cell.text.trim() !== '' && cell.text.length <= 80;

// Ô nhãn kiểu biểu mẫu ("Khách hàng:", "Báo giá bởi:") thuộc khối thông tin đầu trang, không phải tiêu đề cột.
const isFormLabel = (cell: Cell): boolean => /[:：]\s*$/.test(cell.text);

// Đếm số tiêu đề KHÁC NHAU trúng từ vựng: ô tiêu đề tài liệu gộp ngang cả bảng lặp một chữ ở mọi cột chỉ tính một lần.
function rowKnownCount(row: Row): number {
  const seen = new Set<string>();
  for (const c of row.cells) {
    if (isHeaderLike(c) && !isFormLabel(c) && classifyHeader(c.text).cls !== 'unknown') seen.add(normalizeForMatch(c.text));
  }
  return seen.size;
}

const allTextRow = (row: Row): boolean =>
  row.cells.some((c) => c.text.trim() !== '') && row.cells.every((c) => c.text.trim() === '' || isHeaderLike(c));

function columnLetter(col: number): string {
  let s = '';
  for (let n = col + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

export interface HeaderDetection {
  headerRows: number[];
  columns: ColumnInfo[];
}

// Tìm dòng tiêu đề trong các hàng đầu của bảng: hàng toàn chữ có nhiều tiêu đề khác nhau trúng từ vựng nhất (ít nhất hai);
// bằng nhau thì lấy hàng trên. Hàng toàn chữ liền trên / liền dưới có ô trúng từ vựng hoặc là ô gộp được coi là tầng tiêu đề thứ hai.
export function detectHeader(
  rows: Row[],
  columnCount: number,
  opts: { letters?: boolean; hiddenColumns?: ReadonlySet<number> } = {},
): HeaderDetection {
  const scan = rows.slice(0, LIMITS.maxHeaderScanRows);
  // Lấy hàng trúng nhiều nhất chứ không lấy hàng đầu tiên: khối "Khách hàng / Dự án / Hạng mục" phía trên bảng
  // có thể trúng hai từ, còn dòng tiêu đề thật (STT, Tên hàng, ĐVT, Số lượng, Đơn giá…) trúng nhiều hơn.
  let at = -1;
  let most = 1;
  scan.forEach((r, i) => {
    if (!allTextRow(r)) return;
    const k = rowKnownCount(r);
    if (k > most) {
      most = k;
      at = i;
    }
  });
  const tiers: Row[] = [];
  if (at >= 0) {
    const above = scan[at - 1];
    if (above && above.n === scan[at].n - 1 && allTextRow(above) && (rowKnownCount(above) > 0 || above.cells.some((c) => c.mergedFrom))) {
      tiers.push(above);
    }
    tiers.push(scan[at]);
    const below = scan[at + 1];
    // Tầng dưới chỉ được nhận khi tầng trên có ô gộp ngang và hàng dưới không có chữ số nào:
    // trong bảng Word mọi ô đều là chữ, nên thiếu điều kiện này thì dòng hàng đầu tiên có thể bị nuốt làm tiêu đề.
    const merged = scan[at].cells.some((c) => c.mergedFrom);
    if (below && below.n === scan[at].n + 1 && merged && allTextRow(below) && rowKnownCount(below) > 0 && !below.cells.some((c) => /\d/.test(c.text))) {
      tiers.push(below);
    }
  }
  const headerNs = new Set(tiers.map((r) => r.n));
  const columns: ColumnInfo[] = [];
  for (let col = 0; col < columnCount; col++) {
    const parts: string[] = [];
    for (const tier of tiers) {
      const text = tier.cells.find((c) => c.col === col)?.text.trim() ?? '';
      if (text && !parts.includes(text)) parts.push(text);
    }
    const classes = parts.map((p) => classifyHeader(p));
    let cls: ColumnClass = 'unknown';
    let role: ColumnRole | undefined;
    if (classes.some((c) => c.cls === 'restricted')) cls = 'restricted';
    else if (classes.some((c) => c.cls === 'money')) cls = 'money';
    else {
      const allowed = [...classes].reverse().find((c) => c.cls === 'allowed');
      if (allowed) {
        cls = 'allowed';
        role = allowed.role;
      }
    }
    // Cột có đa số ô dữ liệu mang định dạng tiền hoặc chữ kèm đơn vị tiền là cột tiền, dù tiêu đề nói gì.
    if (cls !== 'restricted') {
      const data = rows.filter((r) => !headerNs.has(r.n)).flatMap((r) => r.cells.filter((c) => c.col === col && c.text.trim() !== ''));
      const moneyCells = data.filter((c) => c.currency || c.flags?.includes('MONEY_TEXT')).length;
      if (data.length > 0 && moneyCells * 2 >= data.length) {
        cls = 'money';
        role = undefined;
      }
    }
    const info: ColumnInfo = { col, header: parts.join(' / '), cls };
    if (opts.letters) info.letter = columnLetter(col);
    if (role) info.role = role;
    if (opts.hiddenColumns?.has(col)) info.hidden = true;
    columns.push(info);
  }
  return { headerRows: tiers.map((r) => r.n), columns };
}
