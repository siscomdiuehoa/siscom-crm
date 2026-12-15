import { hasRestrictedKeyword, isMoneyText, normalizeForMatch } from '../../file-reader';
import { isOwnCompanyText } from '../../quote-file';
import { isHeadingRow, priceLike, type SendUnit } from './gate';
import type { PromptContext } from './prompt';

// Đọc và đối chiếu câu trả lời của AI cho "AI đọc tệp trong trang Tạo báo giá" (Owner "Theo đề xuất" 10/12/2026).
// Câu trả lời là GỢI Ý, không phải sự thật: mỗi dòng phải trỏ về một dòng nguồn đã gửi, tên hàng phần lớn phải có trong dòng nguồn,
// ĐVT / ghi chú / cột riêng phải có trong dòng nguồn (không thì bỏ ô đó và báo), số lượng phải là số có trong dòng nguồn (không thì để
// trống để người dùng nhập), không nhận số tiền ở bất kỳ ô nào kể cả giá viết trần (Đơn giá luôn trống), chữ bị che ([điện thoại]…)
// không được dùng. Ô khách / công ty / dự án / địa chỉ phải có trong phần đã gửi; Hạng mục là tên AI tóm tắt nên không đối chiếu.
// Loại báo giá chỉ nhận mã có trong danh sách trang gửi lên.

export type AiReply = Record<string, unknown>;

export function parseReply(text: string): AiReply | null {
  const a = text.indexOf('{');
  const b = text.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try {
    const v: unknown = JSON.parse(text.slice(a, b + 1));
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    const o = v as AiReply;
    if (o.dong !== undefined && !Array.isArray(o.dong)) return null;
    return o;
  } catch {
    return null;
  }
}

export interface SuggestedLine {
  kind: 'ITEM' | 'SECTION';
  description: string;
  unit: string;
  quantity: string;
  note: string;
  extra: Record<string, string>;
  source: number;
}
export type IssueCode = 'NO_SOURCE' | 'NOT_IN_SOURCE' | 'FIELD_NOT_IN_SOURCE' | 'QTY_MISMATCH' | 'MONEY_REMOVED';
export interface Suggestion {
  head: Partial<Record<'clientName' | 'clientCompany' | 'projectName' | 'clientAddress', string>>;
  itemName: string;
  templateId: string | null;
  lines: SuggestedLine[];
  issues: { source: number; code: IssueCode }[];
}

const MAX_LINES = 300;
const HEAD: [string, keyof Suggestion['head'], number][] = [['khachHang', 'clientName', 200], ['congTy', 'clientCompany', 200], ['duAn', 'projectName', 200], ['diaChi', 'clientAddress', 500]];
const MASKED = /\[(?:đã bỏ|điện thoại|email|mã khách)\]/u;
const str = (v: unknown, max: number): string => (typeof v === 'string' || typeof v === 'number' ? String(v).trim().slice(0, max) : '');
const bad = (s: string): boolean => isMoneyText(s) || hasRestrictedKeyword(s) || priceLike(s);
const usable = (s: string): boolean => s !== '' && !MASKED.test(s) && !bad(s);

// "1.200" / "1,5" / "1200" -> số (quy ước Việt: dấu cách nghìn là "." hoặc "," khi đúng 3 chữ số theo sau).
function toNum(s: string): number {
  const t = s.replace(/\s/g, '');
  if (!/^\d+(?:[.,]\d+)*$/.test(t)) return NaN;
  const dots = (t.match(/\./g) ?? []).length;
  const commas = (t.match(/,/g) ?? []).length;
  if (dots && commas) {
    const last = Math.max(t.lastIndexOf('.'), t.lastIndexOf(','));
    return Number(t.slice(0, last).replace(/[.,]/g, '') + '.' + t.slice(last + 1));
  }
  if (!dots && !commas) return Number(t);
  const parts = t.split(dots ? '.' : ',');
  return parts.length > 2 || parts[1].length === 3 ? Number(parts.join('')) : Number(parts[0] + '.' + parts[1]);
}
const sameQty = (q: string, nums: string[]): boolean => nums.includes(q) || (!Number.isNaN(toNum(q)) && nums.some((n) => toNum(n) === toNum(q)));
const tokens = (s: string): string[] => normalizeForMatch(s).split(' ').filter((w) => w.length >= 3 || /\d/.test(w));
// Tên hàng / ô đầu trang: phần lớn (≥ 70%) từ có nghĩa phải có trong dòng nguồn — AI được bỏ bớt, đổi thứ tự, không được thêm nhiều.
const MIN_SHARE = 0.7;
function inSource(value: string, src: string): boolean {
  const ws = tokens(value);
  const n = normalizeForMatch(src);
  if (!ws.length) { const v = normalizeForMatch(value); return v !== '' && ` ${n} `.includes(` ${v} `); }
  const have = new Set(n.split(' '));
  return ws.filter((w) => have.has(w)).length / ws.length >= MIN_SHARE;
}
// ĐVT / ghi chú / cột riêng: MỌI từ phải có trong dòng nguồn (cho phép nằm trong một từ dài hơn: "400" trong "D400").
function traced(value: string, src: string): boolean {
  const n = normalizeForMatch(src);
  return normalizeForMatch(value).split(' ').filter(Boolean).every((w) => n.includes(w));
}

