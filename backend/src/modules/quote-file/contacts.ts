import type { Extract } from '../file-reader';
import { isOwnEmail, isOwnPhone, sellerCellKeys, stripSellerLines } from './seller';

// Đọc tệp báo giá — phần 1 (Owner chốt 10/12/2026): máy chủ CRM tự tìm số điện thoại và email trong tệp của khách để gợi ý
// điền ô Điện thoại / Email. Phần này KHÔNG gửi AI (Owner chốt Q5: số điện thoại và email bị che khi gửi AI).
// Chỉ dùng phần đang hiện của tệp: khối ẩn, hàng ẩn, cột ẩn và ô gộp từ vùng ẩn bị bỏ qua (thiết kế C.1.2.2).
// Hàm thuần: không ghi log, không lưu nội dung.

// Cùng mẫu nhận diện với InputGuard (modules/ai/guard/rules.ts), bản tìm mọi lần xuất hiện.
const PHONE = /(?<![\p{N}])(?:\+?84|0)(?:[\s.-]?\d){8,10}(?![\p{N}])/gu;
const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.\p{L}{2,}/gu;
export const MAX_CONTACTS = 5;

export interface FoundContacts {
  phones: string[];
  emails: string[];
}

// Chữ của mọi ô / đoạn đang hiện, theo thứ tự trong tệp. skipSeller: bỏ ô thuộc khối bên báo giá và dòng có nhãn bên báo giá
// (seller.ts) — dùng khi tìm thông tin liên hệ của KHÁCH; quét dấu hiệu tài liệu nội bộ thì vẫn xét mọi chữ.
export function visibleTexts(extract: Extract, opts: { skipSeller?: boolean } = {}): string[] {
  const out: string[] = [];
  for (const b of extract.blocks) {
    if (b.type !== 'table') {
      const t = opts.skipSeller ? stripSellerLines(b.text) : b.text;
      if (t) out.push(t);
      continue;
    }
    if (b.hidden) continue;
    const hiddenCols = new Set(b.columns.filter((c) => c.hidden).map((c) => c.col));
    const seller = opts.skipSeller ? sellerCellKeys(b) : new Set<string>();
    for (const r of b.rows) {
      if (r.hidden) continue;
      for (const c of r.cells) {
        if (hiddenCols.has(c.col) || c.flags?.includes('MERGED_FROM_HIDDEN') || seller.has(`${r.n}:${c.col}`)) continue;
        if (c.text) out.push(c.text);
      }
    }
  }
  return out;
}

function normPhone(m: string): string | null {
  let d = m.replace(/\D/g, '');
  if (d.startsWith('84')) d = '0' + d.slice(2);
  return /^0\d{9,10}$/.test(d) ? d : null;
}

export function extractContacts(extract: Extract): FoundContacts {
  const phones: string[] = [];
  const emails: string[] = [];
  // Không lấy của bên báo giá / bên bán, cũng không lấy điện thoại / email của chính công ty (Owner chốt 11/12/2026).
  for (const t of visibleTexts(extract, { skipSeller: true })) {
    const s = t.normalize('NFKC');
    for (const m of s.match(EMAIL) ?? []) {
      const e = m.toLowerCase();
      if (!isOwnEmail(e) && emails.length < MAX_CONTACTS && !emails.includes(e)) emails.push(e);
    }
    for (const m of s.replace(EMAIL, ' ').match(PHONE) ?? []) {
      const p = normPhone(m);
      if (p && !isOwnPhone(p) && phones.length < MAX_CONTACTS && !phones.includes(p)) phones.push(p);
    }
  }
  return { phones, emails };
}
