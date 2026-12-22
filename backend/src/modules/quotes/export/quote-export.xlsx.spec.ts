import { fakeVrv, item, PNG, unzip } from './quote-export.fixture-spec';
import type { ExportLine, ExportVersion } from './quote-export.layout';
import { buildQuoteXlsx, FORMULA_OK } from './quote-export.xlsx';

// Q10 (docs/QUOTES_DESIGN.md mục 35): đọc lại tệp .xlsx do chính bộ ghi tạo (tự giải nén + đọc XML), tính lại công thức bằng bộ tính nhỏ CHỈ ở test
// (ROUND / SUM / SUMIF / + / *), kiểm chống chèn công thức, không giá vốn, ghi trùng byte. Dữ liệu GIẢ.


interface XCell { ref: string; t: 'inlineStr' | 'n' | 'f' | 'b'; text?: string; v?: string; f?: string }
function cells(sheet: string): Map<string, XCell> {
  const m = new Map<string, XCell>();
  const un = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  for (const x of sheet.matchAll(/<c r="([A-Z]+\d+)" s="\d+"(?: t="inlineStr")?(\/>|>(.*?)<\/c>)/g)) {
    const ref = x[1]; const inner = x[3] ?? '';
    const t = /<is>/.test(inner) ? 'inlineStr' : /<f>/.test(inner) ? 'f' : /<v>/.test(inner) ? 'n' : 'b';
    m.set(ref, { ref, t, text: un(/<t[^>]*>(.*?)<\/t>/.exec(inner)?.[1] ?? ''), v: /<v>(.*?)<\/v>/.exec(inner)?.[1], f: un(/<f>(.*?)<\/f>/.exec(inner)?.[1] ?? '') });
  }
  return m;
}
// Bộ tính tối thiểu đúng 5 phép trong FORMULA_OK. Làm tròn 0,5 lên như ROUND của Excel với số dương.
function evaluate(m: Map<string, XCell>): Map<string, bigint> {
  const val = new Map<string, number>();
  const get = (ref: string): number => {
    if (val.has(ref)) return val.get(ref)!;
    const c = m.get(ref); if (!c || c.t === 'b' || c.t === 'inlineStr') return 0;
    const n = c.t === 'f' ? calc(c.f!) : Number(c.v); val.set(ref, n); return n;
  };
  const range = (a: string, b: string) => { const [, ca, ra] = /([A-Z]+)(\d+)/.exec(a)!; const rb = /([A-Z]+)(\d+)/.exec(b)![2]; const refs: string[] = []; for (let r = +ra; r <= +rb; r++) refs.push(ca + r); return refs; };
  const round = (x: number) => Math.floor(x + 0.5);
  function calc(f: string): number {
    let k: RegExpExecArray | null;
    if ((k = /^ROUND\(([A-Z]+\d+)\*([A-Z]+\d+),0\)$/.exec(f))) return round(get(k[1]) * get(k[2]));
    if ((k = /^SUM\(([A-Z]+\d+):([A-Z]+\d+)\)$/.exec(f))) return range(k[1], k[2]).reduce((s, x) => s + get(x), 0);
    if ((k = /^ROUND\(([A-Z]+\d+)\*(\d+)\/100,0\)$/.exec(f))) return round((get(k[1]) * +k[2]) / 100);
    if ((k = /^ROUND\(SUMIF\(([A-Z]+\d+):([A-Z]+\d+),(\d+),([A-Z]+\d+):([A-Z]+\d+)\)\*(\d+)\/100,0\)$/.exec(f))) {
      const crit = range(k[1], k[2]); const sum = range(k[4], k[5]); const want = +k[3]; const pct = +k[6];
      return round((crit.reduce((s, x, i) => s + (get(x) === want ? get(sum[i]) : 0), 0) * pct) / 100);
    }
    if (/^[A-Z]+\d+(\+[A-Z]+\d+)*$/.test(f)) return f.split('+').reduce((s, x) => s + get(x), 0);
    throw new Error('công thức lạ trong test: ' + f);
  }
  const out = new Map<string, bigint>();
  for (const c of m.values()) if (c.t === 'f') out.set(c.ref, BigInt(get(c.ref)));
  return out;
}

