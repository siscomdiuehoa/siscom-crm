import { ConfigService } from '@nestjs/config';
import { ACTOR_PROVIDER, type Actor, type ActorProvider, type Permission, type Scope } from '../../common/auth/actor';
import { DomainException } from '../../common/errors/domain.exception';
import type { Extract, ReadOutcome } from '../file-reader';
import { QUOTE_FILE_READER, QuoteFileService, type FileReadPort } from './quote-file.service';
import { QuoteFileStore, ReadLimiter } from './quote-file.store';

// Đọc tệp báo giá — phần 1 (F-3 thu gọn cho trang Tạo báo giá, Owner chốt 10/12/2026). Dữ liệu giả.

const ME: Actor = { employeeId: 'e-1', departmentId: null };
const OTHER: Actor = { employeeId: 'e-2', departmentId: null };
const EXTRACT: Extract = {
  version: 1, kind: 'xlsx', sha256: 'abc', warnings: [{ code: 'HIDDEN_ROWS', where: 'Yêu cầu', count: 1 }],
  sheets: [{ name: 'Yêu cầu', hidden: false, read: true }],
  blocks: [
    { id: 'b0', type: 'paragraph', source: { part: 'body', index: 0 }, text: 'Liên hệ 0912345678' },
    {
      id: 's1', type: 'table', source: { sheet: 'Yêu cầu', range: 'A1:B3' }, columnCount: 2, headerRows: [1],
      columns: [{ col: 1, letter: 'A', header: 'Tên hàng', cls: 'allowed', role: 'description' }, { col: 2, letter: 'B', header: 'Đơn giá', cls: 'money' }],
      rows: [
        { n: 1, cells: [{ col: 1, text: 'Tên hàng', rawType: 'string' }, { col: 2, text: 'Đơn giá', rawType: 'string' }] },
        { n: 2, cells: [{ col: 1, text: 'Quạt ly tâm', rawType: 'string' }, { col: 2, text: '1,500,000', rawType: 'number', raw: 1500000, format: '#,##0', currency: true }] },
        { n: 3, hidden: true, cells: [{ col: 1, text: 'Hàng ẩn', rawType: 'string' }] },
      ],
    },
  ],
};

class FakeActors implements ActorProvider {
  constructor(private readonly grants: Partial<Record<Permission, Scope>>) {}
  async resolve() { return ME; }
  scopeFor(_a: Actor, p: Permission): Scope | null { return this.grants[p] ?? null; }
}
class FakeReader implements FileReadPort {
  calls = 0;
  constructor(public outcome: ReadOutcome = { ok: true, extract: EXTRACT }) {}
  async read(): Promise<ReadOutcome> { this.calls++; return this.outcome; }
}

const FILE = { buffer: Buffer.from('PK fake'), size: 7 };
function make(opts: { enabled?: boolean; grants?: Partial<Record<Permission, Scope>>; reader?: FakeReader; now?: () => number } = {}) {
  const reader = opts.reader ?? new FakeReader();
  const now = opts.now ?? (() => 1_000_000);
  const config = new ConfigService({ QUOTE_FILE_READER_ENABLED: opts.enabled ?? true });
  const store = new QuoteFileStore(now);
  const svc = new QuoteFileService(config, new FakeActors(opts.grants ?? { 'quote.create': 'OWN' }), reader, store, new ReadLimiter(now));
  return { svc, reader, store };
}
async function code(p: Promise<unknown>): Promise<[number, string]> {
  try { await p; } catch (e) {
    if (e instanceof DomainException) return [e.getStatus(), e.code];
    throw e;
  }
  throw new Error('không ném lỗi');
}

