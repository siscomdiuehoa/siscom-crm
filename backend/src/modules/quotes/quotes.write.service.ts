import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { Actor, ACTOR_PROVIDER, ActorProvider, RequestCtx } from '../../common/auth/actor';
import { AUDIT_PORT, AuditPort } from '../../common/audit/audit.port';
import { DomainException } from '../../common/errors/domain.exception';
import { PrismaService } from '../../prisma/prisma.service';
import { OppRef, readsFull, ScopeOf } from '../opportunities/opportunities.access';
import { parseProfitFactor, PROFIT_FACTOR_DEFAULT } from '../price-list/price-list.price';
import { priceQuoteLines, type PricedLineOut } from '../price-list/price-list.service';
import { allowsQuoteWrite, hasPriceListLines, QuoteWriteCode, readsQuotesOf, seesCost, seesVersionCost } from './quotes.access';
import { quoteDbError, quoteErrors } from './quotes.errors';
import { TEMPLATE_SELECT, TemplateRow } from './quotes.mapper';
import { fixedLabelsOf } from './quotes.labels';
import { computeTotals, LineIn, MoneyError, parseQuantity, parseVnd, qtyText, VatMode } from './quotes.money';
import { mergeDraftPricing, pricingOf } from './quotes.pricing';
import { CURRENT_PRINT_TEMPLATE, PRICE_LIST_PRINT_TEMPLATE, QuotesService } from './quotes.service';
import { todayVn } from './quotes.state';
import type { CreateQuoteDto, DeleteQuoteDto, QuoteLineDto, QuoteVersionRefDto, RejectQuoteDto, SaveQuoteDraftDto, SendQuoteDto, UpdateQuoteDto } from './dto/write-quotes.dto';

type Tx = Prisma.TransactionClient;
const MIN_YEAR = 2000;
const MAX_YEAR = 2100;
const MAX_VERSION_NO = 999;
const MAX_EXTRA_LEN = 200;

// Cơ hội mà đường ghi cần: căn cứ quyền + trạng thái + nguồn điền sẵn.
const OPP_W = { id: true, status: true, ownerId: true, deletedAt: true, contactId: true, projectName: true, customerId: true, customer: { select: { ownerId: true, deletedAt: true } } } as const;
interface OppW { id: string; status: string; ownerId: string; deletedAt: Date | null; contactId: string | null; projectName: string | null; customerId: string; customer: { ownerId: string | null; deletedAt: Date | null } }
const refOf = (o: OppW): OppRef => ({ ownerId: o.ownerId, deletedAt: o.deletedAt, customer: { ownerId: o.customer.ownerId, deletedAt: o.customer.deletedAt } });
// Báo giá mà đường ghi cần (kèm tóm tắt mọi phiên bản).
const QUOTE_W = { id: true, code: true, version: true, itemName: true, isPrimary: true, deletedAt: true, templateId: true, versions: { select: { id: true, versionNo: true, status: true, createdById: true }, orderBy: { versionNo: 'asc' as const } } } as const;
interface QuoteW { id: string; code: string; version: number; itemName: string; isPrimary: boolean; deletedAt: Date | null; templateId: string; versions: Array<{ id: string; versionNo: number; status: string; createdById: string }> }
// Cột của phiên bản được chép sang bản mới (mục 8 điểm 5) — mọi nội dung, KHÔNG có trạng thái / người gửi / kết quả / người tạo.
const COPY_SELECT = {
  codeSnapshot: true, itemName: true, templateName: true, title: true, columns: true, pricing: true, vatMode: true, quoteDate: true, validUntil: true,
  clientName: true, clientContact: true, clientCompany: true, clientPhone: true, clientEmail: true, clientAddress: true, projectName: true,
  quoterName: true, quoterTitle: true, quoterPhone: true, quoterEmail: true, intro: true, terms: true, paymentInfo: true, note: true, priceTier: true, showImages: true,
  subtotalVnd: true, base8Vnd: true, base10Vnd: true, vat8Vnd: true, vat10Vnd: true, totalVnd: true,
  lines: { select: { lineNo: true, kind: true, description: true, unit: true, note: true, extra: true, quantity: true, unitPriceVnd: true, vatPercent: true, amountVnd: true, costPriceVnd: true, priceKey: true, sectionLevel: true }, orderBy: { lineNo: 'asc' as const } },
} as const;

interface FieldErr { field: string; code: string; message: string }
// Trường văn bản tuỳ chọn: undefined = không gửi (giữ nguyên); null / '' / toàn khoảng trắng = để trống; còn lại = đã bỏ khoảng trắng.
const text = (v: string | null | undefined): string | null | undefined => (v === undefined ? undefined : v === null || v.trim() === '' ? null : v.trim());
const keep = <T>(sent: T | undefined, cur: T): T => (sent === undefined ? cur : sent);
const ymd = (d: Date | null): string | null => (d ? d.toISOString().slice(0, 10) : null);
function dateOf(v: string | null | undefined, field: string, errs: FieldErr[]): Date | null | undefined {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  const d = new Date(v + 'T00:00:00.000Z');
  const y = d.getUTCFullYear();
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v || y < MIN_YEAR || y > MAX_YEAR) { errs.push({ field, code: 'INVALID_DATE', message: 'Ngày không hợp lệ (năm ' + MIN_YEAR + '–' + MAX_YEAR + ').' }); return undefined; }
  return d;
}

