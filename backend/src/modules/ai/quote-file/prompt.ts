import { hasRestrictedKeyword, isMoneyText } from '../../file-reader';
import { classifyText, maskCustomerData } from '../guard/rules';
import { SO_TAY_DOC_TEP } from '../so-tay/so-tay';
import { isHeadingRow, priceLike, type SendUnit } from './gate';

// Soạn tin gửi AI cho "AI đọc tệp trong trang Tạo báo giá" (Owner "Theo đề xuất" 10/12/2026). Chỉ nhận các đơn vị ĐÃ qua cổng
// kiểm (gate.ts). Mỗi tin là một lượt hỏi riêng (cuộc trò chuyện mới) nên phải tự đủ lời dẫn; tin không vượt giới hạn câu hỏi
// của bộ chạy Agent (8.000 ký tự). Lời dẫn không có từ nào làm bộ chặn đầu vào AI xếp loại cấm (bài kiểm giữ điều này).

export const MAX_MESSAGE_CHARS = 7_800;
export const MAX_ROWS_PER_MESSAGE = 25;
export const MAX_MESSAGES = 6;
const MAX_UNIT_CHARS = 1_500;
const MAX_SECTION_CHARS = 120;
// Tổng độ dài danh sách loại báo giá / cột riêng (cấu hình CRM thật nhỏ hơn nhiều): giữ lời dẫn ngắn để luôn còn chỗ cho nội dung tệp.
const MAX_TEMPLATES_CHARS = 2_000;
const MAX_COLUMNS_CHARS = 1_000;

export interface PromptContext {
  templates: { id: string; name: string }[];
  templateId: string | null;
  columns: { key: string; label: string }[];
}

const TEMPLATE_ID = /^[A-Za-z0-9_-]{1,64}$/;
// Mã loại báo giá trong lời dẫn là mã NGẮN theo thứ tự (L1, L2…), không phải mã thật: mã thật là UUID, có thể chứa dãy số giống số
// điện thoại và làm bộ chặn đầu vào từ chối cả tin (lỗi thấy 21/12/2026). Câu trả lời đổi mã ngắn về mã thật (templateFromCode).
export const templateCode = (index: number): string => 'L' + (index + 1);
export function templateFromCode(ctx: PromptContext, code: string): string | null {
  const m = /^L([1-9]\d?)$/i.exec(code.trim());
  const t = m ? ctx.templates[Number(m[1]) - 1] : undefined;
  return t ? t.id : null;
}
const COLUMN_KEY = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
// Nhãn từ trình duyệt đi thẳng vào lời dẫn: một dòng, không ngoặc vuông (không giả được dòng nguồn "[n]"), không tiền / từ cấm.
// Sai DẠNG (không phải chuỗi, quá dài) => từ chối cả yêu cầu; nội dung không đạt => chỉ bỏ nhãn đó (AI không gợi ý / không điền mục ấy).
const CONTROL_OR_BRACKET = /[\u0000-\u001f\u007f[\]]/;
const shaped = (v: unknown, max: number): v is string => typeof v === 'string' && v.trim() !== '' && v.length <= max;
const safeLabel = (v: string): boolean =>
  !CONTROL_OR_BRACKET.test(v) && !isMoneyText(v) && !hasRestrictedKeyword(v) && !priceLike(v) && classifyText(maskCustomerData(v)).length === 0;

// Loại báo giá + cột riêng của loại đang chọn, do trang gửi lên (là cấu hình CRM, không phải dữ liệu khách). Sai dạng => null.
export function parseContext(body: unknown): PromptContext | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const b = body as Record<string, unknown>;
  const tpl = b.templates ?? [];
  const cols = b.columns ?? [];
  if (!Array.isArray(tpl) || tpl.length > 30 || !Array.isArray(cols) || cols.length > 20) return null;
  const templates: PromptContext['templates'] = [];
  for (const t of tpl) {
    const name = t && typeof t === 'object' ? (t as { name?: unknown }).name : undefined;
    if (!t || typeof t !== 'object' || !TEMPLATE_ID.test(String((t as { id?: unknown }).id)) || !shaped(name, 120)) return null;
    if (safeLabel(name)) templates.push({ id: String((t as { id: string }).id), name: name.trim() });
  }
  const columns: PromptContext['columns'] = [];
  for (const c of cols) {
    const label = c && typeof c === 'object' ? (c as { label?: unknown }).label : undefined;
    if (!c || typeof c !== 'object' || !COLUMN_KEY.test(String((c as { key?: unknown }).key)) || !shaped(label, 60)) return null;
    if (safeLabel(label)) columns.push({ key: String((c as { key: string }).key), label: label.trim() });
  }
  if (templates.reduce((n, t) => n + t.id.length + t.name.length + 4, 0) > MAX_TEMPLATES_CHARS) return null;
  if (columns.reduce((n, c) => n + c.key.length + c.label.length + 4, 0) > MAX_COLUMNS_CHARS) return null;
  const id = b.templateId;
  if (id !== undefined && id !== null && !(typeof id === 'string' && TEMPLATE_ID.test(id))) return null;
  return { templates, templateId: typeof id === 'string' ? id : null, columns };
}

