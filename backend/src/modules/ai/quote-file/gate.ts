import { hasRestrictedKeyword, INTERNAL_DOCUMENT_SIGNS, isMoneyText, normalizeForMatch, type Cell, type Extract, type TableBlock } from '../../file-reader';
import { visibleTexts } from '../../quote-file';
import { classifyText, maskCustomerData } from '../guard/rules';

// Cổng kiểm Phần C (CUSTOMER_FILE_READER_DESIGN.md C.1) cho "AI đọc tệp trong trang Tạo báo giá" — Owner giữ nguyên cổng này
// khi chốt "Theo đề xuất" 10/12/2026. Mặc định TỪ CHỐI; chỉ những gì sau đây mới rời máy chủ:
//  - hàng KHÔNG ẩn của bảng KHÔNG ẩn, chỉ ở cột "được phép" (cột chưa rõ: chỉ khi người dùng chọn; cột giá / nhạy cảm / ẩn: không
//    bao giờ — chọn chúng là lỗi, C.1.6);
//  - đoạn chữ (đoạn văn, hàng phía trên tiêu đề bảng) chỉ khi người dùng chọn từng đoạn;
//  - mọi chữ đi qua bộ quét: ô / đoạn có tiền, từ khoá cấm hoặc bị bộ chặn đầu vào AI xếp loại cấm thì bị BỎ (quét chỉ loại, không
//    thêm); điện thoại / email / mã khách bị che (Q5);
//  - tệp có dấu hiệu tài liệu nội bộ: giữ lại cả tệp (C.1.2.1). Không gửi tên tệp.
// Người gọi: quote-file-ai.service.ts (xem trước + gửi AI). Chỉ đọc bản trích; không ghi gì.

export const DROPPED = '[đã bỏ]';
const MAX_ITEMS = 500;
const ID = /^[A-Za-z0-9_#.:-]{1,80}$/;

export interface Selection {
  confirmRfq: boolean;
  extraColumns: Record<string, number[]>;
  texts: string[];
}

// Dữ liệu từ trình duyệt: kiểm dạng chặt, bỏ khoá lạ. Sai dạng => null (400).
export function parseSelection(body: unknown): Selection | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const b = body as Record<string, unknown>;
  if (typeof b.confirmRfq !== 'boolean') return null;
  const extra: Record<string, number[]> = {};
  const ec = b.extraColumns ?? {};
  if (!ec || typeof ec !== 'object' || Array.isArray(ec)) return null;
  for (const [k, v] of Object.entries(ec as Record<string, unknown>)) {
    if (!ID.test(k) || !Array.isArray(v) || v.length > 200 || !v.every((n) => Number.isInteger(n) && (n as number) >= 0 && (n as number) < 1000)) return null;
    extra[k] = v as number[];
  }
  if (Object.keys(extra).length > 100) return null;
  const texts = b.texts ?? [];
  if (!Array.isArray(texts) || texts.length > MAX_ITEMS || !texts.every((t) => typeof t === 'string' && ID.test(t))) return null;
  return { confirmRfq: b.confirmRfq, extraColumns: extra, texts: texts as string[] };
}

export interface TextChoice {
  id: string;
  text: string;
}

const firstHeader = (b: TableBlock): number => (b.headerRows.length ? Math.min(...b.headerRows) : 0);
const visibleCells = (b: TableBlock, cells: Cell[]): Cell[] => {
  const hidden = new Set(b.columns.filter((c) => c.hidden).map((c) => c.col));
  return cells.filter((c) => !hidden.has(c.col) && !c.flags?.includes('MERGED_FROM_HIDDEN') && c.text.trim() !== '');
};

// Các đoạn chữ người dùng có thể chọn gửi: đoạn văn / tiêu đề, và các hàng nằm TRÊN dòng tiêu đề của bảng (tên công ty, dự án…).
export function textChoices(ex: Extract): TextChoice[] {
  const out: TextChoice[] = [];
  for (const b of ex.blocks) {
    if (b.type !== 'table') {
      if (b.text.trim()) out.push({ id: b.id, text: b.text });
      continue;
    }
    if (b.hidden) continue;
    const top = firstHeader(b);
    for (const r of b.rows) {
      if (r.hidden || r.n >= top) continue;
      const t = visibleCells(b, r.cells).map((c) => c.text.trim()).join(' ');
      if (t) out.push({ id: `${b.id}#${r.n}`, text: t });
    }
  }
  return out;
}

export interface SendUnit {
  no: number;
  ref: string;
  kind: 'text' | 'row';
  section: string;
  text: string;
  // Các số có trong phần được gửi (chỉ cột Số lượng nếu bảng có) — để đối chiếu số lượng AI trả về.
  numbers: string[];
}
export interface PlanCounts {
  rows: number;
  texts: number;
  hiddenRows: number;
  droppedCells: number;
  droppedTexts: number;
  lockedColumns: number;
  skippedColumns: number;
}
export type PlanError = 'NOT_CONFIRMED' | 'INTERNAL_DOCUMENT' | 'LOCKED_COLUMN' | 'UNKNOWN_ITEM' | 'NOTHING_TO_SEND';
export type SendPlan = { ok: true; units: SendUnit[]; counts: PlanCounts } | { ok: false; code: PlanError };

