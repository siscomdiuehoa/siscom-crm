import { hasRestrictedKeyword, isMoneyText } from '../../file-reader';
import { isOwnCompanyText } from '../../quote-file';
import type { NeutralImageMediaType } from '../provider/neutral';
import { SO_TAY_DOC_TEP } from '../so-tay/so-tay';
import { priceLike } from './gate';
import { templateCode, templateFromCode, type PromptContext } from './prompt';
import type { AiReply, SuggestedLine, Suggestion } from './reply';

// AI đọc ẢNH yêu cầu báo giá của khách (Owner chốt 22/12/2026: "Phần ảnh thì viết cho AI đọc").
// Khác đường đọc tệp có chữ ở ba điểm, đều do bản chất của ảnh:
//   1. Máy chủ KHÔNG đọc được nội dung ảnh, nên không có cổng kiểm Phần C trước khi gửi: không che được điện thoại, email,
//      không bỏ được số tiền. Vì vậy có công tắc riêng (AI_FILE_IMAGE_ENABLED) và người dùng phải xác nhận từng ảnh.
//   2. Không có chữ nguồn để đối chiếu câu trả lời: tên hàng, ĐVT, số lượng AI trả về KHÔNG kiểm được là có trong ảnh. Giao diện
//      phải nhắc người lập kiểm lại từng dòng. Vẫn giữ các bộ lọc không cần nguồn: bỏ số tiền, từ cấm, tên chính công ty mình.
//   3. Ảnh không được lưu ở đâu cả (kể cả CSDL của AI): chỉ nằm trong bộ nhớ cho tới khi yêu cầu xong.

// Trình duyệt thu ảnh về cạnh dài 1.568 điểm ảnh và nén JPEG trước khi gửi; giới hạn ở đây rộng hơn một chút.
export const IMAGE_LIMITS = { maxBytes: 3 * 1024 * 1024, maxSide: 1_600, minSide: 100 } as const;

export interface ImageInfo {
  mediaType: NeutralImageMediaType;
  width: number;
  height: number;
}

const startsWith = (b: Buffer, sig: readonly number[], at = 0): boolean => b.length >= at + sig.length && sig.every((v, i) => b[at + i] === v);
const ascii = (b: Buffer, at: number, s: string): boolean => b.length >= at + s.length && b.toString('latin1', at, at + s.length) === s;

function pngInfo(b: Buffer): ImageInfo | null {
  if (!startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) || b.length < 24 || !ascii(b, 12, 'IHDR')) return null;
  return { mediaType: 'image/png', width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}

// JPEG: đi qua các đoạn tới đoạn khung hình (SOF0…SOF15, trừ DHT / JPG / DAC) để lấy kích thước.
function jpegInfo(b: Buffer): ImageInfo | null {
  if (!startsWith(b, [0xff, 0xd8, 0xff])) return null;
  let p = 2;
  for (let steps = 0; steps < 2_000 && p + 4 <= b.length; steps++) {
    if (b[p] !== 0xff) return null;
    const marker = b[p + 1];
    if (marker === 0xff) { p += 1; continue; }
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { p += 2; continue; }
    if (marker === 0xd9 || marker === 0xda) return null;
    const len = b.readUInt16BE(p + 2);
    if (len < 2) return null;
    const sof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (sof) return p + 9 <= b.length ? { mediaType: 'image/jpeg', height: b.readUInt16BE(p + 5), width: b.readUInt16BE(p + 7) } : null;
    p += 2 + len;
  }
  return null;
}