describe('QuoteFileService.read', () => {
  it('công tắc tắt (mặc định): trả mã cố định và KHÔNG gọi bộ đọc tệp', async () => {
    const reader = new FakeReader();
    const svc = new QuoteFileService(new ConfigService({}), new FakeActors({ 'quote.create': 'ALL' }), reader, new QuoteFileStore(), new ReadLimiter());
    expect(await code(svc.read({ actor: ME }, FILE))).toEqual([404, 'QUOTE_FILE_READER_DISABLED']);
    expect(reader.calls).toBe(0);
    expect(svc.status({ actor: ME })).toEqual({ enabled: false, ai: false, image: false });
  });

  it('không có quyền lập báo giá: 403, không gọi bộ đọc', async () => {
    const { svc, reader } = make({ grants: {} });
    expect(await code(svc.read({ actor: ME }, FILE))).toEqual([403, 'FORBIDDEN']);
    expect(reader.calls).toBe(0);
  });

  it('thiếu tệp: 400', async () => {
    const { svc } = make();
    expect(await code(svc.read({ actor: ME }, undefined))).toEqual([400, 'FILE_MISSING']);
  });

  it('đọc được: trả mã lần đọc, bản xem (không mã băm, không giá trị thô) và điện thoại / email tìm được', async () => {
    const { svc, store } = make();
    const r = await svc.read({ actor: ME }, FILE);
    expect(r.readId).toMatch(/^[0-9a-f-]{36}$/);
    expect(r.contacts).toEqual({ phones: ['0912345678'], emails: [] });
    // Đoạn chữ chọn gửi được do máy chủ dựng (trang dùng đúng danh sách này — mã khớp cổng gửi AI).
    expect(r.texts).toEqual([{ id: 'b0', text: 'Liên hệ 0912345678' }]);
    expect(JSON.stringify(r.file)).not.toContain('abc');
    const money = (r.file.blocks[1] as { rows: { cells: { text: string; raw?: unknown }[] }[] }).rows[1].cells[1];
    expect(money).toEqual({ col: 2, text: '1,500,000', currency: true });
    expect(r.file.warnings).toEqual(EXTRACT.warnings);
    expect(store.get(ME.employeeId, r.readId)).toBe(EXTRACT);
    expect(store.get(OTHER.employeeId, r.readId)).toBeNull();
  });

  it('lỗi đọc tệp: trả mã của bộ đọc với thông điệp tiếng Việt, không lưu gì', async () => {
    const { svc } = make({ reader: new FakeReader({ ok: false, code: 'UNSUPPORTED_TYPE' }) });
    expect(await code(svc.read({ actor: ME }, FILE))).toEqual([422, 'UNSUPPORTED_TYPE']);
    const busy = make({ reader: new FakeReader({ ok: false, code: 'BUSY' }) });
    expect(await code(busy.svc.read({ actor: ME }, FILE))).toEqual([503, 'BUSY']);
  });

  it('mỗi người tối đa 10 tệp trong 10 phút', async () => {
    let t = 0;
    const { svc } = make({ now: () => t });
    for (let i = 0; i < 10; i++) { t += 1000; await svc.read({ actor: ME }, FILE); }
    expect(await code(svc.read({ actor: ME }, FILE))).toEqual([429, 'FILE_READ_RATE_LIMIT']);
    t += 10 * 60_000;
    await expect(svc.read({ actor: ME }, FILE)).resolves.toBeDefined();
  });

  it('mỗi người một tệp một lúc', async () => {
    let release!: () => void;
    const slow: FileReadPort = { read: () => new Promise((res) => { release = () => res({ ok: true, extract: EXTRACT }); }) };
    const svc = new QuoteFileService(new ConfigService({ QUOTE_FILE_READER_ENABLED: true }), new FakeActors({ 'quote.create': 'OWN' }), slow, new QuoteFileStore(), new ReadLimiter());
    const first = svc.read({ actor: ME }, FILE);
    await new Promise((r) => setImmediate(r));
    expect(await code(svc.read({ actor: ME }, FILE))).toEqual([429, 'FILE_READ_IN_PROGRESS']);
    release();
    await first;
    const third = svc.read({ actor: ME }, FILE);
    await new Promise((r) => setImmediate(r));
    release();
    await expect(third).resolves.toBeDefined();
  });
});

