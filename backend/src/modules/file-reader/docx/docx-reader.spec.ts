import { makeDocx, para, run, tbl, tc, tr, wordPart } from '../../../../test/helpers/file-reader/fixtures';
import { readFileBuffer } from '../read-file';
import { openSafeZip } from '../safe-zip';
import type { Block, TableBlock, TextBlock } from '../types';
import { readDocx } from './docx-reader';

// Bài kiểm của bộ đọc Word theo bảng đối chiếu C.4.2 của docs/CUSTOMER_FILE_READER_DESIGN.md.
// Mọi tệp mẫu là dữ liệu giả, dựng ngay trong bài kiểm.

const read = async (buf: Buffer) => readFileBuffer(buf);
const brief = (b: Block): string => (b.type === 'table' ? `table:${b.rows.length}` : `${b.type}:${b.text}`);
const cellText = (t: TableBlock): string[][] =>
  t.rows.map((r) => Array.from({ length: t.columnCount }, (_, c) => r.cells.find((x) => x.col === c)?.text ?? ''));

describe('bộ đọc Word', () => {
  it('đoạn văn, tiêu đề, bảng được trả theo đúng thứ tự trong tài liệu, kèm vị trí gốc', async () => {
    const body =
      para('Yêu cầu báo giá', '<w:pStyle w:val="Heading1"/>') +
      para('Kính gửi công ty.') +
      tbl([tr([tc('STT'), tc('Tên hàng'), tc('Số lượng')]), tr([tc('1'), tc('Quạt ly tâm'), tc('2')])]) +
      para('Phần phụ', '<w:outlineLvl w:val="1"/>') +
      para('Trân trọng.');
    const x = await read(makeDocx(body));
    expect(x.kind).toBe('docx');
    expect(x.blocks.map(brief)).toEqual(['heading:Yêu cầu báo giá', 'paragraph:Kính gửi công ty.', 'table:2', 'heading:Phần phụ', 'paragraph:Trân trọng.']);
    expect(x.blocks.map((b) => b.id)).toEqual(['b1', 'b2', 'b3', 'b4', 'b5']);
    expect(x.blocks.map((b) => b.source)).toEqual([1, 2, 3, 4, 5].map((index) => ({ part: 'body', index })));
  });

  it('chữ tách thành nhiều đoạn chạy được ghép lại; tab và xuống dòng được giữ', async () => {
    const body = `<w:p>${run('Ống gió ')}${run('vải')}<w:r><w:tab/><w:t>D400</w:t><w:br/><w:t>dài 30 m</w:t></w:r></w:p>`;
    const x = await read(makeDocx(body));
    expect((x.blocks[0] as TextBlock).text).toBe('Ống gió vải\tD400\ndài 30 m');
  });

  it('ô gộp ngang và gộp dọc được trải ra, có ghi ô gốc', async () => {
    const body = tbl([
      tr([tc('Nhóm', '<w:gridSpan w:val="2"/>'), tc('Ghi chú')]),
      tr([tc('Quạt', '<w:vMerge w:val="restart"/>'), tc('5.5kW'), tc('a')]),
      tr([tc('', '<w:vMerge/>'), tc('7.5kW'), tc('b')]),
      tr([tc('Ống'), tc('D400'), tc('c')]),
    ]);
    const t = (await read(makeDocx(body))).blocks[0] as TableBlock;
    expect(t.columnCount).toBe(3);
    expect(cellText(t)).toEqual([
      ['Nhóm', 'Nhóm', 'Ghi chú'],
      ['Quạt', '5.5kW', 'a'],
      ['Quạt', '7.5kW', 'b'],
      ['Ống', 'D400', 'c'],
    ]);
    expect(t.rows[0].cells[1]).toMatchObject({ col: 1, mergedFrom: 'r1c1' });
    expect(t.rows[2].cells[0]).toMatchObject({ col: 0, mergedFrom: 'r2c1' });
    expect(t.rows[3].cells[0].mergedFrom).toBeUndefined();
  });

  it('bảng lồng trong ô được gộp chữ vào ô chứa nó, có cảnh báo, không mất chữ', async () => {
    const inner = tbl([tr([tc('con 1'), tc('con 2')])]);
    const body = tbl([tr([tc('Tên hàng'), tc('Ghi chú')]), tr([tc('Quạt'), `<w:tc>${para('xem bảng')}${inner}</w:tc>`])]);
    const x = await read(makeDocx(body));
    expect(x.blocks).toHaveLength(1);
    expect(cellText(x.blocks[0] as TableBlock)[1]).toEqual(['Quạt', 'xem bảng\ncon 1 | con 2']);
    expect(x.warnings.map((w) => w.code)).toContain('NESTED_TABLE_FLATTENED');
  });

  it('hộp văn bản được đọc một lần (bỏ bản dự phòng), đánh dấu là hộp văn bản', async () => {
    const box = `<w:txbxContent>${para('Chữ trong hộp')}</w:txbxContent>`;
    const body =
      para('Trước') +
      `<w:p><w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing>${box}</w:drawing></mc:Choice>` +
      `<mc:Fallback><w:pict>${box}</w:pict></mc:Fallback></mc:AlternateContent></w:r></w:p>` +
      para('Sau');
    const x = await read(makeDocx(body));
    expect(x.blocks.map(brief)).toEqual(['paragraph:Trước', 'paragraph:Chữ trong hộp', 'paragraph:Sau']);
    expect(x.blocks[1].source.part).toBe('textbox');
  });

  it('đầu trang, chân trang, chú thích cuối trang và cuối tài liệu được đọc, ghi rõ thuộc phần nào', async () => {
    const x = await read(
      makeDocx(para('Thân bài'), [
        { name: 'word/footer1.xml', data: wordPart('ftr', para('Chân trang')) },
        { name: 'word/header2.xml', data: wordPart('hdr', para('Đầu trang 2')) },
        { name: 'word/header1.xml', data: wordPart('hdr', para('Đầu trang 1')) },
        { name: 'word/footnotes.xml', data: wordPart('footnotes', `<w:footnote w:id="0"><w:p/></w:footnote><w:footnote w:id="1">${para('Chú thích 1')}</w:footnote>`) },
        { name: 'word/endnotes.xml', data: wordPart('endnotes', `<w:endnote w:id="1">${para('Chú thích cuối')}</w:endnote>`) },
      ]),
    );
    expect(x.blocks.map((b) => [b.source.part, (b as TextBlock).text])).toEqual([
      ['body', 'Thân bài'],
      ['header', 'Đầu trang 1'],
      ['header', 'Đầu trang 2'],
      ['footer', 'Chân trang'],
      ['footnote', 'Chú thích 1'],
      ['endnote', 'Chú thích cuối'],
    ]);
  });

  it('mục của danh sách đánh số được đánh dấu', async () => {
    const x = await read(makeDocx(para('Quạt ly tâm 5.5kW', '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>') + para('Không thuộc danh sách')));
    expect(x.blocks.map((b) => (b as TextBlock).list ?? false)).toEqual([true, false]);
  });

  it('chữ đã bị xoá khi bật theo dõi thay đổi không được đọc; chữ thêm vào thì có', async () => {
    const body =
      `<w:p>${run('Số lượng: ')}<w:del w:id="1"><w:r><w:delText>20</w:delText></w:r></w:del><w:ins w:id="2">${run('35')}</w:ins>${run(' bộ')}</w:p>` +
      `<w:p><w:moveFrom w:id="3">${run('đoạn đã chuyển đi')}</w:moveFrom></w:p><w:p><w:moveTo w:id="4">${run('đoạn chuyển tới')}</w:moveTo></w:p>`;
    const x = await read(makeDocx(body));
    expect(x.blocks.map(brief)).toEqual(['paragraph:Số lượng: 35 bộ', 'paragraph:đoạn chuyển tới']);
    expect(JSON.stringify(x)).not.toContain('20');
    expect(x.warnings.map((w) => w.code)).toContain('TRACKED_DELETIONS_SKIPPED');
  });

  it('DOCTYPE và thực thể ngoài (XXE) bị từ chối', async () => {
    const xxe =
      '<?xml version="1.0"?><!DOCTYPE w:document [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>' +
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>&xxe;</w:t></w:r></w:p></w:body></w:document>';
    await expect(read(makeDocx('', [], xxe))).rejects.toMatchObject({ code: 'XML_NOT_ALLOWED' });
    await expect(
      read(makeDocx(para('ok'), [{ name: 'word/header1.xml', data: '<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "b">]><w:hdr xmlns:w="urn:x"/>' }])),
    ).rejects.toMatchObject({ code: 'XML_NOT_ALLOWED' });
  });

  it('tệp không có thân tài liệu hoặc XML hỏng là tệp hỏng', async () => {
    await expect(read(makeDocx('', [], '<?xml version="1.0"?><root/>'))).rejects.toMatchObject({ code: 'FILE_CORRUPT' });
    await expect(read(makeDocx('', [], '<w:document xmlns:w="urn:x"><w:body><w:p>'))).rejects.toMatchObject({ code: 'FILE_CORRUPT' });
  });

  it('danh sách tệp con được mở là cố định; macro chỉ gắn cảnh báo', async () => {
    const buf = makeDocx(para('Thân bài'), [
      { name: 'word/header1.xml', data: wordPart('hdr', para('Đầu trang')) },
      { name: 'word/vbaProject.bin', data: Buffer.from('MACRO') },
      { name: 'word/_rels/document.xml.rels', data: '<Relationships><Relationship Id="r1" Target="http://example.invalid/MARKER" TargetMode="External"/></Relationships>' },
      { name: 'word/comments.xml', data: wordPart('comments', para('MARKER nhận xét nội bộ')) },
      { name: 'word/embeddings/oleObject1.bin', data: Buffer.from('MARKER') },
      { name: 'word/media/image1.png', data: Buffer.from('PNG') },
      { name: 'docProps/core.xml', data: '<coreProperties><creator>MARKER</creator></coreProperties>' },
      { name: 'customXml/item1.xml', data: '<a>MARKER</a>' },
    ]);
    const zip = await openSafeZip(buf);
    const opened: string[] = [];
    const x = await readDocx({ ...zip, stream: (name, onChunk) => (opened.push(name), zip.stream(name, onChunk)) });
    zip.close();
    expect(opened).toEqual(['word/document.xml', 'word/header1.xml']);
    expect(x.warnings.map((w) => w.code)).toContain('HAS_MACRO');
    expect(JSON.stringify(x)).not.toContain('MARKER');
  });

  it('cờ cho cổng kiểm: dòng tiêu đề, cột tiền, cột có từ khoá Restricted, ô chữ kèm tiền', async () => {
    const body = tbl([
      tr([tc('STT'), tc('Tên hàng'), tc('ĐVT'), tc('Số lượng'), tc('Đơn giá'), tc('Giá vốn'), tc('Ghi chú')]),
      tr([tc('1'), tc('Quạt ly tâm'), tc('bộ'), tc('2'), tc('12.000.000'), tc('9.000.000'), tc('ngân sách 30 triệu')]),
      tr([tc('2'), tc('Ống gió vải'), tc('m'), tc('30'), tc('500.000'), tc('350.000'), tc('giao tại công trình')]),
      tr([tc('3'), tc('Model ABC'), tc('cái'), tc('4'), tc('100.000'), tc('70.000'), tc('hàng mới')]),
    ]);
    const t = (await read(makeDocx(body))).blocks[0] as TableBlock;
    expect(t.headerRows).toEqual([1]);
    expect(t.columns.map((c) => c.cls)).toEqual(['allowed', 'allowed', 'allowed', 'allowed', 'money', 'restricted', 'allowed']);
    expect(t.columns.map((c) => c.role)).toEqual(['ordinal', 'description', 'unit', 'quantity', undefined, undefined, 'note']);
    expect(t.rows[1].cells[6].flags).toEqual(['MONEY_TEXT']);
    expect(t.rows[2].cells[6].flags).toBeUndefined();
  });

  it('dòng hàng đầu tiên có chữ trùng từ vựng tiêu đề không bị nuốt làm tiêu đề', async () => {
    const body = tbl([tr([tc('Tên hàng', '<w:gridSpan w:val="2"/>'), tc('Số lượng')]), tr([tc('Model ABC'), tc('Thiết bị 2'), tc('4')]), tr([tc('Quạt'), tc('x'), tc('1')])]);
    const t = (await read(makeDocx(body))).blocks[0] as TableBlock;
    expect(t.headerRows).toEqual([1]);
  });

  it('bảng không có dòng tiêu đề nhận ra được: không cột nào được xác định', async () => {
    const t = (await read(makeDocx(tbl([tr([tc('1'), tc('Quạt ly tâm'), tc('2')]), tr([tc('2'), tc('Ống gió'), tc('30')])])))).blocks[0] as TableBlock;
    expect(t.headerRows).toEqual([]);
    expect(t.columns.every((c) => c.cls === 'unknown')).toBe(true);
  });
});
