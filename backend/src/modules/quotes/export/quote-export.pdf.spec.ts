import { CURRENT_PRINT_TEMPLATE, PRICE_LIST_PRINT_TEMPLATE } from '../quotes.service';
import { fakeVrv, item, sec, tinyPng } from './quote-export.fixture-spec';
import { ASSET_DIR, type ExportLine, logoPng } from './quote-export.layout';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { localFileAllowed, quotePdfDefinition } from './quote-export.pdf';

// Q9 (docs/QUOTES_DESIGN.md mục 35): định nghĩa tài liệu (hàm thuần) + dựng thật bằng pdfmake với phông Arimo trong backend/assets. Dữ liệu GIẢ.
const logo = logoPng();
const seal = 'data:image/png;base64,' + tinyPng().toString('base64');   // ảnh thử thay con dấu (con dấu thật không nằm trong repo)
const json = (x: unknown) => JSON.stringify(x);
type Cell = { text?: unknown };
const tableBodies = (def: ReturnType<typeof quotePdfDefinition>) => (def.content as Array<{ table?: { body: Cell[][] } }>).filter((n) => n.table && Array.isArray(n.table.body) && n.table.body.length > 0).map((n) => n.table!.body);

describe('Q9 — định nghĩa PDF báo giá', () => {
  it('bản đã gửi: có con dấu khi máy chủ có ảnh dấu, không chữ chìm', () => {
    const def = quotePdfDefinition(fakeVrv('SENT'), 'BG-0099', logo, seal);
    expect((def as Record<string, unknown>).watermark).toBeUndefined();
    expect(json(def.content)).toContain(seal);
  });
  // Owner 14/12/2026: "bản PDF bỏ chữ bản nháp" — bản nháp chỉ khác ở chỗ không con dấu (tên tệp cũng bỏ _NHAP).
  it('bản nháp: KHÔNG chữ chìm "BẢN NHÁP", KHÔNG con dấu dù có ảnh dấu', () => {
    const def = quotePdfDefinition(fakeVrv('DRAFT'), 'BG-0099', logo, seal);
    expect((def as Record<string, unknown>).watermark).toBeUndefined();
    expect(json(def)).not.toContain('BẢN NHÁP');
    expect(json(def.content)).not.toContain(seal);
  });
  // Owner 14/12/2026: "header này nó đang sát với thông tin bên dưới quá, cho nó tách ra xa chút".
  it('khoảng trống dưới khối tên công ty ≥ 18pt (trước 9pt), khối thông tin khách giữ nguyên', () => {
    const def = quotePdfDefinition(fakeVrv('SENT'), 'BG-0099', logo, seal);
    const blocks = def.content as Array<{ columns?: unknown[]; margin?: number[] }>;
    const header = blocks.find((b) => Array.isArray(b.columns) && json(b).includes('Website'))!;
    const info = blocks.find((b) => Array.isArray(b.columns) && json(b).includes('Khách hàng / Client'))!;
    expect(header.margin![3]).toBeGreaterThanOrEqual(18);
    expect(info.margin![3]).toBe(9);
  });
  // Owner 14/12/2026: "PDF cũng căn giữa theo chiều dọc như Excel, kể cả đầu mục phía trên".
  // Owner 19/12/2026: "các ô nội dung … căn vào giữa trên và dưới ở từng ô" => mọi ô của dòng hàng (kể cả TT, Nội dung, Ghi chú) căn giữa dọc.
  it('dòng tiêu đề bảng và MỌI ô của dòng hàng căn giữa theo chiều dọc', () => {
    const def = quotePdfDefinition(fakeVrv('SENT'), 'BG-0099', logo, seal);
    const body = tableBodies(def)[0] as Array<Array<{ text?: string; verticalAlignment?: string; colSpan?: number }>>;
    const head = body[0].map((c) => String(c.text ?? ''));
    for (const c of body[0]) expect([c.text, c.verticalAlignment]).toEqual([c.text, 'middle']);
    const want = head.map((t, i) => (/^Công suất|^Xuất xứ|^ĐVT$|^SL$|^Đơn giá$|^VAT %$|^Thành tiền$/.test(t) ? i : -1)).filter((i) => i >= 0);
    expect(want.length).toBe(7);
    const itemRows = body.slice(1).filter((r) => !r[1]?.colSpan && r.length === head.length && /MODEL-/.test(String(r[1]?.text ?? '')));
    expect(itemRows.length).toBeGreaterThan(0);
    for (const r of itemRows) {
      for (const i of want) expect([head[i], r[i].verticalAlignment]).toEqual([head[i], 'middle']);
      for (let i = 0; i < head.length; i++) expect([head[i], r[i].verticalAlignment]).toEqual([head[i], 'middle']);
    }
  });
  // Owner 14/12/2026: "text ở ô công suất cho nó ra giữa ô" — cột riêng (Công suất, Xuất xứ...) căn giữa.
  it('cột riêng của dòng hàng (Công suất, Xuất xứ) và SL căn giữa ô', () => {
    const def = quotePdfDefinition(fakeVrv('SENT'), 'BG-0099', logo, seal);
    const body = tableBodies(def)[0] as Array<Array<{ text?: string; alignment?: string; colSpan?: number }>>;
    const head = body[0].map((c) => String(c.text ?? ''));
    // Owner 14/12/2026 (lần 2): thêm cột SL căn giữa.
    const extraIdx = head.map((t, i) => (/Công suất|Xuất xứ|^SL$/.test(t) ? i : -1)).filter((i) => i >= 0);
    expect(extraIdx.length).toBe(3);
    const itemRows = body.slice(1).filter((r) => !r[1]?.colSpan && r.length === head.length && String(r[0]?.text ?? '') !== '');
    expect(itemRows.length).toBeGreaterThan(0);
    for (const r of itemRows) for (const i of extraIdx) expect(r[i].alignment).toBe('center');
  });
  it('chưa cấu hình con dấu: vẫn dựng được, không có ảnh dấu', () => {
    const def = quotePdfDefinition(fakeVrv('SENT'), 'BG-0099', logo, null);
    expect(json(def.content)).not.toContain(seal);
    expect((def as Record<string, unknown>).watermark).toBeUndefined();
  });
  it('bảng dòng hàng: cột riêng, cột VAT % (VAT theo dòng, hai mức), số thứ tự kiểu bảng giá ở dòng tiêu đề', () => {
    const [body] = tableBodies(quotePdfDefinition(fakeVrv(), 'BG-0099', logo, null));
    expect(body[0].map((c) => c.text)).toEqual(['TT', 'Nội dung công việc', 'Công suất (kW)', 'Xuất xứ', 'ĐVT', 'SL', 'Đơn giá', 'VAT %', 'Thành tiền', 'Ghi chú']);
    expect(body.slice(1).map((r) => r[0].text)).toEqual(['-', 'I.', '', 'II.', '1', '', '', '2']);   // dòng nhập tay nối tiếp số của loại "1" (như bản in)
    const modelB2 = body.find((r) => r[1].text === 'MODEL-B2')!;
    expect(modelB2.map((c) => c.text)).toEqual(['', 'MODEL-B2', '9.0', 'Việt Nam', 'Bộ', '1,5', '3.333.333', '10', '5.000.000', '']);
  });
  // Mục 37 (Owner 15/12/2026): tên cột cố định lấy từ bản chép của phiên bản; khoá vắng giữ tên mặc định.
  it('tên cột cố định đã đổi của phiên bản thay tên mặc định ở hàng tiêu đề bảng', () => {
    const v = { ...fakeVrv(), fixedLabels: { tt: 'STT', description: 'Chi tiết', quantity: 'Số lượng', vat: 'Thuế' } };
    const [body] = tableBodies(quotePdfDefinition(v, 'BG-0099', logo, null));
    expect(body[0].map((c) => c.text)).toEqual(['STT', 'Chi tiết', 'Công suất (kW)', 'Xuất xứ', 'ĐVT', 'Số lượng', 'Đơn giá', 'Thuế', 'Thành tiền', 'Ghi chú']);
  });
  it('bố cục siscom-pl2 (bảng giá, mục 36) vẫn in số thứ tự kiểu bảng giá ở dòng tiêu đề như siscom-pl1', () => {
    const [body] = tableBodies(quotePdfDefinition({ ...fakeVrv(), printTemplate: 'siscom-pl2' }, 'BG-0099', logo, null));
    expect(body.slice(1).map((r) => r[0].text)).toEqual(['-', 'I.', '', 'II.', '1', '', '', '2']);
  });
  it('bố cục siscom-pl3 (Owner 22/12/2026: bản in màn hình khớp tệp xuất) vẫn in số thứ tự kiểu bảng giá; siscom-v3 để trống ô TT của dòng tiêu đề', () => {
    const [body] = tableBodies(quotePdfDefinition({ ...fakeVrv(), printTemplate: 'siscom-pl3' }, 'BG-0099', logo, null));
    expect(body.slice(1).map((r) => r[0].text)).toEqual(['-', 'I.', '', 'II.', '1', '', '', '2']);
    const v = { ...fakeVrv(), printTemplate: 'siscom-v3', lines: [sec(1, 'Nhóm thử', null), item(2, { description: 'A', amountVnd: '0' })] as ExportLine[] };
    expect(tableBodies(quotePdfDefinition(v, 'BG-0099', logo, null))[0].slice(1).map((r) => r[0].text)).toEqual(['', '1']);
  });
  it('phiên bản mới ghi mã bố cục hiện hành: siscom-v3 (thường) / siscom-pl3 (loại có bảng giá)', () => {
    expect(CURRENT_PRINT_TEMPLATE).toBe('siscom-v3'); expect(PRICE_LIST_PRINT_TEMPLATE).toBe('siscom-pl3');
  });
  it('bố cục siscom-v1 (không phải bảng giá): dòng tiêu đề để trống ô TT, dòng hàng đánh số 1, 2', () => {
    const v = { ...fakeVrv(), printTemplate: 'siscom-v1', lines: [sec(1, 'Nhóm thử', null), item(2, { description: 'A', amountVnd: '0' }), item(3, { description: 'B', amountVnd: '0' })] as ExportLine[] };
    const [body] = tableBodies(quotePdfDefinition(v, 'BG-0099', logo, null));
    expect(body.slice(1).map((r) => r[0].text)).toEqual(['', '1', '2']);
  });
  // Owner 14/12/2026: "bố trí thiết bị, model thiết bị thành 1 hàng như ở bản excel, đừng có nhảy xuống hàng".
  // pdfmake KHÔNG tính lề trong ô vào độ rộng cột => phải trừ lề trước rồi mới chia; cột Nội dung phải chiếm phần lớn.
  it('cột "Nội dung công việc" đủ rộng cho tên / model một hàng; cả bảng vẫn vừa khổ A4 (dọc và ngang)', () => {
    const mmPt = (n: number) => (n * 72) / 25.4;
    const check = (def: ReturnType<typeof quotePdfDefinition>, pageW: number) => {
      const node = (def.content as Array<{ table?: { widths?: unknown[]; body: Cell[][] }; layout?: { paddingLeft: () => number; paddingRight: () => number } }>).find((n) => n.table && n.table.widths && n.table.body[0]?.[1]?.text === 'Nội dung công việc')!;
      const w = node.table!.widths as Array<number | string>; const padX = node.layout!.paddingLeft() + node.layout!.paddingRight();
      // cột Nội dung là '*' (pdfmake lấp đúng phần còn lại, không tràn lề); mọi cột khác cố định
      expect(w[1]).toBe('*');
      const others = w.filter((x, i) => i !== 1) as number[];
      expect(others.every((x) => typeof x === 'number')).toBe(true);
      const room = pageW - 2 * mmPt(12) - w.length * padX - (w.length + 1) * 0.75;
      const desc = room - others.reduce((a, b) => a + b, 0);
      expect(desc / room).toBeGreaterThanOrEqual(0.33);   // bản Excel: cột B ~ 1/3 bề ngang
      return desc;
    };
    expect(check(quotePdfDefinition(fakeVrv(), 'BG-0099', logo, null), 595.28)).toBeGreaterThanOrEqual(150);
    const wide = { ...fakeVrv(), columns: [1, 2, 3, 4].map((i) => ({ key: 'c' + i, label: 'Cột ' + i, unit: null })) };
    const d = quotePdfDefinition(wide as never, 'BG-0099', logo, null);
    expect((d as { pageOrientation?: string }).pageOrientation).toBe('landscape');
    expect(check(d, 841.89)).toBeGreaterThanOrEqual(200);
  });
  it('trên 3 cột riêng => A4 ngang; tổng in đủ trước VAT, VAT 8 %, VAT 10 %, sau VAT', () => {
    const v = fakeVrv(); const four = { ...v, columns: [{ key: 'a', label: 'A' }, { key: 'b', label: 'B' }, { key: 'c', label: 'C' }, { key: 'd', label: 'D' }] };
    expect(quotePdfDefinition(four, 'BG-0099', logo, null).pageOrientation).toBe('landscape');
    const totals = tableBodies(quotePdfDefinition(v, 'BG-0099', logo, null))[1];
    expect(totals.map((r) => r[0].text)).toEqual(['Tổng giá trị trước VAT', 'VAT 8 %', 'VAT 10 %', 'Tổng giá trị sau VAT']);
  });
  it('trường lạ trên dòng (ví dụ giá vốn lọt vào) không có trong định nghĩa', () => {
    const v = fakeVrv(); (v.lines[2] as ExportLine & { costPriceVnd: string }).costPriceVnd = '987654321';
    expect(json(quotePdfDefinition(v, 'BG-0099', logo, null))).not.toContain('987654321');
  });
});

