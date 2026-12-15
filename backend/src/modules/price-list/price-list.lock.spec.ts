import { PriceListService } from './price-list.service';

// Lỗi thấy khi chạy thử 11/12: "Áp dụng" dùng SELECT … FOR UPDATE trên price_list — PostgreSQL đòi quyền UPDATE trên bảng đó, mà role
// ứng dụng (siscom_app) chỉ được SELECT (docs/B1.3_S1_APP_GRANTS_V5.sql.txt mục 2g) => 500 "permission denied for table price_list".
// Không nới quyền: mọi lệnh ghi của một bảng giá (tải tệp, áp dụng, đổi hệ số) xếp hàng bằng khoá tư vấn theo giao dịch, như accounts.flow.ts.
type Raw = { sql: string; values: unknown[] };
function fakePrisma(raw: Raw[]) {
  const rec = (s: TemplateStringsArray, ...values: unknown[]) => { raw.push({ sql: s.join('?'), values }); return Promise.resolve(1); };
  const any = () => new Proxy({}, { get: (_t, op) => (op === 'findFirst' ? async () => ({ id: 'v1', status: 'DRAFT' }) : op === 'findUnique' ? async () => null : op === 'create' ? async () => ({ id: 'v2' }) : async () => ({ count: 1 })) });
  const tx = new Proxy({ $executeRaw: rec, $queryRaw: rec } as Record<string, unknown>, { get: (t, k: string) => (k in t ? t[k] : any()) });
  return {
    priceList: { findUnique: async () => ({ id: 'pl-1', code: 'VRV_DAIKIN', name: 'x', templateId: null }) },
    $transaction: async (fn: (t: unknown) => unknown) => fn(tx),
  };
}
function svc(raw: Raw[]) {
  const s = new PriceListService(fakePrisma(raw) as never, { scopeFor: () => 'ALL' } as never, { record: async () => undefined } as never, {} as never, undefined);
  (s as unknown as { overview: () => unknown }).overview = async () => [];
  return s;
}
const ctx = { actor: { employeeId: 'e1' } } as never;
const locks = (raw: Raw[]) => raw.filter((r) => /pg_advisory_xact_lock/.test(r.sql));

describe('Bảng giá — xếp hàng lệnh ghi bằng khoá tư vấn, không FOR UPDATE', () => {
  it('apply: khoá tư vấn theo bảng giá, không có FOR UPDATE', async () => {
    const raw: Raw[] = [];
    await svc(raw).apply(ctx, 'VRV_DAIKIN', 'v1');
    expect(raw.some((r) => /FOR\s+(UPDATE|SHARE)/i.test(r.sql))).toBe(false);
    expect(locks(raw)).toHaveLength(1);
    expect(locks(raw)[0].values).toEqual(['price-list:pl-1']);
  });
  it('setFactor: cùng khoá với apply (đổi hệ số không chen giữa lúc áp dụng)', async () => {
    const raw: Raw[] = [];
    await svc(raw).setFactor(ctx, 'VRV_DAIKIN', 'ALL', '1.2');
    expect(locks(raw).map((r) => r.values)).toEqual([['price-list:pl-1']]);
  });
});

// Ma trận quyền (B1.3_S1_APP_GRANTS_V5 mục 2g): siscom_app KHÔNG có DELETE trên bảng nào ngoài quote_version / quote_line.
// "Bỏ hệ số riêng" vì vậy là UPDATE factor = NULL (hàng vẫn còn, lần sau đặt lại là UPDATE), không phải DELETE.
describe('Bảng giá — bỏ hệ số không dùng DELETE', () => {
  function recTx(existing: { id: string; factor: unknown } | null) {
    const ops: string[] = [];
    const priceFactor = {
      findUnique: async () => existing,
      update: async (a: { data: { factor: unknown } }) => { ops.push('update:' + (a.data.factor === null ? 'null' : String(a.data.factor))); return {}; },
      create: async () => { ops.push('create'); return {}; },
      delete: async () => { ops.push('delete'); return {}; },
      deleteMany: async () => { ops.push('deleteMany'); return {}; },
    };
    const tx = { $executeRaw: async () => 1, priceFactor, priceFactorLog: { create: async () => { ops.push('log'); return {}; } } };
    const prisma = { priceList: { findUnique: async () => ({ id: 'pl-1', code: 'VRV_DAIKIN', name: 'x', templateId: null }) }, $transaction: async (fn: (t: unknown) => unknown) => fn(tx) };
    const s = new PriceListService(prisma as never, { scopeFor: () => 'ALL' } as never, { record: async () => undefined } as never, {} as never, undefined);
    return { s, ops };
  }
  const { Prisma } = jest.requireActual('../../generated/prisma/client') as typeof import('../../generated/prisma/client');
  it('đang có hệ số riêng, bỏ đi => UPDATE factor = null + ghi lịch sử; không DELETE', async () => {
    const { s, ops } = recTx({ id: 'f1', factor: new Prisma.Decimal('1.3') });
    await s.setFactor(ctx, 'VRV_DAIKIN', 'ALL', null);
    expect(ops).toEqual(['update:null', 'log']);
  });
  it('hàng đã bị bỏ (factor null), đặt lại => UPDATE, không tạo hàng mới', async () => {
    const { s, ops } = recTx({ id: 'f1', factor: null });
    await s.setFactor(ctx, 'VRV_DAIKIN', 'ALL', '1.25');
    expect(ops).toEqual(['update:1.25', 'log']);
  });
  it('hàng đã bị bỏ, bỏ lần nữa => không làm gì', async () => {
    const { s, ops } = recTx({ id: 'f1', factor: null });
    await s.setFactor(ctx, 'VRV_DAIKIN', 'ALL', null);
    expect(ops).toEqual([]);
  });
});
