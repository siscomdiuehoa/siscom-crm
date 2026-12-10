import { DomainException } from '../../common/errors/domain.exception';
import type { RequestCtx } from '../../common/auth/actor';
import { QuickQuoteService } from './quick-quote.service';

// BIZ-02 (kế hoạch bản 3) — nghiệm thu C4, C5, C8 phần đơn vị: vòng thử lại và kiểm lại khoá trong giao dịch MỚI. DB giả, không cần PostgreSQL.
const KEY = '11111111-1111-4111-8111-111111111111';
const ME = 'emp-me';
const ctx = { actor: { employeeId: ME, departmentId: 'd1' }, requestId: 'r1' } as unknown as RequestCtx;
const body = () => ({ clientQuoteId: KEY, customer: { id: 'cust-1' }, opportunity: { new: { title: 'CH', typeId: 'type-1' } }, quote: { templateId: 'tpl', itemName: 'Ống gió' }, content: { lines: [] } }) as never;

interface World { stored: { createdById: string; deletedAt: Date | null } | null; txCount: number; txIds: number[] }
// failTx(id): lỗi ném ra khi MỞ giao dịch số id (mất kết nối, hết chỗ trong pool…); failFind(id): lỗi khi ĐỌC khoá trong giao dịch số id (hết giờ câu lệnh…).
function build(opts: {
  createQuote: (call: number) => void; canCreate?: () => boolean; detailFails?: boolean;
  failTx?: (id: number) => unknown; failFind?: (id: number) => unknown; prepareCustomer?: () => unknown;
}) {
  const w: World = { stored: null, txCount: 0, txIds: [] };
  let quoteCalls = 0; let customerWrites = 0;
  const prisma = {
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => {
      const id = ++w.txCount;
      const boom = opts.failTx?.(id); if (boom) throw boom;
      const tx = {
        $executeRaw: async () => 0,
        quote: {
          findUnique: async () => { w.txIds.push(id); const f = opts.failFind?.(id); if (f) throw f; return w.stored; },
          findUniqueOrThrow: async () => ({ version: 1 }),
        },
      };
      return fn(tx);
    },
  };
  const actors = { scopeFor: (_a: unknown, p: string) => (p === 'quote.create' && opts.canCreate && !opts.canCreate() ? null : 'OWN') };
  const customers = {
    prepareCreate: () => (opts.prepareCustomer ? opts.prepareCustomer() : { name: 'KH', taxId: null, phone: null }),
    createInTx: async () => { customerWrites++; return { id: 'cust-new' }; },
  };
  const opps = { createInTx: async () => ({ id: 'opp-1', code: 'CH-1' }) };
  const quotes = {
    createInTx: async () => { opts.createQuote(++quoteCalls); return { id: KEY }; },
    saveDraftInTx: async () => undefined,
  };
  const reads = { detailIn: async (_tx: unknown, _a: unknown, _s: unknown, id: string) => { if (opts.detailFails) throw new DomainException(404, 'QUOTE_NOT_FOUND', 'x'); return { id }; } };
  const svc = new QuickQuoteService(prisma as never, actors as never, customers as never, {} as never, opps as never, quotes as never, reads as never);
  return { svc, w, quoteCalls: () => quoteCalls, customerWrites: () => customerWrites };
}
const serialization = () => { throw { code: 'P2034' }; };
const pkDup = (w: World) => () => { w.stored = { createdById: 'emp-other', deletedAt: null }; throw { code: 'P2002', meta: { modelName: 'Quote', target: ['id'] } }; };
const err = async (p: Promise<unknown>) => { try { await p; } catch (e) { return e as DomainException; } throw new Error('không ném lỗi'); };

