import type { Cell, Extract, Row, TableBlock } from '../file-reader';
import { importTargetRefusal, parseImportArgs } from './price-list.import';
import { writePriceDraft } from './price-list.service';

// Owner 14/12/2026 ("Theo đề xuất"): nạp bảng giá trên VPS bằng lệnh chạy dưới giới hạn bộ nhớ của hệ điều hành, thay cho nút tải trên
// web (production chưa bật bộ đọc tệp). Lệnh chỉ tạo bản NHÁP; Quản trị xem rồi bấm Áp dụng trên trang Bảng giá. Mọi số ở đây là giả.
function cell(col: number, v: string | number): Cell {
  return typeof v === 'number' ? { col, text: String(v), rawType: 'number', raw: v } : { col, text: v, rawType: 'string', raw: v };
}
const row = (n: number, cols: Record<number, string | number>): Row => ({ n, cells: Object.entries(cols).map(([c, v]) => cell(Number(c), v)) });
const EXTRACT: Extract = {
  version: 1, kind: 'xlsx', sha256: 'x', warnings: [],
  blocks: [{ id: 's1', type: 'table', source: { sheet: 'Detail 1' }, columnCount: 6, headerRows: [], columns: [], rows: [
    row(1, { 0: 'STT', 1: 'Chi tiết', 5: 'Đơn giá, chưa VAT' }),
    row(2, { 0: '-', 1: 'Hệ thống thử' }),
    row(3, { 1: 'RXT1', 5: 1000 }),
    row(4, { 1: 'RXT2', 5: 2000 }),
  ] } as TableBlock],
};

describe('Nạp bảng giá trên VPS — tham số', () => {
  it('nhận mã bảng giá, tệp .xlsx và mã nhân viên', () => {
    expect(parseImportArgs(['VRV_DAIKIN', '/tmp/a.xlsx', 'NV-0001'])).toEqual({ code: 'VRV_DAIKIN', file: '/tmp/a.xlsx', employeeCode: 'NV-0001' });
  });
  it.each([
    [[], 'Dung'],
    [['vrv', '/tmp/a.xlsx', 'NV-0001'], 'Ma bang gia'],
    [['VRV_DAIKIN', '/tmp/a.xls', 'NV-0001'], '.xlsx'],
    [['VRV_DAIKIN', '/tmp/a.xlsx', ''], 'Ma nhan vien'],
    [['VRV_DAIKIN', '/tmp/a.xlsx', 'NV-0001', 'thua'], 'Dung'],
  ])('%j => báo lỗi', (argv, msg) => {
    expect(() => parseImportArgs(argv as string[])).toThrow(msg);
  });
  it('chỉ ghi vào CSDL production / staging / bản thử', () => {
    for (const ok of ['siscom_crm_prod', 'siscom_crm_staging', 'siscom_crm_test_20261214_101010']) expect(importTargetRefusal(ok)).toBeNull();
    for (const bad of ['siscom_crm_dev', 'postgres', 'siscom_crm_prod2', '']) expect(importTargetRefusal(bad)).toMatch(/TU CHOI/);
  });
});

describe('writePriceDraft — dùng chung cho nút tải trên web và lệnh nạp trên VPS', () => {
  function fakes() {
    const calls: string[] = [];
    const tx = {
      $executeRaw: async () => { calls.push('lock'); return 1; },
      priceListVersion: {
        updateMany: async () => { calls.push('archiveDraft'); return { count: 0 }; },
        create: async (a: { data: { status: string; itemCount: number; createdById: string } }) => { calls.push('create:' + a.data.status + ':' + a.data.itemCount + ':' + a.data.createdById); return { id: 'v1' }; },
      },
      priceNode: { createMany: async (a: { data: unknown[] }) => { calls.push('nodes:' + a.data.length); return { count: a.data.length }; } },
      priceItem: { createMany: async (a: { data: unknown[] }) => { calls.push('items:' + a.data.length); return { count: a.data.length }; } },
    };
    const prisma = { $transaction: async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx) };
    const audit = { record: async (_t: unknown, e: { action: string; changes?: Record<string, unknown> }) => { calls.push('audit:' + e.action + ':' + JSON.stringify(e.changes)); } };
    return { calls, prisma, audit };
  }
  it('đọc tệp => bản NHÁP, nhật ký chỉ có số đếm (không có giá)', async () => {
    const f = fakes();
    const reader = { read: async () => ({ ok: true as const, extract: EXTRACT }) };
    const r = await writePriceDraft(f.prisma as never, f.audit, reader as never, { pl: { id: 'p1', code: 'VRV_DAIKIN' }, buffer: Buffer.from('x'), sourceName: 'gia.xlsx', actorEmployeeId: 'e1', requestId: 'cli' });
    expect(r).toEqual({ versionId: 'v1', nodeCount: 1, itemCount: 2, skippedCount: 0 });
    expect(f.calls).toEqual(['lock', 'archiveDraft', 'create:DRAFT:2:e1', 'nodes:1', 'items:2', expect.stringMatching(/^audit:price_list\.upload:/)]);
    expect(f.calls.join(' ')).not.toMatch(/1000|2000/);
  });
  it('bộ đọc báo lỗi => không ghi gì', async () => {
    const f = fakes();
    const reader = { read: async () => ({ ok: false as const, code: 'MEMORY_LIMIT' }) };
    await expect(writePriceDraft(f.prisma as never, f.audit, reader as never, { pl: { id: 'p1', code: 'VRV_DAIKIN' }, buffer: Buffer.from('x'), sourceName: 'a.xlsx', actorEmployeeId: 'e1', requestId: 'cli' }))
      .rejects.toMatchObject({ code: 'PRICE_FILE_MEMORY_LIMIT' });
    expect(f.calls).toEqual([]);
  });
});