interface ParsedLines { ins: LineIn[]; rows: Array<Omit<Prisma.QuoteLineCreateManyInput, 'quoteVersionId'>>; errs: FieldErr[] }
// Dòng của bản nháp => đầu vào bộ tính tiền + dữ liệu ghi. Lỗi chỉ nêu TÊN TRƯỜNG và SỐ DÒNG, không bao giờ lặp lại giá trị (mục 7.3).
// vatMode QUOTE: mức chung (topVat) cho mọi dòng hàng, dòng không được tự gửi mức; LINE: mỗi dòng hàng gửi mức riêng, không có mức chung.
export function parseLines(lines: readonly QuoteLineDto[], vatMode: VatMode, columnKeys: ReadonlySet<string>, topVat: 8 | 10 | null | undefined): ParsedLines {
  const errs: FieldErr[] = [];
  const ins: LineIn[] = [];
  const rows: ParsedLines['rows'] = [];
  const hasTop = topVat !== undefined && topVat !== null;
  if (vatMode === 'LINE' && hasTop) errs.push({ field: 'vatPercent', code: 'VAT_NOT_ALLOWED', message: 'Loại báo giá này tính VAT theo từng dòng — không gửi mức VAT chung.' });
  if (vatMode === 'QUOTE' && !hasTop && lines.some((l) => l.kind === 'ITEM')) errs.push({ field: 'vatPercent', code: 'VAT_REQUIRED', message: 'Chọn mức VAT (8 % hoặc 10 %) cho cả báo giá.' });
  lines.forEach((l, i) => {
    const f = 'lines[' + i + ']';
    const lineNo = i + 1;
    const extra = l.extra ?? {};
    const extraKeys = Object.keys(extra);
    const priceKey = l.priceKey ?? null;
    if (priceKey !== null && !PRICE_KEY.test(priceKey)) errs.push({ field: f + '.priceKey', code: 'INVALID_PRICE_KEY', message: 'Dòng ' + lineNo + ': khoá bảng giá không hợp lệ.' });
    const level = l.sectionLevel ?? null;
    if (level !== null && (l.kind !== 'SECTION' || !Number.isInteger(level) || level < 1 || level > 3)) errs.push({ field: f + '.sectionLevel', code: 'INVALID_SECTION_LEVEL', message: 'Dòng ' + lineNo + ': cấp tiêu đề chỉ dùng cho dòng tiêu đề nhóm, từ 1 đến 3.' });
    if (l.kind === 'SECTION') {
      const stray = [l.quantity, l.unitPriceVnd, l.vatPercent, l.costPriceVnd].some((x) => x !== undefined && x !== null) || extraKeys.length > 0 || (l.unit !== undefined && l.unit !== '');
      if (stray) errs.push({ field: f, code: 'SECTION_HAS_VALUES', message: 'Dòng ' + lineNo + ': dòng tiêu đề nhóm chỉ có nội dung chữ.' });
      ins.push({ kind: 'SECTION' });
      rows.push({ lineNo, kind: 'SECTION', description: l.description, unit: '', note: text(l.note) ?? null, extra: {}, priceKey, sectionLevel: level });
      return;
    }
    // Hệ số lợi nhuận (Owner 14/12/2026): chỉ dòng bảng giá; không gửi => 1.02; dưới 1 / sai mẫu => lỗi. Không lặp lại giá trị trong lỗi.
    const pfSent = l.priceFactor !== undefined && l.priceFactor !== null;
    let priceFactor: string | null = null;
    if (priceKey === null) {
      if (pfSent) errs.push({ field: f + '.priceFactor', code: 'PRICE_FACTOR_NOT_ALLOWED', message: 'Dòng ' + lineNo + ': hệ số lợi nhuận chỉ dùng cho dòng lấy từ bảng giá.' });
    } else if (!pfSent) priceFactor = PROFIT_FACTOR_DEFAULT;
    else if (typeof l.priceFactor !== 'string' || !/^\d{1,2}(\.\d{1,4})?$/.test(l.priceFactor)) errs.push({ field: f + '.priceFactor', code: 'INVALID_PRICE_FACTOR', message: 'Dòng ' + lineNo + ': hệ số lợi nhuận phải là số thập phân, tối đa 2 chữ số nguyên và 4 chữ số thập phân.' });
    else if (parseProfitFactor(l.priceFactor) === null) errs.push({ field: f + '.priceFactor', code: 'PRICE_FACTOR_TOO_LOW', message: 'Dòng ' + lineNo + ': hệ số lợi nhuận không được nhỏ hơn 1.' });
    else priceFactor = l.priceFactor;
    const q = parseQuantity(l.quantity);
    if (q === null) errs.push({ field: f + '.quantity', code: 'QUANTITY_PRECISION', message: 'Dòng ' + lineNo + ': số lượng phải là chuỗi số > 0, tối đa 6 chữ số nguyên và 3 chữ số thập phân.' });
    // Dòng lấy từ bảng giá: đơn giá + giá vốn do máy chủ tính sau (applyPriced) — bỏ qua giá trị gửi lên.
    const fromList = priceKey !== null;
    const price = fromList ? 0n : parseVnd(l.unitPriceVnd);
    if (price === null) errs.push({ field: f + '.unitPriceVnd', code: 'AMOUNT_OUT_OF_RANGE', message: 'Dòng ' + lineNo + ': đơn giá phải là chuỗi chữ số nguyên, 0 – 999 999 999 999.' });
    const hasCost = !fromList && l.costPriceVnd !== undefined && l.costPriceVnd !== null;
    const cost = hasCost ? parseVnd(l.costPriceVnd) : null;
    if (hasCost && cost === null) errs.push({ field: f + '.costPriceVnd', code: 'AMOUNT_OUT_OF_RANGE', message: 'Dòng ' + lineNo + ': giá vốn phải là chuỗi chữ số nguyên, 0 – 999 999 999 999.' });
    const lineVat = l.vatPercent ?? null;
    if (vatMode === 'QUOTE' && lineVat !== null) errs.push({ field: f + '.vatPercent', code: 'VAT_NOT_ALLOWED', message: 'Dòng ' + lineNo + ': loại báo giá này dùng một mức VAT cho cả báo giá.' });
    if (vatMode === 'LINE' && lineVat === null) errs.push({ field: f + '.vatPercent', code: 'VAT_REQUIRED', message: 'Dòng ' + lineNo + ': chọn mức VAT (8 % hoặc 10 %).' });
    if (extraKeys.length > 10) errs.push({ field: f + '.extra', code: 'UNKNOWN_COLUMN', message: 'Dòng ' + lineNo + ': tối đa 10 cột riêng.' });
    for (const k of extraKeys) {
      if (!columnKeys.has(k)) errs.push({ field: f + '.extra', code: 'UNKNOWN_COLUMN', message: 'Dòng ' + lineNo + ': có cột riêng không thuộc loại báo giá này.' });
      const val = extra[k];
      if (typeof val !== 'string' || val.length > MAX_EXTRA_LEN) errs.push({ field: f + '.extra', code: 'INVALID_EXTRA', message: 'Dòng ' + lineNo + ': giá trị cột riêng phải là chữ, tối đa ' + MAX_EXTRA_LEN + ' ký tự.' });
    }
    const vat = (vatMode === 'QUOTE' ? topVat : lineVat) ?? 10;
    ins.push({ kind: 'ITEM', q: q ?? 1n, price: price ?? 0n, vat, cost });
    rows.push({ lineNo, kind: 'ITEM', description: l.description, unit: l.unit ?? '', note: text(l.note) ?? null, extra: extra as Prisma.InputJsonValue, quantity: q === null ? null : qtyText(q), unitPriceVnd: fromList ? null : price, vatPercent: vat, costPriceVnd: cost, priceKey, priceFactor });
  });
  return { ins, rows, errs };
}
const PRICE_KEY = /^[0-9a-f]{64}$/;
// Bảng giá: ghi đơn giá + giá vốn do máy chủ tính (priceQuoteLines) vào dòng đã đọc — cả dữ liệu ghi lẫn đầu vào bộ tính tiền.
// VAT theo dòng: model có mức VAT trong bảng giá => dùng mức đó (ghi đè mức gửi lên); VAT cho cả báo giá => bỏ qua mức của model.
// Cột riêng nhận kW / xuất xứ của loại báo giá (tìm theo tên cột, không phân biệt dấu) — giống plExtra ở giao diện.
const foldText = (s: unknown): string => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase();
function listColumns(columns: unknown): { capacity: string[]; origin: string[]; face: string[]; neck: string[] } {
  const out = { capacity: [] as string[], origin: [] as string[], face: [] as string[], neck: [] as string[] };
  for (const c of Array.isArray(columns) ? columns : []) {
    if (typeof c !== 'object' || c === null) continue;
    const key = String((c as { key?: unknown }).key ?? ''); if (!key) continue;
    const n = foldText((c as { label?: unknown }).label) + ' ' + foldText(key);
    if (/kw|cong suat/.test(n)) out.capacity.push(key); else if (/xuat xu|nuoc san xuat|origin/.test(n)) out.origin.push(key);
    else if (/kt mat|kich thuoc mat|kt_mat|face/.test(n)) out.face.push(key); else if (/kt co|kich thuoc co|kt_co|neck/.test(n)) out.neck.push(key);
  }
  return out;
}
// Owner 14/12/2026: dòng bảng giá lưu thiếu Công suất / Xuất xứ => điền từ bảng giá; ô người lập đã gõ (khác trống) thì giữ.
export function applyPriced(parsed: ParsedLines, priced: readonly PricedLineOut[], vatMode: VatMode, columns: unknown = []): void {
  const lc = listColumns(columns);
  for (const p of priced) {
    const row = parsed.rows[p.index];
    const inp = parsed.ins[p.index];
    if (!row || !inp || inp.kind !== 'ITEM') continue;
    row.unitPriceVnd = p.unitPriceVnd;
    row.costPriceVnd = p.costPriceVnd;
    const vat = vatMode === 'LINE' && p.vatPercent !== null ? p.vatPercent : inp.vat;
    row.vatPercent = vat;
    parsed.ins[p.index] = { ...inp, price: p.unitPriceVnd, cost: p.costPriceVnd, vat };
    const extra = { ...((row.extra ?? {}) as Record<string, string>) };
    const fill = (keys: string[], v: string | undefined) => { const t = (v ?? '').trim(); if (t) for (const k of keys) if (!String(extra[k] ?? '').trim()) extra[k] = t; };
    fill(lc.capacity, p.capacityKw); fill(lc.origin, p.origin);
    // Bảng giá theo kích thước (mục 8): KT mặt / KT cổ trống => điền; giá bán tối thiểu + hệ số riêng của mã (lưới) lưu theo dòng.
    fill(lc.face, p.faceSize); fill(lc.neck, p.neckSize);
    if (p.minPriceVnd !== undefined) row.minPriceVnd = p.minPriceVnd;
    if (p.priceMarkup !== undefined) row.priceMarkup = p.priceMarkup;
    row.extra = extra as Prisma.InputJsonValue;
  }
}
// Bản chép cấu hình tính giá (mục 28) => giá trị ghi vào cột JSONB cho phép NULL (Prisma cần Prisma.DbNull thay cho null).
const pricingJson = (v: unknown): Prisma.InputJsonValue | typeof Prisma.DbNull => { const p = pricingOf(v); return p === null ? Prisma.DbNull : ({ ...p } as Prisma.InputJsonValue); };
const columnKeysOf = (columns: unknown): Set<string> => new Set(Array.isArray(columns) ? columns.map((c) => (typeof c === 'object' && c !== null ? String((c as { key?: unknown }).key ?? '') : '')).filter((k) => k !== '') : []);

