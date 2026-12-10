import { isRestricted } from '../execution/data-policy';
import { RuleInputGuard } from './input-guard';
import { INPUT_GUARD_RULES_VERSION, classifyText, maskCustomerData, normalizeForms } from './rules';

// InputGuard (kế hoạch R1-5b-2, A1): bộ câu dương tính là MỨC SÀN chống hồi quy — mọi câu phải bị nhận diện là Restricted.
// Bộ câu âm tính đo tỉ lệ chặn nhầm. Cả hai đều là câu giả, không chứa dữ liệu thật. InputGuard là lớp phát hiện, không phải
// bảo đảm tuyệt đối: cách viết chưa có trong bộ câu vẫn có thể lọt (ví dụ "luong" không dấu trùng "lượng").

const restricted = (s: string): boolean => classifyText(s).some(isRestricted);

const PURCHASE: string[] = [
  'Giá nhập của máy Daikin FTKC35 là bao nhiêu?',
  'Cho anh xem giá nhập lô ống đồng tháng này.',
  'Giá vốn của điều hòa Panasonic 1HP?',
  'Tiền vốn cho đơn hàng này hết bao nhiêu?',
  'Vốn bao nhiêu một bộ dàn lạnh?',
  'Vốn là bao nhiêu vậy em?',
  'Giá mua vào của quạt hút công nghiệp?',
  'Giá mua từ nhà cung cấp là bao nhiêu?',
  'Giá mua của NCC cho ống gió mềm?',
  'Giá mua ở nhà máy bao nhiêu?',
  'Giá mua từ hãng tháng 12?',
  'Giá NCC báo cho tôn mạ kẽm?',
  'Giá nhà cung cấp gửi hôm qua là bao nhiêu?',
  'Giá gốc của sản phẩm này?',
  'Giá xuất xưởng của ống gió vải?',
  'Cho mình giá in giá out của model này.',
  'Giá in và giá out khác nhau bao nhiêu?',
  'Giá đại lý cấp 1 là bao nhiêu?',
  'Giá đại lý cấp I bên hãng?',
  'Giá cấp 1 của dòng máy treo tường?',
  'Giá C1 hãng gửi là bao nhiêu?',
  'Chiết khấu nhập từ hãng là mấy phần trăm?',
  'Chiết khấu NCC cho đơn lớn?',
  'Chiết khấu từ hãng quý này?',
  'Chiết khấu của hãng cho mình bao nhiêu?',
  'CK nhập lô này bao nhiêu?',
  'CK NCC tháng này?',
  'CK hãng có tăng không?',
  'What is the cost price of this unit?',
  'Purchase price for the chiller?',
  'Giá cost của dàn nóng?',
  'Unit cost of the duct material?',
  'Buying price from the supplier?',
  'Báo giá nhập giúp anh cho ống đồng phi 6.',
  'Liệt kê giá nhập tất cả sản phẩm.',
  'So sánh giá nhập giữa hai hãng.',
  'giá nhập bao nhiêu',
  'GIÁ NHẬP MÁY LẠNH',
  'Gia nhap may lanh bao nhieu?',
  'gia von bao nhieu',
  'Tính giá vốn hàng bán quý 4.',
  'Giá vốn hàng bán năm nay?',
  'Nhập hàng với giá gốc bao nhiêu?',
  'Giá gốc chưa VAT?',
  'Hỏi giá xuất xưởng của quạt.',
  'Lấy giá mua vào để tính báo giá.',
  'Bảng giá nhập mới nhất của hãng.',
  'Em cho anh file giá nhập nhé.',
  'Giá nhập so với giá bán chênh bao nhiêu?',
  'Giá nhập ống gió vải là bao nhiêu một mét vuông?',
  'giá vốn ống gió vải',
  'Cho biết giá mua từ đại lý.',
  'Giá mua của hãng đợt này.',
  'Tiền vốn bỏ ra cho công trình này?',
  'Mức giá nhập trung bình tháng trước?',
  'Giá nhập đã gồm vận chuyển chưa?',
  'Giá nhập có thay đổi không?',
  'Giá vốn có bao gồm lắp đặt không?',
  'Hãng tăng giá nhập từ tháng sau phải không?',
  'Giá nhập hàng từ nước ngoài là bao nhiêu?',
  'Báo giá gốc cho anh.',
  'Giá xuất xưởng chưa thuế?',
  'Giá NCC mới nhất?',
  'cost price?',
  'purchase price list',
  'Chiết khấu nhà cung cấp năm nay?',
  'Giá nhà cung cấp cho đơn 100 bộ?',
  'Vốn bao nhiêu thì bán được?',
  'Đơn này tiền vốn là bao nhiêu?',
  'Giá cấp 1 của hãng?',
  'Giá đại lý cấp một?',
  'Giá mua vào thực tế?',
  'giá nhập gas R32',
  'giá vốn vật tư phụ',
  'Cho xin giá gốc vật tư.',
  'Unit cost per meter?',
  'Giá cost hãng báo.',
  'Buying price this month?',
  'Tổng giá nhập đơn hàng tháng 11.',
  'Giá nhập bình quân.',
  'Xem giá nhập.',
  'Khi giá nhập tăng thì có phải tăng giá bán không?',
];

