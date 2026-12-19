import type { Cell, Extract, Row, TableBlock } from '../file-reader';
import { importTargetRefusal, parseImportArgs } from './price-list.import';
import { priceImages, PriceListService, writePriceDraft } from './price-list.service';
import { zipFiles } from '../quotes/export/quote-export.xlsx';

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
    const rows = { nodes: [] as Record<string, unknown>[], items: [] as Record<string, unknown>[] };
    const tx = {
      $executeRaw: async () => { calls.push('lock'); return 1; },
      priceListVersion: {
        updateMany: async () => { calls.push('archiveDraft'); return { count: 0 }; },
        create: async (a: { data: { status: string; itemCount: number; createdById: string } }) => { calls.push('create:' + a.data.status + ':' + a.data.itemCount + ':' + a.data.createdById); return { id: 'v1' }; },
      },
      priceNode: { createMany: async (a: { data: unknown[] }) => { calls.push('nodes:' + a.data.length); rows.nodes.push(...(a.data as Record<string, unknown>[])); return { count: a.data.length }; } },
      priceItem: { createMany: async (a: { data: unknown[] }) => { calls.push('items:' + a.data.length); rows.items.push(...(a.data as Record<string, unknown>[])); return { count: a.data.length }; } },
    };
    const prisma = { $transaction: async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx) };
    const audit = { record: async (_t: unknown, e: { action: string; changes?: Record<string, unknown> }) => { calls.push('audit:' + e.action + ':' + JSON.stringify(e.changes)); } };
    return { calls, rows, prisma, audit };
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

  // Owner 19/12/2026 (HDPE Q1-Q6): bảng giá nhiều mức + hình minh hoạ. Số giả.
  const HDPE: Extract = {
    version: 1, kind: 'xlsx', sha256: 'x', warnings: [],
    blocks: [{ id: 's1', type: 'table', source: { sheet: 'bảng giá' }, columnCount: 11, headerRows: [], columns: [], rows: [
      row(4, { 0: 'STT', 1: 'Model', 2: 'Tên sản phẩm', 4: 'ĐVT', 5: 'Giá SC-VAP', 6: 'Giá bán đại lí', 7: 'Giá bán thợ', 8: 'Giá bán lẻ', 10: 'Mua tại kho' }),
      row(5, { 0: 'A', 1: 'Ống thử' }),
      row(6, { 0: 1, 1: 'OT1', 2: 'Ống thử 1', 4: 'm', 5: 110, 6: 120, 7: 130, 8: 140, 10: 100 }),
      row(7, { 0: 2, 1: 'OT2', 2: 'Ống thử 2', 4: 'm', 8: 240, 10: 200 }),
      row(8, { 0: 3, 1: 'OT3', 2: 'Ống thử 3', 4: 'm', 8: 340, 10: 300 }),
      row(9, { 0: 4, 1: 'OT4', 2: 'Ống thử 4', 4: 'm', 10: 400 }),
    ] } as TableBlock],
  };
  const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('p')]);
  const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const anchor = (rid: string, r0: number, r1: number) => '<xdr:twoCellAnchor><xdr:from><xdr:col>9</xdr:col><xdr:row>' + r0 + '</xdr:row></xdr:from><xdr:to><xdr:col>9</xdr:col><xdr:row>' + r1 + '</xdr:row></xdr:to><xdr:pic><xdr:blipFill><a:blip r:embed="' + rid + '"/></xdr:blipFill></xdr:pic></xdr:twoCellAnchor>';
  const XLSX = zipFiles([
    ['xl/workbook.xml', '<workbook xmlns:r="' + REL + '"><sheets><sheet name="bảng giá" sheetId="1" r:id="rId1"/></sheets></workbook>'],
    ['xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'],
    ['xl/worksheets/sheet1.xml', '<worksheet xmlns:r="' + REL + '"><mergeCells><mergeCell ref="J7:J8"/></mergeCells><drawing r:id="rId1"/></worksheet>'],
    ['xl/worksheets/_rels/sheet1.xml.rels', '<Relationships><Relationship Id="rId1" Target="../drawings/drawing1.xml"/></Relationships>'],
    ['xl/drawings/drawing1.xml', '<xdr:wsDr xmlns:xdr="x" xmlns:a="a" xmlns:r="' + REL + '">' + anchor('rId1', 4, 4) + anchor('rId1', 6, 7) + '</xdr:wsDr>'],
    ['xl/drawings/_rels/drawing1.xml.rels', '<Relationships><Relationship Id="rId1" Target="../media/image1.png"/></Relationships>'],
    ['xl/media/image1.png', PNG],
  ]);
  it('bảng giá nhiều mức: lưu giá theo mức + hình dòng cha / hình mã; nhật ký chỉ có số đếm', async () => {
    const f = fakes();
    const reader = { read: async () => ({ ok: true as const, extract: HDPE }) };
    const r = await writePriceDraft(f.prisma as never, f.audit, reader as never, { pl: { id: 'p1', code: 'ONG_GIO_HDPE' }, buffer: XLSX, sourceName: 'hdpe.xlsx', actorEmployeeId: 'e1' });
    expect(r).toEqual({ versionId: 'v1', nodeCount: 1, itemCount: 4, skippedCount: 0 });
    expect(f.rows.items.map((i) => i.tierPrices)).toEqual([{ SC_VAP: '110', DAI_LY: '120', THO: '130', BAN_LE: '140' }, { BAN_LE: '240' }, { BAN_LE: '340' }, {}]);   // {}: không mức nào có giá => gõ tay
    expect(f.rows.nodes[0]).toMatchObject({ imageType: 'png' });
    expect(Buffer.from(f.rows.nodes[0].image as Uint8Array).equals(PNG)).toBe(true);
    expect(f.rows.items.map((i) => i.imageType ?? null)).toEqual([null, 'png', null, null]);
    const audit = f.calls.find((c) => c.startsWith('audit:'))!;
    expect(audit).toContain('"imageCount":2');
    expect(audit).not.toMatch(/110|120|130|140|240|340/);
  });
  it('tệp có hình hỏng => vẫn nạp giá, không có hình', async () => {
    const f = fakes();
    const reader = { read: async () => ({ ok: true as const, extract: HDPE }) };
    const r = await writePriceDraft(f.prisma as never, f.audit, reader as never, { pl: { id: 'p1', code: 'ONG_GIO_HDPE' }, buffer: Buffer.from('not zip'), sourceName: 'hdpe.xlsx', actorEmployeeId: 'e1' });
    expect(r.itemCount).toBe(4);
    expect(f.rows.nodes[0].image ?? null).toBeNull();
  });
  it('bảng giá VRV: không có cột mức giá => tierPrices để trống', async () => {
    const f = fakes();
    const reader = { read: async () => ({ ok: true as const, extract: EXTRACT }) };
    await writePriceDraft(f.prisma as never, f.audit, reader as never, { pl: { id: 'p1', code: 'VRV_DAIKIN' }, buffer: Buffer.from('x'), sourceName: 'gia.xlsx', actorEmployeeId: 'e1' });
    expect(f.rows.items.every((i) => (i.tierPrices ?? null) === null && (i.image ?? null) === null)).toBe(true);
  });
});

