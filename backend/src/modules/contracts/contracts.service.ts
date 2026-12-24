import { Inject, Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client';
import { Actor, ACTOR_PROVIDER, ActorProvider, RequestCtx } from '../../common/auth/actor';
import { AUDIT_PORT, AuditPort } from '../../common/audit/audit.port';
import { DomainException } from '../../common/errors/domain.exception';
import { mapPrismaError } from '../../common/errors/prisma-error.mapper';
import { PrismaService } from '../../prisma/prisma.service';
import { OpportunityLifecycleService } from '../opportunities/opportunities.lifecycle.service';
import { quoteReadWhere } from '../quotes/quotes.access';
import { todayVn } from '../quotes/quotes.state';
import { QuotesWriteService } from '../quotes/quotes.write.service';
import { allowsContract, allowsContractCreate, contractReadWhere, ContractWriteCode, readsContract, ScopeOf } from './contracts.access';
import { contractErrors } from './contracts.errors';
import { contractAmounts, defaultInstallments, FieldError, InstallmentInput, installmentViolations, paymentViolations, summarize } from './contracts.rules';
import type { CancelContractDto, CreateContractDto, InstallmentDto, QueryContractsDto, RecordPaymentDto, UpdateContractDto, VoidPaymentDto } from './dto/contract.dto';

type Tx = Prisma.TransactionClient;
const LIST_MAX = 500;
const MIN_YEAR = 2000;
const MAX_YEAR = 2100;

const ymd = (d: Date | null): string | null => (d ? d.toISOString().slice(0, 10) : null);
// Ngày trong dòng lịch sử cho người đọc: DD/MM/YYYY.
const dmy = (v: string | null): string => (v ? v.slice(8, 10) + '/' + v.slice(5, 7) + '/' + v.slice(0, 4) : '');
const blankToNull = (v: string | null | undefined): string | null => (v === undefined || v === null || v.trim() === '' ? null : v.trim());
function dateOf(v: string, field: string, errs: FieldError[]): Date | null {
  const d = new Date(v + 'T00:00:00.000Z');
  const y = d.getUTCFullYear();
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v || y < MIN_YEAR || y > MAX_YEAR) { errs.push({ field, message: 'Ngày không hợp lệ (năm ' + MIN_YEAR + '–' + MAX_YEAR + ').' }); return null; }
  return d;
}
const toInputs = (items: InstallmentDto[]): InstallmentInput[] => items.map((i) => ({ name: i.name.trim(), amountVnd: BigInt(i.amountVnd), dueDate: i.dueDate ? i.dueDate : null }));

const PERSON = { select: { id: true, fullName: true } } as const;
const C_SELECT = {
  id: true, contractNo: true, name: true, status: true, signedOn: true, signedUrl: true, note: true, version: true, subtotalVnd: true, vatPercent: true, vatVnd: true, totalVnd: true,
  ownerId: true, cancelReason: true, cancelledAt: true, createdAt: true,
  customer: { select: { id: true, code: true, name: true } },
  opportunity: { select: { id: true, code: true, title: true, status: true } },
  quote: { select: { id: true, code: true } },
  quoteVersion: { select: { versionNo: true } },
  owner: PERSON,
  installments: { select: { id: true, seq: true, name: true, amountVnd: true, dueDate: true }, orderBy: { seq: 'asc' } },
  payments: { select: { id: true, installmentId: true, paidOn: true, amountVnd: true, note: true, createdAt: true, createdBy: PERSON, voidedAt: true, voidReason: true, voidedBy: PERSON }, orderBy: [{ paidOn: 'asc' }, { createdAt: 'asc' }] },
} satisfies Prisma.ContractSelect;
type CRow = Prisma.ContractGetPayload<{ select: typeof C_SELECT }>;