// pdfmake 0.3 kéo fontkit 3 (chỉ là ES module): Node 24 (engines của backend) nạp được bằng require, nhưng môi trường module của jest thì không.
// Vì vậy phần DỰNG THẬT chạy trong một tiến trình Node riêng: biên dịch nhanh chính các tệp .ts này bằng `typescript` (đã có sẵn) rồi gọi buildQuotePdf.
function renderInNode(job: string): Record<string, string> {
  const script = `
    const fs = require('fs'); const ts = require('typescript'); const Module = require('module');
    Module._extensions['.ts'] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, f);
    const P = require(process.env.Q9_PDF); const F = require(process.env.Q9_FIX); const L = require(process.env.Q9_LAYOUT);
    (async () => { const out = await (${job})(P, F, L); process.stdout.write(JSON.stringify(out)); })().catch((e) => { console.error(e); process.exit(1); });`;
  const r = spawnSync(process.execPath, ['-e', script], {
    cwd: join(__dirname, '..', '..', '..', '..'), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 60000,
    env: { ...process.env, Q9_PDF: join(__dirname, 'quote-export.pdf.ts'), Q9_FIX: join(__dirname, 'quote-export.fixture-spec.ts'), Q9_LAYOUT: join(__dirname, 'quote-export.layout.ts') },
  });
  if (r.status !== 0) throw new Error('dựng PDF lỗi: ' + r.stderr);
  return JSON.parse(r.stdout) as Record<string, string>;
}