describe('QuoteFileStore', () => {
  it('hết hạn sau 15 phút', () => {
    let t = 0;
    const s = new QuoteFileStore(() => t);
    const id = s.put('e-1', EXTRACT);
    t += 15 * 60_000 - 1;
    expect(s.get('e-1', id)).toBe(EXTRACT);
    t += 2;
    expect(s.get('e-1', id)).toBeNull();
  });
  it('mỗi người giữ tối đa 3 bản gần nhất', () => {
    const s = new QuoteFileStore();
    const ids = [1, 2, 3, 4].map(() => s.put('e-1', EXTRACT));
    expect(s.get('e-1', ids[0])).toBeNull();
    expect(s.get('e-1', ids[3])).toBe(EXTRACT);
  });
});

describe('QuoteFileEnabledGuard — chặn trước khi nhận tệp khi công tắc tắt', () => {
  it('tắt: ném mã cố định; bật: cho qua', () => {
    const { QuoteFileEnabledGuard } = jest.requireActual('./quote-file.controller') as typeof import('./quote-file.controller');
    const off = new QuoteFileEnabledGuard(new ConfigService({}));
    expect(() => off.canActivate()).toThrow(DomainException);
    const on = new QuoteFileEnabledGuard(new ConfigService({ QUOTE_FILE_READER_ENABLED: true }));
    expect(on.canActivate()).toBe(true);
  });

  // Bộ kiểm tích hợp dựng AiModule (có QuoteFileModule) không có ConfigModule: tính năng phải coi là TẮT, không lỗi khởi động.
  it('không có ConfigService: lớp chặn và dịch vụ đều coi là tắt', () => {
    const { QuoteFileEnabledGuard } = jest.requireActual('./quote-file.controller') as typeof import('./quote-file.controller');
    expect(() => new QuoteFileEnabledGuard(undefined).canActivate()).toThrow(DomainException);
    const svc = new QuoteFileService(undefined, new FakeActors({ 'quote.create': 'ALL' }), { read: jest.fn() } as never, new QuoteFileStore(), new ReadLimiter());
    expect(svc.enabled()).toBe(false);
    expect(svc.status({ actor: { employeeId: 'e1' } } as never)).toEqual({ enabled: false, ai: false, image: false });
  });
});

// Dựng qua bộ tiêm phụ thuộc THẬT của Nest (bản thử 11/12/2026: tham số kiểu `ConfigService | undefined` làm Nest không biết cần tiêm
// ConfigService nên công tắc luôn coi là tắt — bài kiểm dựng tay ở trên không thấy lỗi này).
describe('QuoteFileModule — tiêm ConfigService qua Nest', () => {
  const build = async (withConfig: boolean) => {
    const { Test } = await import('@nestjs/testing');
    const { QuoteFileEnabledGuard } = jest.requireActual('./quote-file.controller') as typeof import('./quote-file.controller');
    const m = await Test.createTestingModule({
      providers: [
        ...(withConfig ? [{ provide: ConfigService, useValue: new ConfigService({ QUOTE_FILE_READER_ENABLED: true }) }] : []),
        { provide: ACTOR_PROVIDER, useValue: new FakeActors({ 'quote.create': 'OWN' }) },
        { provide: QUOTE_FILE_READER, useValue: new FakeReader() },
        { provide: QuoteFileStore, useValue: new QuoteFileStore() },
        { provide: ReadLimiter, useValue: new ReadLimiter() },
        QuoteFileService,
        QuoteFileEnabledGuard,
      ],
    }).compile();
    return { svc: m.get(QuoteFileService), guard: m.get(QuoteFileEnabledGuard) };
  };
  it('có ConfigService bật công tắc: dịch vụ và lớp chặn đều thấy BẬT', async () => {
    const { svc, guard } = await build(true);
    expect(svc.enabled()).toBe(true);
    expect(guard.canActivate()).toBe(true);
  });
  it('không có ConfigService: vẫn dựng được, coi là TẮT', async () => {
    const { svc, guard } = await build(false);
    expect(svc.enabled()).toBe(false);
    expect(() => guard.canActivate()).toThrow(DomainException);
  });
});