describe('Q10 — tệp Excel báo giá (bộ ghi tự viết)', () => {
  const v = fakeVrv();
  const files = unzip(buildQuoteXlsx(v, 'BG-0099', PNG));
  const sheet = files.get('xl/worksheets/sheet1.xml')!;
  const m = cells(sheet);

  it('đúng bộ phần của gói .xlsx: không macro, không liên kết ngoài, không thông tin người tạo', () => {
    expect([...files.keys()].sort()).toEqual([
      '[Content_Types].xml', '_rels/.rels', 'xl/_rels/workbook.xml.rels', 'xl/drawings/_rels/drawing1.xml.rels', 'xl/drawings/drawing1.xml',
      'xl/media/image1.png', 'xl/styles.xml', 'xl/workbook.xml', 'xl/worksheets/_rels/sheet1.xml.rels', 'xl/worksheets/sheet1.xml',
    ]);
    expect([...files.values()].join('')).not.toMatch(/vbaProject|externalLink|connections|TargetMode="External"|dc:creator/);
  });

  it('mọi công thức nằm trong danh sách cho phép, và tính lại khớp đúng từng đồng với tổng CRM', () => {
    const fs = [...m.values()].filter((c) => c.t === 'f');
    expect(fs.length).toBe(4 + 4);   // 4 dòng có tiền + tổng trước VAT + 2 mức VAT + tổng sau VAT
    const ev = evaluate(m);
    for (const c of fs) { expect(c.f).toMatch(FORMULA_OK); expect(ev.get(c.ref)).toBe(BigInt(c.v!)); }
    expect(fs.map((c) => c.v)).toEqual(expect.arrayContaining([v.subtotalVnd, v.vat8Vnd, v.vat10Vnd, v.totalVnd]));
    expect(fs.some((c) => /SUMIF\(.*,8,/.test(c.f!))).toBe(true);
    expect(fs.some((c) => /SUMIF\(.*,10,/.test(c.f!))).toBe(true);
  });

  it('nội dung người dùng nhập bắt đầu bằng = + @ là ô CHỮ, không thành công thức', () => {
    const texts = [...m.values()].filter((c) => c.t === 'inlineStr').map((c) => c.text);
    expect(texts).toEqual(expect.arrayContaining(['=1+1', '@SUM(A1)', '+HYPERLINK("http://x")']));
    expect([...m.values()].filter((c) => c.t === 'f').map((c) => c.f).join(' ')).not.toMatch(/HYPERLINK|1\+1|SUM\(A1\)/);
  });

  it('số thứ tự kiểu bảng giá ở ô TT ("-", I., II., 1), dòng model để trống; cột riêng và cột VAT % có mặt', () => {
    const colA = [...m.values()].filter((c) => /^A\d+$/.test(c.ref) && c.t === 'inlineStr').map((c) => c.text);
    expect(colA).toEqual(expect.arrayContaining(['TT', '-', 'I.', 'II.', '1']));
    const texts = [...m.values()].filter((c) => c.t === 'inlineStr').map((c) => c.text);
    expect(texts).toEqual(expect.arrayContaining(['Công suất (kW)', 'Xuất xứ', 'VAT %', '14.0', 'Thái Lan']));
  });

  // Mục 37 (Owner 15/12/2026): hàng tiêu đề bảng dùng tên cột cố định của phiên bản.
  it('tên cột cố định đã đổi của phiên bản có ở hàng tiêu đề; tên mặc định của cột đó không còn', () => {
    const t = [...cells(unzip(buildQuoteXlsx({ ...fakeVrv(), fixedLabels: { tt: 'STT', description: 'Chi tiết', quantity: 'Số lượng' } }, 'BG-0099', PNG)).get('xl/worksheets/sheet1.xml')!).values()]
      .filter((c) => c.t === 'inlineStr').map((c) => c.text);
    expect(t).toEqual(expect.arrayContaining(['STT', 'Chi tiết', 'Số lượng', 'ĐVT', 'Đơn giá', 'Thành tiền']));
    expect(t).not.toContain('Nội dung công việc');
    expect(t).not.toContain('TT');
  });

  // Owner 14/12/2026: "bỏ cái dòng nháp đi" — tệp Excel không có dòng "BẢN NHÁP" ở cả bản nháp lẫn bản đã gửi (bản nháp vẫn có _NHAP ở tên tệp).
  it('không có dòng "BẢN NHÁP" ở đầu trang tính, kể cả bản nháp', () => {
    expect(sheet).not.toContain('BẢN NHÁP');
    expect(unzip(buildQuoteXlsx(fakeVrv('DRAFT'), 'BG-0099', PNG)).get('xl/worksheets/sheet1.xml')).not.toContain('BẢN NHÁP');
  });

  // Owner 14/12/2026: "công suất, xuất xứ, số lượng cho số nằm ở giữa ô".
  it('dòng hàng: ô Công suất, Xuất xứ, SL căn giữa', () => {
    const xfs = [...(/<cellXfs[^>]*>(.*?)<\/cellXfs>/s.exec(files.get('xl/styles.xml')!)![1]).matchAll(/<xf\b[^>]*?(?:\/>|>.*?<\/xf>)/gs)].map((m) => m[0]);
    const styleOf = (ref: string) => xfs[Number(new RegExp('<c r="' + ref + '" s="(\\d+)"').exec(sheet)![1])];
    const head = [...cells(sheet).values()].filter((c) => c.t === 'inlineStr');
    const colOf = (re: RegExp) => /^[A-Z]+/.exec(head.find((c) => re.test(c.text ?? ''))!.ref)![0];
    const row = /\d+$/.exec(head.find((c) => c.text === 'MODEL-A1')!.ref)![0];
    for (const col of [colOf(/^Công suất/), colOf(/^Xuất xứ/), colOf(/^SL$/)]) expect(styleOf(col + row)).toContain('horizontal="center"');
  });
  // Owner 14/12/2026: "Công suất, Xuất xứ, ĐVT, SL, Đơn giá, VAT %, Thành tiền — căng đều giữa 2 hàng kẻ trên và dưới".
  it('dòng hàng: mọi ô căn giữa theo chiều dọc (Owner 19/12: cả TT, Nội dung, Ghi chú)', () => {
    const xfs = [...(/<cellXfs[^>]*>(.*?)<\/cellXfs>/s.exec(files.get('xl/styles.xml')!)![1]).matchAll(/<xf\b[^>]*?(?:\/>|>.*?<\/xf>)/gs)].map((m) => m[0]);
    const styleOf = (ref: string) => xfs[Number(new RegExp('<c r="' + ref + '" s="(\\d+)"').exec(sheet)![1])];
    const head = [...cells(sheet).values()].filter((c) => c.t === 'inlineStr');
    const colOf = (re: RegExp) => /^[A-Z]+/.exec(head.find((c) => re.test(c.text ?? ''))!.ref)![0];
    const row = /\d+$/.exec(head.find((c) => c.text === 'MODEL-A1')!.ref)![0];
    for (const re of [/^Công suất/, /^Xuất xứ/, /^ĐVT$/, /^SL$/, /^Đơn giá$/, /^VAT %$/, /^Thành tiền$/]) expect([re.source, styleOf(colOf(re) + row)]).toEqual([re.source, expect.stringContaining('vertical="center"')]);
    for (const re of [/^TT$/, /^Nội dung/, /^Ghi chú$/]) expect([re.source, styleOf(colOf(re) + row)]).toEqual([re.source, expect.stringContaining('vertical="center"')]);
    expect(styleOf(colOf(/^Nội dung/) + row)).toContain('wrapText="1"');
    expect(styleOf(colOf(/^Nội dung/) + row)).not.toContain('horizontal=');
    expect(styleOf(colOf(/^Đơn giá$/) + row)).toContain('horizontal="right"');
  });
  it('ghi hai lần cùng dữ liệu ra cùng từng byte', () => {
    expect(buildQuoteXlsx(fakeVrv(), 'BG-0099', PNG).equals(buildQuoteXlsx(fakeVrv(), 'BG-0099', PNG))).toBe(true);
  });

  it('trường lạ trên dòng (ví dụ giá vốn lọt vào) không bao giờ được ghi ra', () => {
    const leak = fakeVrv(); (leak.lines[2] as ExportLine & { costPriceVnd: string }).costPriceVnd = '987654321';
    expect([...unzip(buildQuoteXlsx(leak, 'BG-0099', PNG)).values()].join('')).not.toContain('987654321');
  });

  it('báo giá một mức VAT: không có cột VAT %, VAT = ROUND(tổng*mức/100,0), tính lại khớp', () => {
    const one: ExportVersion = { ...fakeVrv(), vatMode: 'QUOTE', printTemplate: 'siscom-v1', columns: [], lines: [item(1, { description: 'Hàng thử', quantity: '3', unitPriceVnd: '1000', amountVnd: '3000' })],
      subtotalVnd: '3000', base10Vnd: '3000', base8Vnd: '0', vat10Vnd: '300', vat8Vnd: '0', totalVnd: '3300' };
    const mm = cells(unzip(buildQuoteXlsx(one, 'BG-0099', PNG)).get('xl/worksheets/sheet1.xml')!);
    expect([...mm.values()].some((c) => c.text === 'VAT %')).toBe(false);
    const ev = evaluate(mm); const fs = [...mm.values()].filter((c) => c.t === 'f');
    expect(fs.map((c) => c.f)).toEqual(expect.arrayContaining([expect.stringMatching(/^ROUND\([A-Z]+\d+\*10\/100,0\)$/)]));
    for (const c of fs) expect(ev.get(c.ref)).toBe(BigInt(c.v!));
    expect(fs.map((c) => c.v)).toContain('3300');
  });
});

// Owner 19/12/2026 (HDPE Q2=A, Q3=A): ô "Kèm hình ảnh minh hoạ" => cột Hình ảnh cuối; ảnh neo vào ô của dòng nhóm / dòng mã.
describe('Q10 — Excel có hình minh hoạ', () => {
  const withKeys = (show: boolean): ExportVersion => { const v = fakeVrv('SENT'); v.lines[1] = { ...v.lines[1], priceKey: 'n:DN' }; return { ...v, showImages: show }; };
  const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x1e, 0x00, 0x28, 0x03, 0, 0, 0, 0, 0, 0, 0, 0, 0]);   // SOF0 40 x 30
  const images = new Map([['n:DN', { bytes: PNG, type: 'png' as const }], ['m:B2', { bytes: JPG, type: 'jpeg' as const }]]);
  it('tick => cột "Hình ảnh" cuối, ảnh neo đúng ô dòng nhóm / dòng mã, có tệp ảnh + kiểu jpeg, hàng có ảnh cao hơn', () => {
    const f = unzip(buildQuoteXlsx(withKeys(true), 'BG-0099', PNG, images));
    const sheet = f.get('xl/worksheets/sheet1.xml')!; const m = cells(sheet);
    const head = [...m.values()].find((c) => c.text === 'Hình ảnh')!;
    const col = /^[A-Z]+/.exec(head.ref)![0];
    const lastCol = [...m.values()].filter((c) => c.ref.endsWith(head.ref.slice(col.length))).map((c) => /^[A-Z]+/.exec(c.ref)![0]).sort().pop();
    expect(col).toBe(lastCol);
    const rowOf = (t: string) => Number(/\d+$/.exec([...m.values()].find((c) => c.text === t)!.ref)![0]);
    const drawing = f.get('xl/drawings/drawing1.xml')!;
    const anchors = [...drawing.matchAll(/<xdr:from><xdr:col>(\d+)<\/xdr:col><xdr:colOff>\d+<\/xdr:colOff><xdr:row>(\d+)<\/xdr:row>/g)].map((x) => [Number(x[1]), Number(x[2]) + 1]);
    const ci = col.charCodeAt(0) - 65;
    expect(anchors).toEqual(expect.arrayContaining([[ci, rowOf('MODEL-A1')], [ci, rowOf('MODEL-B2')]]));   // hình nhóm xuống dòng mã đầu của nhóm (Owner 19/12 tối)
    expect(anchors.length).toBe(3);   // logo + 2 ảnh
    expect([...f.keys()]).toEqual(expect.arrayContaining(['xl/media/image2.png', 'xl/media/image3.jpeg']));
    expect(f.get('[Content_Types].xml')).toContain('Extension="jpeg" ContentType="image/jpeg"');
    expect(f.get('xl/drawings/_rels/drawing1.xml.rels')).toContain('../media/image3.jpeg');
    expect(sheet).toMatch(new RegExp('<row r="' + rowOf('MODEL-B2') + '" ht="\\d+'));
  });
  it('không tick => chỉ có logo, không có cột Hình ảnh', () => {
    const f = unzip(buildQuoteXlsx(withKeys(false), 'BG-0099', PNG, images));
    expect(f.get('xl/worksheets/sheet1.xml')).not.toContain('Hình ảnh');
    expect((f.get('xl/drawings/drawing1.xml')!.match(/<xdr:pic>/g) ?? []).length).toBe(1);
    expect([...f.keys()].filter((k) => k.startsWith('xl/media/'))).toEqual(['xl/media/image1.png']);
  });
});