describe('Q9 — dựng PDF thật (pdfmake + Arimo, tiến trình Node riêng)', () => {
  const out = renderInNode(`async (P, F, L) => {
    const logo = L.logoPng(); const seal = 'data:image/png;base64,' + F.tinyPng().toString('base64');
    const a = await P.buildQuotePdf(F.fakeVrv(), 'BG-0099', logo, seal); const b = await P.buildQuotePdf(F.fakeVrv(), 'BG-0099', logo, seal);
    const lines = []; for (let i = 0; i < 300; i++) lines.push(F.item(i + 1, { description: 'Hàng thử số ' + (i + 1) + ' — mô tả có dấu tiếng Việt', quantity: '1', unitPriceVnd: '1000', amountVnd: '1000' }));
    const t0 = Date.now(); const long = await P.buildQuotePdf({ ...F.fakeVrv(), lines }, 'BG-0099', logo, null); const ms = Date.now() - t0;
    const v = F.fakeVrv(); v.lines[1] = { ...v.lines[1], priceKey: 'n:DN' };
    const withImg = await P.buildQuotePdf({ ...v, showImages: true }, 'BG-0099', logo, null, new Map([['n:DN', { bytes: F.tinyPng(), type: 'png' }]]));
    const noImg = await P.buildQuotePdf({ ...v, showImages: false }, 'BG-0099', logo, null, new Map([['n:DN', { bytes: F.tinyPng(), type: 'png' }]]));
    return { a: a.toString('base64'), b: b.toString('base64'), long: long.toString('base64'), ms: String(ms), withImg: withImg.toString('base64'), noImg: noImg.toString('base64') };
  }`);
  const a = Buffer.from(out.a, 'base64');

  it('ra tệp PDF hợp lệ, nhúng phông Arimo, hai lần dựng trùng từng byte', () => {
    expect(a.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(a.subarray(-8).toString('latin1')).toContain('%%EOF');
    expect(a.toString('latin1')).toContain('Arimo');
    expect(out.a).toBe(out.b);
  });
  it('ô "Kèm hình ảnh minh hoạ" + ảnh PNG: ra tệp PDF hợp lệ có ảnh nhúng', () => {
    const w = Buffer.from(out.withImg, 'base64');
    expect(w.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    const imgs = (b: Buffer) => (b.toString('latin1').match(/\/Subtype \/Image/g) ?? []).length;
    expect(imgs(w)).toBe(imgs(Buffer.from(out.noImg, 'base64')) + 1);   // thêm đúng hình nhóm; không tick => không nhúng
  });
  it('300 dòng hàng: nhiều trang, dựng trong thời gian hợp lý', () => {
    expect(Number(out.ms)).toBeLessThan(15000);
    expect((Buffer.from(out.long, 'base64').toString('latin1').match(/\/Type \/Page\b/g) ?? []).length).toBeGreaterThan(5);
  });
});

describe('Q9 PDF — pdfmake chỉ được đọc đúng hai tệp phông Arimo trên đĩa', () => {
  it('cho phép Arimo Regular / Bold; chặn mọi tệp khác, kể cả đường vòng ../', () => {
    const A = join(ASSET_DIR, 'fonts', 'arimo');
    expect(localFileAllowed(join(A, 'Arimo-Regular.ttf'))).toBe(true);
    expect(localFileAllowed(join(A, 'Arimo-Bold.ttf'))).toBe(true);
    expect(localFileAllowed(join(A, 'OFL.txt'))).toBe(false);
    expect(localFileAllowed(join(ASSET_DIR, 'logo-siscom.png'))).toBe(false);
    expect(localFileAllowed(join(A, '..', '..', '..', 'package.json'))).toBe(false);
    expect(localFileAllowed(join(A, '..', 'arimo', '..', '..', '..', '.env'))).toBe(false);
    expect(localFileAllowed('/etc/passwd')).toBe(false);
  });
});

// Owner 19/12/2026 (HDPE Q2=A): ô "Kèm hình ảnh minh hoạ" => cột Hình ảnh cuối bảng. Owner sửa Q3 19/12 tối: hình nhóm KHÔNG ở dòng tiêu đề nhóm
// mà xuống dòng mã đầu tiên của nhóm (như tệp Excel gốc); hình riêng ở dòng mã.
describe('Q9 — PDF có hình minh hoạ', () => {
  const withKeys = () => { const v = fakeVrv('SENT'); v.lines[1] = { ...v.lines[1], priceKey: 'n:DN' }; return v; };
  const images = new Map([['n:DN', { bytes: tinyPng(), type: 'png' as const }], ['m:B2', { bytes: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]), type: 'jpeg' as const }]]);
  type C = { text?: unknown; image?: string; colSpan?: number; fit?: number[] };
  it('tick => cột "Hình ảnh" cuối; hình nhóm xuống dòng mã đầu của nhóm, hình mã ở dòng mã (đúng loại ảnh); dòng tiêu đề nhóm để trống', () => {
    const def = quotePdfDefinition({ ...withKeys(), showImages: true }, 'BG-0099', logo, null, images);
    const [body, totals] = tableBodies(def) as C[][][];
    const n = body[0].length;
    expect(String(body[0][n - 1].text)).toBe('Hình ảnh');
    const rowOf = (t: string) => body.find((r) => json(r).includes(t))!;
    expect(rowOf('Dàn nóng thử')[n - 1].image).toBeUndefined();
    expect(rowOf('MODEL-A1')[n - 1].image).toMatch(/^data:image\/png;base64,/);
    expect(rowOf('MODEL-B2')[n - 1].image).toMatch(/^data:image\/jpeg;base64,/);
    expect(rowOf('Hệ thống điều hoà thử')[n - 1].image).toBeUndefined();
    for (const r of [...body, ...totals]) expect(r.length).toBe(n);
    expect(totals.every((r) => r.reduce((s, c) => s + (c.colSpan ?? 0), 0) + r.filter((c) => c.colSpan === undefined && json(c) !== '{}').length === n)).toBe(true);
  });
  it('không tick => không có cột hình dù có ảnh; tick mà không có ảnh nào => vẫn có cột (trống)', () => {
    const off = tableBodies(quotePdfDefinition({ ...withKeys(), showImages: false }, 'BG-0099', logo, null, images))[0] as C[][];
    expect(json(off[0])).not.toContain('Hình ảnh');
    expect(json(off)).not.toContain('data:image/jpeg');
    const on = tableBodies(quotePdfDefinition({ ...withKeys(), showImages: true }, 'BG-0099', logo, null, new Map()))[0] as C[][];
    expect(json(on[0])).toContain('Hình ảnh');
  });
});