describe('QuickQuoteService — vòng thử lại (C4)', () => {
  it('40001 ở lần 1 và 2, lần 3 thành công => tạo mới, đã chờ 2 lần', async () => {
    const waits: number[] = [];
    const { svc, quoteCalls } = build({ createQuote: (n) => { if (n < 3) serialization(); } });
    const r = await svc.create(ctx, body(), async (ms) => { waits.push(ms); });
    expect(r).toEqual({ replayed: false, data: { id: KEY } });
    expect(quoteCalls()).toBe(3);
    expect(waits).toHaveLength(2);
    for (const ms of waits) { expect(ms).toBeGreaterThanOrEqual(50); expect(ms).toBeLessThanOrEqual(200); }
  });
  it('40001 cả 3 lần => 503 QUICK_RETRY_LATER, retryable, không thử lần 4', async () => {
    const { svc, quoteCalls } = build({ createQuote: serialization });
    const e = await err(svc.create(ctx, body(), async () => undefined));
    expect(e.getStatus()).toBe(503);
    expect(e.code).toBe('QUICK_RETRY_LATER');
    expect(e.details).toEqual({ retryable: true });
    expect(quoteCalls()).toBe(3);
  });
  it('55P03 (chờ khoá quá hạn) => 503 ngay, không thử lại', async () => {
    const { svc, quoteCalls } = build({ createQuote: () => { throw { code: 'P2010', meta: { driverAdapterError: { cause: { originalCode: '55P03' } } } }; } });
    const e = await err(svc.create(ctx, body(), async () => { throw new Error('không được chờ'); }));
    expect(e.code).toBe('QUICK_RETRY_LATER');
    expect(quoteCalls()).toBe(1);
  });
});

describe('QuickQuoteService — kiểm lại khoá trong giao dịch MỚI (C5, C8)', () => {
  it('trùng khoá chính: đọc lại ở giao dịch khác giao dịch hỏng; báo giá của người khác => 409 không nội dung', async () => {
    const holder: { w?: World } = {};
    const run = build({ createQuote: () => pkDup(holder.w!)() });
    holder.w = run.w;
    const e = await err(run.svc.create(ctx, body(), async () => undefined));
    expect(e.code).toBe('QUICK_KEY_CONFLICT');
    expect(e.getStatus()).toBe(409);
    expect(e.details).toBeUndefined();
    // Giao dịch 1 = kiểm khoá trước (PR287-R1-BIZ-01), 2 = lần thử bị lỗi, 3 = kiểm lại ở giao dịch mới.
    expect(run.w.txIds).toEqual([1, 2, 3]);
  });
  it('trùng khoá chính, báo giá là của mình và còn xem được => 200 replayed (đọc ở giao dịch số 3)', async () => {
    const holder: { w?: World } = {};
    const run = build({ createQuote: () => { holder.w!.stored = { createdById: ME, deletedAt: null }; throw { code: 'P2002', meta: { modelName: 'Quote', target: ['id'] } }; } });
    holder.w = run.w;
    const r = await run.svc.create(ctx, body(), async () => undefined);
    expect(r).toEqual({ replayed: true, data: { id: KEY } });
    expect(run.w.txCount).toBe(3);
    expect(run.w.txIds).toEqual([1, 2, 3]);
  });
  it('đọc lại thấy báo giá của mình nhưng nay không còn xem được => 409, không 200', async () => {
    const holder: { w?: World } = {};
    const run = build({ detailFails: true, createQuote: () => { holder.w!.stored = { createdById: ME, deletedAt: null }; throw { code: 'P2002', meta: { modelName: 'Quote', target: ['id'] } }; } });
    holder.w = run.w;
    const e = await err(run.svc.create(ctx, body(), async () => undefined));
    expect(e.code).toBe('QUICK_KEY_CONFLICT');
  });
  it('đọc lại thấy báo giá của mình nhưng đã mất quote.create => 403', async () => {
    const holder: { w?: World; lost: boolean } = { lost: false };
    const run = build({ canCreate: () => !holder.lost, createQuote: () => { holder.w!.stored = { createdById: ME, deletedAt: null }; holder.lost = true; throw { code: 'P2002', meta: { modelName: 'Quote', target: ['id'] } }; } });
    holder.w = run.w;
    const e = await err(run.svc.create(ctx, body(), async () => undefined));
    expect(e.getStatus()).toBe(403);
  });
  it('lỗi nghiệp vụ trong lần thử nhưng khoá đã có báo giá đủ điều kiện => vẫn trả replayed (C8: lỗi trùng đã đổi sang lỗi nghiệp vụ)', async () => {
    const holder: { w?: World } = {};
    const run = build({ createQuote: () => { holder.w!.stored = { createdById: ME, deletedAt: null }; throw new DomainException(409, 'CUSTOMER_DUPLICATE_TAX_ID', 'x'); } });
    holder.w = run.w;
    const r = await run.svc.create(ctx, body(), async () => undefined);
    expect(r.replayed).toBe(true);
  });
  it('lỗi nghiệp vụ và khoá chưa có báo giá => trả đúng lỗi của lần thử', async () => {
    const run = build({ createQuote: () => { throw new DomainException(422, 'TEMPLATE_INACTIVE', 'x'); } });
    const e = await err(run.svc.create(ctx, body(), async () => undefined));
    expect(e.code).toBe('TEMPLATE_INACTIVE');
    expect(run.w.txCount).toBe(3);
  });
});

