import { join, resolve } from 'node:path';
import { ASSET_DIR, COMPANY, dmy, ExportImages, ExportVersion, exportLayout, extraOf, fmtQty, fmtVnd, placeImages, pngSize, termLines } from './quote-export.layout';

// Q9 — Tải PDF (docs/QUOTES_DESIGN.md mục 35). Dựng trên MÁY CHỦ bằng pdfmake@0.3.16 (Owner duyệt 08/12/2026, ghim cứng) + phông Arimo (OFL-1.1, nhúng vào tệp),
// theo bố cục in siscom-v1 / siscom-pl1 (Owner chốt mẫu 08/12/2026). Không đọc URL nào (setUrlAccessPolicy chặn hết): ảnh logo / con dấu là data URL.
// Ngày tạo cố định theo ngày báo giá => tải lại cùng phiên bản ra cùng tệp. Bản nháp: không con dấu (Owner 14/12/2026 bỏ chữ chìm "BẢN NHÁP" và hậu tố _NHAP ở tên tệp). Cột riêng căn giữa. Không có giá vốn.

interface PdfDoc { getBuffer(): Promise<Uint8Array> }
// pdfmake chỉ được đọc đúng hai tệp phông Arimo trên đĩa (so đường dẫn đã chuẩn hoá — không lọt bằng ../). Mọi tệp khác bị từ chối.
const FONT_FILES = new Set(['Arimo-Regular.ttf', 'Arimo-Bold.ttf'].map((f) => resolve(ASSET_DIR, 'fonts', 'arimo', f)));
export function localFileAllowed(path: string): boolean {
  return FONT_FILES.has(resolve(path));
}
interface PdfMake { addFonts(f: Record<string, Record<string, string>>): void; setUrlAccessPolicy(f: (url: string) => boolean): void; setLocalAccessPolicy(f: (path: string) => boolean): void; createPdf(def: object): PdfDoc }
let engine: PdfMake | null = null;
function pdfmake(): PdfMake {
  if (!engine) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const m = require('pdfmake') as PdfMake;
    const A = join(ASSET_DIR, 'fonts', 'arimo');
    // Chỉ nhúng thường + đậm (bố cục không dùng chữ nghiêng): nghiêng dùng lại tệp thường để không bao giờ phải đọc tệp lạ.
    m.addFonts({ Body: { normal: join(A, 'Arimo-Regular.ttf'), bold: join(A, 'Arimo-Bold.ttf'), italics: join(A, 'Arimo-Regular.ttf'), bolditalics: join(A, 'Arimo-Bold.ttf') } });
    m.setUrlAccessPolicy(() => false);
    m.setLocalAccessPolicy(localFileAllowed);
    engine = m;
  }
  return engine;
}

const px = (n: number) => n * 0.75;               // CSS px (bản in) -> pt
const mm = (n: number) => (n * 72) / 25.4;
const FS = px(11);
const GREEN = '#1a9c3e';
const PAD = px(6);
const PAD_X = px(4);   // lề trái / phải trong ô: pdfmake cộng lề NGOÀI độ rộng cột, lề lớn ăn mất cột Nội dung
const cellLayout = { hLineWidth: () => 0.75, vLineWidth: () => 0.75, hLineColor: () => '#000', vLineColor: () => '#000', paddingLeft: () => PAD_X, paddingRight: () => PAD_X, paddingTop: () => PAD * 0.7, paddingBottom: () => PAD * 0.7 };
const noTop = { ...cellLayout, hLineWidth: (i: number) => (i === 0 ? 0 : 0.75) };
const info = (rows: Array<[string, string | null]>) => ({
  width: '*', table: { widths: ['46%', '*'], body: rows.map(([k, val]) => [{ text: k + ':', bold: true }, { text: val ?? '' }]) },
  layout: { hLineWidth: () => 0, vLineWidth: () => 0, paddingLeft: () => 0, paddingRight: () => 4, paddingTop: () => 1, paddingBottom: () => 1 },
});
const dataUrl = (png: Buffer) => 'data:image/png;base64,' + png.toString('base64');