// Mẫu báo giá kiểu "dòng nhóm mô tả, dòng hàng chỉ ghi model" (Owner chốt "Theo đề xuất" 11/12/2026):
// - hàng không có số lượng là dòng nhóm; dòng nhóm đánh số La Mã (I., II.…) giữ thành dòng nhóm của báo giá;
// - dòng mô tả kết thúc bằng "Model:" (không đánh số La Mã) là tên của các dòng hàng bên dưới: không thành dòng riêng;
// - tên hàng được đối chiếu với chính hàng đó cộng các dòng nhóm liền phía trên (chỉ chuỗi nhóm gần nhất, không mượn nhóm khác).
const ROMAN = /^[IVXLC]+\s*[.)]?$/;
const DESCRIPTOR = /model\s*[:：]\s*$/i;
const MAX_LOOKBACK = 60;
const tableOf = (u: SendUnit): string => u.ref.slice(0, u.ref.lastIndexOf('#'));
const descriptorRow = (u: SendUnit): boolean => isHeadingRow(u) && !ROMAN.test(u.ordinal ?? '') && u.text.split(' | ').some((p) => DESCRIPTOR.test(p));
function withHeadings(all: SendUnit[], idx: number): string {
  const u = all[idx];
  const texts = [u.text];
  let seen = false;
  for (let i = idx - 1; i >= 0 && i >= idx - MAX_LOOKBACK; i--) {
    const p = all[i];
    if (p.kind !== 'row' || tableOf(p) !== tableOf(u)) break;
    if (isHeadingRow(p)) { texts.push(p.text); seen = true; } else if (seen) break;
  }
  return texts.join('\n');
}

export function mergeReplies(parts: { units: SendUnit[]; reply: AiReply }[], ctx: PromptContext): Suggestion {
  const out: Suggestion = { head: {}, itemName: '', templateId: null, lines: [], issues: [] };
  const columns = new Set(ctx.columns.map((c) => c.key));
  const templates = new Set(ctx.templates.map((t) => t.id));
  // Mọi đơn vị của mọi tin, theo số nguồn: dòng nhóm có thể nằm ở tin trước dòng hàng của nó.
  const all = [...new Map(parts.flatMap((p) => p.units).map((u) => [u.no, u])).values()].sort((a, b) => a.no - b.no);
  const at = new Map(all.map((u, i) => [u.no, i]));
  for (const { units, reply } of parts) {
    const sent = units.map((u) => u.text).join('\n');
    for (const [from, to, max] of HEAD) {
      const v = str(reply[from], max);
      // Chính công ty không bao giờ là khách (Owner chốt 11/12/2026): bỏ tên / công ty / địa chỉ trùng thông tin công ty mình.
      if (out.head[to] === undefined && usable(v) && inSource(v, sent) && !isOwnCompanyText(v)) out.head[to] = v;
    }
    const item = str(reply.hangMuc, 120);
    if (!out.itemName && usable(item)) out.itemName = item;
    const loai = str(reply.loai, 64);
    if (!out.templateId && templates.has(loai)) out.templateId = loai;

    const byNo = new Map(units.map((u) => [u.no, u]));
    for (const raw of Array.isArray(reply.dong) ? reply.dong : []) {
      if (out.lines.length >= MAX_LINES) break;
      if (!raw || typeof raw !== 'object') continue;
      const d = raw as Record<string, unknown>;
      const source = Number(d.nguon);
      const u = byNo.get(source);
      const description = str(d.noiDung, 2000);
      if (!u) { out.issues.push({ source: Number.isFinite(source) ? source : 0, code: 'NO_SOURCE' }); continue; }
      if (!description || MASKED.test(description)) continue;
      if (bad(description)) { out.issues.push({ source, code: 'MONEY_REMOVED' }); continue; }
      if (descriptorRow(u)) continue;
      const src = d.nhom === true ? u.text : withHeadings(all, at.get(u.no) ?? 0);
      if (!inSource(description, src)) { out.issues.push({ source, code: 'NOT_IN_SOURCE' }); continue; }
      if (d.nhom === true) {
        out.lines.push({ kind: 'SECTION', description, unit: '', quantity: '', note: '', extra: {}, source });
        continue;
      }
      let money = false;
      let untraced = false;
      const clean = (v: unknown, max: number): string => {
        const s = str(v, max);
        if (!s || MASKED.test(s)) return '';
        if (bad(s)) { money = true; return ''; }
        if (!traced(s, u.text)) { untraced = true; return ''; }
        return s;
      };
      const unit = clean(d.dvt, 20);
      const note = clean(d.ghiChu, 500);
      const extra: Record<string, string> = {};
      if (d.cot && typeof d.cot === 'object' && !Array.isArray(d.cot)) {
        for (const [k, v] of Object.entries(d.cot as Record<string, unknown>)) {
          if (!columns.has(k)) continue;
          const s = clean(v, 200);
          if (s) extra[k] = s;
        }
      }
      let quantity = str(d.sl, 20);
      let mismatch = false;
      if (quantity && !sameQty(quantity, u.numbers)) { quantity = ''; mismatch = true; }
      out.lines.push({ kind: 'ITEM', description, unit, quantity, note, extra, source });
      if (mismatch) out.issues.push({ source, code: 'QTY_MISMATCH' });
      if (money) out.issues.push({ source, code: 'MONEY_REMOVED' });
      if (untraced) out.issues.push({ source, code: 'FIELD_NOT_IN_SOURCE' });
    }
  }
  return out;
}
