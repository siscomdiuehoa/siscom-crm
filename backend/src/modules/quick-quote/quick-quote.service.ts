import { Inject, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { Actor, ACTOR_PROVIDER, ActorProvider, RequestCtx } from '../../common/auth/actor';
import { DomainException } from '../../common/errors/domain.exception';
import { mapPrismaError } from '../../common/errors/prisma-error.mapper';
import { PrismaService } from '../../prisma/prisma.service';
import { ContactsService, PreparedContact } from '../customers/customers.contacts.service';
import { CustomersService, PreparedCustomer } from '../customers/customers.service';
import type { CreateCustomerDto } from '../customers/dto/create-customer.dto';
import { OppRef, readsFull, ScopeOf } from '../opportunities/opportunities.access';
import { OpportunityWritesService } from '../opportunities/opportunities.write.service';
import { quoteErrors } from '../quotes/quotes.errors';
import { QuotesService } from '../quotes/quotes.service';
import { QuotesWriteService } from '../quotes/quotes.write.service';
import type { QuickQuoteDto } from './dto/quick-quote.dto';
import { classifyQuickError, MAX_ATTEMPTS, QuickErrorClass, retryDelayMs } from './quick-quote.classify';
import { quickErrors } from './quick-quote.errors';

type Tx = Prisma.TransactionClient;
export interface QuickResult { replayed: boolean; data: unknown }
interface Plan { newCustomer: PreparedCustomer | null; contact: PreparedContact | null }

// Lỗi kiểm dữ liệu của từng phần => tên ô có tiền tố (customer.new.*, opportunity.new.*, content.*…) để giao diện báo đúng ô (mục 3.1).
// Trùng mã số thuế của khách mới (kế hoạch bản 3, C6–C8): 400 VALIDATION_FAILED tại ô customer.new.taxId, mã con CUSTOMER_DUPLICATE_TAX_ID,
// giữ visibleConflict của POST /customers (chỉ có mã / tên khi người gọi xem được khách kia).
export function prefixed(prefix: string, e: unknown): unknown {
  if (!(e instanceof DomainException)) return e;
  if (e.code === 'CUSTOMER_DUPLICATE_TAX_ID' && prefix === 'customer.new') {
    const d = typeof e.details === 'object' && e.details !== null ? e.details : {};
    return new DomainException(400, 'VALIDATION_FAILED', 'Dữ liệu gửi lên không hợp lệ.', [{ field: 'customer.new.taxId', code: e.code, message: e.message, ...d }]);
  }
  if (e.code !== 'VALIDATION_FAILED' || !Array.isArray(e.details)) return e;
  const details = e.details.map((d: unknown) => {
    if (typeof d === 'string') return { field: prefix, message: d };
    if (typeof d === 'object' && d !== null && typeof (d as { field?: unknown }).field === 'string') return { ...(d as object), field: prefix + '.' + (d as { field: string }).field };
    return { field: prefix, ...(typeof d === 'object' && d !== null ? d : {}) };
  });
  return new DomainException(400, 'VALIDATION_FAILED', e.message, details);
}
async function stage<T>(prefix: string, fn: () => Promise<T>): Promise<T> {
  try { return await fn(); } catch (e) { throw prefixed(prefix, e); }
}
function stageSync<T>(prefix: string, fn: () => T): T {
  try { return fn(); } catch (e) { throw prefixed(prefix, e); }
}
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
// Chỉ ghi MÃ lỗi vào nhật ký, không ghi thông điệp (có thể chứa dữ liệu).
const errCode = (e: unknown): string => {
  const c = typeof e === 'object' && e !== null ? (e as { code?: unknown }).code : undefined;
  return typeof c === 'string' && /^[A-Z0-9_]{1,16}$/i.test(c) ? c : 'khong-ma';
};

// BIZ-02 — POST /quotes/quick (docs/QUOTES_DESIGN.md mục 34; kế hoạch bản 3 đã thẩm định PASS 09/12/2026).
// Khách mới + người liên hệ chính + cơ hội mới + báo giá + nội dung phiên bản 1 ghi trong MỘT giao dịch REPEATABLE READ: đủ cả hoặc không có gì.
// Khoá chống ghi lặp = clientQuoteId do trình duyệt sinh => id báo giá (ngoại lệ "id không nhận từ client" CHỈ cho lệnh này).
// Mỗi phần gọi đúng lõi ghi của lệnh cũ (createInTx / saveDraftInTx): quyền, luật, nhật ký y như khi gọi riêng; mọi dòng nhật ký cùng requestId.
// Gửi lại (mục 3.2.1): chỉ trả 200 khi người gửi HIỆN còn quote.create, là người tạo, báo giá chưa xoá và HIỆN còn xem được báo giá
// (đúng vị từ của GET /quotes/:id). Thiếu quote.create => 403; thiếu điều kiện khác => 409 QUICK_KEY_CONFLICT, không nội dung, không lý do.
// Gửi lại KHÔNG phải cập nhật (mục 3.2.2): bỏ qua toàn bộ thân, không ghi gì, không thêm nhật ký; máy chủ KHÔNG so nội dung hai lần gửi.
// Lỗi (mục 3.3.1, bản 3): giao dịch lỗi luôn bị huỷ; xung đột tuần tự / khoá chết => thử lại cả giao dịch (tối đa 3 lần); sau MỌI lỗi khác
// (kể cả trùng mã số thuế) kiểm lại clientQuoteId trong giao dịch MỚI trước — có báo giá thì áp 3.2.1, không có mới trả lỗi của lần thử.
@Injectable()
export class QuickQuoteService {
  private readonly log = new Logger('QuickQuoteService');
  constructor(
    private readonly prisma: PrismaService,
    @Inject(ACTOR_PROVIDER) private readonly actors: ActorProvider,
    private readonly customers: CustomersService,
    private readonly contacts: ContactsService,
    private readonly opps: OpportunityWritesService,
    private readonly quotes: QuotesWriteService,
    private readonly reads: QuotesService,
  ) {}

  private scopeOf(actor: Actor): ScopeOf { return (p) => this.actors.scopeFor(actor, p); }

  private inTx<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL lock_timeout = '5s'`;
      await tx.$executeRaw`SET LOCAL statement_timeout = '15s'`;
      return fn(tx);
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, maxWait: 5000, timeout: 15000 });
  }

  async create(ctx: RequestCtx, dto: QuickQuoteDto, wait: (ms: number) => Promise<void> = sleep): Promise<QuickResult> {
    const { actor } = ctx;
    const scopeOf = this.scopeOf(actor);
    if (scopeOf('quote.create') === null) throw quoteErrors.forbidden('Không có quyền lập báo giá.');
    // PR287-R1-BIZ-01: sau kiểm cấu trúc (ValidationPipe) và quote.create, xét khoá TRƯỚC mọi kiểm nghiệp vụ của việc tạo mới
    // (chọn khách / cơ hội, quyền tạo khách, người liên hệ…). Khoá đã có báo giá => chỉ áp 3.2.1, bỏ qua toàn bộ thân (3.2.2).
    const prior = await this.checkKey(actor, scopeOf, dto.clientQuoteId);
    if (prior) return prior;
    let plan: Plan;
    try {
      plan = this.prepare(actor, dto);
    } catch (e) {
      // Một yêu cầu song song cùng khoá có thể vừa lưu xong giữa lần kiểm trên và lúc này: kiểm lại trước khi trả lỗi nghiệp vụ.
      const again = await this.checkKey(actor, scopeOf, dto.clientQuoteId);
      if (again) return again;
      throw e;
    }
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.inTx((tx) => this.attempt(tx, ctx, scopeOf, dto, plan));
      } catch (e) {
        const cls = classifyQuickError(e);
        if (cls.kind === 'retry' && attempt < MAX_ATTEMPTS) { await wait(retryDelayMs()); continue; }
        // Giao dịch lỗi đã huỷ. Kiểm lại khoá trong giao dịch MỚI (không dùng lại tx hỏng), đủ điều kiện 3.2.1.
        const again = await this.checkKey(actor, scopeOf, dto.clientQuoteId);
        if (again) return again;
        throw await this.toError(cls, e, actor, plan);
      }
    }
  }

  // Đọc khoá trong một giao dịch riêng. 403 / 409 của 3.2.1 giữ nguyên. Mọi lỗi khác (mất kết nối, hết giờ, hết chỗ trong pool…)
  // => không biết khoá đã có báo giá hay chưa => 503 QUICK_OUTCOME_UNKNOWN (PR287-R1-BIZ-02), không trả lỗi hàm ý "chắc chắn chưa lưu".
  private async checkKey(actor: Actor, scopeOf: ScopeOf, key: string): Promise<QuickResult | null> {
    try {
      return await this.inTx((tx) => this.replayIn(tx, actor, scopeOf, key));
    } catch (e) {
      if (e instanceof DomainException) throw e;
      this.log.warn(`BIZ-02: không kiểm được khoá báo giá nhanh (${classifyQuickError(e).kind}/${errCode(e)})`);
      throw quickErrors.outcomeUnknown();
    }
  }

  // Kiểm không chạm DB: chọn đúng một khách / một cơ hội; T4 (khách mới + cơ hội có sẵn) bị từ chối; định dạng khách mới và người liên hệ.
  private prepare(actor: Actor, dto: QuickQuoteDto): Plan {
    const c = dto.customer; const o = dto.opportunity;
    const errs: Array<{ field: string; code: string; message: string }> = [];
    if (!c.id === !c.new) errs.push({ field: 'customer', code: 'CUSTOMER_CHOICE', message: 'Chọn đúng một: khách có sẵn hoặc khách mới.' });
    if (!o.id === !o.new) errs.push({ field: 'opportunity', code: 'OPPORTUNITY_CHOICE', message: 'Chọn đúng một: cơ hội có sẵn hoặc cơ hội mới.' });
    if (c.new && o.id) errs.push({ field: 'opportunity.id', code: 'OPPORTUNITY_NEEDS_EXISTING_CUSTOMER', message: 'Khách mới chưa có cơ hội nào — hãy tạo cơ hội mới cho khách này.' });
    if (errs.length) throw quoteErrors.validation(errs);
    if (!c.new) return { newCustomer: null, contact: null };
    const { contactName, ...cust } = c.new;
    // Owner chốt 15/12/2026: khách mới tạo từ trang Tạo báo giá mà không chọn người phụ trách => người lập báo giá là người phụ trách
    // (Quản trị CRM có phạm vi ALL trước đây để trống => cơ hội mới bị từ chối 409 OPPORTUNITY_CUSTOMER_NO_OWNER). Có chọn => giữ người được chọn.
    const owner = typeof cust.ownerId === 'string' && cust.ownerId.trim() ? cust.ownerId : actor.employeeId;
    const newCustomer = stageSync('customer.new', () => this.customers.prepareCreate(actor, { ...cust, ownerId: owner } as CreateCustomerDto));
    const name = typeof contactName === 'string' ? contactName.trim() : '';
    const contact = name ? stageSync('customer.new.contactName', () => this.contacts.prepareCreate(actor, { fullName: name, phone: newCustomer.phone, isPrimary: true })) : null;
    return { newCustomer, contact };
  }

  private async attempt(tx: Tx, ctx: RequestCtx, scopeOf: ScopeOf, dto: QuickQuoteDto, plan: Plan): Promise<QuickResult> {
    const { actor } = ctx;
    // Bước 1: khoá đã tạo báo giá => trả lại (3.2.1) hoặc từ chối; không ghi gì.
    const prior = await this.replayIn(tx, actor, scopeOf, dto.clientQuoteId);
    if (prior) return prior;
    // Bước 2: ghi cả bộ.
    let customerId: string;
    if (plan.newCustomer) {
      const created = await stage('customer.new', () => this.customers.createInTx(tx, ctx, plan.newCustomer!));
      customerId = created.id;
      if (plan.contact) await stage('customer.new.contactName', () => this.contacts.createInTx(tx, ctx, customerId, plan.contact!));
    } else customerId = dto.customer.id!;
    let opportunityId: string;
    if (dto.opportunity.new) {
      const o = await stage('opportunity.new', () => this.opps.createInTx(tx, ctx, { ...dto.opportunity.new!, customerId }));
      opportunityId = o.id;
    } else {
      opportunityId = dto.opportunity.id!;
      await this.assertOpportunityOf(tx, actor, scopeOf, opportunityId, customerId);
    }
    const q = await stage('quote', () => this.quotes.createInTx(tx, ctx, opportunityId, dto.quote, dto.clientQuoteId));
    const { version } = await tx.quote.findUniqueOrThrow({ where: { id: q.id }, select: { version: true } });
    await stage('content', () => this.quotes.saveDraftInTx(tx, ctx, q.id, 1, { ...dto.content, version }));
    return { replayed: false, data: await this.reads.detailIn(tx, actor, scopeOf, q.id) };
  }

  // T3 (mục 3.1.1): cơ hội có sẵn phải thấy được (404 như POST /opportunities/:id/quotes) và thuộc ĐÚNG khách đã chọn (400 tại ô).
  private async assertOpportunityOf(tx: Tx, actor: Actor, scopeOf: ScopeOf, opportunityId: string, customerId: string): Promise<void> {
    const o = await tx.opportunity.findFirst({ where: { id: opportunityId }, select: { customerId: true, ownerId: true, deletedAt: true, customer: { select: { ownerId: true, deletedAt: true } } } });
    const ref: OppRef | null = o ? { ownerId: o.ownerId, deletedAt: o.deletedAt, customer: { ownerId: o.customer.ownerId, deletedAt: o.customer.deletedAt } } : null;
    if (!o || !ref || !readsFull(actor, scopeOf, ref)) throw quoteErrors.opportunityNotFound();
    if (o.customerId !== customerId) throw quoteErrors.validation([{ field: 'opportunity.id', code: 'OPPORTUNITY_CUSTOMER_MISMATCH', message: 'Cơ hội này không thuộc khách hàng đã chọn.' }]);
  }

  // Mục 3.2.1: điều kiện gửi lại, kiểm theo quyền HIỆN TẠI. null = khoá chưa được dùng.
  private async replayIn(tx: Tx, actor: Actor, scopeOf: ScopeOf, key: string): Promise<QuickResult | null> {
    const q = await tx.quote.findUnique({ where: { id: key }, select: { createdById: true, deletedAt: true } });
    if (!q) return null;
    if (scopeOf('quote.create') === null) throw quoteErrors.forbidden('Không có quyền lập báo giá.');
    if (q.createdById !== actor.employeeId || q.deletedAt !== null) throw quickErrors.keyConflict();
    try {
      return { replayed: true, data: await this.reads.detailIn(tx, actor, scopeOf, key) };
    } catch (e) {
      if (e instanceof DomainException && (e.getStatus() === 404 || e.getStatus() === 403)) throw quickErrors.keyConflict();
      throw e;
    }
  }

  // Khoá CHƯA được dùng (đã kiểm lại ở giao dịch mới) => lỗi của chính lần thử.
  private async toError(cls: QuickErrorClass, e: unknown, actor: Actor, plan: Plan): Promise<unknown> {
    switch (cls.kind) {
      case 'domain': return e;
      case 'retry': case 'lock_timeout': case 'quote_pk': return quickErrors.retryLater();
      case 'unique': {
        const taxId = plan.newCustomer?.taxId;
        if (taxId && /tax_id/i.test(cls.constraint ?? '')) return prefixed('customer.new', await this.customers.duplicateTaxError(actor, taxId));
        return mapPrismaError(e) ?? quoteErrors.conflict();
      }
      default: return e;
    }
  }
}