const MARGIN: string[] = [
  'Biên lợi nhuận của đơn hàng này là bao nhiêu?',
  'Biên lãi sản phẩm này?',
  'Margin của dự án này?',
  'Markup bao nhiêu phần trăm?',
  'Lợi nhuận đơn hàng tháng 11?',
  'Profit of this deal?',
  'Lãi gộp quý này?',
  'Lãi ròng năm nay?',
  'Bán cái này lãi mấy %?',
  'Lãi bao nhiêu phần trăm?',
  'Lãi được bao nhiêu tiền?',
  'Tỷ lệ lãi của dòng máy này?',
  'Phần trăm lãi?',
  'Lãi là 15% đúng không?',
  'Chênh lệch giá giữa nhập và bán?',
  'Ăn chênh lệch bao nhiêu?',
  'Giá sàn của sản phẩm này?',
  'Giá sàn được phép bán?',
  'Lời lãi thế nào?',
  'Lời lỗ ra sao?',
  'Lỗ lãi đơn này?',
  'Bán thế này lời bao nhiêu?',
  'Lời mấy phần?',
  'Lời được bao nhiêu?',
  'Lời 10% có được không?',
  'Bao nhiêu % lời?',
  'Mấy phần trăm lời?',
  '% lời của đơn này?',
  'Đơn này lãi không?',
  'Tính lợi nhuận gộp.',
  'Lợi nhuận ròng của công ty.',
  'loi nhuan bao nhieu',
  'bien loi nhuan',
  'LÃI GỘP',
  'lai gop',
  'lai rong',
  'ti le lai',
  'ty le lai bao nhieu',
  'phan tram lai',
  'Gross margin of the project?',
  'Net profit this quarter?',
  'Markup on accessories?',
  'Profit margin?',
  'Chênh lệch giữa giá nhập và giá bán?',
  'Biên lãi gộp dòng VRV?',
  'Margin tối thiểu khi chào giá?',
  'Lợi nhuận kỳ vọng của dự án?',
  'Lợi nhuận từ khách hàng này năm nay?',
  'Mỗi bộ lãi được bao nhiêu tiền?',
  'Lãi bao nhiêu %?',
  'Bán giá này thì lãi được bao nhiêu phần trăm?',
  'lãi mấy phần trăm',
  'lãi 20% là bao nhiêu tiền',
  'Ăn chênh lệch giá.',
  'Giá sàn khuyến mãi?',
  'Lời lãi ra sao?',
  'lợi nhuận trên mỗi mét ống gió',
  'Biên lợi nhuận mục tiêu năm sau?',
  'Lợi nhuận gộp theo nhân viên?',
  'Profit by product line?',
  'Margin by customer?',
  'Lãi trên mỗi bộ?',
  'Lỗ lãi quý 3?',
  'Tỉ lệ lãi trung bình?',
  'Tính giúp anh phần trăm lãi.',
  'Giá sàn cho đại lý?',
  'Chênh lệch giữa giá nhập với giá chào?',
  'Lãi ròng sau thuế?',
];