// PR287-R1-BIZ-01 (P1): khoá đã có báo giá thì xét gửi lại (3.2.1) TRƯỚC mọi kiểm nghiệp vụ của việc tạo mới.
const withNewCustomer = () => ({ ...(body() as object), customer: { new: { name: 'KH mới', contactName: 'Anh A' } } }) as never;
describe('QuickQuoteService — kiểm khoá trước kiểm nghiệp vụ (PR287-R1-BIZ-01)', () => {
  it('khoá đã lưu, nay mất quyền tạo khách (prepare sẽ 403) => vẫn 200 replayed; không gọi prepare, không ghi gì', async () => {
    let prepared = 0;
    const run = build({ createQuote: () => { throw new Error('không được tạo'); }, prepareCustomer: () => { prepared++; throw new DomainException(403, 'FORBIDDEN', 'Không có quyền tạo khách hàng.'); } });
    run.w.stored = { createdById: ME, deletedAt: null };
    const r = await run.svc.create(ctx, withNewCustomer(), async () => undefined);
    expect(r).toEqual({ replayed: true, data: { id: KEY } });
    expect(prepared).toBe(0);
    expect(run.quoteCalls()).toBe(0);
    expect(run.customerWrites()).toBe(0);
    expect(run.w.txCount).toBe(1);
  });
  it('khoá đã lưu, thân yêu cầu sai nghiệp vụ (chọn cả khách có sẵn lẫn khách mới, T4) => 200 replayed, không ghi gì', async () => {
    const run = build({ createQuote: () => { throw new Error('không được tạo'); } });
    run.w.stored = { createdById: ME, deletedAt: null };
    const bad = { ...(body() as object), customer: { id: 'cust-1', new: { name: 'X' } }, opportunity: { id: 'opp-9' } } as never;
    const r = await run.svc.create(ctx, bad, async () => undefined);
    expect(r.replayed).toBe(true);
    expect(run.quoteCalls()).toBe(0);
  });
  it('khoá đã lưu của người KHÁC, thân sai nghiệp vụ => 409 QUICK_KEY_CONFLICT (không lộ lỗi nghiệp vụ)', async () => {
    const run = build({ createQuote: () => { throw new Error('không được tạo'); } });
    run.w.stored = { createdById: 'emp-other', deletedAt: null };
    const bad = { ...(body() as object), customer: {}, opportunity: {} } as never;
    const e = await err(run.svc.create(ctx, bad, async () => undefined));
    expect(e.code).toBe('QUICK_KEY_CONFLICT');
  });
  it('khoá chưa có, prepare từ chối, nhưng lúc đó yêu cầu song song cùng khoá đã lưu xong => kiểm lại khoá rồi 200 replayed', async () => {
    const holder: { w?: World } = {};
    const run = build({ createQuote: () => { throw new Error('không được tạo'); }, prepareCustomer: () => { holder.w!.stored = { createdById: ME, deletedAt: null }; throw new DomainException(403, 'FORBIDDEN', 'x'); } });
    holder.w = run.w;
    const r = await run.svc.create(ctx, withNewCustomer(), async () => undefined);
    expect(r.replayed).toBe(true);
    expect(run.w.txIds).toEqual([1, 2]);
  });
  it('khoá chưa có, prepare từ chối => trả đúng lỗi của prepare (hành vi cũ), có kiểm lại khoá', async () => {
    const run = build({ createQuote: () => { throw new Error('không được tạo'); }, prepareCustomer: () => { throw new DomainException(403, 'FORBIDDEN', 'Không có quyền tạo khách hàng.'); } });
    const e = await err(run.svc.create(ctx, withNewCustomer(), async () => undefined));
    expect(e.getStatus()).toBe(403);
    expect(e.code).toBe('FORBIDDEN');
    expect(run.w.txCount).toBe(2);
  });
});