// Owner 22/12/2026: nhãn "Ghi chú:" gạch chân; bỏ dòng trống trong ghi chú để các dòng cách đều.
describe('Q10 Excel — khối Ghi chú', () => {
  const f = unzip(buildQuoteXlsx({ ...fakeVrv(), terms: 'Dòng một\n\n   \nDòng hai   \nTrân trọng,\n' }, 'BG-0099', PNG));
  const sheet = f.get('xl/worksheets/sheet1.xml')!;
  const styles = f.get('xl/styles.xml')!;
  const hit = (text: string) => [...sheet.matchAll(/<c r="[A-Z]+(\d+)" s="(\d+)" t="inlineStr"><is><t xml:space="preserve">([^<]*)<\/t>/g)].find((x) => x[3] === text);
  const rowOf = (text: string) => Number(hit(text)?.[1]);
  const styleOfText = (text: string) => Number(hit(text)?.[2]);
  it('nhãn "Ghi chú:" dùng phông đậm có gạch chân', () => {
    const xfs = [...styles.match(/<cellXfs[^>]*>(.*)<\/cellXfs>/)![1].matchAll(/<xf [^>]*fontId="(\d+)"/g)].map((m) => Number(m[1]));
    const fonts = [...styles.match(/<fonts[^>]*>(.*)<\/fonts>/)![1].matchAll(/<font>(.*?)<\/font>/g)].map((m) => m[1]);
    const font = fonts[xfs[styleOfText('Ghi chú:')]];
    expect(font).toContain('<b/>');
    expect(font).toContain('<u/>');
    expect(styles).toContain('<fonts count="' + fonts.length + '">');
  });
  it('các dòng ghi chú nằm liền nhau ngay dưới nhãn, không có hàng trống xen giữa', () => {
    const r = rowOf('Ghi chú:');
    expect(rowOf('Dòng một')).toBe(r + 1);
    expect(rowOf('Dòng hai')).toBe(r + 2);
    expect(rowOf('Trân trọng,')).toBe(r + 3);
  });
  // Owner 22/12/2026: "cho khối này lùi vào 1" — lùi bằng thụt lề của ô (indent 1), không dùng dấu cách.
  it('các dòng ghi chú lùi vào 1 mức bằng thụt lề của ô', () => {
    const xf = [...styles.match(/<cellXfs[^>]*>(.*)<\/cellXfs>/)![1].matchAll(/<xf [^>]*?(?:\/>|>.*?<\/xf>)/g)].map((m) => m[0]);
    for (const t of ['Dòng một', 'Dòng hai', 'Trân trọng,']) { expect(xf[styleOfText(t)]).toContain('indent="1"'); expect(xf[styleOfText(t)]).toContain('wrapText="1"'); }
  });
});
