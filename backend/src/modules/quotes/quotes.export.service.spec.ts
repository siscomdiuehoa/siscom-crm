import { inflateRawSync } from 'node:zlib';
import type { AuditEntry } from '../../common/audit/audit.port';
import type { Actor, Permission, Scope } from '../../common/auth/actor';
import { DomainException } from '../../common/errors/domain.exception';
import type { PrismaService } from '../../prisma/prisma.service';
import type { QuoteDetailRow, VersionDetailRow } from './quotes.mapper';
import { QUOTE_EXPORT_RATE_LIMIT, QuotesExportService } from './quotes.export.service';

// Q9 / Q10 (docs/QUOTES_DESIGN.md mục 35): quyền, 404 không lộ tồn tại, giới hạn tần suất, nhật ký không có số tiền, tệp không có giá vốn. Dữ liệu GIẢ.
const ME: Actor = { employeeId: '00000000-0000-4000-8000-0000000000a1', departmentId: 'd1' };
const OTHER = '00000000-0000-4000-8000-0000000000b2';
const scopes = (m: Partial<Record<Permission, Scope>>) => (p: Permission): Scope | null => m[p] ?? null;
const SALES = scopes({ 'quote.read': 'OWN', 'quote.export': 'OWN', 'opportunity.read': 'OWN' });
const ACCOUNTANT = scopes({ 'quote.read': 'ALL', 'quote.export': 'ALL', 'opportunity.read': 'ALL' });
const READ_ONLY = scopes({ 'quote.read': 'ALL', 'opportunity.read': 'ALL' });
const TECHNICIAN = scopes({});
const COST = 987654321n;   // giá vốn giả — không bao giờ được xuất hiện trong tệp

function version(o: Partial<VersionDetailRow> = {}): VersionDetailRow {
  const e = { id: ME.employeeId, code: 'NV-1', fullName: 'Người thử' };
  return {
    id: 'v1', versionNo: 1, status: 'SENT', codeSnapshot: 'BG-0042', itemName: 'Hạng mục thử', printTemplate: 'siscom-v1', templateName: 'Thử', title: 'BÁO GIÁ THỬ', columns: [], pricing: null, vatMode: 'QUOTE',
    quoteDate: new Date('2026-12-14T00:00:00Z'), validUntil: new Date('2026-12-29T00:00:00Z'), clientName: 'Khách thử', clientContact: null, clientCompany: 'Công ty thử', clientPhone: null, clientEmail: null,
    clientAddress: null, projectName: null, quoterName: 'Người thử', quoterTitle: null, quoterPhone: null, quoterEmail: null, intro: '', terms: 'Điều khoản thử', paymentInfo: '',
    subtotalVnd: 2000n, base8Vnd: 0n, base10Vnd: 2000n, vat8Vnd: 0n, vat10Vnd: 200n, totalVnd: 2200n, note: 'ghi chú nội bộ thử', rejectReason: null, createdById: ME.employeeId,
    createdAt: new Date(0), updatedAt: new Date(0), sentAt: null, decidedAt: null, createdBy: e, sentBy: null, decidedBy: null,
    lines: [{ lineNo: 1, kind: 'ITEM', description: 'Hàng thử', unit: 'Bộ', note: null, extra: {}, quantity: { toString: () => '2' }, unitPriceVnd: 1000n, vatPercent: 10, amountVnd: 2000n, costPriceVnd: COST }],
    ...o,
  };
}
function quote(ownerId = ME.employeeId, versions = [version()]): QuoteDetailRow {
  return {
    id: '00000000-0000-4000-8000-00000000c001', code: 'BG-0042', itemName: 'Hạng mục thử', isPrimary: true, version: 1, createdAt: new Date(0), updatedAt: new Date(0),
    template: { id: 't', code: 'T', name: 'Thử' }, createdBy: { id: ME.employeeId, code: 'NV-1', fullName: 'Người thử' },
    opportunity: { id: 'o', code: 'CH-1', title: 'Cơ hội thử', status: 'OPEN', ownerId, deletedAt: null, customer: { id: 'c', code: 'KH-1', name: 'Khách thử', ownerId: null, deletedAt: null } },
    versions,
  };
}

