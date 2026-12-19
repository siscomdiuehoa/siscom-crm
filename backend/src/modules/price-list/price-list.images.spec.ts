import { zipFiles } from '../quotes/export/quote-export.xlsx';
import { assignImages, readSheetImages, IMAGE_MAX_BYTES } from './price-list.images';
import type { ParsedItem, ParsedNode } from './price-list.parse';

// Tệp xlsx giả: một trang tính, ô gộp ở cột J, 4 hình (PNG / JPEG), một tệp không phải ảnh. Không có dữ liệu thật.
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('png-body-1')]);
const PNG2 = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('png-body-2')]);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('jpeg-body')]);
const NOT_IMAGE = Buffer.from('<svg/>');
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const anchor = (rid: string, fromRow: number, toRow: number) =>
  '<xdr:twoCellAnchor><xdr:from><xdr:col>9</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>' + fromRow + '</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>'
  + '<xdr:to><xdr:col>9</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>' + toRow + '</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>'
  + '<xdr:pic><xdr:blipFill><a:blip r:embed="' + rid + '"/></xdr:blipFill></xdr:pic><xdr:clientData/></xdr:twoCellAnchor>';
function workbook(opts: { media?: Buffer[]; anchors?: string; sheetName?: string } = {}): Buffer {
  const media = opts.media ?? [PNG, JPG, PNG2, NOT_IMAGE];
  const sheetName = opts.sheetName ?? 'bảng giá';
  return zipFiles([
    ['xl/workbook.xml', '<workbook xmlns:r="' + REL + '"><sheets><sheet name="Khác" sheetId="1" r:id="rId9"/><sheet name="' + sheetName + '" sheetId="2" r:id="rId3"/></sheets></workbook>'],
    ['xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId9" Target="worksheets/sheet9.xml"/><Relationship Id="rId3" Target="/xl/worksheets/sheet2.xml"/></Relationships>'],
    ['xl/worksheets/sheet2.xml', '<worksheet xmlns:r="' + REL + '"><sheetData/><mergeCells count="2"><mergeCell ref="J6:J9"/><mergeCell ref="J12:J13"/></mergeCells><drawing r:id="rId1"/></worksheet>'],
    ['xl/worksheets/_rels/sheet2.xml.rels', '<Relationships><Relationship Id="rId1" Target="../drawings/drawing3.xml"/></Relationships>'],
    ['xl/drawings/drawing3.xml', '<xdr:wsDr xmlns:xdr="x" xmlns:a="a" xmlns:r="' + REL + '">' + (opts.anchors ?? (anchor('rId1', 5, 8) + anchor('rId2', 11, 11) + anchor('rId3', 13, 13) + anchor('rId4', 14, 14))) + '</xdr:wsDr>'],
    ['xl/drawings/_rels/drawing3.xml.rels', '<Relationships>' + media.map((_, i) => '<Relationship Id="rId' + (i + 1) + '" Target="../media/image' + (i + 1) + (i === 1 ? '.jpeg' : '.png') + '"/>').join('') + '</Relationships>'],
    ...media.map((m, i): [string, Buffer] => ['xl/media/image' + (i + 1) + (i === 1 ? '.jpeg' : '.png'), m]),
  ]);
}

describe('readSheetImages — lấy hình của một trang tính', () => {
  it('đọc hình PNG / JPEG kèm hàng giữa hình (1-based) và vùng gộp chứa nó; bỏ tệp không phải ảnh', async () => {
    const r = await readSheetImages(workbook(), 'bảng giá');
    expect(r.images.map((i) => [i.row, i.type, i.rangeTop, i.rangeBottom])).toEqual([[7, 'png', 6, 9], [12, 'jpeg', 12, 13], [14, 'png', 14, 14]]);
    expect(r.images[0].bytes.equals(PNG)).toBe(true);
    expect(r.images[0].sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(r.rejected).toBe(1);
  });

  it('trang tính không có hình / không tìm thấy trang => rỗng, không lỗi', async () => {
    expect((await readSheetImages(workbook(), 'không có')).images).toEqual([]);
    expect((await readSheetImages(workbook({ anchors: '' }), 'bảng giá')).images).toEqual([]);
  });

  it('hình quá lớn => bỏ, đếm vào rejected', async () => {
    const big = Buffer.concat([PNG, Buffer.alloc(IMAGE_MAX_BYTES)]);
    const r = await readSheetImages(workbook({ media: [big, JPG, PNG2, NOT_IMAGE] }), 'bảng giá');
    expect(r.images.map((i) => i.row)).toEqual([12, 14]);
    expect(r.rejected).toBe(2);
  });

  it('tệp không phải zip => ném lỗi để bên gọi bỏ qua hình', async () => {
    await expect(readSheetImages(Buffer.from('not a zip'), 'x')).rejects.toBeTruthy();
  });
});

describe('assignImages — gắn hình vào dòng cha / mã', () => {
  const node = (label: string, level: 1 | 2, parentIndex: number | null, row: number): ParsedNode => ({ key: 'n' + row, level, label, parentIndex, seq: 2 * row, row });
  const item = (nodeIndex: number, row: number): ParsedItem => ({ key: 'i' + row, nodeIndex, seq: 2 * row, model: 'M' + row, description: 'd', capacityKw: '', origin: '', unit: 'cái', costVnd: 1n, vatPercent: null, row });
  const nodes = [node('Ống', 1, null, 5), node('Phụ kiện', 1, null, 10), node('Nối', 2, 1, 11)];
  const items = [item(0, 6), item(0, 7), item(0, 8), item(0, 9), item(2, 12), item(2, 13), item(2, 14), item(2, 15)];
  const img = (row: number, top: number, bottom: number, sha = 's' + row) => ({ row, rangeTop: top, rangeBottom: bottom, type: 'png' as const, bytes: Buffer.from('x'), sha256: sha.padEnd(64, '0') });

  it('vùng phủ mọi mã của một dòng cha => hình của dòng cha (Q3=A)', () => {
    const r = assignImages(nodes, items, [img(7, 6, 9)]);
    expect([...r.nodeImages.keys()]).toEqual([0]);
    expect(r.itemImages.size).toBe(0);
  });

  it('vùng phủ một phần dòng cha => hình của mã đầu vùng; hình ngoài vùng gộp => mã ở hàng đó', () => {
    const r = assignImages(nodes, items, [img(12, 12, 13), img(15, 15, 15)]);
    expect([...r.itemImages.keys()].sort()).toEqual([4, 7]);
    expect(r.nodeImages.size).toBe(0);
  });

  it('hình ở hàng dòng cha => dòng cha; hình không trúng hàng nào => bỏ; hai hình cùng chỗ => giữ hình đầu', () => {
    const r = assignImages(nodes, items, [img(11, 11, 11), img(2, 2, 2), img(13, 13, 13, 'a'), img(13, 13, 13, 'b')]);
    expect([...r.nodeImages.keys()]).toEqual([2]);
    expect([...r.itemImages.entries()].map(([k, v]) => [k, v.sha256[0]])).toEqual([[5, 'a']]);
    expect(r.unused).toBe(2);
  });
});
