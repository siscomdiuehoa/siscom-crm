import { PriceListService } from './price-list.service';

// Nút Tải bảng giá (Owner duyệt 15/12/2026): công tắc riêng PRICE_LIST_UPLOAD_ENABLED. Công tắc đọc tệp của khách (QUOTE_FILE_READER_ENABLED,
// bị cấm trên production) vẫn bật được nút ở máy dev như trước.
const cfg = (o: Record<string, unknown>) => ({ get: (k: string) => o[k] }) as never;
function svc(config: unknown) {
  const prisma = { priceList: { findUnique: async () => ({ id: 'pl-1', code: 'VRV_DAIKIN', name: 'x', templateId: null }) } };
  return new PriceListService(prisma as never, { scopeFor: () => 'ALL' } as never, { record: async () => undefined } as never, {} as never, config as never);
}
const ctx = { actor: { employeeId: 'e1' } } as never;
const code = async (p: Promise<unknown>): Promise<string> => p.then(() => 'OK', (e: { getResponse?: () => { code?: string } }) => e.getResponse?.().code ?? String(e));

describe('Bảng giá — công tắc nút tải tệp', () => {
  it('cả hai công tắc tắt => FILE_READER_DISABLED', async () => {
    expect(await code(svc(cfg({})).upload(ctx, 'VRV_DAIKIN', undefined))).toBe('FILE_READER_DISABLED');
  });
  it('PRICE_LIST_UPLOAD_ENABLED bật => qua cổng công tắc (tới bước kiểm tệp)', async () => {
    expect(await code(svc(cfg({ PRICE_LIST_UPLOAD_ENABLED: true })).upload(ctx, 'VRV_DAIKIN', undefined))).toBe('NO_FILE');
  });
  it('QUOTE_FILE_READER_ENABLED bật (máy dev) => vẫn qua cổng như trước', async () => {
    expect(await code(svc(cfg({ QUOTE_FILE_READER_ENABLED: true })).upload(ctx, 'VRV_DAIKIN', undefined))).toBe('NO_FILE');
  });
});