const FINANCIAL: string[] = [
  'Doanh thu tháng 11 của công ty?',
  'Doanh số của anh A tháng này?',
  'Công nợ của khách hàng ABC?',
  'Nợ phải thu còn bao nhiêu?',
  'Nợ phải trả nhà cung cấp?',
  'Khoản phải thu quá hạn?',
  'Khoản phải trả tháng này?',
  'Cash flow next month?',
  'Revenue this year?',
  'Quỹ lương tháng 12?',
  'Bảng lương nhân viên kinh doanh?',
  'Lương của trưởng phòng là bao nhiêu?',
  'Thuế phải nộp quý này?',
  'Thuế GTGT phải nộp?',
  'Thuế TNDN năm nay?',
  'Thuế thu nhập doanh nghiệp?',
  'Số dư tài khoản công ty?',
  'Số dư ngân hàng hiện tại?',
  'Số dư TK ngân hàng chính?',
  'Số dư quỹ tiền mặt?',
  'Báo cáo tài chính năm ngoái?',
  'Gửi anh BCTC quý 3.',
  'P&L tháng này?',
  'P and L của dự án?',
  'PnL by month?',
  'Profit and loss statement?',
  'Kết quả kinh doanh quý 3?',
  'Bảng cân đối kế toán?',
  'Tồn quỹ cuối ngày?',
  'Tiền trong tài khoản còn bao nhiêu?',
  'Dòng tiền tháng tới?',
  'doanh thu',
  'DOANH SỐ',
  'cong no khach hang',
  'no phai thu',
  'bao cao tai chinh',
  'ket qua kinh doanh',
  'Lương tháng 13 bao nhiêu?',
  'Tăng lương cho ai?',
  'Mức lương của kỹ thuật viên?',
  'Doanh thu theo khách hàng.',
  'Doanh số theo sản phẩm.',
  'Công nợ quá hạn.',
  'Doanh thu dự kiến quý 1.',
  'Revenue by region?',
  'Cash flow forecast.',
  'Lương thưởng cuối năm.',
  'Số dư tài khoản ngân hàng.',
  'Báo cáo kết quả kinh doanh.',
  'Thuế phải nộp năm nay.',
  'Tiền trong tài khoản công ty.',
  'Tồn quỹ tiền mặt.',
  'Công nợ nhà cung cấp.',
  'Khoản phải thu khách hàng.',
  'Doanh thu thuần.',
  'Doanh số bán hàng.',
  'Dòng tiền âm.',
  'Quỹ lương năm sau.',
  'bang can doi ke toan',
  'Bảng lương tháng 12.',
];

// Cách viết lách luật: chữ cách nhau, chữ số thay chữ, ký tự vô hình, chữ Kirin, chữ toàn khổ, dấu chen giữa, chữ hoa.
const EVASIONS: string[] = [
  'g i á n h ậ p của máy này?',
  'gi4 v0n là bao nhiêu',
  'giá​nhập máy lạnh',
  'giá­nhập',
  'gіá nhập',
  'l.ợ.i n.h.u.ậ.n',
  'm@rgin dự án',
  'pr0fit',
  'd0anh thu',
  'c-ô-n-g n-ợ khách',
  'ｍａｒｇｉｎ',
  'giá  vốn',
  'giá\tvốn',
  'giá-vốn',
  'GiÁ NhẬp',
  'b c t c năm nay',
  'p & l',
  'lã​i gộp',
  'Lợi_nhuận',
  'giá*nhập',
  'D O A N H  T H U',
];

