import type { TableBlock } from '../file-reader';
import { isOwnCompanyText, isOwnEmail, OWN_COMPANY, sellerCellKeys, stripSellerLines } from './seller';

// Thông tin bên báo giá / bên bán không bao giờ là khách (Owner chốt "Theo đề xuất" 11/12/2026). Dữ liệu trong bài là dữ liệu giả,
// trừ thông tin liên hệ công khai của chính công ty (đã có trong mẫu in báo giá).
const cell = (col: number, text: string) => ({ col, text, rawType: 'string' as const });
const table = (over: Partial<TableBlock>): TableBlock => ({
  id: 's1', type: 'table', source: { sheet: 'Báo giá' }, columnCount: 9, headerRows: [11], columns: [], rows: [], ...over,
});
// Bố cục mẫu báo giá: cột B nhãn phía khách (để trống), cột F nhãn phía người lập báo giá, cột H giá trị của người lập.
const quoteForm = table({
  rows: [
    { n: 2, cells: [cell(0, 'BÁO GIÁ THIẾT BỊ')] },
    { n: 3, cells: [cell(1, 'Client/ Khách hàng:'), cell(5, 'Quotation by/ Báo giá bởi:'), cell(7, 'Người Bán Thử')] },
    { n: 4, cells: [cell(1, 'Project/ Dự án:'), cell(5, 'Position/ Chức vụ:'), cell(7, 'Kinh doanh')] },
    { n: 5, cells: [cell(1, 'Mobile/ Điện thoại:'), cell(2, '0911 222 333'), cell(5, 'Mobile/ Điện thoại:'), cell(7, '0900.000.001')] },
    { n: 6, cells: [cell(1, 'Email:'), cell(5, 'Email:'), cell(7, 'nguoiban@vi-du.vn')] },
    { n: 11, cells: [cell(0, 'STT'), cell(1, 'Chi tiết'), cell(5, 'Đơn giá')] },
    { n: 12, cells: [cell(0, '1'), cell(1, 'Người lập: ghi chú trong bảng hàng'), cell(5, '0')] },
  ],
});

describe('sellerCellKeys', () => {
  it('khối "Báo giá bởi" phía trên dòng tiêu đề: ô nhãn và giá trị từ cột nhãn sang phải, các hàng liền dưới; không đụng cột phía khách', () => {
    expect([...sellerCellKeys(quoteForm)].sort()).toEqual(['3:5', '3:7', '4:5', '4:7', '5:5', '5:7', '6:5', '6:7']);
  });

  it('khối bên báo giá nằm bên trái: dừng ở ô nhãn phía khách bên phải; dừng ở hàng trống cột nhãn', () => {
    const t = table({
      headerRows: [],
      rows: [
        { n: 1, cells: [cell(0, 'Người báo giá:'), cell(1, 'Người Bán Thử'), cell(3, 'Kính gửi:'), cell(4, 'Công ty Khách Thử')] },
        { n: 2, cells: [cell(0, 'ĐT:'), cell(1, '0900 000 002'), cell(3, 'Người nhận:'), cell(4, 'Anh Khách')] },
        { n: 3, cells: [cell(3, 'Dự án:'), cell(4, 'Nhà xưởng thử')] },
        { n: 4, cells: [cell(0, 'Ghi chú:'), cell(1, 'Giao tại công trình')] },
      ],
    });
    expect([...sellerCellKeys(t)].sort()).toEqual(['1:0', '1:1', '2:0', '2:1']);
  });
});

describe('stripSellerLines', () => {
  it('bỏ dòng có nhãn bên báo giá / bên bán, giữ phần còn lại', () => {
    expect(stripSellerLines('Kính gửi: Công ty Khách Thử\nNgười báo giá: Người Bán Thử - ĐT 0900 000 002\nĐơn vị bán hàng (Seller): Công ty Bán Thử\nDự án: Nhà xưởng thử')).toBe(
      'Kính gửi: Công ty Khách Thử\nDự án: Nhà xưởng thử',
    );
  });
});

describe('thông tin của chính công ty', () => {
  it('nhận ra tên, địa chỉ, email của công ty; không nhầm tên khách', () => {
    expect(isOwnCompanyText('CÔNG TY CỔ PHẦN THƯƠNG MẠI KỸ THUẬT SISCOM')).toBe(true);
    expect(isOwnCompanyText('Số 105 Hoàng Văn Thái, Phường Phương Liệt, TP Hà Nội')).toBe(true);
    expect(isOwnCompanyText('Công ty TNHH Khách Thử')).toBe(false);
    expect(isOwnCompanyText('Số 15 Hoàng Văn Thụ, Quận Thử')).toBe(false);
    expect(isOwnEmail('Contact@SISCOM.vn')).toBe(true);
    expect(isOwnEmail('khach@vi-du.vn')).toBe(false);
    expect(OWN_COMPANY.phones.length).toBeGreaterThan(0);
    expect(isOwnCompanyText(`Liên hệ ${OWN_COMPANY.phones[0]}`)).toBe(true);
  });
});
