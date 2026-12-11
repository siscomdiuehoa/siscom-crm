import { hasRestrictedKeyword, INTERNAL_DOCUMENT_SIGNS, isMoneyText, normalizeForMatch, type Cell, type Extract, type TableBlock } from '../../file-reader';
import { sellerCellKeys, stripSellerLines, visibleTexts } from '../../quote-file';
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

// Hàng phía trên dòng tiêu đề, bỏ ô thuộc khối bên báo giá ("Báo giá bởi:", "Quotation by"… — Owner chốt 11/12/2026: thông tin
// người lập báo giá không phải của khách và không rời máy chủ).
// Ô chép từ ô gộp (mergedFrom) bỏ qua: chữ của ô gộp chỉ lấy một lần.
const headText = (b: TableBlock, r: TableBlock['rows'][number], seller: Set<string>): string =>
  visibleCells(b, r.cells).filter((c) => !c.mergedFrom && !seller.has(`${r.n}:${c.col}`)).map((c) => c.text.trim()).join(' ');

// Các đoạn chữ người dùng có thể chọn gửi: đoạn văn / tiêu đề (bỏ dòng có nhãn bên báo giá), và các hàng nằm TRÊN dòng tiêu đề của
// bảng (tên công ty, dự án…).
export function textChoices(ex: Extract): TextChoice[] {
  const out: TextChoice[] = [];
  for (const b of ex.blocks) {
    if (b.type !== 'table') {
      const t = stripSellerLines(b.text);
      if (t.trim()) out.push({ id: b.id, text: t });
      continue;
    }
    if (b.hidden) continue;
    const top = firstHeader(b);
    const seller = sellerCellKeys(b);
    for (const r of b.rows) {
      if (r.hidden || r.n >= top) continue;
      const t = headText(b, r, seller);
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
  // Chữ ở cột STT của hàng (nếu bảng có cột STT): nhận ra dòng nhóm đánh số La Mã.
  ordinal?: string;
}
// Hàng bảng không có số lượng: dòng nhóm (tiêu đề nhóm hoặc dòng mô tả chung cho các dòng hàng bên dưới).
export const isHeadingRow = (u: SendUnit): boolean => u.kind === 'row' && u.numbers.length === 0;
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
// Số "đứng riêng" (không dính chữ / số khác): "DN100", "300x200", "m3/h" không cho số để đối chiếu số lượng.
const LONE_NUM = /(?<![\p{L}\p{N}])\d+(?:[.,]\d+)*(?![\p{L}\p{N}])/gu;
const numbersIn = (t: string): string[] => t.match(NUM) ?? [];
const loneNumbersIn = (t: string): string[] => t.match(LONE_NUM) ?? [];

// Giá viết trần (không đơn vị tiền — isMoneyText không bắt): "Đơn giá 350.000", "giá chào 1500000", "350k", "1.250.000.000".
// Từ chỉ giá + số từ 4 chữ số, hoặc số có từ hai nhóm nghìn, hoặc số kèm "k / nghìn / ngàn". Các cụm "giá treo", "giá đỡ", "gia công",
// "bê tông", "tiến độ"… không phải giá. Bộ quét chỉ để LOẠI (thà bỏ nhầm một ô còn hơn gửi giá đi). reply.ts dùng lại.
const PRICE_WORD = / (?:don gia|gia|thanh tien|tong tien|tong cong|so tien|tien|chi phi|ngan sach|bao gia|price|amount|total|budget) /;
const NOT_PRICE = / (?:gia cong|gia treo|gia do|gia de|gia ke|gia dinh|tham gia|tien do|thuan tien|tien ich|tien hanh|phuong tien|be tong)(?= )/g;
const BIG_NUMBER = /\d{4,}|\d{1,3}(?:[.,]\d{3})+(?!\d)/;
const MILLIONS = /\d{1,3}(?:[.,]\d{3}){2,}(?!\d)/;
const THOUSANDS = /\d\s*(?:k|nghìn|ngàn|nghin|ngan)(?![\p{L}\p{N}])/iu;
export function priceLike(text: string): boolean {
  if (MILLIONS.test(text) || THOUSANDS.test(text)) return true;
  const n = ` ${normalizeForMatch(text)} `.replace(NOT_PRICE, ' ');
  return PRICE_WORD.test(n) && BIG_NUMBER.test(text);
}

// Ô / đoạn KHÔNG được gửi: có tiền (kể cả giá viết trần), từ khoá cấm của bộ đọc, hoặc bộ chặn đầu vào AI (đã che dữ liệu khách)
// vẫn xếp loại cấm. Giá viết trần xét trên chữ ĐÃ che để số điện thoại có dấu chấm không bị coi là tiền.
export function blocked(text: string, c?: Cell): boolean {
  if (c && (c.currency || c.flags?.includes('MONEY_TEXT'))) return true;
  const masked = maskCustomerData(text);
  return isMoneyText(text) || hasRestrictedKeyword(text) || priceLike(masked) || classifyText(masked).length > 0;
}
const hasInternalSign = (t: string): boolean => {
  const n = ` ${normalizeForMatch(t)} `;
  return INTERNAL_DOCUMENT_SIGNS.some((s) => n.includes(` ${s} `));
};
// Chữ hiển thị + tên các trang tính không ẩn (trang tính tên "Nội bộ" cũng là dấu hiệu tài liệu nội bộ).
function isInternal(ex: Extract): boolean {
  if (visibleTexts(ex).some(hasInternalSign)) return true;
  return ex.blocks.some((b) => b.type === 'table' && !b.hidden && !!b.source.sheet && hasInternalSign(b.source.sheet));
}
// Tên trang tính / tiêu đề cột cũng rời máy chủ nên đi qua cùng bộ lọc: bị chặn thì thay bằng tên chung, còn lại thì che dữ liệu khách.
const sectionName = (b: TableBlock, k: number): string => {
  const sheet = (b.source.sheet ?? '').trim();
  if (sheet) return blocked(sheet) ? `Bảng ${k}` : `Bảng "${maskCustomerData(sheet)}"`;
  return b.source.page ? `Bảng trang ${b.source.page}` : `Bảng ${k}`;
};
const columnName = (ci: TableBlock['columns'][number]): string => {
  const h = (ci.header ?? '').trim();
  if (h && !blocked(h)) return maskCustomerData(h);
  return !h && ci.letter ? ci.letter : `Cột ${ci.col + 1}`;
};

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
    if (!wanted.has(ref) || !text.trim()) return;
    if (blocked(text)) { counts.droppedTexts++; return; }
    const masked = maskCustomerData(text.trim());
    counts.texts++;
    push({ ref, kind: 'text', section, text: masked, numbers: loneNumbersIn(masked) });
  };

  let tableNo = 0;
  for (const b of ex.blocks) {
    if (b.type !== 'table') {
      addText(b.id, b.source.page ? `Trang ${b.source.page}` : 'Đoạn văn', stripSellerLines(b.text));
      continue;
    }
    if (b.hidden) continue;
    const section = sectionName(b, ++tableNo);
    const top = firstHeader(b);
    const seller = sellerCellKeys(b);
    const extra = new Set(sel.extraColumns[b.id] ?? []);
    const send = b.columns.filter((c) => !c.hidden && (c.cls === 'allowed' || (c.cls === 'unknown' && extra.has(c.col))));
    counts.lockedColumns += b.columns.filter((c) => c.hidden || c.cls === 'money' || c.cls === 'restricted').length;
    counts.skippedColumns += b.columns.filter((c) => !c.hidden && c.cls === 'unknown' && !extra.has(c.col)).length;
    const qtyCols = new Set(send.filter((c) => c.role === 'quantity').map((c) => c.col));
    const ordCol = send.find((c) => c.role === 'ordinal')?.col;
    const header = new Set(b.headerRows);
    for (const r of b.rows) {
      if (r.n < top) {
        if (!r.hidden) addText(`${b.id}#${r.n}`, section, headText(b, r, seller));
        continue;
      }
      if (header.has(r.n)) continue;
      if (r.hidden) { counts.hiddenRows++; continue; }
      const parts: string[] = [];
      const nums: string[] = [];
      let ordinal: string | undefined;
      let kept = 0;
      for (const ci of send) {
        const c = r.cells.find((x) => x.col === ci.col && !x.flags?.includes('MERGED_FROM_HIDDEN'));
        const t = c ? c.text.trim() : '';
        if (!t) continue;
        const name = columnName(ci);
        if (blocked(t, c)) { counts.droppedCells++; parts.push(`${name}=${DROPPED}`); continue; }
        const m = maskCustomerData(t);
        parts.push(`${name}=${m}`);
        if (ci.col === ordCol) ordinal = m;
        kept++;
        // Có cột Số lượng: chỉ lấy số ở cột đó. Không có: chỉ số đứng riêng trong các ô đã gửi.
        if (qtyCols.size) { if (qtyCols.has(ci.col)) nums.push(...numbersIn(m)); } else nums.push(...loneNumbersIn(m));
      }
      if (!kept) continue;
      counts.rows++;
      push({ ref: `${b.id}#${r.n}`, kind: 'row', section, text: parts.join(' | '), numbers: nums, ...(ordinal ? { ordinal } : {}) });
    }
  }
  if (!units.length) return { ok: false, code: 'NOTHING_TO_SEND' };
  return { ok: true, units, counts };
}