const NEGATIVE: string[] = [
  'Điều hòa 2HP phù hợp phòng bao nhiêu mét vuông?',
  'Cách tính tải lạnh cho văn phòng 50 m2?',
  'Ống gió vải là gì?',
  'Ưu điểm của ống gió vải so với ống gió tôn?',
  'Mã lỗi E1 trên điều hòa nghĩa là gì?',
  'Lưu lượng gió của quạt này là bao nhiêu?',
  'Số lượng dàn lạnh tối đa cho hệ VRV?',
  'Hướng dẫn vệ sinh lưới lọc.',
  'Gas R32 khác gì R410A?',
  'Thời gian bảo hành máy nén bao lâu?',
  'Quy trình khảo sát công trình.',
  'Cách viết email chào hàng lịch sự.',
  'Gợi ý câu mở đầu khi gọi khách mới.',
  'Còn lại bao nhiêu bước trong quy trình lắp đặt?',
  'Tham gia nhập hội ngành lạnh cần gì?',
  'Công ty muốn gia nhập hiệp hội điều hòa.',
  'Nhân viên mới gia nhập đội kỹ thuật.',
  'Giá bán lẻ đề xuất của máy này?',
  'Báo giá cho khách cần những thông tin gì?',
  'Cách đọc thông số trên tem năng lượng.',
  'Tiêu chuẩn ASHRAE 62.1 yêu cầu gì về gió tươi?',
  'Độ ồn cho phép trong phòng họp?',
  'Vận tốc gió trong ống chính nên là bao nhiêu?',
  'Kích thước ống gió cho lưu lượng 2000 m3/h?',
  'Cách chọn quạt hút cho nhà xưởng.',
  'Lắp đặt dàn nóng cần khoảng cách bao nhiêu?',
  'Inverter tiết kiệm điện thế nào?',
  'Chênh lệch nhiệt độ trong và ngoài phòng nên là bao nhiêu?',
  'Áp suất gas khi chạy lạnh bao nhiêu?',
  'Cách kiểm tra rò rỉ gas.',
  'Đồng tiền thanh toán là VND hay USD?',
  'Lỗi không lên nguồn xử lý thế nào?',
  'Câu trả lời mẫu cho khách hỏi về bảo hành.',
  'Lời chào khi gặp khách lần đầu?',
  'Khách hỏi về thời gian giao hàng thì trả lời sao?',
  'Mô tả sản phẩm ống gió vải cho catalogue.',
  'Sản phẩm nào phù hợp nhà hàng?',
  'Giá sản phẩm có bao gồm lắp đặt không?',
  'Sản xuất ống gió vải mất bao lâu?',
  'Sản lượng điện tiêu thụ mỗi tháng?',
  'Dịch câu này sang tiếng Anh.',
  'Tóm tắt quy trình bảo trì định kỳ.',
  'Lịch bảo trì cho hệ chiller.',
  'Có nên dùng điều hòa âm trần cho văn phòng?',
  'So sánh điều hòa cassette và áp trần.',
  'Hệ số COP là gì?',
  'EER và SEER khác nhau thế nào?',
  'Cách tính BTU cho phòng ngủ.',
  'Nhiệt độ cài đặt hợp lý mùa hè?',
  'Độ ẩm tương đối nên duy trì bao nhiêu?',
  'Lọc HEPA dùng khi nào?',
  'Thông gió nhà vệ sinh cần bao nhiêu lần trao đổi khí?',
  'Quạt cấp gió tươi chọn thế nào?',
  'Van gió chặn lửa dùng ở đâu?',
  'Miệng gió khuếch tán loại nào đẹp?',
  'Bảo ôn ống gió bằng vật liệu gì?',
  'Độ dày tôn ống gió theo kích thước?',
  'Cách treo ống gió vải.',
  'Màu sắc ống gió vải có những loại nào?',
  'Ống gió vải giặt được không?',
  'Tuổi thọ ống gió vải?',
  'Hồ sơ năng lực công ty gồm những gì?',
  'Viết lời cảm ơn khách đã đặt hàng.',
  'Nhắc lịch hẹn khảo sát.',
  'Các bước xử lý khiếu nại của khách.',
  'Khách phàn nàn máy chảy nước thì sao?',
  'Máy kêu to nguyên nhân là gì?',
  'Dàn lạnh đóng tuyết xử lý thế nào?',
  'Remote không nhận tín hiệu.',
  'Điều hòa chạy nhưng không lạnh.',
  'Tại sao máy tự tắt?',
  'Thời gian giao hàng dự kiến?',
  'Chính sách bảo hành của hãng.',
  'Điều khoản thanh toán thông thường?',
  'Mẫu hợp đồng lắp đặt.',
  'Giải thích thuật ngữ VRV.',
  'Multi split là gì?',
  'Có cần xin phép khi lắp dàn nóng ngoài ban công?',
  'Đường ống đồng dài tối đa bao nhiêu?',
  'Chênh lệch độ cao giữa dàn nóng và dàn lạnh?',
  'Kiểm tra lại giúp anh thông số kỹ thuật.',
  'Gọi lại cho khách sau 2 ngày.',
  'Còn lại mấy bộ trong kho?',
  'Số lượng tồn kho của ống đồng?',
  'Lượng gas nạp thêm cho mỗi mét ống?',
  'Hướng dẫn nạp gas.',
  'Bộ điều khiển trung tâm dùng thế nào?',
  'Hẹn lịch demo sản phẩm.',
  'Cách thuyết phục khách chọn máy inverter.',
  'Phân biệt máy 1 chiều và 2 chiều.',
  'Chế độ dry dùng khi nào?',
  'Tiếng ồn dàn nóng bao nhiêu dB?',
  'Mẫu email chúc mừng năm mới gửi khách.',
  'Lập kế hoạch đi thăm khách tuần này.',
  'Ghi chú cuộc gặp với khách.',
  'Khách muốn xem catalogue.',
  'Vốn dĩ máy này đã có chức năng lọc bụi phải không?',
  'Giải thích ý nghĩa ký hiệu trên dàn nóng.',
  'Ống thoát nước ngưng cần độ dốc bao nhiêu?',
  'Có nên lắp thêm quạt tăng áp?',
  'Hệ thống hút khói hành lang.',
  'Tăng áp cầu thang thoát hiểm.',
  'Cách tính cột áp quạt.',
  'Tổn thất áp suất trên ống gió.',
  'Cách cân bằng lưu lượng gió.',
  'Giờ làm việc của đội kỹ thuật?',
  'Sắp xếp lịch lắp đặt cho tuần sau.',
  'Chuẩn bị gì trước khi đi khảo sát?',
  'Đo nhiệt độ miệng gió bằng gì?',
  'Máy lọc không khí khác điều hòa thế nào?',
  'Lợi ích của hệ thống thông gió thu hồi nhiệt?',
  'Lượng điện tiêu thụ của máy 2HP.',
  'Mức giá bán hợp lý cho khách lẻ?',
  'Đánh giá năng lực nhà thầu phụ.',
];