// Owner 22/12/2026: "Chỗ ghi chú khi xuất ra file phải có gạch chân, các dòng hàng xem dãn chưa đều, đang lộn xộn".
describe('Q9 PDF — khối Ghi chú', () => {
  type Node = { text?: unknown; stack?: Node[]; columns?: Node[]; decoration?: string; bold?: boolean; margin?: number[]; leadingIndent?: number };
  const TERMS = 'Thông số kỹ thuật: Theo tiêu chuẩn.\n\n  \nBảo hành 01 năm.   \n1. Điều khoản có số thứ tự\n- Điều khoản có gạch đầu dòng\nTrân trọng,\n\n';
  const notes = (terms: string | null): Node[] => {
    const def = quotePdfDefinition({ ...fakeVrv('SENT'), terms }, 'BG-0099', logo, null);
    const block = (def.content as Node[]).find((n) => n.stack?.[0]?.columns?.[0]?.text === 'Ghi chú:');
    return [block!.stack![0].columns![0], ...block!.stack!.slice(1)];
  };
  it('nhãn "Ghi chú:" đậm và gạch chân', () => {
    expect(notes(TERMS)[0]).toMatchObject({ text: 'Ghi chú:', bold: true, decoration: 'underline' });
  });
  it('bỏ dòng trống và khoảng trắng cuối dòng: các dòng cách đều nhau', () => {
    const lines = notes(TERMS).slice(1);
    expect(lines.map((n) => n.text)).toEqual(['Thông số kỹ thuật: Theo tiêu chuẩn.', 'Bảo hành 01 năm.', '1. Điều khoản có số thứ tự', '- Điều khoản có gạch đầu dòng', 'Trân trọng,']);
    expect(new Set(lines.map((n) => n.margin![1])).size).toBe(1);
    expect(new Set(lines.map((n) => n.margin![3])).size).toBe(1);
  });
  it('dòng thường xuống hàng thẳng lề với dòng đầu; dòng có số thứ tự / gạch đầu dòng thì phần sau thụt vào sau dấu', () => {
    const [plain, , numbered, dashed] = notes(TERMS).slice(1);
    expect(plain.leadingIndent).toBeUndefined();
    expect(numbered.leadingIndent).toBeLessThan(0);
    expect(dashed.leadingIndent).toBeLessThan(0);
    expect(numbered.margin![0] + numbered.leadingIndent!).toBeCloseTo(plain.margin![0]);
  });
  // Owner 22/12/2026: "ghi chú chưa dài quá ô kẻ thì cho nó cùng 1 hàng" — dòng ghi chú trải hết bề ngang bảng, không bị ô "Hiệu lực đến" ép hẹp.
  it('các dòng ghi chú nằm NGOÀI hàng có "Hiệu lực đến" nên rộng bằng cả bảng', () => {
    const def = quotePdfDefinition({ ...fakeVrv('SENT'), terms: TERMS }, 'BG-0099', logo, null);
    const block = (def.content as Node[]).find((n) => n.stack?.[0]?.columns?.[0]?.text === 'Ghi chú:')!;
    expect(json(block.stack![0])).toContain('Hiệu lực đến');
    expect(json(block.stack![0])).not.toContain('Bảo hành');
    expect(block.stack!.slice(1).every((n) => typeof n.text === 'string' && !n.columns)).toBe(true);
    expect((block as { unbreakable?: boolean }).unbreakable).toBe(true);
  });
  it('không có ghi chú: chỉ còn nhãn', () => {
    expect(notes(null)).toHaveLength(1);
    expect(notes(' \n \n')).toHaveLength(1);
  });
});