// PR287-R1-BIZ-02 (P2): không kiểm lại được khoá => không biết đã lưu hay chưa. Không trả lỗi hàm ý "chắc chắn chưa lưu".
const connLost = { code: 'P1017', message: 'Server has closed the connection.' };
const poolTimeout = { code: 'P2024', message: 'Timed out fetching a new connection from the connection pool.' };
const stmtTimeout = { code: 'P2010', meta: { driverAdapterError: { cause: { originalCode: '57014' } } } };
const expectUnknown = (e: DomainException) => {
  expect(e.getStatus()).toBe(503);
  expect(e.code).toBe('QUICK_OUTCOME_UNKNOWN');
  expect(e.details).toEqual({ retryable: true, outcomeUnknown: true });
  expect(e.message).not.toMatch(/chưa lưu/i);
};
describe('QuickQuoteService — kiểm lại khoá thất bại (PR287-R1-BIZ-02)', () => {
  it('lỗi nghiệp vụ trong lần thử, giao dịch kiểm lại mất kết nối => 503 QUICK_OUTCOME_UNKNOWN (không trả lỗi nghiệp vụ)', async () => {
    const run = build({ createQuote: () => { throw new DomainException(422, 'TEMPLATE_INACTIVE', 'x'); }, failTx: (id) => (id === 3 ? connLost : null) });
    expectUnknown(await err(run.svc.create(ctx, body(), async () => undefined)));
  });
  it('hết 3 lượt thử lại, giao dịch kiểm lại không lấy được kết nối (pool timeout) => QUICK_OUTCOME_UNKNOWN, không QUICK_RETRY_LATER', async () => {
    const run = build({ createQuote: serialization, failTx: (id) => (id === 5 ? poolTimeout : null) });
    expectUnknown(await err(run.svc.create(ctx, body(), async () => undefined)));
    expect(run.quoteCalls()).toBe(3);
  });
  it('trùng khoá chính, câu đọc khoá ở giao dịch kiểm lại hết giờ (57014) => QUICK_OUTCOME_UNKNOWN', async () => {
    const run = build({ createQuote: () => { throw { code: 'P2002', meta: { modelName: 'Quote', target: ['id'] } }; }, failFind: (id) => (id === 3 ? stmtTimeout : null) });
    expectUnknown(await err(run.svc.create(ctx, body(), async () => undefined)));
  });
  it('kiểm lại sau lỗi của prepare cũng mất kết nối => QUICK_OUTCOME_UNKNOWN', async () => {
    const run = build({ createQuote: () => undefined, prepareCustomer: () => { throw new DomainException(403, 'FORBIDDEN', 'x'); }, failTx: (id) => (id === 2 ? connLost : null) });
    expectUnknown(await err(run.svc.create(ctx, withNewCustomer(), async () => undefined)));
  });
  it('kiểm khoá TRƯỚC khi ghi mất kết nối => QUICK_OUTCOME_UNKNOWN (khoá có thể đã được một lần gửi trước dùng), không ghi gì', async () => {
    const run = build({ createQuote: () => undefined, failTx: (id) => (id === 1 ? connLost : null) });
    expectUnknown(await err(run.svc.create(ctx, body(), async () => undefined)));
    expect(run.quoteCalls()).toBe(0);
  });
  it('kiểm lại vẫn trả 403 / 409 nghiệp vụ như cũ (không bị đổi thành QUICK_OUTCOME_UNKNOWN)', async () => {
    const holder: { w?: World } = {};
    const run = build({ createQuote: () => pkDup(holder.w!)() });
    holder.w = run.w;
    expect((await err(run.svc.create(ctx, body(), async () => undefined))).code).toBe('QUICK_KEY_CONFLICT');
  });
});