// Báo giá Q5a (docs/QUOTES_DESIGN.md mục 6, 7, 8, 9) — GHI: tạo báo giá, đổi hạng mục, lưu nháp, tạo bản mới, xoá nháp, xoá báo giá.
// Q5b: gửi, chấp nhận, từ chối, đổi báo giá đang theo đuổi, đồng bộ giá trị cơ hội (mục 8 điểm 4, 6, 7, 8).
// Quyền: không có mã của thao tác => 403 TRƯỚC khi tra bản ghi; ngoài phạm vi xem (kể cả đã xoá) => 404; thấy được nhưng không phụ trách => 403.
// Thứ tự khoá (mục 8.1, giống đường ghi cơ hội): khách FOR SHARE -> cơ hội FOR UPDATE -> quote FOR UPDATE, SAU ĐÓ mới đọc lại và kiểm quyền.
// Khoá lạc quan: mọi thao tác gửi kèm `version` của quote; lệch => 409 VERSION_CONFLICT; mọi thay đổi tăng quote.version.
// Tiền: máy chủ TỰ TÍNH mọi tổng bằng BigInt (quotes.money.ts); thân yêu cầu không có trường tổng nào (DTO cấm).
// Giá vốn (mục 7.3): chỉ người tạo phiên bản hoặc người có quote.cost sửa được bản nháp (người khác => 403, giá vốn đang lưu giữ nguyên);
// tạo bản mới chỉ chép giá vốn khi người tạo bản mới được xem giá vốn của bản nguồn.
// Nhật ký (audit_log): chỉ mã, số phiên bản, số dòng — KHÔNG ghi số tiền, giá vốn hay nội dung dòng hàng (mục 7.2).
// Cấu hình tính giá (mục 28): phiên bản 1 chép `pricing` của loại báo giá, bản mới chép của phiên bản nguồn (như `columns`); lưu nháp chỉ gộp ba ô
// factor / exchangeRate / calcUsdPerM2. Máy chủ KHÔNG tính đơn giá từ cấu hình. Sau khi gửi: khoá ở DB (R-Q2a).
@Injectable()
export class QuotesWriteService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(ACTOR_PROVIDER) private readonly actors: ActorProvider,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    private readonly reads: QuotesService,
  ) {}

  private scopeOf(actor: Actor): ScopeOf { return (p) => this.actors.scopeFor(actor, p); }

  private async inTx<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL lock_timeout = '5s'`;
        await tx.$executeRaw`SET LOCAL statement_timeout = '15s'`;
        return fn(tx);
      }, { maxWait: 5000, timeout: 20000 });
    } catch (e) {
      if (e instanceof DomainException) throw e;
      const m = quoteDbError(e);
      if (!m) throw e;
      throw m;
    }
  }

  // Khoá khách FOR SHARE rồi cơ hội FOR UPDATE, đọc lại. customer_id của cơ hội bất biến (trigger S2) nên đọc trước khi khoá là an toàn.
  private async lockOpportunity(tx: Tx, opportunityId: string): Promise<OppW | null> {
    const head = await tx.opportunity.findFirst({ where: { id: opportunityId }, select: { customerId: true } });
    if (!head) return null;
    await tx.$queryRaw`SELECT id FROM customer WHERE id = ${head.customerId}::uuid FOR SHARE`;
    const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM opportunity WHERE id = ${opportunityId}::uuid FOR UPDATE`;
    return locked.length ? ((await tx.opportunity.findFirst({ where: { id: opportunityId }, select: OPP_W })) as OppW | null) : null;
  }

  // Khoá theo thứ tự cố định rồi kiểm: báo giá chưa xoá + đọc được (404) + đúng mã ghi trên cơ hội mình phụ trách (403).
  private async loadQuote(tx: Tx, actor: Actor, scopeOf: ScopeOf, id: string, code: QuoteWriteCode): Promise<{ q: QuoteW; opp: OppW }> {
    const head = await tx.quote.findFirst({ where: { id }, select: { opportunityId: true } });
    if (!head) throw quoteErrors.notFound();
    const opp = await this.lockOpportunity(tx, head.opportunityId);
    await tx.$queryRaw`SELECT id FROM quote WHERE id = ${id}::uuid FOR UPDATE`;
    const q = (await tx.quote.findFirst({ where: { id }, select: QUOTE_W })) as QuoteW | null;
    if (!q || q.deletedAt !== null || !opp || !readsQuotesOf(actor, scopeOf, refOf(opp))) throw quoteErrors.notFound();
    if (!allowsQuoteWrite(actor, scopeOf, code, refOf(opp))) throw quoteErrors.forbidden('Chỉ người phụ trách cơ hội được thao tác trên báo giá này.');
    return { q, opp };
  }
  private versionOf(q: QuoteW, no: number) {
    const v = q.versions.find((x) => x.versionNo === no);
    if (!v) throw quoteErrors.versionNotFound();
    return v;
  }
  // Tăng quote.version theo khoá lạc quan (đã khoá dòng FOR UPDATE nên chỉ lệch khi version gửi lên đã cũ — đã kiểm trước).
  private async bump(tx: Tx, q: QuoteW, data: Prisma.QuoteUncheckedUpdateManyInput = {}): Promise<void> {
    const r = await tx.quote.updateMany({ where: { id: q.id, version: q.version }, data: { ...data, version: { increment: 1 } } });
    if (r.count !== 1) throw quoteErrors.versionConflict(q.version);
  }
  // Bố cục in của phiên bản mới: loại báo giá có bảng giá => siscom-pl1; còn lại => bố cục hiện hành.
  private async printTemplateOf(tx: Tx, templateId: string): Promise<string> {
    const pl = await tx.priceList.findUnique({ where: { templateId }, select: { id: true } });
    return pl ? PRICE_LIST_PRINT_TEMPLATE : CURRENT_PRINT_TEMPLATE;
  }
  private record(tx: Tx, ctx: RequestCtx, action: string, q: { id: string; code: string }, summary: string, changes: Record<string, unknown>) {
    return this.audit.record(tx, { action, entityType: 'quote', entityId: q.id, entityCode: q.code, summary, changes, actorEmployeeId: ctx.actor.employeeId, requestId: ctx.requestId });
  }

  // ───── POST /opportunities/:opportunityId/quotes ─────
  // Báo giá mới + phiên bản 1 (nháp, chưa có dòng); các ô ở mục 4.3 chép từ khách / người liên hệ / cơ hội / người lập / mặc định cá nhân / loại báo giá.
  // Mục 37: câu chào + thông tin tài khoản = mặc định chung của công ty; điều khoản + ghi chú nội bộ = dòng người lập đã ghi nhớ cho loại này (prefillIn).
  async create(ctx: RequestCtx, opportunityId: string, dto: CreateQuoteDto) {
    const { actor } = ctx;
    const scopeOf = this.scopeOf(actor);
    if (scopeOf('quote.create') === null) throw quoteErrors.forbidden('Không có quyền lập báo giá.');
    return this.inTx(async (tx) => {
      const q = await this.createInTx(tx, ctx, opportunityId, dto);
      return this.reads.detailIn(tx, actor, scopeOf, q.id);
    });
  }

  // BIZ-02 (tách lõi): phần GHI của "lập báo giá", chạy trong transaction của người gọi. Lỗi DB để nguyên (người gọi tự đổi sang lỗi nghiệp vụ).
  // quoteId: CHỈ đường POST /quotes/quick truyền (khoá chống ghi lặp do trình duyệt sinh — kế hoạch BIZ-02 mục 3.2); mọi đường khác để DB tự sinh.
  async createInTx(tx: Tx, ctx: RequestCtx, opportunityId: string, dto: CreateQuoteDto, quoteId?: string): Promise<{ id: string; code: string }> {
    const { actor } = ctx;
    const scopeOf = this.scopeOf(actor);
    if (scopeOf('quote.create') === null) throw quoteErrors.forbidden('Không có quyền lập báo giá.');
    {
      const opp = await this.lockOpportunity(tx, opportunityId);
      if (!opp || !readsFull(actor, scopeOf, refOf(opp))) throw quoteErrors.opportunityNotFound();
      if (!allowsQuoteWrite(actor, scopeOf, 'quote.create', refOf(opp))) throw quoteErrors.forbidden('Chỉ người phụ trách cơ hội được lập báo giá.');
      if (opp.status !== 'OPEN') throw quoteErrors.opportunityNotOpen();
      const t = (await tx.quoteTemplate.findUnique({ where: { id: dto.templateId }, select: TEMPLATE_SELECT })) as TemplateRow | null;
      if (!t) throw quoteErrors.templateNotFound();
      if (!t.isActive) throw quoteErrors.templateInactive();
      const p = await this.reads.prefillIn(tx, actor, opp, t);
      const printTemplate = await this.printTemplateOf(tx, t.id);
      const q = await tx.quote.create({ data: { ...(quoteId ? { id: quoteId } : {}), opportunityId: opp.id, customerId: opp.customerId, templateId: t.id, itemName: dto.itemName, createdById: actor.employeeId }, select: { id: true, code: true } });
      await tx.quoteVersion.create({
        data: {
          quoteId: q.id, versionNo: 1, codeSnapshot: q.code, itemName: dto.itemName, printTemplate, templateName: t.name, title: t.title,
          columns: t.columns as Prisma.InputJsonValue, pricing: pricingJson(t.pricing), fixedLabels: fixedLabelsOf(t.fixedLabels) as Prisma.InputJsonValue, vatMode: t.vatMode as VatMode,
          quoteDate: new Date(p.quoteDate + 'T00:00:00.000Z'), validUntil: new Date(p.validUntil + 'T00:00:00.000Z'),
          clientName: p.client.name, clientContact: p.client.contact, clientCompany: p.client.company, clientPhone: p.client.phone, clientEmail: p.client.email, clientAddress: p.client.address,
          projectName: p.projectName, quoterName: p.quoter.name || '—', quoterTitle: p.quoter.title, quoterPhone: p.quoter.phone, quoterEmail: p.quoter.email,
          intro: p.intro, terms: p.terms, paymentInfo: p.paymentInfo, note: p.note, createdById: actor.employeeId,
        },
      });
      await this.record(tx, ctx, 'quote.create', q, 'Tạo báo giá ' + q.code, { opportunityId: opp.id, templateId: t.id, versionNo: 1 });
      return q;
    }
  }

  // ───── PATCH /quotes/:id ─────
  // Đổi hạng mục: đổi cả hạng mục của bản nháp (nếu có); phiên bản đã gửi giữ bản chép của nó (mục 4.3).
  async updateItem(ctx: RequestCtx, id: string, dto: UpdateQuoteDto) {
    const { actor } = ctx;
    const scopeOf = this.scopeOf(actor);
    if (scopeOf('quote.update') === null) throw quoteErrors.forbidden();
    return this.inTx(async (tx) => {
      const { q, opp } = await this.loadQuote(tx, actor, scopeOf, id, 'quote.update');
      if (opp.status !== 'OPEN') throw quoteErrors.opportunityNotOpen();
      if (q.version !== dto.version) throw quoteErrors.versionConflict(q.version);
      if (dto.itemName === q.itemName) return this.reads.detailIn(tx, actor, scopeOf, id);
      await this.bump(tx, q, { itemName: dto.itemName });
      const draft = q.versions.find((v) => v.status === 'DRAFT');
      if (draft) await tx.quoteVersion.update({ where: { id: draft.id }, data: { itemName: dto.itemName } });
      await this.record(tx, ctx, 'quote.update', q, 'Đổi hạng mục báo giá ' + q.code, { itemName: '(đã thay đổi)' });
      return this.reads.detailIn(tx, actor, scopeOf, id);
    });
  }

  // ───── PUT /quotes/:id/versions/:no ─────
  // Lưu CẢ bản nháp trong một transaction: thay toàn bộ dòng, ghi ô đầu trang, máy chủ tính lại mọi tổng.
  async saveDraft(ctx: RequestCtx, id: string, no: number, dto: SaveQuoteDraftDto) {
    const { actor } = ctx;
    const scopeOf = this.scopeOf(actor);
    if (scopeOf('quote.update') === null) throw quoteErrors.forbidden();
    return this.inTx(async (tx) => {
      await this.saveDraftInTx(tx, ctx, id, no, dto);
      return this.reads.detailIn(tx, actor, scopeOf, id);
    });
  }

  // BIZ-02 (tách lõi): phần GHI của "lưu nháp", chạy trong transaction của người gọi. Lỗi DB để nguyên (người gọi tự đổi sang lỗi nghiệp vụ).
  async saveDraftInTx(tx: Tx, ctx: RequestCtx, id: string, no: number, dto: SaveQuoteDraftDto): Promise<void> {
    const { actor } = ctx;
    const scopeOf = this.scopeOf(actor);
    if (scopeOf('quote.update') === null) throw quoteErrors.forbidden();
    {
      const { q, opp } = await this.loadQuote(tx, actor, scopeOf, id, 'quote.update');
      const v = this.versionOf(q, no);
      if (v.status !== 'DRAFT') throw quoteErrors.versionLocked();
      if (opp.status !== 'OPEN') throw quoteErrors.opportunityNotOpen();
      // Mục 7.3: bản nháp do người khác tạo và người gọi không được xem giá vốn => không sửa (giá vốn đang lưu không bị xoá, không bị lộ).
      if (!seesCost(actor, scopeOf, v.createdById)) throw quoteErrors.forbidden('Chỉ người tạo bản nháp hoặc Quản trị CRM được sửa bản nháp này. Có thể xoá bản nháp rồi tạo bản mới.');
      if (q.version !== dto.version) throw quoteErrors.versionConflict(q.version);
      const cur = await tx.quoteVersion.findUniqueOrThrow({ where: { id: v.id }, select: { vatMode: true, columns: true, pricing: true, quoteDate: true, validUntil: true, priceTier: true } });

      const errs: FieldErr[] = [];
      const quoteDate = keep(dateOf(dto.quoteDate, 'quoteDate', errs), cur.quoteDate);
      const validUntil = keep(dateOf(dto.validUntil, 'validUntil', errs), cur.validUntil);
      if (quoteDate && validUntil && ymd(validUntil)! < ymd(quoteDate)!) errs.push({ field: 'validUntil', code: 'INVALID_DATE', message: 'Hạn hiệu lực phải từ ngày báo giá trở đi.' });
      const parsed = parseLines(dto.lines, cur.vatMode as VatMode, columnKeysOf(cur.columns), dto.vatPercent);
      errs.push(...parsed.errs);
      // Bảng giá: dòng có priceKey lấy đơn giá + giá vốn do máy chủ tính từ bảng giá đang dùng của loại báo giá (giá nhập × hệ số).
      if (!parsed.errs.length) {
        const faceKeys = listColumns(cur.columns).face;
        const faceOf = (l: { extra?: Record<string, unknown> | null }): string | null => { for (const k of faceKeys) { const v = l.extra?.[k]; if (typeof v === 'string' && v.trim()) return v; } return null; };
        const pr = await priceQuoteLines(tx, q.templateId, dto.lines.map((l, i) => ({ kind: l.kind, priceKey: l.priceKey, priceFactor: (parsed.rows[i] as { priceFactor?: string | null } | undefined)?.priceFactor ?? null, factorSent: l.priceFactor !== undefined && l.priceFactor !== null, faceSize: faceOf(l), typedPriceVnd: l.unitPriceVnd })), { tier: dto.priceTier !== undefined ? dto.priceTier : cur.priceTier });
        errs.push(...pr.errs);
        applyPriced(parsed, pr.priced, cur.vatMode as VatMode, cur.columns);
      }
      // Mục 28: chỉ ba ô factor / exchangeRate / calcUsdPerM2, gộp lên bản chép của phiên bản; không gửi => giữ nguyên.
      const priced = dto.pricing === undefined ? null : mergeDraftPricing(cur.pricing, dto.pricing);
      if (priced) errs.push(...priced.errs);
      if (errs.length) throw quoteErrors.validation(errs);
      let totals;
      try { totals = computeTotals(parsed.ins, cur.vatMode as VatMode); } catch (e) {
        if (e instanceof MoneyError && e.code === 'AMOUNT_OUT_OF_RANGE') throw quoteErrors.amountOutOfRange();
        if (e instanceof MoneyError) throw quoteErrors.validation([{ field: 'lines', code: e.code, message: 'Loại báo giá này dùng một mức VAT cho cả báo giá.' }]);
        throw e;
      }

      await tx.quoteLine.deleteMany({ where: { quoteVersionId: v.id } });
      if (parsed.rows.length) {
        await tx.quoteLine.createMany({ data: parsed.rows.map((r, i) => ({ ...r, quoteVersionId: v.id, amountVnd: totals.amounts[i] ?? null })) });
      }
      await tx.quoteVersion.update({
        where: { id: v.id },
        data: {
          quoteDate, validUntil,
          clientName: text(dto.clientName), clientContact: text(dto.clientContact), clientCompany: text(dto.clientCompany), clientPhone: text(dto.clientPhone),
          clientEmail: text(dto.clientEmail), clientAddress: text(dto.clientAddress), projectName: text(dto.projectName),
          quoterName: dto.quoterName, quoterTitle: text(dto.quoterTitle), quoterPhone: text(dto.quoterPhone), quoterEmail: text(dto.quoterEmail),
          intro: dto.intro, terms: dto.terms, paymentInfo: dto.paymentInfo, note: text(dto.note),
          ...(dto.priceTier !== undefined ? { priceTier: dto.priceTier } : {}), ...(dto.showImages !== undefined ? { showImages: dto.showImages } : {}),
          base8Vnd: totals.base8, base10Vnd: totals.base10, subtotalVnd: totals.subtotal, vat8Vnd: totals.vat8, vat10Vnd: totals.vat10, totalVnd: totals.total,
          ...(priced?.changed ? { pricing: pricingJson(priced.pricing) } : {}),
        },
      });
      await this.bump(tx, q);
      await this.record(tx, ctx, 'quote.version.save', q, 'Lưu nháp ' + q.code + ' v' + no, { versionNo: no, lineCount: parsed.rows.length, ...(priced?.changed ? { pricing: '(đã thay đổi)' } : {}) });
    }
  }

  // ───── POST /quotes/:id/versions ─────
  // Tạo bản mới từ phiên bản MỚI NHẤT (mục 8 điểm 5): chép nội dung, bố cục in hiện hành, người tạo = người gọi; giá vốn theo mục 7.3.
  async newVersion(ctx: RequestCtx, id: string, dto: QuoteVersionRefDto) {
    const { actor } = ctx;
    const scopeOf = this.scopeOf(actor);
    if (scopeOf('quote.update') === null) throw quoteErrors.forbidden();
    return this.inTx(async (tx) => {
      const { q, opp } = await this.loadQuote(tx, actor, scopeOf, id, 'quote.update');
      if (opp.status !== 'OPEN') throw quoteErrors.opportunityNotOpen();
      if (q.version !== dto.version) throw quoteErrors.versionConflict(q.version);
      if (q.versions.some((v) => v.status === 'DRAFT')) throw quoteErrors.draftExists();
      if (q.versions.some((v) => v.status === 'ACCEPTED')) throw quoteErrors.alreadyAccepted();
      const src = q.versions[q.versions.length - 1];
      if (!src) throw quoteErrors.versionNotFound();
      if (src.versionNo >= MAX_VERSION_NO) throw quoteErrors.versionLimit();
      const s = await tx.quoteVersion.findUniqueOrThrow({ where: { id: src.id }, select: COPY_SELECT });
      // Bảng giá: phiên bản nguồn có dòng từ bảng giá => giá vốn dòng nhập tay chỉ chép khi người gọi có quote.cost; giá vốn dòng bảng giá
      // (máy chủ tính, người gọi không thấy) luôn chép để lãi gộp đúng — lần lưu sau máy chủ tính lại theo bảng giá đang dùng.
      const withCost = seesVersionCost(actor, scopeOf, src.createdById, hasPriceListLines(s.lines));
      const no = src.versionNo + 1;
      const printTemplate = await this.printTemplateOf(tx, q.templateId);
      // Tên cột cố định (mục 36): bản mới lấy tên ĐANG DÙNG của loại báo giá (Owner 15/12/2026: đổi tên áp dụng cho báo giá / phiên bản mới).
      const tl = await tx.quoteTemplate.findUnique({ where: { id: q.templateId }, select: { fixedLabels: true } });
      const created = await tx.quoteVersion.create({
        data: {
          quoteId: q.id, versionNo: no, codeSnapshot: q.code, itemName: q.itemName, printTemplate, templateName: s.templateName, title: s.title,
          columns: s.columns as Prisma.InputJsonValue, pricing: pricingJson(s.pricing), fixedLabels: fixedLabelsOf(tl?.fixedLabels) as Prisma.InputJsonValue, vatMode: s.vatMode, quoteDate: s.quoteDate, validUntil: s.validUntil,
          clientName: s.clientName, clientContact: s.clientContact, clientCompany: s.clientCompany, clientPhone: s.clientPhone, clientEmail: s.clientEmail, clientAddress: s.clientAddress,
          projectName: s.projectName, quoterName: s.quoterName, quoterTitle: s.quoterTitle, quoterPhone: s.quoterPhone, quoterEmail: s.quoterEmail,
          intro: s.intro, terms: s.terms, paymentInfo: s.paymentInfo, note: s.note,
          priceTier: s.priceTier, showImages: s.showImages,
          subtotalVnd: s.subtotalVnd, base8Vnd: s.base8Vnd, base10Vnd: s.base10Vnd, vat8Vnd: s.vat8Vnd, vat10Vnd: s.vat10Vnd, totalVnd: s.totalVnd, createdById: actor.employeeId,
        },
        select: { id: true },
      });
      if (s.lines.length) {
        await tx.quoteLine.createMany({
          data: s.lines.map((l) => ({
            quoteVersionId: created.id, lineNo: l.lineNo, kind: l.kind, description: l.description, unit: l.unit, note: l.note, extra: l.extra as Prisma.InputJsonValue,
            quantity: l.quantity, unitPriceVnd: l.unitPriceVnd, vatPercent: l.vatPercent, amountVnd: l.amountVnd, costPriceVnd: withCost || (l.kind === 'ITEM' && l.priceKey) ? l.costPriceVnd : null,
            priceKey: l.priceKey, sectionLevel: l.sectionLevel,
          })),
        });
      }
      await this.bump(tx, q);
      await this.record(tx, ctx, 'quote.version.create', q, 'Tạo bản mới ' + q.code + ' v' + no, { versionNo: no, fromVersionNo: src.versionNo, costCopied: withCost });
      return this.reads.detailIn(tx, actor, scopeOf, id);
    });
  }

  // ───── DELETE /quotes/:id/versions/:no ─────
  // Xoá bản nháp (xoá cứng dòng + phiên bản; R-Q2b ở DB chỉ cho xoá nháp). Phiên bản duy nhất => xoá cả báo giá thay vì để báo giá rỗng.
  async deleteVersion(ctx: RequestCtx, id: string, no: number, dto: QuoteVersionRefDto) {
    const { actor } = ctx;
    const scopeOf = this.scopeOf(actor);
    if (scopeOf('quote.delete') === null) throw quoteErrors.forbidden();
    return this.inTx(async (tx) => {
      const { q } = await this.loadQuote(tx, actor, scopeOf, id, 'quote.delete');
      const v = this.versionOf(q, no);
      if (v.status !== 'DRAFT') throw quoteErrors.versionLocked();
      if (q.versions.length === 1) throw quoteErrors.lastVersion();
      if (q.version !== dto.version) throw quoteErrors.versionConflict(q.version);
      await tx.quoteLine.deleteMany({ where: { quoteVersionId: v.id } });
      await tx.quoteVersion.delete({ where: { id: v.id } });
      await this.bump(tx, q);
      await this.record(tx, ctx, 'quote.version.delete', q, 'Xoá bản nháp ' + q.code + ' v' + no, { versionNo: no });
      return this.reads.detailIn(tx, actor, scopeOf, id);
    });
  }

  // ───── DELETE /quotes/:id ─────
  // Xoá mềm cả báo giá khi CHƯA có phiên bản nào đã gửi (R-Q9 ở DB là lưới chặn thứ hai). Bắt buộc lý do.
  async deleteQuote(ctx: RequestCtx, id: string, dto: DeleteQuoteDto) {
    const { actor } = ctx;
    const scopeOf = this.scopeOf(actor);
    if (scopeOf('quote.delete') === null) throw quoteErrors.forbidden();
    return this.inTx(async (tx) => {
      const { q } = await this.loadQuote(tx, actor, scopeOf, id, 'quote.delete');
      if (q.version !== dto.version) throw quoteErrors.versionConflict(q.version);
      if (q.versions.some((v) => v.status !== 'DRAFT')) throw quoteErrors.deleteForbidden();
      await this.bump(tx, q, { deletedAt: new Date(), deletedById: actor.employeeId, deleteReason: dto.reason });
      await this.record(tx, ctx, 'quote.delete', q, 'Xoá báo giá ' + q.code, { reason: '(đã ghi)' });
      return { id: q.id, code: q.code, deleted: true };
    });
  }

  // ───────────────────────── Q5b ─────────────────────────
  // Phiên bản đã gửi mới nhất (SENT / ACCEPTED / REJECTED) của báo giá — đích duy nhất của "kết quả" (mục 8 điểm 6).
  private latestSentNo(q: QuoteW): number | null {
    const sent = q.versions.filter((v) => v.status !== 'DRAFT');
    return sent.length ? sent[sent.length - 1]!.versionNo : null;
  }
  private async oppHasAccepted(tx: Tx, opportunityId: string): Promise<boolean> {
    return (await tx.quoteVersion.count({ where: { acceptedOpportunityId: opportunityId } })) > 0;
  }

  // Đồng bộ giá trị cơ hội (D7, mục 8 điểm 8): GÁN expected_amount_vnd = subtotal của phiên bản đã gửi mới nhất của báo giá đang theo đuổi.
  // Cơ hội không Mở => không đồng bộ. Giá trị không đổi => không ghi lịch sử, không tăng version. Đổi => một dòng opportunity_change AMOUNT
  // (lý do "Theo báo giá BG-… v…" — có mã, không lặp lại số tiền) + version cơ hội tăng 1. Gọi khi transaction ĐÃ giữ khoá dòng cơ hội.
  private async syncOpportunityAmount(tx: Tx, ctx: RequestCtx, opportunityId: string): Promise<boolean> {
    const o = await tx.opportunity.findUniqueOrThrow({ where: { id: opportunityId }, select: { status: true, expectedAmountVnd: true, version: true } });
    if (o.status !== 'OPEN') return false;
    const p = await tx.quote.findFirst({
      where: { opportunityId, isPrimary: true, deletedAt: null },
      select: { code: true, versions: { where: { status: { not: 'DRAFT' } }, orderBy: { versionNo: 'desc' }, take: 1, select: { versionNo: true, subtotalVnd: true } } },
    });
    const v = p?.versions[0];
    if (!p || !v || o.expectedAmountVnd === v.subtotalVnd) return false;
    const upd = await tx.opportunity.updateMany({ where: { id: opportunityId, version: o.version }, data: { expectedAmountVnd: v.subtotalVnd, version: { increment: 1 }, updatedById: ctx.actor.employeeId } });
    if (upd.count !== 1) throw quoteErrors.busy();
    await tx.opportunityChange.create({
      data: {
        opportunityId, field: 'AMOUNT', oldValue: o.expectedAmountVnd === null ? null : o.expectedAmountVnd.toString(), newValue: v.subtotalVnd.toString(),
        reason: 'Theo báo giá ' + p.code + ' v' + v.versionNo, changedById: ctx.actor.employeeId,
      },
    });
    return true;
  }

  // ───── POST /quotes/:id/versions/:no/send ─────
  // Đánh dấu đã gửi [QB1]: cần ≥ 1 dòng hàng, ngày báo giá (không ở tương lai, theo giờ Việt Nam), hạn ≥ ngày báo giá. Phiên bản bị khoá (R-Q2).
  // Báo giá gửi ĐẦU TIÊN của cơ hội tự thành "đang theo đuổi" (mục 8 điểm 7), trừ khi cơ hội đã có báo giá được chấp nhận.
  // Trigger R-Q1 của DB kiểm lại tổng theo từng mức VAT và mức VAT của loại "một mức".
  async send(ctx: RequestCtx, id: string, no: number, dto: SendQuoteDto) {
    const { actor } = ctx;
    const scopeOf = this.scopeOf(actor);
    if (scopeOf('quote.send') === null) throw quoteErrors.forbidden();
    return this.inTx(async (tx) => {
      const { q, opp } = await this.loadQuote(tx, actor, scopeOf, id, 'quote.send');
      const v = this.versionOf(q, no);
      if (v.status !== 'DRAFT') throw quoteErrors.versionLocked();
      if (q.version !== dto.version) throw quoteErrors.versionConflict(q.version);
      const cur = await tx.quoteVersion.findUniqueOrThrow({ where: { id: v.id }, select: { quoteDate: true, validUntil: true } });
      const errs: FieldErr[] = [];
      const quoteDate = keep(dateOf(dto.quoteDate, 'quoteDate', errs), cur.quoteDate);
      const validUntil = keep(dateOf(dto.validUntil, 'validUntil', errs), cur.validUntil);
      const today = await todayVn(tx);
      if (!quoteDate) errs.push({ field: 'quoteDate', code: 'DATE_REQUIRED', message: 'Cần ngày báo giá trước khi gửi.' });
      if (!validUntil) errs.push({ field: 'validUntil', code: 'DATE_REQUIRED', message: 'Cần hạn hiệu lực trước khi gửi.' });
      if (quoteDate && ymd(quoteDate)! > today) errs.push({ field: 'quoteDate', code: 'INVALID_DATE', message: 'Ngày báo giá không được ở tương lai.' });
      if (quoteDate && validUntil && ymd(validUntil)! < ymd(quoteDate)!) errs.push({ field: 'validUntil', code: 'INVALID_DATE', message: 'Hạn hiệu lực phải từ ngày báo giá trở đi.' });
      if (errs.length) throw quoteErrors.validation(errs);
      if ((await tx.quoteLine.count({ where: { quoteVersionId: v.id, kind: 'ITEM' } })) === 0) throw quoteErrors.empty();

      await tx.quoteVersion.update({ where: { id: v.id }, data: { status: 'SENT', quoteDate, validUntil, sentById: actor.employeeId, sentAt: new Date() } });
      const hasPrimary = (await tx.quote.count({ where: { opportunityId: opp.id, isPrimary: true, deletedAt: null } })) > 0;
      const becomesPrimary = !q.isPrimary && !hasPrimary && !(await this.oppHasAccepted(tx, opp.id));
      await this.bump(tx, q, becomesPrimary ? { isPrimary: true } : {});
      const synced = q.isPrimary || becomesPrimary ? await this.syncOpportunityAmount(tx, ctx, opp.id) : false;
      await this.record(tx, ctx, 'quote.version.send', q, 'Đánh dấu đã gửi ' + q.code + ' v' + no, { versionNo: no, becamePrimary: becomesPrimary, syncedToOpportunity: synced });
      return this.reads.detailIn(tx, actor, scopeOf, id);
    });
  }

  // Kiểm chung cho "kết quả": phiên bản phải đang SENT và là phiên bản đã gửi MỚI NHẤT của báo giá.
  private decidable(q: QuoteW, no: number) {
    const v = this.versionOf(q, no);
    if (v.status === 'DRAFT') throw quoteErrors.notSent();
    if (v.status !== 'SENT') throw quoteErrors.versionLocked();
    if (this.latestSentNo(q) !== no) throw quoteErrors.notLatest();
    return v;
  }

  // ───── POST /quotes/:id/versions/:no/accept ─────
  // Được chấp nhận [QB6, QB7]: chỉ báo giá đang theo đuổi (R-Q7); mỗi cơ hội tối đa một (U-4). Quá hạn vẫn được, kèm cảnh báo EXPIRED [QB10].
  // Không tự chốt Thắng cơ hội (D3). Đồng bộ giá trị cơ hội (mục 8 điểm 8c).
  async accept(ctx: RequestCtx, id: string, no: number, dto: QuoteVersionRefDto) {
    const { actor } = ctx;
    const scopeOf = this.scopeOf(actor);
    if (scopeOf('quote.decide') === null) throw quoteErrors.forbidden();
    return this.inTx(async (tx) => {
      const warnings = await this.acceptInTx(tx, ctx, id, no, dto.version);
      return { ...(await this.reads.detailIn(tx, actor, scopeOf, id)), warnings };
    });
  }
  // Cùng thao tác "Được chấp nhận" nhưng chạy TRONG giao dịch của bên gọi (Hợp đồng đợt 1: tạo hợp đồng từ phiên bản Đã gửi — đặc tả mục 7).
  // Cùng mã quyền (quote.decide), cùng điều kiện (đang theo đuổi, mỗi cơ hội một phiên bản được chấp nhận), cùng nhật ký. version = null: bỏ qua
  // khoá lạc quan (bên gọi không có version của báo giá); dòng báo giá vẫn được khoá FOR UPDATE trong loadQuote. Trả về danh sách cảnh báo.
  async acceptInTx(tx: Tx, ctx: RequestCtx, id: string, no: number, version: number | null): Promise<string[]> {
    const { actor } = ctx;
    const scopeOf = this.scopeOf(actor);
    if (scopeOf('quote.decide') === null) throw quoteErrors.forbidden();
    {
      const { q, opp } = await this.loadQuote(tx, actor, scopeOf, id, 'quote.decide');
      const v = this.decidable(q, no);
      if (version !== null && q.version !== version) throw quoteErrors.versionConflict(q.version);
      if (!q.isPrimary) throw quoteErrors.notPrimary();
      if (await this.oppHasAccepted(tx, opp.id)) throw quoteErrors.alreadyAccepted();
      const cur = await tx.quoteVersion.findUniqueOrThrow({ where: { id: v.id }, select: { validUntil: true } });
      const today = await todayVn(tx);
      await tx.quoteVersion.update({ where: { id: v.id }, data: { status: 'ACCEPTED', decidedById: actor.employeeId, decidedAt: new Date() } });
      await this.bump(tx, q);
      const synced = await this.syncOpportunityAmount(tx, ctx, opp.id);
      const warnings = cur.validUntil && ymd(cur.validUntil)! < today ? ['EXPIRED'] : [];
      await this.record(tx, ctx, 'quote.version.accept', q, 'Báo giá ' + q.code + ' v' + no + ' được chấp nhận', { versionNo: no, expired: warnings.length > 0, syncedToOpportunity: synced });
      return warnings;
    }
  }

  // ───── POST /quotes/:id/versions/:no/reject ─────
  async reject(ctx: RequestCtx, id: string, no: number, dto: RejectQuoteDto) {
    const { actor } = ctx;
    const scopeOf = this.scopeOf(actor);
    if (scopeOf('quote.decide') === null) throw quoteErrors.forbidden();
    return this.inTx(async (tx) => {
      const { q } = await this.loadQuote(tx, actor, scopeOf, id, 'quote.decide');
      const v = this.decidable(q, no);
      if (q.version !== dto.version) throw quoteErrors.versionConflict(q.version);
      await tx.quoteVersion.update({ where: { id: v.id }, data: { status: 'REJECTED', decidedById: actor.employeeId, decidedAt: new Date(), rejectReason: dto.reason } });
      await this.bump(tx, q);
      await this.record(tx, ctx, 'quote.version.reject', q, 'Báo giá ' + q.code + ' v' + no + ' bị từ chối', { versionNo: no, reason: '(đã ghi)' });
      return { ...(await this.reads.detailIn(tx, actor, scopeOf, id)), warnings: [] as string[] };
    });
  }

  // ───── POST /quotes/:id/primary ─────
  // Đổi báo giá đang theo đuổi (mục 8 điểm 7): báo giá phải có phiên bản đã gửi (R-Q5); cơ hội đã có báo giá được chấp nhận => cố định (R-Q8).
  // Bỏ cờ của báo giá đang theo đuổi cũ TRƯỚC (U-3); cả hai báo giá đều tăng version. Đồng bộ giá trị cơ hội (mục 8 điểm 8b).
  async setPrimary(ctx: RequestCtx, id: string, dto: QuoteVersionRefDto) {
    const { actor } = ctx;
    const scopeOf = this.scopeOf(actor);
    if (scopeOf('quote.send') === null) throw quoteErrors.forbidden();
    return this.inTx(async (tx) => {
      const { q, opp } = await this.loadQuote(tx, actor, scopeOf, id, 'quote.send');
      if (q.version !== dto.version) throw quoteErrors.versionConflict(q.version);
      if (q.isPrimary) return this.reads.detailIn(tx, actor, scopeOf, id);
      if (this.latestSentNo(q) === null) throw quoteErrors.primaryNeedsSent();
      if (await this.oppHasAccepted(tx, opp.id)) throw quoteErrors.primaryFixed();
      const old = await tx.quote.findFirst({ where: { opportunityId: opp.id, isPrimary: true, deletedAt: null }, select: { id: true, code: true } });
      if (old) {
        await tx.$queryRaw`SELECT id FROM quote WHERE id = ${old.id}::uuid FOR UPDATE`;
        await tx.quote.update({ where: { id: old.id }, data: { isPrimary: false, version: { increment: 1 } } });
      }
      await this.bump(tx, q, { isPrimary: true });
      const synced = await this.syncOpportunityAmount(tx, ctx, opp.id);
      await this.record(tx, ctx, 'quote.primary', q, 'Chọn ' + q.code + ' làm báo giá đang theo đuổi', { previous: old ? old.code : null, syncedToOpportunity: synced });
      return this.reads.detailIn(tx, actor, scopeOf, id);
    });
  }
}
