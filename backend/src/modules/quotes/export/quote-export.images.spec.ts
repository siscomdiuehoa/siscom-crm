import { ExportImage, placeImages } from './quote-export.layout';
import { fakeVrv, item, sec } from './quote-export.fixture-spec';

// Owner 19/12/2026 tối: hình nhóm đặt ở dòng mã đầu tiên bên dưới (như tệp Excel gốc), không ở dòng tiêu đề nhóm.
describe('placeImages — hình minh hoạ theo dòng', () => {
  const P = { bytes: Buffer.from([1]), type: 'png' as const }; const Q = { bytes: Buffer.from([2]), type: 'png' as const }; const R = { bytes: Buffer.from([3]), type: 'jpeg' as const };
  const lines = [
    sec(1, 'Ống 2 lớp', 1), item(2, { description: 'HG75', priceKey: 'm:HG75' }), item(3, { description: 'HG110', priceKey: 'm:HG110' }),
    sec(4, 'Phụ kiện', 1), sec(5, 'Cút', 2), item(6, { description: 'Cút DN75', priceKey: 'm:CUT' }),
    sec(7, 'Y lệch', 2), item(8, { description: 'YL75', priceKey: 'm:YL75' }),
    sec(9, 'Nhóm trống', 2), sec(10, 'Nhóm sau', 2), item(11, { description: 'Gõ tay' }),
  ];
  const v = { ...fakeVrv('SENT'), lines: lines.map((l, i) => (i === 0 ? { ...l, priceKey: 'n:ONG' } : i === 6 ? { ...l, priceKey: 'n:YL' } : i === 8 ? { ...l, priceKey: 'n:TRONG' } : l)), showImages: true };
  const imgs = new Map<string, ExportImage>([['n:ONG', P], ['m:CUT', Q], ['n:YL', R], ['n:TRONG', P]]);
  const at = (m: ReadonlyMap<number, unknown>, lineNo: number) => m.get(lineNo) ?? null;
  it('hình nhóm xuống dòng mã đầu tiên của nhóm, chỉ một lần; dòng tiêu đề nhóm để trống', () => {
    const m = placeImages(v, imgs);
    expect(at(m, 1)).toBeNull(); expect(at(m, 2)).toBe(P); expect(at(m, 3)).toBeNull();
    expect(at(m, 7)).toBeNull(); expect(at(m, 8)).toBe(R);
  });
  it('hình riêng của mã ở dòng mã', () => { expect(at(placeImages(v, imgs), 6)).toBe(Q); });
  it('nhóm có hình mà không có dòng mã nào bên dưới => hình ở dòng tiêu đề nhóm (không mất hình)', () => {
    const m = placeImages(v, imgs);
    expect(at(m, 9)).toBe(P); expect(at(m, 11)).toBeNull();
  });
  it('mã đầu nhóm đã có hình riêng => hình nhóm sang mã kế tiếp chưa có hình', () => {
    const w = { ...v, lines: [{ ...sec(1, 'N', 1), priceKey: 'n:ONG' }, item(2, { description: 'A', priceKey: 'm:CUT' }), item(3, { description: 'B', priceKey: 'm:X' })] };
    const m = placeImages(w, imgs);
    expect(at(m, 2)).toBe(Q); expect(at(m, 3)).toBe(P);
  });
  it('không tick hoặc không có ảnh => rỗng', () => {
    expect(placeImages({ ...v, showImages: false }, imgs).size).toBe(0);
    expect(placeImages(v, undefined).size).toBe(0);
  });
});