// Định nghĩa tài liệu (hàm THUẦN — bài kiểm đọc trực tiếp). seal: data URL PNG của con dấu, null = chưa cấu hình.
export function quotePdfDefinition(v: ExportVersion, quoteCode: string, logo: Buffer, seal: string | null, images?: ExportImages) {
  const L = exportLayout(v, quoteCode); const c = v.client; const q = v.quoter; const cols = L.columns;
  // Ô "Kèm hình ảnh minh hoạ" (Owner 19/12/2026): cột Hình ảnh CUỐI bảng — dòng tiêu đề nhóm vẫn gộp liền một khối bên trái.
  const img = v.showImages === true;
  const nCols = 7 + cols.length + (L.vatColumn ? 1 : 0) + (img ? 1 : 0);
  const IMG_W = px(64); const IMG_H = px(52);
  const placed = placeImages(v, images);
  const imgCell = (l: (typeof L.rows)[number]['line']) => { const im = placed.get(l.lineNo) ?? null; return im ? { image: 'data:image/' + im.type + ';base64,' + im.bytes.toString('base64'), fit: [IMG_W, IMG_H], alignment: 'center', verticalAlignment: 'middle' } : { text: '' }; };
  // Owner 14/12/2026: tên / model thiết bị trên MỘT hàng như bản Excel. Cột số vừa đủ (đơn giá tới hàng tỷ, thành tiền tới chục tỷ không xuống hàng);
  // phần còn lại của khổ giấy dồn cho cột Nội dung ('*': pdfmake tự trừ lề trang, lề trong ô, đường kẻ).
  const fixedAfter = [22, 24, 54, ...(L.vatColumn ? [20] : []), 60, 36, ...(img ? [IMG_W] : [])];
  const fixed = [16, ...cols.map(() => 36), ...fixedAfter];
  const widths: Array<number | string> = [fixed[0], '*', ...fixed.slice(1)];
  // Owner 14/12/2026: tiêu đề bảng và 7 cột số liệu của dòng hàng căn giữa theo chiều dọc (như Excel); Nội dung bám trên.
  const th = (t: string) => ({ text: t, bold: true, alignment: 'center', fillColor: '#f0f0f0', verticalAlignment: 'middle' });
  const mid = { verticalAlignment: 'middle' } as const;
  const H = L.labels;
  const head = [th(H.tt), th(H.description), ...cols.map((x) => th(x.label + (x.unit ? ' (' + x.unit + ')' : ''))), th(H.unit), th(H.quantity), th(H.unit_price), ...(L.vatColumn ? [th(H.vat)] : []), th(H.amount), th(H.note), ...(img ? [th('Hình ảnh')] : [])];
  const body: object[][] = [head];
  for (const { line: l, no } of L.rows) {
    if (l.kind !== 'ITEM') {
      const sp = nCols - 1 - (img ? 1 : 0);
      body.push([{ text: L.sectionNumbers ? no : '', bold: true, alignment: 'center', noWrap: true }, { text: l.description, bold: true, colSpan: sp, ...mid }, ...Array.from({ length: sp - 1 }, () => ({})), ...(img ? [imgCell(l)] : [])]);
      continue;
    }
    body.push([
      // Owner 19/12/2026: mọi ô của dòng hàng căn giữa theo chiều dọc (cả TT, Nội dung, Ghi chú).
      { text: no, alignment: 'center', noWrap: true, ...mid }, { text: l.description, ...mid },
      ...cols.map((x) => ({ text: extraOf(l, x.key), alignment: 'center', ...mid })),
      { text: l.unit ?? '', alignment: 'center', ...mid }, { text: fmtQty(l.quantity), alignment: 'center', noWrap: true, ...mid }, { text: fmtVnd(l.unitPriceVnd), alignment: 'right', noWrap: true, ...mid },
      ...(L.vatColumn ? [{ text: l.vatPercent === null ? '' : String(l.vatPercent), alignment: 'center', ...mid }] : []),
      { text: fmtVnd(l.amountVnd), alignment: 'right', noWrap: true, ...mid }, { text: l.note ?? '', ...mid },
      ...(img ? [imgCell(l)] : []),
    ]);
  }
  const vSpan = img ? 3 : 2;   // ô số tiền gộp Thành tiền + Ghi chú (+ Hình ảnh)
  const totalRow = (label: string, value: string | null, strong = false) => [
    { text: label, alignment: 'right', bold: strong, colSpan: nCols - vSpan }, ...Array.from({ length: nCols - vSpan - 1 }, () => ({})),
    { text: fmtVnd(value), alignment: 'right', bold: strong, colSpan: vSpan, noWrap: true }, ...Array.from({ length: vSpan - 1 }, () => ({})),
  ];
  const totals = [totalRow('Tổng giá trị trước VAT', v.subtotalVnd), ...L.vatRows.map((r) => totalRow('VAT ' + r.percent + ' %', r.value)), totalRow('Tổng giá trị sau VAT', v.totalVnd, true)];

  let sealNode: object | null = null;
  if (seal && !L.draft) {
    const s = pngSize(Buffer.from(seal.slice(seal.indexOf(',') + 1), 'base64')); const h = mm(60);
    sealNode = { image: seal, width: (h * s.w) / s.h, height: h, relativePosition: { x: 0, y: -mm(11) - FS * 1.2 }, alignment: 'center' };
  }
  // Ghi chú (Owner 22/12/2026): mọi dòng lùi vào cùng một lề và cách đều nhau; dòng thường xuống hàng thẳng lề đó, dòng có số thứ tự /
  // gạch đầu dòng thì phần xuống hàng thụt thêm vào sau dấu.
  const terms = termLines(v.terms).map((l) => (l.marker
    ? { text: l.text, margin: [px(28), px(2), 0, 0], leadingIndent: -px(14) }
    : { text: l.text, margin: [px(14), px(2), 0, 0] }));

  return {
    pageSize: 'A4', pageOrientation: L.landscape ? 'landscape' : 'portrait', pageMargins: [mm(12), mm(12), mm(12), mm(14)],
    info: { title: L.codeLabel, creator: 'SISCOM CRM', producer: 'SISCOM CRM', creationDate: new Date((v.quoteDate ?? '2026-01-01') + 'T00:00:00Z') },
    defaultStyle: { font: 'Body', fontSize: FS, lineHeight: 1.25 },
    footer: (p: number, n: number) => ({ text: 'Trang ' + p + ' / ' + n, alignment: 'center', fontSize: px(10), margin: [0, 10, 0, 0] }),
    content: [
      // Owner 14/12/2026: tách khối tên công ty xa phần thông tin khách hơn (12px -> 28px).
      { columnGap: px(18), margin: [0, 0, 0, px(28)], columns: [
        { image: dataUrl(logo), fit: [200, px(58)], width: 'auto', margin: [0, px(14), 0, 0] },
        { width: '*', stack: [
          { text: COMPANY.name, bold: true, fontSize: px(13) },
          { text: 'Địa chỉ: ' + COMPANY.address, bold: true },
          { text: 'Vp đại diện: ' + COMPANY.office, bold: true },
          { columns: [{ width: '46%', text: 'Tel: ' + COMPANY.tel, bold: true }, { width: '*', text: 'Mobi: ' + COMPANY.mobile, bold: true }] },
          { columns: [
            { width: '46%', text: [{ text: 'Email: ', bold: true }, { text: COMPANY.email, bold: true, color: GREEN }] },
            { width: '*', text: [{ text: 'Website: ', bold: true }, { text: COMPANY.website, bold: true, color: GREEN }] },
          ] },
        ] },
      ] },
      { columnGap: px(24), margin: [0, 0, 0, px(12)], columns: [
        info([['Khách hàng / Client', c.name], ['Dự án / Project', v.projectName], ['Điện thoại / Mobile', c.phone], ['Email', c.email], ['Công ty / Company', c.company], ['Địa chỉ / Address', c.address]]),
        info([['Báo giá bởi / Quotation by', q.name], ['Chức vụ / Position', q.title], ['Điện thoại / Mobile', q.phone], ['Email', q.email], ['Ngày báo giá / Date', dmy(v.quoteDate)], ['Mã báo giá / Seri no.', L.codeLabel]]),
      ] },
      { text: v.title, bold: true, fontSize: px(15), alignment: 'center', margin: [0, px(6), 0, px(8)] },
      ...(v.intro ? [{ text: v.intro, margin: [0, 0, 0, px(8)] }] : []),
      { table: { headerRows: 1, dontBreakRows: true, keepWithHeaderRows: 1, widths, body }, layout: cellLayout },
      { unbreakable: true, table: { widths, body: totals }, layout: noTop },
      // Owner 22/12/2026: dòng ghi chú trải hết bề ngang bảng (chỉ xuống hàng khi dài quá bảng) — "Hiệu lực đến" chỉ chung hàng với nhãn.
      { unbreakable: true, margin: [0, px(14), 0, 0], stack: [
        { columnGap: px(24), columns: [
          { width: '*', text: 'Ghi chú:', bold: true, decoration: 'underline' },
          { width: 'auto', text: [{ text: 'Hiệu lực đến: ', bold: true }, dmy(v.validUntil)], noWrap: true },
        ] },
        ...terms,
      ] },
      ...(v.paymentInfo ? [{ unbreakable: true, margin: [0, px(12), 0, 0], text: [{ text: 'Thông tin tài khoản: ', bold: true }, v.paymentInfo] }] : []),
      { unbreakable: true, margin: [0, px(26), 0, 0], columns: [
        { width: '*', stack: [{ text: 'XÁC NHẬN ĐẶT HÀNG', bold: true, alignment: 'center' }, { text: ' ', margin: [0, 0, 0, sealNode ? mm(50) : px(70)] }] },
        { width: '*', stack: [{ text: 'XÁC NHẬN CÔNG TY', bold: true, alignment: 'center' }, ...(sealNode ? [sealNode] : [])] },
      ] },
    ],
  };
}

export async function buildQuotePdf(v: ExportVersion, quoteCode: string, logo: Buffer, seal: string | null, images?: ExportImages): Promise<Buffer> {
  return Buffer.from(await pdfmake().createPdf(quotePdfDefinition(v, quoteCode, logo, seal, images)).getBuffer());
}