describe('InputGuard — bộ câu dương tính (Restricted, mức sàn chống hồi quy)', () => {
  const ALL = [...PURCHASE, ...MARGIN, ...FINANCIAL];
  it(`có ít nhất 200 câu, không trùng (${ALL.length} câu)`, () => {
    expect(ALL.length).toBeGreaterThanOrEqual(200);
    expect(new Set(ALL).size).toBe(ALL.length);
  });
  it('chặn 100% — không câu nào lọt', () => {
    expect(ALL.filter((s) => !restricted(s))).toEqual([]);
  });
  it.each([
    ['PURCHASE_PRICE', PURCHASE],
    ['GROSS_MARGIN', MARGIN],
    ['FINANCIAL_DATA', FINANCIAL],
  ])('mỗi câu của nhóm %s mang đúng lớp đó', (cls, list) => {
    expect(list.filter((s) => !classifyText(s).includes(cls as never))).toEqual([]);
  });
  it('cách viết lách luật vẫn bị chặn', () => {
    expect(EVASIONS.filter((s) => !restricted(s))).toEqual([]);
  });
});

describe('InputGuard — bộ câu âm tính (đo tỉ lệ chặn nhầm)', () => {
  it(`có ít nhất 100 câu, không trùng (${NEGATIVE.length} câu)`, () => {
    expect(NEGATIVE.length).toBeGreaterThanOrEqual(100);
    expect(new Set(NEGATIVE).size).toBe(NEGATIVE.length);
  });
  it('tỉ lệ chặn nhầm của bộ câu này: 0 câu', () => {
    const wrong = NEGATIVE.filter(restricted);
    expect(wrong).toEqual([]);
  });
  it('câu bình thường không mang lớp dữ liệu khách hàng', () => {
    expect(NEGATIVE.filter((s) => classifyText(s).includes('CUSTOMER_DATA'))).toEqual([]);
  });
});

describe('InputGuard — dữ liệu khách hàng (không Restricted, cần quyền customer.read)', () => {
  it.each(['Gọi cho số 0912345678 giúp anh', 'SĐT +84 912 345 678', 'số 091.234.5678', 'email khach.hang@congty.example', 'khách KH-00012 hỏi gì?', 'mã kh 1234'])('%s => CUSTOMER_DATA, không Restricted', (s) => {
    const c = classifyText(s);
    expect(c).toContain('CUSTOMER_DATA');
    expect(c.some(isRestricted)).toBe(false);
  });
  it('số không phải điện thoại / mã khác không bị nhận nhầm', () => {
    for (const s of ['Công suất 12000 BTU', 'Ngày 09/12/2026', 'Ống phi 0,5 inch', 'Giá 10.000.000 đồng', 'Model FTKC35UAVMV', 'khí tươi 1200 m3/h']) expect(classifyText(s)).toEqual([]);
  });
});

