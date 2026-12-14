import { classifyHeader, hasRestrictedKeyword, isMoneyText, normalizeForMatch, RESTRICTED_KEYWORDS } from './classify';

// Bài kiểm của danh sách từ khoá và phân loại tiêu đề cột (mục C.1.2 của docs/CUSTOMER_FILE_READER_DESIGN.md).

describe('phân loại cho cổng kiểm', () => {
  it('chuẩn hoá: bỏ dấu, về chữ thường, gộp khoảng trắng và ký tự lạ', () => {
    expect(normalizeForMatch('  GIÁ   VỐN (đ)  ')).toBe('gia von d');
    expect(normalizeForMatch('Đơn_giá/VNĐ')).toBe('don gia vnd');
    expect(normalizeForMatch('—')).toBe('');
  });

  it('danh sách từ khoá Restricted đủ các mục của tài liệu thiết kế', () => {
    for (const k of ['gia von', 'gia nhap', 'gia mua', 'gia goc', 'cost', 'bien loi nhuan', 'loi nhuan', 'lai gop', 'margin', 'markup', 'chiet khau noi bo', 'hoa hong', 'cong no', 'doanh thu', 'bang luong', 'so tai khoan']) {
      expect(RESTRICTED_KEYWORDS).toContain(k);
    }
  });

  it.each([
    'Giá vốn',
    'GIA VON',
    'gia  von',
    'Giá_vốn (VND)',
    'giávốn',
    'Giá nhập',
    'Giá mua vào',
    'Biên lợi nhuận',
    'Biên LN',
    '% Lợi nhuận',
    'Margin',
    'MARKUP %',
    'Unit cost',
    'Chiết khấu nội bộ',
    'Hoa hồng',
    'Công nợ',
    'Số tài khoản',
  ])('nhận ra từ khoá Restricted trong "%s"', (text) => {
    expect(hasRestrictedKeyword(text)).toBe(true);
    expect(classifyHeader(text).cls).toBe('restricted');
  });

  it.each(['Tên hàng', 'Costa Rica', 'Số lượng', 'Ghi chú', 'Marginal', 'Chiết khấu', ''])('không nhận nhầm "%s" là Restricted', (text) => {
    expect(hasRestrictedKeyword(text)).toBe(false);
  });

  it('tiêu đề tiền và tiêu đề thuộc từ vựng được phép', () => {
    expect(classifyHeader('Đơn giá')).toEqual({ cls: 'money' });
    expect(classifyHeader('Thành tiền (VNĐ)')).toEqual({ cls: 'money' });
    expect(classifyHeader('Chiết khấu')).toEqual({ cls: 'money' });
    expect(classifyHeader('Đơn vị')).toEqual({ cls: 'allowed', role: 'unit' });
    expect(classifyHeader('Đơn vị tính')).toEqual({ cls: 'allowed', role: 'unit' });
    expect(classifyHeader('Tên hàng hoá, quy cách')).toMatchObject({ cls: 'allowed' });
    expect(classifyHeader('Hãng sản xuất')).toEqual({ cls: 'allowed', role: 'brand' });
    expect(classifyHeader('Mã hàng')).toEqual({ cls: 'allowed', role: 'model' });
    expect(classifyHeader('Khối lượng')).toEqual({ cls: 'allowed', role: 'quantity' });
    expect(classifyHeader('Cột lạ')).toEqual({ cls: 'unknown' });
    expect(classifyHeader('')).toEqual({ cls: 'unknown' });
  });

  it.each(['1.200.000 đ', '15 triệu', '1,2 tỷ', '$1,200', '500 USD', '300usd', '2.000.000 VNĐ', '12 000 ₫', '€ 50'])('"%s" là chữ kèm đơn vị tiền', (text) => {
    expect(isMoneyText(text)).toBe(true);
  });

  it.each(['D400', '5.5kW', '30 m', '2 bộ', '10 điểm', '3 tyren', 'giao tại công trình', '1.200.000'])('"%s" không phải chữ kèm đơn vị tiền', (text) => {
    expect(isMoneyText(text)).toBe(false);
  });
});
