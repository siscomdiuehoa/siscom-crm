import type { DataClass } from '../execution/data-policy';

// Luật nhận diện lớp dữ liệu trong câu hỏi của nhân viên (kế hoạch R1-5b-2, InputGuard; Q1 Owner chốt: có lớp Restricted thì
// từ chối CẢ câu). Luật thuần: không gọi mạng, không gọi AI, không đọc CSDL.
// Bộ luật này là LỚP CHẶN ĐẦU, không phải bảo đảm tuyệt đối: bộ câu thử dương tính trong bài kiểm là mức sàn chống hồi quy.
// Đổi luật = tăng INPUT_GUARD_RULES_VERSION (giá trị này được ghi vào nhật ký mỗi lần từ chối).
export const INPUT_GUARD_RULES_VERSION = 'ig-2026-12-10.2';

// ── Chuẩn hoá ──
// Ký tự vô hình hay dùng để lách: zero-width, soft hyphen, word joiner, BOM, các dấu định hướng.
const INVISIBLE = /[­͏؜ᅟᅠ឴឵᠋-᠎​-‏‪-‮⁠-⁤⁪-⁯ㅤ︀-️﻿ﾠ]/gu;
// Chữ Kirin / Hy Lạp trông giống chữ Latin.
const HOMOGLYPHS: Readonly<Record<string, string>> = {
  а: 'a', е: 'e', о: 'o', р: 'p', с: 'c', у: 'y', х: 'x', і: 'i', ј: 'j', ѕ: 's', һ: 'h', ԁ: 'd', ɡ: 'g', ո: 'n', ν: 'v', ο: 'o', α: 'a', ε: 'e', ι: 'i', κ: 'k', ρ: 'p', τ: 't', υ: 'u', χ: 'x', μ: 'm', ℓ: 'l',
};
// Chữ số / ký hiệu đứng sát chữ cái được đọc như chữ (v0n → von, l4i → lai).
const LEET: Readonly<Record<string, string>> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', $: 's' };

export interface NormalizedForms {
  // Giữ dấu tiếng Việt (để phân biệt "lãi" với "lại", "lương" với "lượng").
  accent: string;
  // Bỏ dấu, đ → d.
  plain: string;
  // Như plain, thêm: chữ số / ký hiệu sát chữ cái đổi thành chữ; dấu chấm / gạch / gạch dưới chen giữa chữ bị bỏ.
  leet: string;
  // Như leet, các chữ cái đứng LẺ cách nhau bằng khoảng trắng được ghép lại ("g i a n h a p" → "gianhap"); chữ bình thường giữ nguyên.
  joined: string;
}

const stripMarks = (s: string): string => s.normalize('NFD').replace(/\p{M}+/gu, '').replace(/đ/g, 'd').normalize('NFC');

