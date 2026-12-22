import { crc32, deflateRawSync } from 'node:zlib';
import { COMPANY, dmy, ExportVersion, exportLayout, extraOf, pngSize, ExportImages, ExportImage, imageSize, placeImages, termLines } from './quote-export.layout';

// Q10 — Tải Excel (docs/QUOTES_DESIGN.md mục 35). Bộ ghi .xlsx TỰ VIẾT, không thư viện (Owner 08/12/2026, phương án A): một trang tính, header có logo,
// công thức ở cột Thành tiền và các dòng tổng, MỖI ô công thức kèm sẵn giá trị CRM đã lưu. Mọi nội dung người dùng nhập là ô CHỮ (chống chèn công thức,
// kể cả chuỗi bắt đầu bằng = + - @); công thức chỉ từ danh sách cố định FORMULA_OK. Không macro, không liên kết ngoài, không tên người tạo.
// Ghi hai lần cùng dữ liệu ra CÙNG từng byte (thời gian trong ZIP cố định). Không có giá vốn: đầu vào là phiên bản dạng không giá vốn.

// ───── ZIP tối thiểu (deflate), thời gian cố định 1980-01-01
export function zipFiles(files: ReadonlyArray<[string, string | Buffer]>): Buffer {
  const parts: Buffer[] = []; const central: Buffer[] = []; let offset = 0;
  for (const [name, data] of files) {
    const nameBuf = Buffer.from(name, 'utf8'); const raw = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8');
    const comp = deflateRawSync(raw, { level: 9 }); const crc = crc32(raw);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(8, 8); h.writeUInt16LE(0, 10); h.writeUInt16LE(0x21, 12);
    h.writeUInt32LE(crc, 14); h.writeUInt32LE(comp.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(nameBuf.length, 26); h.writeUInt16LE(0, 28);
    parts.push(h, nameBuf, comp);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(8, 10); c.writeUInt16LE(0, 12); c.writeUInt16LE(0x21, 14);
    c.writeUInt32LE(crc, 16); c.writeUInt32LE(comp.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(nameBuf.length, 28); c.writeUInt32LE(offset, 42);
    central.push(c, nameBuf); offset += 30 + nameBuf.length + comp.length;
  }
  const cd = Buffer.concat(central); const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}

// ───── Ô tính
const esc = (s: unknown) => String(s ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const colName = (i: number) => { let s = ''; let n = i + 1; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
const ref = (c: number, r: number) => colName(c) + r;
// Kiểu ô: chỉ số trong cellXfs của STYLES.
const S = { plain: 0, bold: 1, title: 2, th: 3, td: 4, tdC: 5, tdNum: 6, tdMoney: 7, totL: 8, totLB: 9, moneyB: 10, sec: 11, note: 12, co: 13, wrap: 14, right: 15, boldC: 16, draft: 17, secC: 18, tdMid: 19, tdMoneyMid: 20, tdTextMid: 21, boldU: 22, noteLine: 23 } as const;
// Danh sách công thức cho phép (mọi tham chiếu là ô trong chính trang tính, không hàm nào khác).
export const FORMULA_OK = /^(ROUND\([A-Z]+\d+\*[A-Z]+\d+,0\)|SUM\([A-Z]+\d+:[A-Z]+\d+\)|ROUND\([A-Z]+\d+\*(8|10)\/100,0\)|ROUND\(SUMIF\([A-Z]+\d+:[A-Z]+\d+,(8|10),[A-Z]+\d+:[A-Z]+\d+\)\*(8|10)\/100,0\)|[A-Z]+\d+(\+[A-Z]+\d+)*)$/;

type Cell = { t: 's'; v: string; s: number } | { t: 'n'; v: string; s: number } | { t: 'f'; f: string; v: string; s: number } | { t: 'b'; s: number };
class Sheet {
  private readonly rows = new Map<number, Map<number, Cell>>();
  readonly merges: string[] = [];
  readonly heights = new Map<number, number>();
  private set(c: number, r: number, cell: Cell) { if (!this.rows.has(r)) this.rows.set(r, new Map()); this.rows.get(r)!.set(c, cell); }
  text(c: number, r: number, v: unknown, s: number = S.plain) { this.set(c, r, { t: 's', v: String(v ?? ''), s }); }   // LUÔN là chữ
  num(c: number, r: number, v: string | number, s: number) { if (!/^-?\d+(\.\d+)?$/.test(String(v))) throw new Error('XLSX_NOT_NUMBER'); this.set(c, r, { t: 'n', v: String(v), s }); }
  formula(c: number, r: number, f: string, cached: string | null, s: number) {
    if (!FORMULA_OK.test(f)) throw new Error('XLSX_FORMULA_NOT_ALLOWED');
    this.set(c, r, { t: 'f', f, v: cached !== null && /^-?\d+$/.test(cached) ? cached : '0', s });
  }
  blank(c: number, r: number, s: number) { this.set(c, r, { t: 'b', s }); }
  merge(c1: number, r1: number, c2: number, r2: number, s?: number) {
    if (c1 === c2 && r1 === r2) return;
    this.merges.push(ref(c1, r1) + ':' + ref(c2, r2));
    if (s !== undefined) for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) if (!this.rows.get(r)?.has(c)) this.blank(c, r, s);
  }
  xml(widths: number[], landscape: boolean): string {
    const rs = [...this.rows.keys()].sort((a, b) => a - b).map((r) => {
      const cells = [...this.rows.get(r)!.entries()].sort((a, b) => a[0] - b[0]).map(([c, x]) => {
        const a = ' r="' + ref(c, r) + '" s="' + x.s + '"';
        if (x.t === 's') return '<c' + a + ' t="inlineStr"><is><t xml:space="preserve">' + esc(x.v) + '</t></is></c>';
        if (x.t === 'n') return '<c' + a + '><v>' + x.v + '</v></c>';
        if (x.t === 'f') return '<c' + a + '><f>' + esc(x.f) + '</f><v>' + x.v + '</v></c>';
        return '<c' + a + '/>';
      }).join('');
      const h = this.heights.get(r);
      return '<row r="' + r + '"' + (h ? ' ht="' + h + '" customHeight="1"' : '') + '>' + cells + '</row>';
    }).join('');
    return X + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="' + REL + '">'
      + '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>'
      + '<sheetViews><sheetView workbookViewId="0" showGridLines="0"/></sheetViews><sheetFormatPr defaultRowHeight="15"/>'
      + '<cols>' + widths.map((w, i) => '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>').join('') + '</cols>'
      + '<sheetData>' + rs + '</sheetData>'
      + (this.merges.length ? '<mergeCells count="' + this.merges.length + '">' + this.merges.map((m) => '<mergeCell ref="' + m + '"/>').join('') + '</mergeCells>' : '')
      + '<pageMargins left="0.47" right="0.47" top="0.47" bottom="0.55" header="0.3" footer="0.3"/>'
      + '<pageSetup paperSize="9" orientation="' + (landscape ? 'landscape' : 'portrait') + '" fitToWidth="1" fitToHeight="0"/>'
      + '<headerFooter><oddFooter>&amp;CTrang &amp;P / &amp;N</oddFooter></headerFooter>'
      + '<drawing r:id="rId1"/></worksheet>';
  }
}

const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const xf = (numFmt: number, font: number, fill: number, border: number, align: string) =>
  '<xf numFmtId="' + numFmt + '" fontId="' + font + '" fillId="' + fill + '" borderId="' + border + '" xfId="0"' + (numFmt ? ' applyNumberFormat="1"' : '') + (font ? ' applyFont="1"' : '')
  + (fill ? ' applyFill="1"' : '') + (border ? ' applyBorder="1"' : '') + ' applyAlignment="1"><alignment ' + align + '/></xf>';
const CELL_XFS = [
  xf(0, 0, 0, 0, 'vertical="top"'), xf(0, 1, 0, 0, 'vertical="top"'), xf(0, 2, 0, 0, 'horizontal="center" vertical="center" wrapText="1"'),
  xf(0, 1, 2, 1, 'horizontal="center" vertical="center" wrapText="1"'), xf(0, 0, 0, 1, 'vertical="top" wrapText="1"'), xf(0, 0, 0, 1, 'horizontal="center" vertical="top" wrapText="1"'),
  xf(0, 0, 0, 1, 'horizontal="right" vertical="top"'), xf(3, 0, 0, 1, 'horizontal="right" vertical="top"'), xf(0, 0, 0, 1, 'horizontal="right" vertical="center"'),
  xf(0, 1, 0, 1, 'horizontal="right" vertical="center"'), xf(3, 1, 0, 1, 'horizontal="right" vertical="center"'), xf(0, 1, 0, 1, 'vertical="top" wrapText="1"'),
  xf(0, 3, 0, 0, 'vertical="top" wrapText="1"'), xf(0, 4, 0, 0, 'vertical="center"'), xf(0, 0, 0, 0, 'vertical="top" wrapText="1"'),
  xf(0, 0, 0, 0, 'horizontal="right" vertical="top"'), xf(0, 1, 0, 0, 'horizontal="center" vertical="top"'), xf(0, 5, 0, 0, 'horizontal="center" vertical="center"'),
  xf(0, 1, 0, 1, 'horizontal="center" vertical="top"'),
  // Owner 14/12/2026: ô số liệu của dòng hàng căng giữa hai đường kẻ (dọc giữa).
  xf(0, 0, 0, 1, 'horizontal="center" vertical="center" wrapText="1"'), xf(3, 0, 0, 1, 'horizontal="right" vertical="center"'),
  // Owner 19/12/2026: Nội dung / Ghi chú của dòng hàng cũng căn giữa dọc (chữ vẫn căn trái, xuống dòng).
  xf(0, 0, 0, 1, 'vertical="center" wrapText="1"'),
  // Owner 22/12/2026: nhãn "Ghi chú:" đậm, gạch chân (phông số 6).
  xf(0, 6, 0, 0, 'vertical="top"'),
  // Owner 22/12/2026: dòng ghi chú lùi vào 1 mức bằng thụt lề của ô (không dùng dấu cách).
  xf(0, 0, 0, 0, 'horizontal="left" vertical="top" wrapText="1" indent="1"'),
];
const STYLES = X + '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
  + '<fonts count="7"><font><sz val="10"/><name val="Arial"/></font><font><b/><sz val="10"/><name val="Arial"/></font><font><b/><sz val="14"/><name val="Arial"/></font>'
  + '<font><i/><sz val="9"/><color rgb="FF555555"/><name val="Arial"/></font><font><b/><sz val="12"/><name val="Arial"/></font><font><b/><sz val="12"/><color rgb="FFC00000"/><name val="Arial"/></font><font><b/><u/><sz val="10"/><name val="Arial"/></font></fonts>'
  + '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF0F0F0"/><bgColor indexed="64"/></patternFill></fill></fills>'
  + '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color auto="1"/></left><right style="thin"><color auto="1"/></right><top style="thin"><color auto="1"/></top><bottom style="thin"><color auto="1"/></bottom><diagonal/></border></borders>'
  + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
  + '<cellXfs count="' + CELL_XFS.length + '">' + CELL_XFS.join('') + '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

const isInt = (s: string | null) => s !== null && /^-?\d+$/.test(s);
const isNum = (s: string | null) => s !== null && /^-?\d+(\.\d+)?$/.test(s);

export function buildQuoteXlsx(v: ExportVersion, quoteCode: string, logo: Buffer, images?: ExportImages): Buffer {
  const L = exportLayout(v, quoteCode); const cols = L.columns;
  const lineVat = v.vatMode === 'LINE';
  // Cột: TT | Nội dung | cột riêng… | ĐVT | SL | Đơn giá | [VAT %] | Thành tiền | Ghi chú
  const cDvt = 2 + cols.length; const cSl = cDvt + 1; const cGia = cDvt + 2; const cVat = lineVat ? cDvt + 3 : -1;
  // Ô "Kèm hình ảnh minh hoạ" (Owner 19/12/2026): cột Hình ảnh CUỐI; ảnh neo vào ô của dòng (nhóm / mã), hàng có ảnh cao 42pt.
  const img = v.showImages === true;
  const cTien = cDvt + (lineVat ? 4 : 3); const cNote = cTien + 1; const cImg = cNote + 1; const last = img ? cImg : cNote;
  const widths = [6, 38, ...cols.map(() => 12), 7, 9, 14, ...(lineVat ? [7] : []), 16, 16, ...(img ? [13] : [])];
  const pics: Array<{ r: number; im: ExportImage }> = [];
  const placed = placeImages(v, images);
  const picCell = (r: number, l: (typeof L.rows)[number]['line']) => {
    if (!img) return;
    sh.blank(cImg, r, S.td);
    const im = placed.get(l.lineNo) ?? null;
    if (im) { pics.push({ r, im }); sh.heights.set(r, 42); }
  };
  const sh = new Sheet(); let r = 1;
  // Owner 14/12/2026: bỏ dòng "BẢN NHÁP" ở đầu tệp Excel (tên tệp cũng không còn _NHAP).
  const top = r;   // logo neo tại hàng này, cột A–B
  sh.text(2, r, COMPANY.name, S.co); sh.merge(2, r, last, r); r++;
  sh.text(2, r, 'Địa chỉ: ' + COMPANY.address, S.bold); sh.merge(2, r, last, r); r++;
  sh.text(2, r, 'Vp đại diện: ' + COMPANY.office, S.bold); sh.merge(2, r, last, r); r++;
  sh.text(2, r, 'Tel: ' + COMPANY.tel + '     Mobi: ' + COMPANY.mobile, S.bold); sh.merge(2, r, last, r); r++;
  sh.text(2, r, 'Email: ' + COMPANY.email + '     Website: ' + COMPANY.website, S.bold); sh.merge(2, r, last, r); r++;
  r++;
  const c = v.client; const q = v.quoter;
  const left: Array<[string, string | null]> = [['Khách hàng / Client', c.name], ['Dự án / Project', v.projectName], ['Điện thoại / Mobile', c.phone], ['Email', c.email], ['Công ty / Company', c.company], ['Địa chỉ / Address', c.address]];
  const right: Array<[string, string | null]> = [['Báo giá bởi / Quotation by', q.name], ['Chức vụ / Position', q.title], ['Điện thoại / Mobile', q.phone], ['Email', q.email], ['Ngày báo giá / Date', dmy(v.quoteDate)], ['Mã báo giá / Seri no.', L.codeLabel]];
  const half = Math.max(2, last - 4);
  for (let i = 0; i < 6; i++) {
    sh.text(0, r, left[i][0] + ': ' + (left[i][1] ?? ''), S.plain); sh.merge(0, r, half - 1, r);
    sh.text(half, r, right[i][0] + ':', S.bold); sh.merge(half, r, half + 2, r); sh.text(half + 3, r, right[i][1] ?? '', S.plain); sh.merge(half + 3, r, last, r);
    r++;
  }
  r++;
  sh.text(0, r, v.title, S.title); sh.merge(0, r, last, r); sh.heights.set(r, 24); r++;
  if (v.intro) { sh.text(0, r, v.intro, S.wrap); sh.merge(0, r, last, r); r++; }
  r++;
  const headRow = r;
  const H = L.labels;
  [H.tt, H.description, ...cols.map((x) => x.label + (x.unit ? ' (' + x.unit + ')' : '')), H.unit, H.quantity, H.unit_price, ...(lineVat ? [H.vat] : []), H.amount, H.note, ...(img ? ['Hình ảnh'] : [])]
    .forEach((t, i) => sh.text(i, r, t, S.th));
  sh.heights.set(r, 30); r++;
  const first = r;
  for (const { line: l, no } of L.rows) {
    if (l.kind !== 'ITEM') {
      sh.text(0, r, L.sectionNumbers ? no : '', S.secC); sh.text(1, r, l.description, S.sec); sh.merge(1, r, img ? cImg - 1 : last, r, S.sec); picCell(r, l); r++; continue;
    }
    sh.text(0, r, no, S.tdMid); sh.text(1, r, l.description, S.tdTextMid);
    // Owner 14/12/2026: Công suất / Xuất xứ / ĐVT / SL / Đơn giá / VAT % / Thành tiền căn giữa theo chiều dọc (chữ căn giữa, tiền căn phải).
    cols.forEach((x, i) => sh.text(2 + i, r, extraOf(l, x.key), S.tdMid));
    sh.text(cDvt, r, l.unit ?? '', S.tdMid);
    if (isNum(l.quantity)) sh.num(cSl, r, l.quantity!, S.tdMid); else sh.blank(cSl, r, S.tdMid);
    if (isInt(l.unitPriceVnd)) sh.num(cGia, r, l.unitPriceVnd!, S.tdMoneyMid); else sh.blank(cGia, r, S.tdMoneyMid);
    if (lineVat) { if (l.vatPercent === 8 || l.vatPercent === 10) sh.num(cVat, r, l.vatPercent, S.tdMid); else sh.blank(cVat, r, S.tdMid); }
    if (isNum(l.quantity) && isInt(l.unitPriceVnd)) sh.formula(cTien, r, 'ROUND(' + ref(cSl, r) + '*' + ref(cGia, r) + ',0)', l.amountVnd, S.tdMoneyMid);
    else sh.blank(cTien, r, S.tdMoneyMid);
    sh.text(cNote, r, l.note ?? '', S.tdTextMid);
    if (l.description.length > 40) sh.heights.set(r, 27);
    picCell(r, l);
    r++;
  }
  const lastItem = Math.max(first, r - 1);
  const amounts = ref(cTien, first) + ':' + ref(cTien, lastItem);
  const tot = (label: string, f: string, cached: string | null, strong = false) => {
    sh.text(0, r, label, strong ? S.totLB : S.totL); sh.merge(0, r, cTien - 1, r, strong ? S.totLB : S.totL);
    sh.formula(cTien, r, f, cached, strong ? S.moneyB : S.tdMoney); sh.merge(cTien, r, last, r, strong ? S.moneyB : S.tdMoney);
    r++; return r - 1;
  };
  const rSub = tot('Tổng giá trị trước VAT', 'SUM(' + amounts + ')', v.subtotalVnd);
  const vatRefs: number[] = [];
  for (const vr of L.vatRows) {
    const f = lineVat
      ? 'ROUND(SUMIF(' + ref(cVat, first) + ':' + ref(cVat, lastItem) + ',' + vr.percent + ',' + amounts + ')*' + vr.percent + '/100,0)'
      : 'ROUND(' + ref(cTien, rSub) + '*' + vr.percent + '/100,0)';
    vatRefs.push(tot('VAT ' + vr.percent + ' %', f, vr.value));
  }
  tot('Tổng giá trị sau VAT', [rSub, ...vatRefs].map((x) => ref(cTien, x)).join('+'), v.totalVnd, true);
  r++;
  sh.text(0, r, 'Ghi chú:', S.boldU); sh.text(cTien, r, 'Hiệu lực đến: ' + dmy(v.validUntil), S.right); sh.merge(cTien, r, last, r); r++;
  for (const line of termLines(v.terms)) { sh.text(0, r, line.text, S.noteLine); sh.merge(0, r, last, r); r++; }
  r++;
  if (v.paymentInfo) { sh.text(0, r, 'Thông tin tài khoản: ' + v.paymentInfo, S.wrap); sh.merge(0, r, last, r); r += 2; }
  sh.text(0, r, 'XÁC NHẬN ĐẶT HÀNG', S.boldC); sh.merge(0, r, 1, r); sh.text(cSl, r, 'XÁC NHẬN CÔNG TY', S.boldC); sh.merge(cSl, r, last, r); r += 6;
  sh.text(0, r, 'Tệp Excel này sửa được nên chỉ là bản để làm việc. Bản chính thức là bản trong CRM / tệp PDF.', S.note); sh.merge(0, r, last, r);

  // Logo: neo vào góc A<top>, cao ~58 px như bản in.
  const { w, h } = pngSize(logo); const cy = Math.round(58 * 9525 * 1.15); const cx = Math.round((cy * w) / h);
  const drawing = X + '<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="' + REL + '">'
    + '<xdr:oneCellAnchor><xdr:from><xdr:col>0</xdr:col><xdr:colOff>38100</xdr:colOff><xdr:row>' + (top - 1) + '</xdr:row><xdr:rowOff>57150</xdr:rowOff></xdr:from><xdr:ext cx="' + cx + '" cy="' + cy + '"/>'
    + '<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="2" name="Logo" descr="Logo công ty"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr>'
    + '<xdr:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill>'
    + '<xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="' + cx + '" cy="' + cy + '"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor>'
    + pics.map((p, i) => {
      // Khung 80 x 50 px trong ô, giữ tỉ lệ ảnh.
      const d = imageSize(p.im); const k = Math.min(80 / d.w, 50 / d.h); const w = Math.max(1, Math.round(d.w * k * 9525)); const hh = Math.max(1, Math.round(d.h * k * 9525));
      return '<xdr:oneCellAnchor><xdr:from><xdr:col>' + cImg + '</xdr:col><xdr:colOff>28575</xdr:colOff><xdr:row>' + (p.r - 1) + '</xdr:row><xdr:rowOff>28575</xdr:rowOff></xdr:from><xdr:ext cx="' + w + '" cy="' + hh + '"/>'
        + '<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="' + (i + 3) + '" name="Hinh ' + (i + 1) + '" descr="Hình minh hoạ"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr>'
        + '<xdr:blipFill><a:blip r:embed="rId' + (i + 2) + '"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill>'
        + '<xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="' + w + '" cy="' + hh + '"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor>';
    }).join('')
    + '</xdr:wsDr>';
  const media = pics.map((p, i): [string, Buffer] => ['xl/media/image' + (i + 2) + '.' + p.im.type, p.im.bytes]);
  const sheetName = L.codeLabel.replace(/[\\/?*[\]:']/g, '-').slice(0, 31) || 'BaoGia';
  return zipFiles([
    ['[Content_Types].xml', X + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>' + (pics.some((p) => p.im.type === 'jpeg') ? '<Default Extension="jpeg" ContentType="image/jpeg"/>' : '')
      + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
      + '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/></Types>'],
    ['_rels/.rels', X + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="' + REL + '/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
    ['xl/workbook.xml', X + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="' + REL + '"><sheets><sheet name="' + esc(sheetName) + '" sheetId="1" r:id="rId1"/></sheets>'
      + '<definedNames><definedName name="_xlnm.Print_Titles" localSheetId="0">\'' + esc(sheetName) + '\'!$' + headRow + ':$' + headRow + '</definedName></definedNames><calcPr fullCalcOnLoad="1"/></workbook>'],
    ['xl/_rels/workbook.xml.rels', X + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="' + REL + '/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="' + REL + '/styles" Target="styles.xml"/></Relationships>'],
    ['xl/styles.xml', STYLES],
    ['xl/worksheets/sheet1.xml', sh.xml(widths, L.landscape)],
    ['xl/worksheets/_rels/sheet1.xml.rels', X + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="' + REL + '/drawing" Target="../drawings/drawing1.xml"/></Relationships>'],
    ['xl/drawings/drawing1.xml', drawing],
    ['xl/drawings/_rels/drawing1.xml.rels', X + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="' + REL + '/image" Target="../media/image1.png"/>'
      + media.map(([name], i) => '<Relationship Id="rId' + (i + 2) + '" Type="' + REL + '/image" Target="../media/' + name.slice('xl/media/'.length) + '"/>').join('') + '</Relationships>'],
    ['xl/media/image1.png', logo],
    ...media,
  ]);
}