describe('QuoteFileService — chế độ production (AI_PRODUCTION_FILE_READER, Owner chốt 21/12/2026: Q2 chỉ Quản trị)', () => {
  const prodCfg = (o: Record<string, unknown> = {}) => new ConfigService({ QUOTE_FILE_READER_ENABLED: true, AI_CHAT_ENABLED: true, AI_PRODUCTION_FILE_READER: true, ...o });
  const svcFor = (cfg: ConfigService, grants: Partial<Record<Permission, Scope>>) => new QuoteFileService(cfg, new FakeActors(grants), new FakeReader(), new QuoteFileStore(), new ReadLimiter());
  const ADMIN = { 'quote.create': 'ALL', 'ai.agent.manage': 'ALL' } as const;
  const SALE = { 'quote.create': 'OWN' } as const;
  it('AI đọc ảnh: chỉ khi công tắc AI_FILE_IMAGE_ENABLED bật VÀ người gọi được dùng AI (Owner chốt 22/12/2026)', () => {
    expect(svcFor(prodCfg({ AI_FILE_IMAGE_ENABLED: true }), ADMIN).status({ actor: ME })).toEqual({ enabled: true, ai: true, image: true });
    expect(svcFor(prodCfg({ AI_FILE_IMAGE_ENABLED: true }), SALE).status({ actor: ME })).toEqual({ enabled: false, ai: false, image: false });
    expect(svcFor(prodCfg({ AI_FILE_IMAGE_ENABLED: true, AI_CHAT_ENABLED: false }), ADMIN).imageAllowed({ actor: ME })).toBe(false);
    expect(svcFor(prodCfg({ AI_FILE_IMAGE_ENABLED: 'true' }), ADMIN).imageAllowed({ actor: ME })).toBe(false);
  });
  it('Quản trị CRM (có ai.agent.manage): đọc tệp + AI', () => {
    const svc = svcFor(prodCfg(), ADMIN);
    expect(svc.status({ actor: ME })).toEqual({ enabled: true, ai: true, image: false });
    expect(svc.aiAllowed({ actor: ME })).toBe(true);
  });
  it('Kinh doanh: chưa thấy tính năng trong tuần đầu (đọc tệp và AI đều tắt)', () => {
    const svc = svcFor(prodCfg(), SALE);
    expect(svc.status({ actor: ME })).toEqual({ enabled: false, ai: false, image: false });
    expect(svc.aiAllowed({ actor: ME })).toBe(false);
  });
  it('Kinh doanh không đọc tệp được qua API (403)', async () => {
    const svc = svcFor(prodCfg(), SALE);
    expect(await code(svc.read({ actor: ME }, FILE))).toEqual([403, expect.any(String)]);
  });
  it('AI_FILE_READER_ADMIN_ONLY=false: mở cho người có quyền tạo báo giá', () => {
    const svc = svcFor(prodCfg({ AI_FILE_READER_ADMIN_ONLY: false }), SALE);
    expect(svc.status({ actor: ME })).toEqual({ enabled: true, ai: true, image: false });
  });
  it('module AI chưa bật (AI_CHAT_ENABLED tắt): chỉ đọc tệp, không có AI', () => {
    const svc = svcFor(prodCfg({ AI_CHAT_ENABLED: false }), ADMIN);
    expect(svc.status({ actor: ME })).toEqual({ enabled: true, ai: false, image: false });
    expect(svc.aiAllowed({ actor: ME })).toBe(false);
  });
});