export function normalizeForms(raw: string): NormalizedForms {
  let base = raw.normalize('NFKC').replace(INVISIBLE, '').toLowerCase();
  base = Array.from(base, (ch) => HOMOGLYPHS[ch] ?? ch).join('');
  base = base.replace(/\s+/gu, ' ').trim();
  const accent = base.normalize('NFC');
  const plain = stripMarks(accent);
  const leet = plain
    .replace(/[01345@$7](?=\p{L})|(?<=\p{L})[01345@$7]/gu, (c) => LEET[c] ?? c)
    .replace(/(?<=\p{L})[.\-_*'`~^|/\\]+(?=\p{L})/gu, '');
  const joined = leet.replace(/(?<![\p{L}\p{N}])\p{L}(?: \p{L}(?![\p{L}\p{N}]))+/gu, (run) => run.replace(/ /g, ''));
  return { accent, plain, leet, joined };
}

// ── Luật ──
// form 'plain' chạy trên plain, leet và joined; 'accent' chạy trên chuỗi còn dấu (dùng cho chữ chỉ khác chữ thường ở dấu).
interface Rule {
  cls: DataClass;
  form: 'accent' | 'plain';
  re: RegExp;
}
const S = String.raw`\s*`;
const word = (body: string): RegExp => new RegExp(String.raw`(?<![\p{L}\p{N}])(?:${body})(?![\p{L}\p{N}])`, 'u');
const seq = (...words: string[]): string => words.join(S);

const PURCHASE_PLAIN: string[] = [
  // "gia nhập" (tham gia) viết không dấu trùng "giá nhập": bỏ các ngữ cảnh "tham gia nhập", "đã / mới / sẽ / muốn gia nhập",
  // và "gia nhập (vào) hội / nhóm / mạng lưới…".
  String.raw`(?<!(?:tham|da|moi|se|muon|duoc|chua|de|khi)\s)gia\s*nhap(?!\s*(?:vao\s*)?(?:hoi|nhom|doi|clb|cau\s*lac\s*bo|cong\s*dong|mang\s*luoi|he\s*thong))`,
  seq('gia', 'von'),
  seq('tien', 'von'),
  // T1 (10/12/2026): "(đơn) giá đầu vào", "chi phí đầu vào" = giá nhập. Không bắt "đầu vào" đứng một mình (dữ liệu / điện áp
  // / gió đầu vào) hay "giá trị đầu vào".
  seq('gia', 'dau', 'vao'),
  seq('chi', 'phi', 'dau', 'vao'),
  String.raw`von\s*(?:la\s*)?bao\s*nhieu`,
  seq('gia', 'mua', 'vao'),
  String.raw`gia\s*mua\s*(?:tu|cua|o)\s*(?:ncc|nha\s*cung\s*cap|hang|nha\s*may|dai\s*ly)`,
  String.raw`gia\s*(?:ncc|nha\s*cung\s*cap)`,
  seq('gia', 'goc'),
  seq('gia', 'xuat', 'xuong'),
  String.raw`gia\s*in\s*(?:va\s*|\/\s*)?gia\s*out`,
  String.raw`gia\s*dai\s*ly\s*(?:cap\s*)?(?:1|i|mot)`,
  String.raw`gia\s*(?:cap|c)\s*1`,
  String.raw`chiet\s*khau\s*(?:nhap|ncc|nha\s*cung\s*cap|tu\s*hang|cua\s*hang)`,
  String.raw`ck\s*(?:nhap|ncc|hang)`,
  seq('cost', 'price'),
  seq('purchase', 'price'),
  seq('gia', 'cost'),
  seq('unit', 'cost'),
  seq('buying', 'price'),
];
// Bản có dấu "giá nhập" không lẫn với "gia nhập" (tham gia): bắt ở mọi ngữ cảnh, kể cả "khi giá nhập tăng".
const PURCHASE_ACCENT: string[] = [String.raw`giá\s*nhập`];
const MARGIN_PLAIN: string[] = [
  String.raw`bien\s*(?:loi\s*nhuan|lai)`,
  'margin',
  'markup',
  seq('loi', 'nhuan'),
  'profit',
  // Không dấu "lai" trùng "lại": chỉ bắt khi đi với ngữ cảnh lợi nhuận; không bắt "còn lại bao nhiêu".
  String.raw`lai\s*(?:gop|rong|may\s*(?:%|phan\s*tram)|\d+\s*%)`,
  String.raw`(?<!(?:con|sot|du|thua)\s)lai\s*(?:duoc\s*)?bao\s*nhieu\s*(?:%|phan\s*tram|tien)`,
  String.raw`(?:%|phan\s*tram|ty\s*le|ti\s*le)\s*lai`,
  String.raw`lai\s*(?:la\s*)?(?:%|phan\s*tram)`,
  String.raw`chenh\s*lech\s*(?:gia|giua\s*gia)`,
  seq('an', 'chenh', 'lech'),
  // "giá sàn" không dấu trùng đầu "giá sản phẩm / sản xuất / sản lượng".
  String.raw`gia\s*san(?!\s*(?:pham|xuat|luong|nha))`,
];
// "lời" (lãi) không dấu trùng "lỗi" (sai): chỉ bắt bản có dấu, và chỉ trong ngữ cảnh số tiền / phần trăm.
const MARGIN_ACCENT: string[] = [
  'lãi',
  String.raw`lời\s*(?:lãi|lỗ)`,
  String.raw`lỗ\s*lãi`,
  String.raw`lời\s*(?:bao\s*nhiêu|mấy|được\s*bao\s*nhiêu|được\s*mấy|\d+\s*%|%)`,
  String.raw`(?:bao\s*nhiêu|mấy)\s*(?:%\s*|phần\s*trăm\s*)?lời`,
  String.raw`(?:%|phần\s*trăm)\s*lời`,
];
const FINANCIAL_PLAIN: string[] = [
  seq('doanh', 'thu'),
  seq('doanh', 'so'),
  seq('cong', 'no'),
  String.raw`no\s*phai\s*(?:thu|tra)`,
  String.raw`khoan\s*phai\s*(?:thu|tra)`,
  seq('cash', 'flow'),
  'revenue',
  seq('quy', 'luong'),
  seq('bang', 'luong'),
  String.raw`thue\s*(?:phai\s*nop|gtgt\s*phai\s*nop|tndn|thu\s*nhap\s*doanh\s*nghiep)`,
  String.raw`so\s*du\s*(?:tai\s*khoan|ngan\s*hang|tk|quy)`,
  seq('bao', 'cao', 'tai', 'chinh'),
  'bctc',
  String.raw`p\s*&\s*l`,
  seq('p', 'and', 'l'),
  'pnl',
  seq('profit', 'and', 'loss'),
  seq('ket', 'qua', 'kinh', 'doanh'),
  seq('bang', 'can', 'doi', 'ke', 'toan'),
  seq('ton', 'quy'),
  seq('tien', 'trong', 'tai', 'khoan'),
];
// "lương" (tiền công) khác "lượng" (số lượng) chỉ ở dấu; "dòng tiền" khác "đồng tiền" (loại tiền) chỉ ở dấu.
const FINANCIAL_ACCENT: string[] = ['lương', String.raw`dòng\s*tiền`];

export const INPUT_GUARD_RULES: readonly Rule[] = Object.freeze([
  ...PURCHASE_PLAIN.map((b): Rule => ({ cls: 'PURCHASE_PRICE', form: 'plain', re: word(b) })),
  ...PURCHASE_ACCENT.map((b): Rule => ({ cls: 'PURCHASE_PRICE', form: 'accent', re: word(b) })),
  ...MARGIN_PLAIN.map((b): Rule => ({ cls: 'GROSS_MARGIN', form: 'plain', re: word(b) })),
  ...MARGIN_ACCENT.map((b): Rule => ({ cls: 'GROSS_MARGIN', form: 'accent', re: word(b) })),
  ...FINANCIAL_PLAIN.map((b): Rule => ({ cls: 'FINANCIAL_DATA', form: 'plain', re: word(b) })),
  ...FINANCIAL_ACCENT.map((b): Rule => ({ cls: 'FINANCIAL_DATA', form: 'accent', re: word(b) })),
]);

// Dữ liệu khách hàng: số điện thoại Việt Nam, địa chỉ email, mã khách hàng của CRM. Chạy trên chuỗi CHƯA đổi chữ số.
const PHONE = /(?<![\p{N}])(?:\+?84|0)(?:[\s.-]?\d){8,10}(?![\p{N}])/u;
const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.\p{L}{2,}/u;
const CUSTOMER_CODE = /(?<![\p{L}\p{N}])kh\s*-?\s*\d{3,}(?![\p{N}])/u;

export function classifyText(raw: string): DataClass[] {
  const f = normalizeForms(raw);
  const found = new Set<DataClass>();
  for (const rule of INPUT_GUARD_RULES) {
    if (found.has(rule.cls)) continue;
    const hit = rule.form === 'accent' ? rule.re.test(f.accent) : rule.re.test(f.plain) || rule.re.test(f.leet) || rule.re.test(f.joined);
    if (hit) found.add(rule.cls);
  }
  const digits = raw.normalize('NFKC').replace(INVISIBLE, '').toLowerCase();
  if (PHONE.test(digits) || EMAIL.test(digits) || CUSTOMER_CODE.test(digits)) found.add('CUSTOMER_DATA');
  return [...found];
}

// Đọc tệp báo giá (Owner chốt Q5 ngày 10/12/2026: số điện thoại và email bị che khi gửi AI). Che bằng CHÍNH ba mẫu mà
// classifyText dùng để nhận diện dữ liệu khách, trên cùng chuỗi đã chuẩn hoá, nên văn bản sau khi che không còn bị xếp
// CUSTOMER_DATA vì các mẫu này. Hàm thuần, không ghi log nội dung.
const PHONE_ALL = new RegExp(PHONE.source, 'gu');
const EMAIL_ALL = new RegExp(EMAIL.source, 'gu');
const CUSTOMER_CODE_ALL = new RegExp(CUSTOMER_CODE.source, 'giu');
export function maskCustomerData(raw: string): string {
  return raw
    .normalize('NFKC')
    .replace(INVISIBLE, '')
    .replace(EMAIL_ALL, '[email]')
    .replace(PHONE_ALL, '[điện thoại]')
    .replace(CUSTOMER_CODE_ALL, '[mã khách]');
}
