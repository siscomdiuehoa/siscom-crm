import type { Block, Extract, TableBlock } from '../file-reader';
import { extractContacts } from './contacts';

// Đọc tệp báo giá — phần 1: máy chủ CRM tự tìm số điện thoại và email trong tệp của khách để điền ô Điện thoại / Email
// (không gửi AI; Owner chốt 10/12/2026). Chỉ lấy ở phần đang hiện: nội dung ẩn không được dùng (thiết kế C.1.2.2).
// Dữ liệu trong bài là dữ liệu giả.

const table = (over: Partial<TableBlock>): TableBlock => ({
  id: 's1', type: 'table', source: { sheet: 'Yêu cầu' }, columnCount: 3, headerRows: [], columns: [], rows: [], ...over,
});
const ext = (blocks: Block[], over: Partial<Extract> = {}): Extract => ({ version: 1, kind: 'xlsx', sha256: 'x', warnings: [], blocks, ...over });
const cell = (col: number, text: string, flags?: ('MERGED_FROM_HIDDEN')[]) => ({ col, text, rawType: 'string' as const, ...(flags ? { flags } : {}) });

describe('extractContacts', () => {
  it('lấy điện thoại và email từ đoạn văn và ô bảng, chuẩn hoá và bỏ trùng', () => {
    const r = extractContacts(ext([
      { id: 'b1', type: 'paragraph', source: { part: 'body', index: 1 }, text: 'Người liên hệ: anh Bình, ĐT 0912.345.678, email Binh@Vi-Du.vn' },
      table({ id: 's1', rows: [{ n: 2, cells: [cell(1, '+84 912 345 678'), cell(2, 'Văn phòng 0283 812 3456')] }] }),
    ]));
    expect(r).toEqual({ phones: ['0912345678', '02838123456'], emails: ['binh@vi-du.vn'] });
  });

  it('bỏ qua nội dung ẩn: khối ẩn, hàng ẩn, cột ẩn, ô gộp từ vùng ẩn', () => {
    const r = extractContacts(ext([
      table({ id: 's1', hidden: true, rows: [{ n: 1, cells: [cell(1, '0911111111')] }] }),
      table({
        id: 's2',
        columns: [{ col: 1, header: 'Tên', cls: 'allowed' }, { col: 2, header: 'Ghi chú', cls: 'allowed', hidden: true }, { col: 3, header: 'Khác', cls: 'unknown' }],
        rows: [
          { n: 2, hidden: true, cells: [cell(1, 'an@vi-du.vn')] },
          { n: 3, cells: [cell(2, '0922222222'), cell(3, '0933333333', ['MERGED_FROM_HIDDEN']), cell(1, 'hien@vi-du.vn')] },
        ],
      }),
    ]));
    expect(r).toEqual({ phones: [], emails: ['hien@vi-du.vn'] });
  });

  it('giữ tối đa 5 số và 5 email, theo thứ tự xuất hiện', () => {
    const text = Array.from({ length: 7 }, (_, i) => `09${i}1234567 a${i}@vi-du.vn`).join('; ');
    const r = extractContacts(ext([{ id: 'b1', type: 'paragraph', source: { part: 'body', index: 1 }, text }], { kind: 'docx' }));
    expect(r.phones).toEqual(['0901234567', '0911234567', '0921234567', '0931234567', '0941234567']);
    expect(r.emails).toHaveLength(5);
    expect(r.emails[0]).toBe('a0@vi-du.vn');
  });

  it('không nhận số lượng hay kích thước thường gặp trong bảng là số điện thoại', () => {
    const r = extractContacts(ext([table({ rows: [{ n: 4, cells: [cell(1, '1,200'), cell(2, 'D300 x 12000'), cell(3, '2026-12-10')] }] })]));
    expect(r).toEqual({ phones: [], emails: [] });
  });
});

describe('extractContacts — không lấy điện thoại / email của bên báo giá hay của chính công ty (Owner chốt 11/12/2026)', () => {
  it('khối "Báo giá bởi" phía trên bảng, dòng "Người báo giá" trong đoạn văn và email công ty bị bỏ; số của khách vẫn lấy', () => {
    const r = extractContacts(ext([
      { id: 'b1', type: 'paragraph', source: { part: 'body', index: 1 }, text: 'Người báo giá: Người Bán Thử - ĐT 0900 000 002\nMọi thắc mắc gửi contact@siscom.vn' },
      table({
        headerRows: [11],
        rows: [
          { n: 3, cells: [cell(1, 'Client/ Khách hàng:'), cell(5, 'Quotation by/ Báo giá bởi:'), cell(7, 'Người Bán Thử')] },
          { n: 4, cells: [cell(1, 'Mobile/ Điện thoại:'), cell(2, '0911 222 333'), cell(5, 'Mobile/ Điện thoại:'), cell(7, '0900.000.001')] },
          { n: 5, cells: [cell(1, 'Email:'), cell(2, 'khach@vi-du.vn'), cell(5, 'Email:'), cell(7, 'nguoiban@vi-du.vn')] },
          { n: 11, cells: [cell(0, 'STT'), cell(1, 'Chi tiết')] },
        ],
      }),
    ]));
    expect(r).toEqual({ phones: ['0911222333'], emails: ['khach@vi-du.vn'] });
  });
});