function webpInfo(b: Buffer): ImageInfo | null {
  if (!ascii(b, 0, 'RIFF') || !ascii(b, 8, 'WEBP') || b.length < 30) return null;
  const done = (width: number, height: number): ImageInfo => ({ mediaType: 'image/webp', width, height });
  if (ascii(b, 12, 'VP8X')) return done(b.readUIntLE(24, 3) + 1, b.readUIntLE(27, 3) + 1);
  if (ascii(b, 12, 'VP8 ')) return startsWith(b, [0x9d, 0x01, 0x2a], 23) ? done(b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff) : null;
  if (ascii(b, 12, 'VP8L') && b[20] === 0x2f) {
    const bits = b.readUInt32LE(21);
    return done((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
  }
  return null;
}

// Loại ảnh xác định theo chữ ký đầu tệp, không theo tên tệp hay kiểu trình duyệt khai. Không phải PNG / JPEG / WEBP => null.
export function inspectImage(buf: Buffer): ImageInfo | null {
  if (!Buffer.isBuffer(buf)) return null;
  const info = pngInfo(buf) ?? jpegInfo(buf) ?? webpInfo(buf);
  return info && info.width > 0 && info.height > 0 ? info : null;
}

export type ImageErrorCode = 'IMAGE_UNSUPPORTED' | 'IMAGE_TOO_LARGE' | 'IMAGE_TOO_BIG' | 'IMAGE_TOO_SMALL';
export const IMAGE_MESSAGES: Record<ImageErrorCode, string> = {
  IMAGE_UNSUPPORTED: 'Chỉ đọc được ảnh JPG, PNG hoặc WEBP.',
  IMAGE_TOO_LARGE: 'Ảnh lớn hơn 3 MB. Hãy chọn lại ảnh để hệ thống tự thu nhỏ.',
  IMAGE_TOO_BIG: 'Ảnh quá lớn (cạnh dài hơn 1.600 điểm ảnh). Hãy chọn lại ảnh để hệ thống tự thu nhỏ.',
  IMAGE_TOO_SMALL: 'Ảnh quá nhỏ, không đọc được chữ.',
};
export function checkImage(buf: Buffer): { ok: true; image: ImageInfo } | { ok: false; code: ImageErrorCode } {
  const image = inspectImage(buf);
  if (!image) return { ok: false, code: 'IMAGE_UNSUPPORTED' };
  if (buf.length > IMAGE_LIMITS.maxBytes) return { ok: false, code: 'IMAGE_TOO_LARGE' };
  if (Math.max(image.width, image.height) > IMAGE_LIMITS.maxSide) return { ok: false, code: 'IMAGE_TOO_BIG' };
  if (Math.min(image.width, image.height) < IMAGE_LIMITS.minSide) return { ok: false, code: 'IMAGE_TOO_SMALL' };
  return { ok: true, image };
}

// Lời dẫn gửi cùng ảnh. Cùng khuôn JSON với đường đọc tệp có chữ, bỏ số nguồn (ảnh không có dòng nguồn đánh số).
export function imagePrompt(ctx: PromptContext): string {
  return [
    'Việc cần làm: đọc ảnh yêu cầu báo giá của khách gửi kèm tin này và trả về DUY NHẤT một đối tượng JSON, không giải thích, không định dạng.',
    'Dạng JSON:',
    '{"khachHang":"","congTy":"","duAn":"","diaChi":"","hangMuc":"","loai":"","dong":[{"nhom":false,"noiDung":"","dvt":"","sl":"","ghiChu":"","cot":{}}]}',
    'Quy tắc:',
    '- khachHang: tên người liên hệ phía khách. congTy: tên công ty của khách. duAn: tên dự án hoặc công trình. diaChi: địa chỉ công trình hoặc công ty. hangMuc: tên ngắn của việc cần báo giá (dưới 100 ký tự). Không thấy trong ảnh thì để "".',
    '- Người lập báo giá, bên bán và công ty SISCOM không phải khách: không lấy tên, công ty, địa chỉ của họ cho khachHang, congTy, diaChi.',
    '- loai: một mã trong danh sách "Loại báo giá" bên dưới nếu nội dung rõ ràng thuộc loại đó; không chắc thì để "".',
    '- dong: mỗi hàng hoá hoặc công việc khách cần là một phần tử, giữ đúng thứ tự trong ảnh. nhom là true nếu đó chỉ là tiêu đề nhóm.',
    '- noiDung: tên và quy cách như trong ảnh; mã hàng, model, kích thước chép đúng từng ký tự. dvt: đơn vị tính. sl: chép đúng con số số lượng trong ảnh, không tính, không đoán; không có thì "". ghiChu: ghi chú của dòng đó nếu có.',
    '- Dòng hàng chỉ ghi mã hoặc model, còn tên và quy cách nằm ở dòng tiêu đề nhóm ngay phía trên: ghép tên đó với mã vào noiDung, ví dụ "Dàn lạnh treo tường, Model: ABC-01".',
    '- cot: chỉ dùng các khoá trong danh sách "Cột riêng" bên dưới; không có thì {}.',
    '- Chữ mờ, bị che, bị cắt hoặc đọc không chắc: để "" ở ô đó, không đoán. Chữ viết tay cũng đọc, theo đúng quy tắc này.',
    '- Không ghi bất kỳ số tiền nào vào bất kỳ trường nào. Không ghi số máy liên lạc hay địa chỉ thư điện tử vào bất kỳ trường nào.',
    '- Chỉ dùng thông tin nhìn thấy trong ảnh; không thêm hàng không có trong ảnh. Ảnh không phải yêu cầu báo giá hay danh sách hàng cần mua thì trả {"dong":[]}.',
    SO_TAY_DOC_TEP,
    'Loại báo giá (mã: tên): ' + (ctx.templates.length ? ctx.templates.map((t, i) => `${templateCode(i)}: ${t.name}`).join('; ') : '(không có)'),
    'Cột riêng (khoá: tên): ' + (ctx.columns.length ? ctx.columns.map((c) => `${c.key}: ${c.label}`).join('; ') : '(không có)'),
  ].join('\n');
}

const MAX_LINES = 300;
const HEAD: [string, keyof Suggestion['head'], number][] = [['khachHang', 'clientName', 200], ['congTy', 'clientCompany', 200], ['duAn', 'projectName', 200], ['diaChi', 'clientAddress', 500]];
const str = (v: unknown, max: number): string => (typeof v === 'string' || typeof v === 'number' ? String(v).trim().slice(0, max) : '');
const bad = (s: string): boolean => isMoneyText(s) || hasRestrictedKeyword(s) || priceLike(s);
// Số lượng: chỉ nhận dạng số ("12", "1.200", "1,5"); chữ khác thì để trống cho người lập nhập.
const QUANTITY = /^\d+(?:[.,]\d+)*$/;

// Câu trả lời của AI cho một ảnh -> gợi ý. KHÔNG đối chiếu được với nguồn (xem đầu tệp); số nguồn của mỗi dòng là thứ tự phần
// tử AI trả (từ 1) để cảnh báo chỉ đúng dòng.
export function suggestionFromImage(reply: AiReply, ctx: PromptContext): Suggestion {
  const out: Suggestion = { head: {}, itemName: '', templateId: null, lines: [], issues: [] };
  const columns = new Set(ctx.columns.map((c) => c.key));
  for (const [from, to, max] of HEAD) {
    const v = str(reply[from], max);
    if (v && !bad(v) && !isOwnCompanyText(v)) out.head[to] = v;
  }
  const item = str(reply.hangMuc, 120);
  if (item && !bad(item)) out.itemName = item;
  out.templateId = templateFromCode(ctx, str(reply.loai, 64));

  const rows = Array.isArray(reply.dong) ? reply.dong : [];
  for (let i = 0; i < rows.length && out.lines.length < MAX_LINES; i++) {
    const raw: unknown = rows[i];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const d = raw as Record<string, unknown>;
    const source = i + 1;
    const description = str(d.noiDung, 2000);
    if (!description) continue;
    if (bad(description)) { out.issues.push({ source, code: 'MONEY_REMOVED' }); continue; }
    if (d.nhom === true) { out.lines.push({ kind: 'SECTION', description, unit: '', quantity: '', note: '', extra: {}, source }); continue; }
    let money = false;
    const clean = (v: unknown, max: number): string => {
      const s = str(v, max);
      if (s && bad(s)) { money = true; return ''; }
      return s;
    };
    const line: SuggestedLine = { kind: 'ITEM', description, unit: clean(d.dvt, 20), quantity: '', note: clean(d.ghiChu, 500), extra: {}, source };
    const qty = str(d.sl, 20).replace(/\s/g, '');
    if (QUANTITY.test(qty)) line.quantity = qty;
    if (d.cot && typeof d.cot === 'object' && !Array.isArray(d.cot)) {
      for (const [k, v] of Object.entries(d.cot as Record<string, unknown>)) {
        if (!columns.has(k)) continue;
        const s = clean(v, 200);
        if (s) line.extra[k] = s;
      }
    }
    out.lines.push(line);
    if (money) out.issues.push({ source, code: 'MONEY_REMOVED' });
  }
  return out;
}