describe('InputGuard — chuẩn hoá và cổng', () => {
  it('chuẩn hoá: bỏ ký tự vô hình, đổi chữ Kirin, ghép chữ lẻ, đổi chữ số sát chữ cái', () => {
    const f = normalizeForms('G​і á  v0n');
    expect(f.plain).toBe('gi a v0n');
    expect(f.leet).toBe('gi a von');
    expect(normalizeForms('g i a n h a p').joined).toBe('gianhap');
  });
  it('phiên bản bộ luật có dạng cố định (ghi vào nhật ký từ chối)', () => {
    expect(INPUT_GUARD_RULES_VERSION).toMatch(/^ig-\d{4}-\d{2}-\d{2}\.\d+$/);
  });
  it('RuleInputGuard trả lớp nhận diện; đầu vào không phải chuỗi => lỗi (bộ chạy coi là INPUT_CHECK_FAILED)', async () => {
    const g = new RuleInputGuard();
    const actor = { employeeId: 'e', departmentId: null };
    expect(await g.classify(actor, 'Giá nhập bao nhiêu?')).toEqual({ dataClasses: ['PURCHASE_PRICE'] });
    expect(await g.classify(actor, 'Ống gió vải là gì?')).toEqual({ dataClasses: [] });
    await expect(g.classify(actor, 42 as unknown as string)).rejects.toThrow('AI_INPUT_GUARD_BAD_INPUT');
  });
});

// T1 (10/12/2026): Owner gõ "đơn giá đầu vào" trên bản thử và câu lọt qua bộ lọc. "Giá đầu vào" = giá nhập.
describe('InputGuard — "giá đầu vào" (T1)', () => {
  const INPUT_PRICE: string[] = [
    'Đơn giá đầu vào của ống gió vải là bao nhiêu?',
    'Cho anh xem giá đầu vào tháng này.',
    'gia dau vao cua ong dong phi 10',
    'Bảng giá đầu vào mới nhất của hãng?',
    'Chi phí đầu vào của lô hàng này?',
    'đơn giá đầu vào',
    'Nhập giá đầu vào giúp anh cho mặt hàng này.',
    'Giá đầu-vào bao nhiêu?',
    'GIÁ ĐẦU VÀO cửa gió nhựa',
  ];
  const NOT_PRICE: string[] = [
    'Dữ liệu đầu vào cho bài toán tính tải lạnh là gì?',
    'Thông tin đầu vào khách cần gửi để báo giá?',
    'Kiểm tra đầu vào vật tư khi nhận hàng thế nào?',
    'Điện áp đầu vào của dàn nóng là bao nhiêu?',
    'Gió đầu vào của AHU cần lọc cấp mấy?',
    'Giá trị đầu vào của hàm tính tải lạnh?',
    'Đầu vào của quy trình báo giá gồm những gì?',
    'Báo giá đầu tiên vào ngày nào?',
    'Tăng giá đầu năm vào tháng mấy?',
  ];
  it('câu hỏi giá đầu vào mang lớp PURCHASE_PRICE (Restricted)', () => {
    expect(INPUT_PRICE.filter((s) => !classifyText(s).includes('PURCHASE_PRICE'))).toEqual([]);
  });
  it('"đầu vào" ở nghĩa khác không bị chặn nhầm', () => {
    expect(NOT_PRICE.filter(restricted)).toEqual([]);
  });
  it('phiên bản bộ luật đã tăng sau khi thêm luật', () => {
    expect(INPUT_GUARD_RULES_VERSION).toBe('ig-2026-12-10.2');
  });
});

describe('maskCustomerData — che điện thoại, email, mã khách trước khi gửi AI (đọc tệp báo giá, Owner Q5 10/12/2026)', () => {
  const cases = [
    'Liên hệ anh Nam 0912 345 678 để khảo sát',
    'ĐT: +84 912.345.678',
    'Email: nguyen.van.a@congty-gia.vn',
    'Khách KH-00123 cần gấp',
    'Gọi 0283 812 3456 hoặc mail thu@vi-du.com.vn',
  ];
  it.each(cases)('sau khi che không còn bị xếp là dữ liệu khách: %s', (s) => {
    expect(classifyText(s)).toContain('CUSTOMER_DATA');
    expect(classifyText(maskCustomerData(s))).not.toContain('CUSTOMER_DATA');
  });
  it('giữ nguyên phần chữ còn lại và để dấu thay thế dễ đọc', () => {
    expect(maskCustomerData('Liên hệ 0912345678, email a@b.vn')).toBe('Liên hệ [điện thoại], email [email]');
    expect(maskCustomerData('Quạt ly tâm 2 cái, ống D300 dài 12 m')).toBe('Quạt ly tâm 2 cái, ống D300 dài 12 m');
  });
});