const NUM = /\d+(?:[.,]\d+)*/g;
const numbersIn = (t: string): string[] => t.match(NUM) ?? [];
// Ô / đoạn KHÔNG được gửi: có tiền, từ khoá cấm của bộ đọc, hoặc bộ chặn đầu vào AI (đã che dữ liệu khách) vẫn xếp loại cấm.
function blocked(text: string, c?: Cell): boolean {
  if (c && (c.currency || c.flags?.includes('MONEY_TEXT'))) return true;
  return isMoneyText(text) || hasRestrictedKeyword(text) || classifyText(maskCustomerData(text)).length > 0;
}
function isInternal(ex: Extract): boolean {
  return visibleTexts(ex).some((t) => {
    const n = ` ${normalizeForMatch(t)} `;
    return INTERNAL_DOCUMENT_SIGNS.some((s) => n.includes(` ${s} `));
  });
}
const sectionName = (b: { source: { sheet?: string; page?: number } }): string =>
  b.source.sheet ? `Bảng "${b.source.sheet}"` : b.source.page ? `Bảng trang ${b.source.page}` : 'Bảng';

export function buildSendPlan(ex: Extract, sel: Selection): SendPlan {
  if (!sel.confirmRfq) return { ok: false, code: 'NOT_CONFIRMED' };
  if (isInternal(ex)) return { ok: false, code: 'INTERNAL_DOCUMENT' };
  const tables = new Map(ex.blocks.filter((b): b is TableBlock => b.type === 'table' && !b.hidden).map((b) => [b.id, b]));
  // Chọn cột: bảng phải có, cột phải là cột "chưa rõ" và không ẩn. Chọn cột giá / nhạy cảm / ẩn / cột đã được phép => lỗi (C.1.6).
  for (const [id, cols] of Object.entries(sel.extraColumns)) {
    const b = tables.get(id);
    if (!b) return { ok: false, code: 'UNKNOWN_ITEM' };
    for (const col of cols) {
      const ci = b.columns.find((c) => c.col === col);
      if (!ci) return { ok: false, code: 'UNKNOWN_ITEM' };
      if (ci.hidden || ci.cls !== 'unknown') return { ok: false, code: 'LOCKED_COLUMN' };
    }
  }
  const choices = new Set(textChoices(ex).map((c) => c.id));
  if (sel.texts.some((id) => !choices.has(id))) return { ok: false, code: 'UNKNOWN_ITEM' };
  const wanted = new Set(sel.texts);

  const counts: PlanCounts = { rows: 0, texts: 0, hiddenRows: 0, droppedCells: 0, droppedTexts: 0, lockedColumns: 0, skippedColumns: 0 };
  const units: SendUnit[] = [];
  const push = (u: Omit<SendUnit, 'no'>) => units.push({ ...u, no: units.length + 1 });
  const addText = (ref: string, section: string, text: string) => {
    if (!wanted.has(ref)) return;
    if (blocked(text)) { counts.droppedTexts++; return; }
    const masked = maskCustomerData(text.trim());
    counts.texts++;
    push({ ref, kind: 'text', section, text: masked, numbers: numbersIn(masked) });
  };

  for (const b of ex.blocks) {
    if (b.type !== 'table') {
      addText(b.id, b.source.page ? `Trang ${b.source.page}` : 'Đoạn văn', b.text);
      continue;
    }
    if (b.hidden) continue;
    const section = sectionName(b);
    const top = firstHeader(b);
    const extra = new Set(sel.extraColumns[b.id] ?? []);
    const send = b.columns.filter((c) => !c.hidden && (c.cls === 'allowed' || (c.cls === 'unknown' && extra.has(c.col))));
    counts.lockedColumns += b.columns.filter((c) => c.hidden || c.cls === 'money' || c.cls === 'restricted').length;
    counts.skippedColumns += b.columns.filter((c) => !c.hidden && c.cls === 'unknown' && !extra.has(c.col)).length;
    const qtyCols = new Set(send.filter((c) => c.role === 'quantity').map((c) => c.col));
    const header = new Set(b.headerRows);
    for (const r of b.rows) {
      if (r.n < top) {
        if (!r.hidden) addText(`${b.id}#${r.n}`, section, visibleCells(b, r.cells).map((c) => c.text.trim()).join(' '));
        continue;
      }
      if (header.has(r.n)) continue;
      if (r.hidden) { counts.hiddenRows++; continue; }
      const parts: string[] = [];
      const nums: string[] = [];
      let kept = 0;
      for (const ci of send) {
        const c = r.cells.find((x) => x.col === ci.col && !x.flags?.includes('MERGED_FROM_HIDDEN'));
        const t = c ? c.text.trim() : '';
        if (!t) continue;
        const name = ci.header || ci.letter || String(ci.col + 1);
        if (blocked(t, c)) { counts.droppedCells++; parts.push(`${name}=${DROPPED}`); continue; }
        const m = maskCustomerData(t);
        parts.push(`${name}=${m}`);
        kept++;
        if (!qtyCols.size || qtyCols.has(ci.col)) nums.push(...numbersIn(m));
      }
      if (!kept) continue;
      counts.rows++;
      push({ ref: `${b.id}#${r.n}`, kind: 'row', section, text: parts.join(' | '), numbers: nums });
    }
  }
  if (!units.length) return { ok: false, code: 'NOTHING_TO_SEND' };
  return { ok: true, units, counts };
}
