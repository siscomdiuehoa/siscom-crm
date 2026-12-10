import { classifyText, maskCustomerData } from '../guard/rules';
import type { SendUnit } from './gate';

// Soạn tin gửi AI cho "AI đọc tệp trong trang Tạo báo giá" (Owner "Theo đề xuất" 10/12/2026). Chỉ nhận các đơn vị ĐÃ qua cổng
// kiểm (gate.ts). Mỗi tin là một lượt hỏi riêng (cuộc trò chuyện mới) nên phải tự đủ lời dẫn; tin không vượt giới hạn câu hỏi
// của bộ chạy Agent (8.000 ký tự). Lời dẫn không có từ nào làm bộ chặn đầu vào AI xếp loại cấm (bài kiểm giữ điều này).

export const MAX_MESSAGE_CHARS = 7_800;
export const MAX_ROWS_PER_MESSAGE = 25;
export const MAX_MESSAGES = 6;
const MAX_UNIT_CHARS = 1_500;

export interface PromptContext {
  templates: { id: string; name: string }[];
  templateId: string | null;
  columns: { key: string; label: string }[];
}

const TEMPLATE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const COLUMN_KEY = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
const okLabel = (v: unknown, max: number): v is string =>
  typeof v === 'string' && v.trim() !== '' && v.length <= max && classifyText(maskCustomerData(v)).length === 0;

// Loại báo giá + cột riêng của loại đang chọn, do trang gửi lên (là cấu hình CRM, không phải dữ liệu khách). Sai dạng => null.
export function parseContext(body: unknown): PromptContext | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const b = body as Record<string, unknown>;
  const tpl = b.templates ?? [];
  const cols = b.columns ?? [];
  if (!Array.isArray(tpl) || tpl.length > 30 || !Array.isArray(cols) || cols.length > 20) return null;
  const templates: PromptContext['templates'] = [];
  for (const t of tpl) {
    if (!t || typeof t !== 'object' || !TEMPLATE_ID.test(String((t as { id?: unknown }).id)) || !okLabel((t as { name?: unknown }).name, 120)) return null;
    templates.push({ id: String((t as { id: string }).id), name: (t as { name: string }).name.trim() });
  }
  const columns: PromptContext['columns'] = [];
  for (const c of cols) {
    if (!c || typeof c !== 'object' || !COLUMN_KEY.test(String((c as { key?: unknown }).key)) || !okLabel((c as { label?: unknown }).label, 60)) return null;
    columns.push({ key: String((c as { key: string }).key), label: (c as { label: string }).label.trim() });
  }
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
    '- loai: một mã trong danh sách "Loại báo giá" bên dưới nếu nội dung rõ ràng thuộc loại đó; không chắc thì để "".',
    '- dong: mỗi hàng hoá hoặc công việc khách cần là một phần tử, giữ đúng thứ tự. nguon là số trong ngoặc vuông [n] của dòng nguồn. nhom là true nếu đó chỉ là tiêu đề nhóm.',
    '- noiDung: tên và quy cách như trong dòng nguồn. dvt: đơn vị tính. sl: chép đúng con số số lượng ghi trong dòng nguồn, không tính, không đoán; không có thì "". ghiChu: ghi chú của dòng nguồn nếu có.',
    '- cot: chỉ dùng các khoá trong danh sách "Cột riêng" bên dưới; không có thì {}.',
    '- Không ghi bất kỳ số tiền nào vào bất kỳ trường nào. Chỗ ghi [đã bỏ], [điện thoại], [email], [mã khách] là phần đã bị che: không đoán lại.',
    '- Chỉ dùng thông tin có trong nội dung; không thêm hàng không có trong tệp.',
    'Loại báo giá (mã: tên): ' + (ctx.templates.length ? ctx.templates.map((t) => `${t.id}: ${t.name}`).join('; ') : '(không có)'),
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

// Chia đơn vị thành các tin: đoạn chữ (thông tin đầu trang) luôn ở tin đầu; mỗi tin tối đa 25 hàng và không quá giới hạn ký tự.
// Quá 6 tin thì cắt phần còn lại và báo truncated (C.2.5: cắt kèm cảnh báo).
export function buildPrompts(units: SendUnit[], ctx: PromptContext): { messages: PromptMessage[]; truncated: boolean } {
  const head = intro(ctx, 99, 99).length + 64;
  const groups: SendUnit[][] = [];
  let cur: SendUnit[] = [];
  let size = head;
  let rows = 0;
  const ordered = [...units.filter((u) => u.kind === 'text'), ...units.filter((u) => u.kind === 'row')];
  for (const u of ordered) {
    const len = line(u).length + 1;
    const full = cur.length > 0 && (size + len > MAX_MESSAGE_CHARS || (u.kind === 'row' && rows >= MAX_ROWS_PER_MESSAGE));
    if (full) { groups.push(cur); cur = []; size = head; rows = 0; }
    cur.push(u); size += len; if (u.kind === 'row') rows++;
  }
  if (cur.length) groups.push(cur);
  const truncated = groups.length > MAX_MESSAGES;
  const kept = groups.slice(0, MAX_MESSAGES);
  const messages = kept.map((g, i) => {
    let section = '';
    const body: string[] = [];
    for (const u of g) {
      if (u.section !== section) { section = u.section; body.push(section); }
      body.push(line(u));
    }
    return { text: `${intro(ctx, i + 1, kept.length)}\n${body.join('\n')}`.slice(0, MAX_MESSAGE_CHARS), units: g };
  });
  return { messages, truncated };
}
