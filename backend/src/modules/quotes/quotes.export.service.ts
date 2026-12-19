import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { AUDIT_PORT, AuditPort } from '../../common/audit/audit.port';
import { Actor, ACTOR_PROVIDER, ActorProvider, RequestCtx } from '../../common/auth/actor';
import { PrismaService } from '../../prisma/prisma.service';
import type { ScopeOf } from '../opportunities/opportunities.access';
import { logoPng } from './export/quote-export.layout';
import { buildQuotePdf } from './export/quote-export.pdf';
import { buildQuoteXlsx } from './export/quote-export.xlsx';
import { priceImages } from '../price-list/price-list.service';
import { allowsQuoteWrite, assertQuoteReadCode, quoteReadWhere } from './quotes.access';
import { quoteErrors } from './quotes.errors';
import { oppRefOf, QUOTE_DETAIL_SELECT, QuoteDetailRow, toVersionDetail } from './quotes.mapper';
import { loadCompanySeal } from './quotes.seal';
import { todayVn } from './quotes.state';

type Tx = Prisma.TransactionClient;
export type ExportFormat = 'pdf' | 'xlsx';
export const EXPORT_FORMATS: readonly ExportFormat[] = ['pdf', 'xlsx'];
// Giới hạn tần suất: số lần tải của MỘT người trong 60 phút (đếm trong audit_log, cùng cách chức năng xuất CSV khách hàng).
export const QUOTE_EXPORT_RATE_LIMIT = 60;
export const QUOTE_EXPORT_WINDOW_MINUTES = 60;
const CONTENT_TYPE: Record<ExportFormat, string> = {
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};
export interface QuoteExportFile { buffer: Buffer; fileName: string; contentType: string }

// Q9 / Q10 — GET /quotes/:id/versions/:no/export?format=pdf|xlsx (docs/QUOTES_DESIGN.md mục 35).
// Quyền: không có quote.read => 403; ngoài phạm vi xem HOẶC không có quote.export trên cơ hội này => 404 như không tồn tại (không lộ báo giá có hay không);
// phiên bản không có => 404. Dữ liệu: phiên bản ĐÃ LƯU, dạng KHÔNG có giá vốn (withCost = false) — tệp xuất không bao giờ có giá vốn, hệ số, tỷ giá.
// Tệp dựng trong bộ nhớ, không ghi ra đĩa, không lưu lại. Nhật ký quote.export: định dạng + số phiên bản, KHÔNG số tiền, KHÔNG tên khách.
@Injectable()
export class QuotesExportService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(ACTOR_PROVIDER) private readonly actors: ActorProvider,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
  ) {}

  private scopeOf(actor: Actor): ScopeOf { return (p) => this.actors.scopeFor(actor, p); }

  async export(ctx: RequestCtx, id: string, versionNo: number, format: string): Promise<QuoteExportFile> {
    if (!EXPORT_FORMATS.includes(format as ExportFormat)) throw quoteErrors.validation([{ field: 'format', message: 'Chỉ tải được pdf hoặc xlsx.' }]);
    const fmt = format as ExportFormat;
    const { actor } = ctx;
    const scopeOf = this.scopeOf(actor);
    assertQuoteReadCode(scopeOf);
    const seal = fmt === 'pdf' ? await loadCompanySeal() : null;
    return this.prisma.$transaction(async (tx: Tx) => {
      const row = (await tx.quote.findFirst({ where: { AND: [{ id }, quoteReadWhere(actor, scopeOf)] }, select: QUOTE_DETAIL_SELECT })) as QuoteDetailRow | null;
      if (!row || !allowsQuoteWrite(actor, scopeOf, 'quote.export', oppRefOf(row.opportunity))) throw quoteErrors.notFound();
      const vRow = row.versions.find((x) => x.versionNo === versionNo);
      if (!vRow) throw quoteErrors.versionNotFound();
      const [rl] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM audit_log WHERE action = 'quote.export' AND actor_employee_id = ${actor.employeeId}::uuid AND occurred_at > now() - make_interval(mins => ${QUOTE_EXPORT_WINDOW_MINUTES}::int)`;
      if ((rl?.n ?? 0) >= QUOTE_EXPORT_RATE_LIMIT) throw quoteErrors.exportRateLimited();
      const v = toVersionDetail(vRow, row.code, await todayVn(tx), false);
      // Ô "Kèm hình ảnh minh hoạ" (mục 9): hình lấy từ bảng giá đang dùng của loại báo giá, theo khoá của dòng.
      const images = v.showImages ? await priceImages(tx, row.template.id, v.lines.map((l) => l.priceKey)) : undefined;
      const buffer = fmt === 'pdf' ? await buildQuotePdf(v, row.code, logoPng(), seal, images) : buildQuoteXlsx(v, row.code, logoPng(), images);
      await this.audit.record(tx, {
        action: 'quote.export', entityType: 'quote', entityId: row.id, entityCode: row.code, summary: 'Tải ' + (fmt === 'pdf' ? 'PDF' : 'Excel') + ' báo giá ' + row.code + ' v' + versionNo,
        changes: { format: fmt, versionNo, status: v.status }, actorEmployeeId: actor.employeeId, requestId: ctx.requestId,
      });
      return { buffer, fileName: v.suggestedFileName + '.' + fmt, contentType: CONTENT_TYPE[fmt] };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, maxWait: 5000, timeout: 30000 });
  }
}
