import { deflateRepeated, makeZip } from './zip-writer';
import type { ZipEntry } from './zip-writer';

// Dựng tệp mẫu GIẢ cho bài kiểm của bộ đọc tệp (F-2): Excel, Word, PDF tối thiểu viết từ XML / lệnh PDF.
// Không có dữ liệu thật của khách. KHÔNG phải mã sản phẩm.

export const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// ---------- Excel ----------

export const str = (ref: string, text: string): string => `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${esc(text)}</t></is></c>`;
export const num = (ref: string, value: number | string, style?: number): string =>
  `<c r="${ref}"${style === undefined ? '' : ` s="${style}"`}><v>${value}</v></c>`;
export const row = (n: number, cells: string[], attrs = ''): string => `<row r="${n}"${attrs ? ` ${attrs}` : ''}>${cells.join('')}</row>`;

export interface SheetSpec {
  name: string;
  state?: 'hidden' | 'veryHidden';
  rows: string[];
  merges?: string[];
  cols?: string;
  autoFilter?: string;
  // Thay toàn bộ XML của trang tính (cho các ca sai có chủ ý).
  rawXml?: string;
}

export interface XlsxSpec {
  sheets: SheetSpec[];
  sharedStringsXml?: string;
  // Mã định dạng tự khai, bắt đầu từ numFmtId 164.
  numFmts?: string[];
  // numFmtId của từng kiểu ô (chỉ số = thuộc tính s của ô). Mặc định [0].
  xfs?: number[];
  date1904?: boolean;
  extra?: ZipEntry[];
  // Thứ tự tệp con ngược với thứ tự trong sổ làm việc.
  reverseParts?: boolean;
}

const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

export function sheetXml(s: SheetSpec): string {
  if (s.rawXml !== undefined) return s.rawXml;
  return (
    `${XML}<worksheet ${NS}>${s.cols ? `<cols>${s.cols}</cols>` : ''}<sheetData>${s.rows.join('')}</sheetData>` +
    `${s.autoFilter ? `<autoFilter ref="${s.autoFilter}"/>` : ''}` +
    `${s.merges?.length ? `<mergeCells>${s.merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : ''}</worksheet>`
  );
}

export function makeXlsx(spec: XlsxSpec): Buffer {
  const n = spec.sheets.length;
  const part = (i: number): number => (spec.reverseParts ? n - i : i + 1);
  const workbook =
    `${XML}<workbook ${NS} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `${spec.date1904 ? '<workbookPr date1904="1"/>' : ''}<sheets>` +
    spec.sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}"${s.state ? ` state="${s.state}"` : ''} r:id="rId${i + 1}"/>`).join('') +
    '</sheets></workbook>';
  const rels =
    `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    spec.sheets
      .map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${part(i)}.xml"/>`)
      .join('') +
    '</Relationships>';
  const fmts = spec.numFmts ?? [];
  const styles =
    `${XML}<styleSheet ${NS}>` +
    `<numFmts count="${fmts.length}">${fmts.map((f, i) => `<numFmt numFmtId="${164 + i}" formatCode="${esc(f)}"/>`).join('')}</numFmts>` +
    '<cellStyleXfs count="1"><xf numFmtId="9"/></cellStyleXfs>' +
    `<cellXfs>${(spec.xfs ?? [0]).map((id) => `<xf numFmtId="${id}"/>`).join('')}</cellXfs></styleSheet>`;
  const entries: ZipEntry[] = [
    { name: '[Content_Types].xml', data: `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>` },
    { name: 'xl/workbook.xml', data: workbook },
    { name: 'xl/_rels/workbook.xml.rels', data: rels },
    { name: 'xl/styles.xml', data: styles },
    ...(spec.sharedStringsXml ? [{ name: 'xl/sharedStrings.xml', data: spec.sharedStringsXml }] : []),
    ...spec.sheets.map((s, i) => ({ name: `xl/worksheets/sheet${part(i)}.xml`, data: sheetXml(s) })),
    ...(spec.extra ?? []),
  ];
  return makeZip(entries);
}

// ---------- Word ----------

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"';

export const run = (text: string): string => `<w:r><w:t xml:space="preserve">${esc(text)}</w:t></w:r>`;
export const para = (text: string, pPr = ''): string => `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ''}${run(text)}</w:p>`;
export const tc = (text: string, tcPr = ''): string => `<w:tc>${tcPr ? `<w:tcPr>${tcPr}</w:tcPr>` : ''}${para(text)}</w:tc>`;
export const tr = (cells: string[]): string => `<w:tr>${cells.join('')}</w:tr>`;
export const tbl = (rows: string[]): string => `<w:tbl>${rows.join('')}</w:tbl>`;