function setup(scopeOf: (p: Permission) => Scope | null, row: QuoteDetailRow | null, recent = 0) {
  const audits: AuditEntry[] = [];
  const tx = {
    quote: { findFirst: jest.fn(async () => row) },
    $queryRaw: jest.fn(async (parts: TemplateStringsArray) => (parts.join('').includes('audit_log') ? [{ n: recent }] : [{ d: '2026-12-14' }])),
  };
  const prisma = { $transaction: jest.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)) } as unknown as PrismaService;
  const svc = new QuotesExportService(prisma, { scopeFor: (_a: Actor, p: Permission) => scopeOf(p) } as never, { record: async (_t: unknown, e: AuditEntry) => { audits.push(e); } });
  return { svc, audits, tx };
}
const ctx = { actor: ME, requestId: 'req-1' } as never;
const status = async (p: Promise<unknown>) => { try { await p; return 0; } catch (e) { return e instanceof DomainException ? e.getStatus() : -1; } };
function unzipAll(b: Buffer): string {
  const all: Buffer[] = []; let p = 0;
  while (b.readUInt32LE(p) === 0x04034b50) { const c = b.readUInt32LE(p + 18); const n = b.readUInt16LE(p + 26); const x = b.readUInt16LE(p + 28); all.push(inflateRawSync(b.subarray(p + 30 + n + x, p + 30 + n + x + c))); p += 30 + n + x + c; }
  return Buffer.concat(all).toString('utf8');
}

describe('Q10 qua service — Kinh doanh tải Excel báo giá của cơ hội mình phụ trách', () => {
  it('trả tệp .xlsx, tên tệp theo mẫu, nhật ký quote.export không có số tiền / tên khách, tệp không có giá vốn hay ghi chú nội bộ', async () => {
    const { svc, audits } = setup(SALES, quote());
    const f = await svc.export(ctx, quote().id, 1, 'xlsx');
    expect(f.contentType).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    expect(f.fileName).toBe('20261214_BG-0042_CongTyThu_HangMucThu.xlsx');
    const all = unzipAll(f.buffer);
    expect(all).toContain('Hàng thử');
    expect(all).not.toContain(COST.toString());
    expect(all).not.toContain('ghi chú nội bộ thử');
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ action: 'quote.export', entityType: 'quote', entityCode: 'BG-0042', changes: { format: 'xlsx', versionNo: 1, status: 'SENT' }, actorEmployeeId: ME.employeeId });
    expect(JSON.stringify(audits[0])).not.toMatch(/2200|2000|Khách thử|Công ty thử/);
  });
  it('bản nháp: tên tệp KHÔNG có _NHAP (Owner 14/12/2026)', async () => {
    const { svc } = setup(SALES, quote(ME.employeeId, [version({ status: 'DRAFT' })]));
    expect((await svc.export(ctx, quote().id, 1, 'xlsx')).fileName).toBe('20261214_BG-0042_CongTyThu_HangMucThu.xlsx');
  });
});

describe('Q9 / Q10 qua service — quyền và lỗi', () => {
  it('định dạng khác pdf / xlsx => 400, chưa đọc gì', async () => {
    const { svc, tx } = setup(SALES, quote());
    expect(await status(svc.export(ctx, quote().id, 1, 'csv'))).toBe(400);
    expect(tx.quote.findFirst).not.toHaveBeenCalled();
  });
  it('không có quote.read (Kỹ thuật) => 403', async () => {
    expect(await status(setup(TECHNICIAN, quote()).svc.export(ctx, quote().id, 1, 'pdf'))).toBe(403);
  });
  it('ngoài phạm vi xem => 404; đọc được nhưng không có quote.export => 404 như không tồn tại; không ghi nhật ký', async () => {
    const a = setup(SALES, null);
    expect(await status(a.svc.export(ctx, quote().id, 1, 'xlsx'))).toBe(404);
    const b = setup(READ_ONLY, quote(OTHER));
    expect(await status(b.svc.export(ctx, quote().id, 1, 'xlsx'))).toBe(404);
    expect([...a.audits, ...b.audits]).toEqual([]);
  });
  it('Kinh doanh, cơ hội người khác phụ trách => 404', async () => {
    expect(await status(setup(SALES, quote(OTHER)).svc.export(ctx, quote().id, 1, 'xlsx'))).toBe(404);
  });
  it('Kế toán (quote.export ALL) tải được báo giá của người khác', async () => {
    const f = await setup(ACCOUNTANT, quote(OTHER)).svc.export(ctx, quote().id, 1, 'xlsx');
    expect(f.fileName.endsWith('.xlsx')).toBe(true);
  });
  it('phiên bản không có => 404', async () => {
    expect(await status(setup(SALES, quote()).svc.export(ctx, quote().id, 7, 'xlsx'))).toBe(404);
  });
  it('đã tải đủ giới hạn trong 60 phút => 429, không ghi nhật ký', async () => {
    const s = setup(SALES, quote(), QUOTE_EXPORT_RATE_LIMIT);
    expect(await status(s.svc.export(ctx, quote().id, 1, 'xlsx'))).toBe(429);
    expect(s.audits).toEqual([]);
  });
});