// Hợp đồng đợt 1 (đặc tả DAC-TA_HOP-DONG_2026-12-23). Quyền: mỗi thao tác kiểm ĐÚNG mã của nó (contracts.access). Không thấy được => 404; thấy được
// nhưng thiếu mã / ngoài điều kiện => 403. Mọi lần ghi: khoá dòng hợp đồng FOR UPDATE, ghi theo version, kèm dòng lịch sử (contract_change) và nhật ký
// trong MỘT giao dịch. Nhật ký chung (audit_log) KHÔNG ghi số tiền — số liệu nằm ở chính các bảng hợp đồng, chỉ người đọc được hợp đồng xem được.
@Injectable()
export class ContractsService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(ACTOR_PROVIDER) private readonly actors: ActorProvider,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    private readonly quotesWrite: QuotesWriteService,
    private readonly lifecycle: OpportunityLifecycleService,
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
      // Chỉ mục duy nhất riêng phần là chốt chặn cuối khi hai người tạo cùng lúc (đã kiểm trước trong giao dịch).
      const text = e instanceof Error ? e.message : '';
      if (text.includes('uq_contract_no_live')) throw contractErrors.duplicateNo();
      if (text.includes('uq_contract_quote_live')) throw contractErrors.quoteHasContract();
      const m = mapPrismaError(e);
      if (!m) throw e;
      throw m.code === 'CUSTOMER_BUSY' ? contractErrors.busy() : m;
    }
  }

  // ───────────────────────── ĐỌC ─────────────────────────
  private map(actor: Actor, scopeOf: ScopeOf, c: CRow, today: string) {
    const s = summarize(c.totalVnd, c.installments.map((i) => ({ id: i.id, seq: i.seq, name: i.name, amountVnd: i.amountVnd, dueDate: ymd(i.dueDate) })),
      c.payments.map((p) => ({ installmentId: p.installmentId, amountVnd: p.amountVnd, voided: p.voidedAt !== null })), today);
    const ref = { ownerId: c.ownerId };
    const live = c.status !== 'CANCELLED';
    const hasPayments = c.payments.some((p) => p.voidedAt === null);
    const manage = live && allowsContract(actor, scopeOf, 'contract.manage', ref);
    const update = live && (manage || allowsContract(actor, scopeOf, 'contract.update', ref));
    return {
      id: c.id, contractNo: c.contractNo, name: c.name, status: c.status, signedOn: ymd(c.signedOn), signedUrl: c.signedUrl, note: c.note, version: c.version,
      subtotalVnd: String(c.subtotalVnd), vatPercent: c.vatPercent, vatVnd: String(c.vatVnd), totalVnd: String(c.totalVnd),
      paidVnd: String(s.paidVnd), remainingVnd: String(s.remainingVnd), hasOverdue: live && s.hasOverdue, next: live ? s.next : null,
      cancelReason: c.cancelReason, cancelledAt: c.cancelledAt, createdAt: c.createdAt,
      customer: c.customer, opportunity: c.opportunity, quote: c.quote ? { id: c.quote.id, code: c.quote.code, versionNo: c.quoteVersion ? c.quoteVersion.versionNo : null } : null, owner: c.owner,
      installments: s.installments.map((i) => ({ id: i.id, seq: i.seq, name: i.name, amountVnd: String(i.amountVnd), dueDate: i.dueDate, paidVnd: String(i.paidVnd), state: i.state })),
      payments: c.payments.map((p) => ({ id: p.id, installmentId: p.installmentId, paidOn: ymd(p.paidOn), amountVnd: String(p.amountVnd), note: p.note, createdAt: p.createdAt, createdBy: p.createdBy,
        voided: p.voidedAt !== null, voidedAt: p.voidedAt, voidReason: p.voidReason, voidedBy: p.voidedBy })),
      can: {
        update, editInstallments: update && (manage || !hasPayments), manage,
        pay: c.status === 'ACTIVE' && allowsContract(actor, scopeOf, 'contract.pay', ref),
        voidPayment: live && allowsContract(actor, scopeOf, 'contract.pay_void', ref),
      },
    };
  }

  async list(ctx: RequestCtx, q: QueryContractsDto) {
    const { actor } = ctx; const scopeOf = this.scopeOf(actor);
    if (scopeOf('contract.read') === null) throw contractErrors.forbidden('Không có quyền xem hợp đồng.');
    const and: Prisma.ContractWhereInput[] = [contractReadWhere(actor, scopeOf)];
    if (q.status) and.push({ status: q.status });
    if (q.ownerId) and.push({ ownerId: q.ownerId });
    if (q.customerId) and.push({ customerId: q.customerId });
    if (q.opportunityId) and.push({ opportunityId: q.opportunityId });
    if (q.quoteId) and.push({ quoteId: q.quoteId });
    if (q.q) and.push({ OR: [{ contractNo: { contains: q.q, mode: 'insensitive' } }, { name: { contains: q.q, mode: 'insensitive' } }, { customer: { is: { name: { contains: q.q, mode: 'insensitive' } } } }] });
    return this.prisma.$transaction(async (tx) => {
      const today = await todayVn(tx);
      const rows = (await tx.contract.findMany({ where: { AND: and }, select: C_SELECT, orderBy: [{ signedOn: 'desc' }, { createdAt: 'desc' }], take: LIST_MAX + 1 })) as CRow[];
      const truncated = rows.length > LIST_MAX;
      let items = rows.slice(0, LIST_MAX).map((c) => { const { payments: _p, ...rest } = this.map(actor, scopeOf, c, today); return rest; });
      if (q.overdue === 'true') items = items.filter((i) => i.hasOverdue);
      return { items, truncated, canCreate: scopeOf('contract.create') !== null };
    });
  }

  async detail(ctx: RequestCtx, id: string) {
    const { actor } = ctx; const scopeOf = this.scopeOf(actor);
    return this.prisma.$transaction((tx) => this.detailIn(tx, actor, scopeOf, id));
  }
  private async detailIn(tx: Tx, actor: Actor, scopeOf: ScopeOf, id: string) {
    const c = (await tx.contract.findFirst({ where: { AND: [{ id }, contractReadWhere(actor, scopeOf)] }, select: C_SELECT })) as CRow | null;
    if (!c) throw contractErrors.notFound();
    const changes = await tx.contractChange.findMany({ where: { contractId: id }, select: { id: true, kind: true, summary: true, changedAt: true, changedBy: PERSON }, orderBy: { changedAt: 'desc' }, take: 200 });
    return { ...this.map(actor, scopeOf, c, await todayVn(tx)), changes };
  }

  // GET /contracts/prefill — số liệu điền sẵn cho biểu mẫu "Tạo hợp đồng" từ một phiên bản báo giá (không ghi gì).
  async prefill(ctx: RequestCtx, quoteId: string, versionNo: number) {
    const { actor } = ctx; const scopeOf = this.scopeOf(actor);
    if (scopeOf('contract.create') === null) throw contractErrors.forbidden('Không có quyền tạo hợp đồng.');
    return this.prisma.$transaction(async (tx) => {
      const src = await this.loadQuoteSource(tx, actor, scopeOf, quoteId, versionNo);
      const existing = await tx.contract.findFirst({ where: { quoteId, status: { not: 'CANCELLED' } }, select: { id: true, contractNo: true } });
      return {
        quote: { id: src.quote.id, code: src.quote.code, versionNo, status: src.version.status, title: src.version.title },
        customer: { id: src.customer.id, code: src.customer.code, name: src.customer.name }, opportunity: { id: src.opp.id, code: src.opp.code, title: src.opp.title, status: src.opp.status },
        subtotalVnd: String(src.subtotalVnd), vatVnd: String(src.vatVnd), totalVnd: String(src.totalVnd),
        installments: defaultInstallments(src.totalVnd).map((i) => ({ name: i.name, amountVnd: String(i.amountVnd), dueDate: i.dueDate })),
        needsHandover: src.opp.status === 'OPEN' || src.opp.status === 'ON_HOLD',
        existingContract: existing,
      };
    });
  }

  // Phiên bản báo giá làm nguồn: phải ĐỌC được báo giá (cùng vị từ với module Báo giá) và phiên bản ở trạng thái Đã gửi / Khách đồng ý.
  private async loadQuoteSource(tx: Tx, actor: Actor, scopeOf: ScopeOf, quoteId: string, versionNo: number) {
    const quote = await tx.quote.findFirst({
      where: { AND: [{ id: quoteId }, quoteReadWhere(actor, scopeOf)] },
      select: { id: true, code: true, customerId: true, opportunityId: true,
        opportunity: { select: { id: true, code: true, title: true, status: true, ownerId: true, customer: { select: { id: true, code: true, name: true, ownerId: true } } } },
        versions: { where: { versionNo }, select: { id: true, status: true, title: true, subtotalVnd: true, totalVnd: true } } },
    });
    if (!quote || quote.versions.length !== 1) throw contractErrors.quoteNotFound();
    const version = quote.versions[0]!;
    if (version.status !== 'SENT' && version.status !== 'ACCEPTED') throw contractErrors.state('Chỉ tạo hợp đồng từ phiên bản báo giá đã gửi hoặc đã được khách đồng ý.');
    if (version.subtotalVnd <= 0n || version.totalVnd < version.subtotalVnd) throw contractErrors.state('Báo giá chưa có giá trị hợp lệ để lập hợp đồng.');
    const { customer, ...opp } = quote.opportunity;
    return { quote, version, opp, customer, subtotalVnd: version.subtotalVnd, vatVnd: version.totalVnd - version.subtotalVnd, totalVnd: version.totalVnd };
  }

  // ───────────────────────── GHI ─────────────────────────
  private async change(tx: Tx, ctx: RequestCtx, c: { id: string; contractNo: string }, kind: string, summary: string, action: string, changes: Record<string, unknown> = {}): Promise<void> {
    await tx.contractChange.create({ data: { contractId: c.id, kind, summary: summary.slice(0, 500), changedById: ctx.actor.employeeId } });
    await this.audit.record(tx, { action, entityType: 'contract', entityId: c.id, entityCode: c.contractNo, summary: kind + ' ' + c.contractNo, changes, actorEmployeeId: ctx.actor.employeeId, requestId: ctx.requestId });
  }

  private async assertNoLive(tx: Tx, contractNo: string, exceptId?: string): Promise<void> {
    const dup = await tx.contract.findFirst({ where: { contractNo: { equals: contractNo, mode: 'insensitive' }, status: { not: 'CANCELLED' }, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { id: true } });
    if (dup) throw contractErrors.duplicateNo();
  }

  // POST /contracts — đặc tả mục 5.1 và 7. MỘT giao dịch: (nếu cần) chấp nhận báo giá + chốt Thắng cơ hội + tạo hợp đồng và các đợt; lỗi ở bất kỳ bước
  // nào => không ghi gì.
  async create(ctx: RequestCtx, dto: CreateContractDto) {
    const { actor } = ctx; const scopeOf = this.scopeOf(actor);
    if (scopeOf('contract.create') === null) throw contractErrors.forbidden('Không có quyền tạo hợp đồng.');
    const errs: FieldError[] = [];
    const signedOn = dateOf(dto.signedOn, 'signedOn', errs);
    const signedUrl = blankToNull(dto.signedUrl);
    const fromQuote = !!dto.quoteId;
    if (fromQuote && dto.versionNo === undefined) errs.push({ field: 'versionNo', message: 'Thiếu số phiên bản báo giá.' });
    if (!fromQuote) {
      if (!dto.customerId) errs.push({ field: 'customerId', message: 'Vui lòng chọn khách hàng.' });
      if (!dto.subtotalVnd || BigInt(dto.subtotalVnd) <= 0n) errs.push({ field: 'subtotalVnd', message: 'Giá trị trước VAT phải lớn hơn 0.' });
      if (dto.vatPercent === undefined) errs.push({ field: 'vatPercent', message: 'Vui lòng nhập thuế suất VAT.' });
    }
    if (errs.length || !signedOn) throw contractErrors.validation(errs);
    return this.inTx(async (tx) => {
      const today = await todayVn(tx);
      if (dto.signedOn > today) throw contractErrors.validation([{ field: 'signedOn', message: 'Ngày ký không được ở tương lai.' }]);
      let customerId: string; let customerOwnerId: string | null; let quoteId: string | null = null; let quoteVersionId: string | null = null; let vatPercent: number | null = null;
      let opp: { id: string; status: string; ownerId: string } | null = null;
      let amounts: { subtotalVnd: bigint; vatVnd: bigint; totalVnd: bigint };
      let acceptQuote = false;
      if (fromQuote) {
        const src = await this.loadQuoteSource(tx, actor, scopeOf, dto.quoteId!, dto.versionNo!);
        customerId = src.quote.customerId; customerOwnerId = src.customer.ownerId; quoteId = src.quote.id; quoteVersionId = src.version.id; opp = src.opp;
        amounts = { subtotalVnd: src.subtotalVnd, vatVnd: src.vatVnd, totalVnd: src.totalVnd };
        acceptQuote = src.version.status === 'SENT';
      } else {
        const customer = await tx.customer.findFirst({ where: { id: dto.customerId!, deletedAt: null }, select: { id: true, ownerId: true } });
        if (!customer) throw contractErrors.customerNotFound();
        customerId = customer.id; customerOwnerId = customer.ownerId; vatPercent = dto.vatPercent!;
        amounts = contractAmounts(BigInt(dto.subtotalVnd!), vatPercent);
        if (dto.opportunityId) {
          opp = await tx.opportunity.findFirst({ where: { id: dto.opportunityId, customerId, deletedAt: null }, select: { id: true, status: true, ownerId: true } });
          if (!opp) throw contractErrors.opportunityNotFound();
        }
      }
      if (!allowsContractCreate(actor, scopeOf, { opportunityOwnerId: opp ? opp.ownerId : null, customerOwnerId })) throw contractErrors.forbidden('Chỉ người phụ trách cơ hội hoặc khách hàng được tạo hợp đồng này.');
      const inputs = toInputs(dto.installments);
      const instErrs = installmentViolations(amounts.totalVnd, inputs);
      const needsWin = opp !== null && (opp.status === 'OPEN' || opp.status === 'ON_HOLD');
      if (opp !== null && opp.status === 'LOST') throw contractErrors.state('Cơ hội đã Thua. Quản trị cần mở lại cơ hội trước khi lập hợp đồng.');
      if (needsWin) {
        // Bước Thắng của cơ hội bắt buộc người nhận bàn giao và đường dẫn chứng từ (docs/SALES_DESIGN.md §6.5).
        if (!dto.handoverToId) instErrs.push({ field: 'handoverToId', message: 'Vui lòng chọn người nhận bàn giao.' });
        if (!signedUrl) instErrs.push({ field: 'signedUrl', message: 'Cần đường dẫn tệp hợp đồng đã ký để chốt Thắng cơ hội.' });
      }
      if (instErrs.length) throw contractErrors.validation(instErrs);
      await this.assertNoLive(tx, dto.contractNo);
      if (quoteId && (await tx.contract.findFirst({ where: { quoteId, status: { not: 'CANCELLED' } }, select: { id: true } }))) throw contractErrors.quoteHasContract();
      if (acceptQuote) await this.quotesWrite.acceptInTx(tx, ctx, quoteId!, dto.versionNo!, null);
      if (needsWin) {
        await this.lifecycle.winInTx(tx, ctx, opp!.id, { version: null, wonAmountVnd: String(amounts.subtotalVnd), wonDocType: 'HOP_DONG', wonDocNo: dto.contractNo, wonDocDate: dto.signedOn,
          wonDocUrl: signedUrl!, wonDocFileName: null, handoverToId: dto.handoverToId!, ...(dto.handoverDueDate ? { handoverDueDate: dto.handoverDueDate } : {}) });
      }
      const created = await tx.contract.create({
        data: { contractNo: dto.contractNo, name: dto.name, customerId, opportunityId: opp ? opp.id : null, quoteId, quoteVersionId, ownerId: actor.employeeId, signedOn, ...amounts, vatPercent, signedUrl,
          note: blankToNull(dto.note), createdById: actor.employeeId, updatedById: actor.employeeId },
        select: { id: true, contractNo: true },
      });
      await tx.contractInstallment.createMany({ data: inputs.map((i, k) => ({ contractId: created.id, seq: k + 1, name: i.name, amountVnd: i.amountVnd, dueDate: i.dueDate ? new Date(i.dueDate + 'T00:00:00.000Z') : null })) });
      await this.change(tx, ctx, created, 'Tạo hợp đồng', 'Tạo hợp đồng' + (quoteId ? ' từ báo giá' : '') + (needsWin ? '; chốt Thắng cơ hội' : ''), 'contract.create',
        { fromQuote, installments: inputs.length, wonOpportunity: needsWin, acceptedQuote: acceptQuote });
      return this.detailIn(tx, actor, scopeOf, created.id);
    });
  }

  // Khoá dòng rồi mới đọc và kiểm quyền => căn cứ quyền không đổi giữa lúc kiểm và lúc ghi.
  private async loadForWrite(tx: Tx, actor: Actor, scopeOf: ScopeOf, id: string, codes: ContractWriteCode[]) {
    const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM contract WHERE id = ${id}::uuid FOR UPDATE`;
    const c = locked.length ? ((await tx.contract.findFirst({ where: { id }, select: C_SELECT })) as CRow | null) : null;
    if (!c || !readsContract(actor, scopeOf, { ownerId: c.ownerId })) throw contractErrors.notFound();
    if (!codes.some((code) => allowsContract(actor, scopeOf, code, { ownerId: c.ownerId }))) throw contractErrors.forbidden();
    return c;
  }
  private async bump(tx: Tx, ctx: RequestCtx, c: CRow, data: Prisma.ContractUncheckedUpdateManyInput = {}): Promise<void> {
    const r = await tx.contract.updateMany({ where: { id: c.id, version: c.version }, data: { ...data, version: { increment: 1 }, updatedById: ctx.actor.employeeId } });
    if (r.count !== 1) throw contractErrors.versionConflict(c.version);
  }
  private paidOf(c: CRow): bigint { return c.payments.reduce((n, p) => (p.voidedAt === null ? n + p.amountVnd : n), 0n); }

  // PATCH /contracts/:id — quy tắc 6.8. Thông tin: người phụ trách (contract.update) hoặc quản lý. Các đợt: người phụ trách khi CHƯA có lần thu;
  // sau lần thu đầu tiên chỉ contract.manage. Giá trị và người phụ trách: chỉ contract.manage.
  async update(ctx: RequestCtx, id: string, dto: UpdateContractDto) {
    const { actor } = ctx; const scopeOf = this.scopeOf(actor);
    const errs: FieldError[] = [];
    const signedOn = dto.signedOn !== undefined ? dateOf(dto.signedOn, 'signedOn', errs) : undefined;
    if (errs.length) throw contractErrors.validation(errs);
    return this.inTx(async (tx) => {
      const c = await this.loadForWrite(tx, actor, scopeOf, id, ['contract.update', 'contract.manage']);
      if (c.status === 'CANCELLED') throw contractErrors.state('Hợp đồng đã huỷ, không sửa được.');
      if (c.version !== dto.version) throw contractErrors.versionConflict(c.version);
      const manage = allowsContract(actor, scopeOf, 'contract.manage', { ownerId: c.ownerId });
      const paid = this.paidOf(c);
      const data: Prisma.ContractUncheckedUpdateManyInput = {};
      const notes: string[] = [];
      if (dto.contractNo !== undefined && dto.contractNo !== c.contractNo) { await this.assertNoLive(tx, dto.contractNo, c.id); data.contractNo = dto.contractNo; notes.push('số hợp đồng'); }
      if (dto.name !== undefined && dto.name !== c.name) { data.name = dto.name; notes.push('tên hợp đồng'); }
      if (signedOn && dto.signedOn !== ymd(c.signedOn)) {
        if (dto.signedOn! > (await todayVn(tx))) throw contractErrors.validation([{ field: 'signedOn', message: 'Ngày ký không được ở tương lai.' }]);
        data.signedOn = signedOn; notes.push('ngày ký');
      }
      if (dto.signedUrl !== undefined && blankToNull(dto.signedUrl) !== c.signedUrl) { data.signedUrl = blankToNull(dto.signedUrl); notes.push('đường dẫn tệp'); }
      if (dto.note !== undefined && blankToNull(dto.note) !== c.note) { data.note = blankToNull(dto.note); notes.push('ghi chú'); }
      let total = c.totalVnd;
      if (dto.subtotalVnd !== undefined || dto.vatVnd !== undefined) {
        if (!manage) throw contractErrors.forbidden('Chỉ Quản trị được sửa giá trị hợp đồng.');
        const subtotal = dto.subtotalVnd !== undefined ? BigInt(dto.subtotalVnd) : c.subtotalVnd;
        const vat = dto.vatVnd !== undefined ? BigInt(dto.vatVnd) : c.vatVnd;
        if (subtotal <= 0n) throw contractErrors.validation([{ field: 'subtotalVnd', message: 'Giá trị trước VAT phải lớn hơn 0.' }]);
        if (subtotal !== c.subtotalVnd || vat !== c.vatVnd) {
          total = subtotal + vat;
          if (total < paid) throw contractErrors.validation([{ field: 'subtotalVnd', message: 'Giá trị hợp đồng không được nhỏ hơn số tiền đã thu.' }]);
          data.subtotalVnd = subtotal; data.vatVnd = vat; data.totalVnd = total; data.vatPercent = null; notes.push('giá trị hợp đồng');
        }
      }
      if (dto.ownerId !== undefined && dto.ownerId !== c.ownerId) {
        if (!manage) throw contractErrors.forbidden('Chỉ Quản trị được đổi người phụ trách hợp đồng.');
        const emp = await tx.employee.findFirst({ where: { id: dto.ownerId, status: 'ACTIVE', deletedAt: null }, select: { id: true } });
        if (!emp) throw contractErrors.validation([{ field: 'ownerId', message: 'Người phụ trách không hợp lệ.' }]);
        data.ownerId = dto.ownerId; notes.push('người phụ trách');
      }
      if (dto.installments !== undefined) {
        const hasPayments = c.payments.some((p) => p.voidedAt === null);
        if (hasPayments && !manage) throw contractErrors.forbidden('Hợp đồng đã có lần thu. Chỉ Quản trị được sửa các đợt thanh toán.');
        const inputs = toInputs(dto.installments);
        const instErrs = installmentViolations(total, inputs);
        if (instErrs.length) throw contractErrors.validation(instErrs);
        // Sửa tại chỗ theo thứ tự (giữ id để các lần thu vẫn gắn đúng đợt); đợt thừa chỉ xoá được khi chưa từng có lần thu nào (kể cả đã huỷ).
        const old = c.installments;
        const used = new Set(c.payments.map((p) => p.installmentId));
        for (const extra of old.slice(inputs.length)) if (used.has(extra.id)) throw contractErrors.validation([{ field: 'installments', message: 'Đợt "' + extra.name + '" đã có lần thu nên không bỏ được.' }]);
        for (const extra of old.slice(inputs.length)) await tx.contractInstallment.delete({ where: { id: extra.id } });
        for (let k = 0; k < inputs.length; k++) {
          const i = inputs[k]!; const due = i.dueDate ? new Date(i.dueDate + 'T00:00:00.000Z') : null;
          if (k < old.length) await tx.contractInstallment.update({ where: { id: old[k]!.id }, data: { name: i.name, amountVnd: i.amountVnd, dueDate: due } });
          else await tx.contractInstallment.create({ data: { contractId: c.id, seq: k + 1, name: i.name, amountVnd: i.amountVnd, dueDate: due } });
        }
        notes.push('các đợt thanh toán');
      } else if (total !== c.totalVnd) {
        throw contractErrors.validation([{ field: 'installments', message: 'Đổi giá trị hợp đồng phải gửi kèm các đợt thanh toán có tổng bằng giá trị mới.' }]);
      }
      if (notes.length === 0) return this.detailIn(tx, actor, scopeOf, id);
      if (total !== c.totalVnd) data.status = paid >= total ? 'PAID' : 'ACTIVE';
      await this.bump(tx, ctx, c, data);
      await this.change(tx, ctx, { id: c.id, contractNo: (data.contractNo as string | undefined) ?? c.contractNo }, 'Sửa hợp đồng', 'Sửa: ' + notes.join(', '), 'contract.update', { fields: notes });
      return this.detailIn(tx, actor, scopeOf, id);
    });
  }

  // POST /contracts/:id/cancel — chỉ contract.manage, bắt buộc lý do. Không xoá dữ liệu; KHÔNG tự mở lại cơ hội (đặc tả mục 7).
  async cancel(ctx: RequestCtx, id: string, dto: CancelContractDto) {
    const { actor } = ctx; const scopeOf = this.scopeOf(actor);
    return this.inTx(async (tx) => {
      const c = await this.loadForWrite(tx, actor, scopeOf, id, ['contract.manage']);
      if (c.status === 'CANCELLED') throw contractErrors.state('Hợp đồng đã huỷ.');
      if (c.version !== dto.version) throw contractErrors.versionConflict(c.version);
      await this.bump(tx, ctx, c, { status: 'CANCELLED', cancelReason: dto.reason, cancelledAt: new Date(), cancelledById: actor.employeeId });
      await this.change(tx, ctx, c, 'Huỷ hợp đồng', 'Huỷ hợp đồng. Lý do: ' + dto.reason, 'contract.cancel');
      return this.detailIn(tx, actor, scopeOf, id);
    });
  }

  // POST /contracts/:id/payments — quy tắc 6.4. Một đợt có thể nhận nhiều lần trả; tổng đã thu không vượt giá trị hợp đồng.
  async recordPayment(ctx: RequestCtx, id: string, dto: RecordPaymentDto) {
    const { actor } = ctx; const scopeOf = this.scopeOf(actor);
    const errs: FieldError[] = [];
    const paidOn = dateOf(dto.paidOn, 'paidOn', errs);
    if (errs.length || !paidOn) throw contractErrors.validation(errs);
    return this.inTx(async (tx) => {
      const c = await this.loadForWrite(tx, actor, scopeOf, id, ['contract.pay']);
      if (c.status === 'CANCELLED') throw contractErrors.state('Hợp đồng đã huỷ, không ghi nhận thanh toán được.');
      const inst = c.installments.find((i) => i.id === dto.installmentId);
      if (!inst) throw contractErrors.validation([{ field: 'installmentId', message: 'Đợt thanh toán không thuộc hợp đồng này.' }]);
      const paid = this.paidOf(c); const amount = BigInt(dto.amountVnd);
      const v = paymentViolations({ totalVnd: c.totalVnd, paidVnd: paid, amountVnd: amount, paidOn: dto.paidOn, today: await todayVn(tx) });
      if (v.length) throw contractErrors.validation(v);
      await tx.contractPayment.create({ data: { contractId: c.id, installmentId: inst.id, paidOn, amountVnd: amount, note: blankToNull(dto.note), createdById: actor.employeeId } });
      await this.bump(tx, ctx, c, paid + amount >= c.totalVnd ? { status: 'PAID' } : {});
      await this.change(tx, ctx, c, 'Ghi nhận thanh toán', 'Ghi nhận thanh toán đợt "' + inst.name + '" ngày ' + dmy(dto.paidOn), 'contract.payment.record', { installmentSeq: inst.seq });
      return this.detailIn(tx, actor, scopeOf, id);
    });
  }

  // POST /contracts/:id/payments/:paymentId/void — quy tắc 6.7: ghi sai thì HUỶ kèm lý do rồi ghi lại; không sửa đè, không xoá.
  async voidPayment(ctx: RequestCtx, id: string, paymentId: string, dto: VoidPaymentDto) {
    const { actor } = ctx; const scopeOf = this.scopeOf(actor);
    return this.inTx(async (tx) => {
      const c = await this.loadForWrite(tx, actor, scopeOf, id, ['contract.pay_void']);
      if (c.status === 'CANCELLED') throw contractErrors.state('Hợp đồng đã huỷ.');
      const p = c.payments.find((x) => x.id === paymentId);
      if (!p) throw contractErrors.paymentNotFound();
      if (p.voidedAt !== null) throw contractErrors.state('Lần thu này đã huỷ.');
      await tx.contractPayment.update({ where: { id: p.id }, data: { voidedAt: new Date(), voidedById: actor.employeeId, voidReason: dto.reason } });
      await this.bump(tx, ctx, c, { status: 'ACTIVE' });
      await this.change(tx, ctx, c, 'Huỷ lần thu', 'Huỷ lần thu ngày ' + dmy(ymd(p.paidOn)) + '. Lý do: ' + dto.reason, 'contract.payment.void');
      return this.detailIn(tx, actor, scopeOf, id);
    });
  }
}