export function makeDocx(body: string, extra: ZipEntry[] = [], rawDocumentXml?: string): Buffer {
  return makeZip([
    { name: '[Content_Types].xml', data: `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>` },
    { name: 'word/document.xml', data: rawDocumentXml ?? `${XML}<w:document ${W}><w:body>${body}</w:body></w:document>` },
    ...extra,
  ]);
}

export const wordPart = (root: string, inner: string): string => `${XML}<w:${root} ${W}>${inner}</w:${root}>`;

// ---------- PDF ----------

export interface PdfText {
  x: number;
  y: number;
  text: string;
}

function pdfString(s: string): string {
  return `(${s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')})`;
}

// PDF tối thiểu: mỗi trang một luồng nội dung; chữ dùng phông Helvetica chuẩn (chỉ ký tự ASCII).
export function makePdf(pages: Array<PdfText[] | { stream: Buffer; filter?: string }>, opts: { encrypt?: boolean } = {}): Buffer {
  const objects: Buffer[] = [];
  const add = (body: Buffer | string): number => {
    objects.push(Buffer.isBuffer(body) ? body : Buffer.from(body, 'latin1'));
    return objects.length;
  };
  const catalog = add('');
  const pagesObj = add('');
  const font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const kids: number[] = [];
  for (const p of pages) {
    let stream: Buffer;
    let filter = '';
    if (Array.isArray(p)) {
      stream = Buffer.from(p.map((t) => `BT /F1 11 Tf ${t.x} ${t.y} Td ${pdfString(t.text)} Tj ET`).join('\n'), 'latin1');
    } else {
      stream = p.stream;
      filter = p.filter ? ` /Filter /${p.filter}` : '';
    }
    const content = add(Buffer.concat([Buffer.from(`<< /Length ${stream.length}${filter} >>\nstream\n`, 'latin1'), stream, Buffer.from('\nendstream', 'latin1')]));
    kids.push(add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${content} 0 R >>`));
  }
  objects[catalog - 1] = Buffer.from(`<< /Type /Catalog /Pages ${pagesObj} 0 R >>`, 'latin1');
  objects[pagesObj - 1] = Buffer.from(`<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`, 'latin1');
  let encryptObj = 0;
  if (opts.encrypt) {
    // Từ điển mã hoá chuẩn với khoá giả: đủ để trình đọc đòi mật khẩu.
    encryptObj = add(`<< /Filter /Standard /V 1 /R 2 /O <${'ab'.repeat(32)}> /U <${'cd'.repeat(32)}> /P -44 >>`);
  }
  const parts: Buffer[] = [Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', 'latin1')];
  const offsets: number[] = [];
  let pos = parts[0].length;
  objects.forEach((body, i) => {
    offsets.push(pos);
    const chunk = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`, 'latin1'), body, Buffer.from('\nendobj\n', 'latin1')]);
    parts.push(chunk);
    pos += chunk.length;
  });
  const xref =
    `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` +
    offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('') +
    `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R${encryptObj ? ` /Encrypt ${encryptObj} 0 R /ID [<${'01'.repeat(16)}> <${'01'.repeat(16)}>]` : ''} >>\nstartxref\n${pos}\n%%EOF\n`;
  parts.push(Buffer.from(xref, 'latin1'));
  return Buffer.concat(parts);
}

// PDF một trang có luồng nén nở thành rất nhiều khoảng trắng (mục C.2, phép đo "PDF 1 GB khoảng trắng").
export async function makePdfWhitespaceBomb(megabytes: number): Promise<Buffer> {
  const z = await deflateRepeated(Buffer.alloc(1024 * 1024, 0x20), megabytes, false);
  return makePdf([{ stream: z.raw, filter: 'FlateDecode' }]);
}

// PDF một trang có rất nhiều lệnh vẽ chữ (phép đo "PDF 200 MB lệnh vẽ chữ").
export async function makePdfTextOpsBomb(megabytes: number): Promise<Buffer> {
  const op = Buffer.from('BT /F1 9 Tf 10 10 Td (AAAAAAAA) Tj ET\n', 'latin1');
  const chunk = Buffer.concat(Array.from({ length: Math.ceil((1024 * 1024) / op.length) }, () => op));
  const z = await deflateRepeated(chunk, megabytes, false);
  return makePdf([{ stream: z.raw, filter: 'FlateDecode' }]);
}

// Tệp .xlsx có một tệp con nở thành rất lớn. honest=false: mục lục khai kích thước nhỏ (khai gian).
export async function makeZipBombXlsx(megabytes: number, honest: boolean): Promise<Buffer> {
  const z = await deflateRepeated(Buffer.alloc(1024 * 1024, 0x41), megabytes);
  return makeZip([
    { name: 'xl/workbook.xml', data: `${XML}<workbook ${NS} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="A" sheetId="1" r:id="rId1"/></sheets></workbook>` },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data: `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
    },
    { name: 'xl/worksheets/sheet1.xml', precompressed: z, ...(honest ? {} : { declaredSize: 1000 }) },
  ]);
}
