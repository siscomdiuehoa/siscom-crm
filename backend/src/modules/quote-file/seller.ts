import { normalizeForMatch, type TableBlock } from '../file-reader';

// Nhận ra thông tin của BÊN BÁO GIÁ / BÊN BÁN trong tệp (Owner chốt "Theo đề xuất" 11/12/2026): người lập báo giá, điện thoại và
// email của họ, và thông tin của chính công ty không bao giờ là khách. Dùng chung cho máy chủ tự tìm điện thoại / email (contacts.ts),
// cổng gửi AI (ai/quote-file/gate.ts: ô bên báo giá không rời máy chủ) và bộ đối chiếu câu trả lời (ô khách không nhận công ty mình).
// Hàm thuần: không ghi log, không lưu nội dung.

// Thông tin liên hệ CÔNG KHAI của công ty, như ở đầu mẫu in báo giá (frontend features/quotes/print/siscom-v1.jsx) và website.
export const OWN_COMPANY = {
  names: ['siscom'],
  emailDomains: ['siscom.vn'],
  phones: ['02423480777', '0969777854'],
  addresses: ['105 hoang van thai', '458 lien phuong'],
} as const;

// Nhãn mở đầu khối bên báo giá / bên bán (đã bỏ dấu, chữ thường).
const SELLER_LABELS: readonly string[] = [
  'bao gia boi', 'quotation by', 'quoted by', 'nguoi bao gia', 'nguoi lap', 'prepared by', 'ben ban', 'ben bao gia', 'don vi ban',
  'seller', 'vendor', 'nhan vien kinh doanh', 'nhan vien ban hang', 'salesperson', 'sales person', 'sales rep',
];
const MAX_LABEL_CHARS = 60;
const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.\p{L}{2,}/gu;
const PHONE_RUN = /(?:\+?84|0)(?:[\s.-]?\d){8,10}/g;

const hasSellerLabel = (text: string): boolean => {
  const n = ` ${normalizeForMatch(text)} `;
  return SELLER_LABELS.some((k) => n.includes(` ${k} `));
};
const isLabel = (text: string): boolean => /[:：]\s*$/.test(text.trim());
const isSellerLabelCell = (text: string): boolean => text.trim().length <= MAX_LABEL_CHARS && hasSellerLabel(text);

function normPhone(m: string): string {
  const d = m.replace(/\D/g, '');
  return d.startsWith('84') ? '0' + d.slice(2) : d;
}
export const isOwnPhone = (phone: string): boolean => (OWN_COMPANY.phones as readonly string[]).includes(normPhone(phone));
export function isOwnEmail(email: string): boolean {
  const d = email.toLowerCase().split('@')[1] ?? '';
  return OWN_COMPANY.emailDomains.some((x) => d === x || d.endsWith(`.${x}`));
}
export function isOwnCompanyText(text: string): boolean {
  const n = ` ${normalizeForMatch(text)} `;
  if (OWN_COMPANY.names.some((k) => n.includes(` ${k} `)) || OWN_COMPANY.addresses.some((k) => n.includes(` ${k} `))) return true;
  const s = text.normalize('NFKC');
  return (s.match(EMAIL) ?? []).some(isOwnEmail) || (s.match(PHONE_RUN) ?? []).some(isOwnPhone);
}

// Ô thuộc khối bên báo giá trong một bảng, khoá `${hàng}:${cột}`: từ ô nhãn ("Báo giá bởi:", "Quotation by"…) sang phải tới ô nhãn
// phía khách kế tiếp trong hàng đó, và các hàng liền dưới còn chữ ở cột nhãn. Chỉ xét phần phía trên dòng tiêu đề bảng (khối thông
// tin đầu trang); bảng không có dòng tiêu đề thì xét cả bảng.
export function sellerCellKeys(b: TableBlock): Set<string> {
  const top = b.headerRows.length ? Math.min(...b.headerRows) : Infinity;
  const rows = b.rows.filter((r) => r.n < top);
  const out = new Set<string>();
  rows.forEach((r, i) => {
    for (const c of r.cells) {
      if (!isSellerLabelCell(c.text)) continue;
      const right = r.cells.filter((x) => x.col > c.col && isLabel(x.text) && !isSellerLabelCell(x.text)).map((x) => x.col);
      const end = right.length ? Math.min(...right) : Infinity;
      for (let j = i; j < rows.length; j++) {
        const rr = rows[j];
        if (j > i && (rr.n !== rows[j - 1].n + 1 || !rr.cells.some((x) => x.col === c.col && x.text.trim() !== ''))) break;
        for (const x of rr.cells) if (x.col >= c.col && x.col < end) out.add(`${rr.n}:${x.col}`);
      }
    }
  });
  return out;
}

// Đoạn văn: bỏ các dòng có nhãn bên báo giá / bên bán ("Người báo giá: …", "Đơn vị bán hàng (Seller): …").
export function stripSellerLines(text: string): string {
  return text
    .split(/\r?\n/)
    .filter((l) => !hasSellerLabel(l))
    .join('\n');
}