// Owner 19/12/2026 (HDPE Q2=A): tải PDF / Excel có tick hình => lấy hình theo khoá của dòng từ bảng giá đang dùng.
describe('priceImages — hình của các dòng báo giá', () => {
  const K = (c: string) => c.repeat(64);
  function fakeTx(active: boolean) {
    const seen: string[] = [];
    return {
      seen,
      priceList: { findUnique: async () => ({ id: 'p1' }) },
      priceListVersion: { findFirst: async (a: { where: { status: string } }) => { seen.push('ver:' + a.where.status); return active ? { id: 'v1' } : null; } },
      priceItem: { findMany: async (a: { where: { itemKey: { in: string[] } } }) => { seen.push('items:' + a.where.itemKey.in.length); return [{ itemKey: K('a'), image: new Uint8Array([1, 2]), imageType: 'png' }]; } },
      priceNode: { findMany: async (a: { where: { nodeKey: { in: string[] } } }) => { seen.push('nodes:' + a.where.nodeKey.in.length); return [{ nodeKey: K('b'), image: new Uint8Array([3]), imageType: 'jpeg' }]; } },
    };
  }
  it('trả hình mã + hình dòng cha theo khoá; bỏ khoá sai mẫu / trùng', async () => {
    const tx = fakeTx(true);
    const m = await priceImages(tx as never, 't1', [K('a'), K('a'), K('b'), 'm:sai', null]);
    expect([...m.keys()].sort()).toEqual([K('a'), K('b')]);
    expect(m.get(K('a'))).toEqual({ bytes: Buffer.from([1, 2]), type: 'png' });
    expect(m.get(K('b'))!.type).toBe('jpeg');
    expect(tx.seen).toEqual(['ver:ACTIVE', 'items:2', 'nodes:2']);
  });
  it('không có khoá hợp lệ / không có bản đang dùng => rỗng', async () => {
    expect((await priceImages(fakeTx(true) as never, 't1', ['x'])).size).toBe(0);
    expect((await priceImages(fakeTx(false) as never, 't1', [K('a')])).size).toBe(0);
  });
});

// Owner 19/12/2026 (HDPE Q1=A, Q2=A): giao diện chỉ hiện ô Mức giá / Kèm hình khi bảng giá đang dùng có mức giá / có hình.
describe('forTemplates — cờ mức giá + hình của bảng giá đang dùng', () => {
  it('tiers / images theo bản ACTIVE; không có bản đang dùng => false', async () => {
    const prisma = {
      priceList: { findMany: async () => [
        { code: 'ONG_GIO_HDPE', name: 'HDPE', templateId: 't1', versions: [{ id: 'v1' }] },
        { code: 'VRV_DAIKIN', name: 'VRV', templateId: 't2', versions: [{ id: 'v2' }] },
        { code: 'X', name: 'X', templateId: 't3', versions: [] },
      ] },
      priceItem: { findFirst: async (a: { where: { versionId: string; tierPrices?: unknown; image?: unknown } }) => (a.where.versionId === 'v1' ? { id: 'i' } : null) },
      priceNode: { findFirst: async () => null },
    };
    const actors = { scopeFor: () => 'ALL' };
    const svc = new PriceListService(prisma as never, actors as never, {} as never, {} as never, undefined);
    const r = await svc.forTemplates({ actor: {} } as never);
    expect(r).toEqual([
      { code: 'ONG_GIO_HDPE', name: 'HDPE', templateId: 't1', hasActive: true, tiers: true, images: true },
      { code: 'VRV_DAIKIN', name: 'VRV', templateId: 't2', hasActive: true, tiers: false, images: false },
      { code: 'X', name: 'X', templateId: 't3', hasActive: false, tiers: false, images: false },
    ]);
  });
});