function intro(ctx: PromptContext, part: number, total: number): string {
  const lines = [
    'Việc cần làm: đọc nội dung yêu cầu báo giá của khách ở cuối tin này và trả về DUY NHẤT một đối tượng JSON, không giải thích, không định dạng.',
    'Dạng JSON:',
    '{"khachHang":"","congTy":"","duAn":"","diaChi":"","hangMuc":"","loai":"","dong":[{"nguon":0,"nhom":false,"noiDung":"","dvt":"","sl":"","ghiChu":"","cot":{}}]}',
    'Quy tắc:',
    '- khachHang: tên người liên hệ phía khách. congTy: tên công ty của khách. duAn: tên dự án hoặc công trình. diaChi: địa chỉ công trình hoặc công ty. hangMuc: tên ngắn của việc cần báo giá (dưới 100 ký tự). Không thấy thì để "".',
    '- Người lập báo giá, bên bán và công ty SISCOM không phải khách: không lấy tên, công ty, địa chỉ của họ cho khachHang, congTy, diaChi.',
    '- loai: một mã trong danh sách "Loại báo giá" bên dưới nếu nội dung rõ ràng thuộc loại đó; không chắc thì để "".',
    '- dong: mỗi hàng hoá hoặc công việc khách cần là một phần tử, giữ đúng thứ tự. nguon là số trong ngoặc vuông [n] của dòng nguồn. nhom là true nếu đó chỉ là tiêu đề nhóm.',
    '- noiDung: tên và quy cách như trong dòng nguồn. dvt: đơn vị tính. sl: chép đúng con số số lượng ghi trong dòng nguồn, không tính, không đoán; không có thì "". ghiChu: ghi chú của dòng nguồn nếu có.',
    '- Dòng hàng chỉ ghi mã hoặc model, còn tên và quy cách nằm ở dòng tiêu đề nhóm ngay phía trên: ghép tên đó với mã vào noiDung, ví dụ "Dàn lạnh treo tường, Model: ABC-01".',
    '- cot: chỉ dùng các khoá trong danh sách "Cột riêng" bên dưới; không có thì {}.',
    '- Không ghi bất kỳ số tiền nào vào bất kỳ trường nào. Chỗ ghi [đã bỏ], [điện thoại], [email], [mã khách] là phần đã bị che: không đoán lại.',
    '- Chỉ dùng thông tin có trong nội dung; không thêm hàng không có trong tệp.',
    SO_TAY_DOC_TEP,
    'Loại báo giá (mã: tên): ' + (ctx.templates.length ? ctx.templates.map((t, i) => `${templateCode(i)}: ${t.name}`).join('; ') : '(không có)'),
    'Cột riêng (khoá: tên): ' + (ctx.columns.length ? ctx.columns.map((c) => `${c.key}: ${c.label}`).join('; ') : '(không có)'),
    `Nội dung tệp (phần ${part}/${total}):`,
  ];
  return lines.join('\n');
}

export interface PromptMessage {
  text: string;
  units: SendUnit[];
}

const line = (u: SendUnit): string => `[${u.no}] ${u.text.length > MAX_UNIT_CHARS ? u.text.slice(0, MAX_UNIT_CHARS) + '…' : u.text}`;
const sectionLine = (s: string): string => (s.length > MAX_SECTION_CHARS ? s.slice(0, MAX_SECTION_CHARS) + '…' : s);

// Dòng tên bảng + dòng nguồn của một nhóm đơn vị, đúng như sẽ gửi.
function body(units: SendUnit[]): string[] {
  const out: string[] = [];
  let section = '';
  for (const u of units) {
    const sec = sectionLine(u.section);
    if (sec !== section) { section = sec; out.push(sec); }
    out.push(line(u));
  }
  return out;
}

// Chia đơn vị thành các tin: đoạn chữ (thông tin đầu trang) luôn ở tin đầu; mỗi tin tối đa 25 hàng và không quá giới hạn ký tự.
// Độ dài tính ĐÚNG chữ sẽ gửi (lời dẫn + dòng tên bảng + dòng nguồn) nên không bao giờ phải cắt tin: đơn vị nào đã nằm trong tin thì
// AI nhìn thấy đủ. Quá 6 tin thì cắt phần còn lại và báo truncated (C.2.5: cắt kèm cảnh báo). Dòng nhóm ở cuối tin được chuyển sang
// tin sau cùng các dòng hàng của nó (Owner chốt 11/12/2026: AI ghép tên ở dòng nhóm vào dòng hàng chỉ ghi model).
export function buildPrompts(units: SendUnit[], ctx: PromptContext): { messages: PromptMessage[]; truncated: boolean } {
  // Số phần (i/n) luôn một chữ số vì MAX_MESSAGES < 10 => độ dài lời dẫn như nhau ở mọi tin.
  const head = intro(ctx, 1, 1).length + 1;
  const fits = (g: SendUnit[]): boolean =>
    head + body(g).reduce((n, l) => n + l.length + 1, 0) <= MAX_MESSAGE_CHARS && g.filter((u) => u.kind === 'row').length <= MAX_ROWS_PER_MESSAGE;
  const groups: SendUnit[][] = [];
  let cur: SendUnit[] = [];
  const ordered = [...units.filter((u) => u.kind === 'text'), ...units.filter((u) => u.kind === 'row')];
  for (const u of ordered) {
    if (!cur.length || fits([...cur, u])) { cur.push(u); continue; }
    let cut = cur.length;
    while (cut > 1 && isHeadingRow(cur[cut - 1])) cut--;
    const carried = [...cur.slice(cut), u];
    // Chỉ chuyển khi phần ở lại còn dòng hàng (bảng không có số lượng thì mọi hàng trông như dòng nhóm: giữ cách chia cũ).
    if (cut < cur.length && cur.slice(0, cut).some((x) => x.kind === 'row' && !isHeadingRow(x)) && fits(carried)) { groups.push(cur.slice(0, cut)); cur = carried; }
    else { groups.push(cur); cur = [u]; }
  }
  if (cur.length) groups.push(cur);
  const truncated = groups.length > MAX_MESSAGES;
  const kept = groups.slice(0, MAX_MESSAGES);
  const messages = kept.map((g, i) => ({ text: `${intro(ctx, i + 1, kept.length)}\n${body(g).join('\n')}`, units: g }));
  return { messages, truncated };
}
