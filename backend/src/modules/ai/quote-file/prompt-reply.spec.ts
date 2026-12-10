import { classifyText } from '../guard/rules';
import type { SendUnit } from './gate';
import { buildPrompts, MAX_MESSAGE_CHARS, parseContext, type PromptContext } from './prompt';
import { mergeReplies, parseReply } from './reply';

// AI đọc tệp trong trang Tạo báo giá (Owner "Theo đề xuất" 10/12/2026): soạn tin gửi AI và đọc / đối chiếu câu trả lời.
const unit = (no: number, text: string, numbers: string[] = [], kind: 'row' | 'text' = 'row'): SendUnit => ({ no, ref: `t1#${no}`, kind, section: 'Bảng "Yêu cầu"', text, numbers });
const ctx: PromptContext = { templates: [{ id: 'tpl-ogv', name: 'Ống gió vải' }, { id: 'tpl-chung', name: 'Báo giá chung' }], templateId: 'tpl-chung', columns: [{ key: 'diameter', label: 'Đường kính' }] };

describe('parseContext', () => {
  it('nhận danh sách loại báo giá và cột riêng hợp lệ', () => {
    expect(parseContext({ templates: [{ id: 'a-1', name: 'A' }], templateId: 'a-1', columns: [{ key: 'k1', label: 'Cột' }] })).toEqual({ templates: [{ id: 'a-1', name: 'A' }], templateId: 'a-1', columns: [{ key: 'k1', label: 'Cột' }] });
    expect(parseContext({})).toEqual({ templates: [], templateId: null, columns: [] });
  });
  it.each([{ templates: 'x' }, { templates: [{ id: 'a b', name: 'A' }] }, { columns: [{ key: 'k-1', label: 'x' }] }, { templates: Array(31).fill({ id: 'a', name: 'A' }) }])('từ chối dạng sai %#', (b) => {
    expect(parseContext(b)).toBeNull();
  });
});

describe('buildPrompts', () => {
  it('lời dẫn không chạm bộ chặn đầu vào AI và mỗi tin không quá giới hạn', () => {
    const units = [unit(1, 'Công ty: Công ty TNHH Mẫu', [], 'text'), ...Array.from({ length: 60 }, (_, i) => unit(i + 2, `STT=${i + 1} | Tên hàng=Ống gió vải D${300 + i} | ĐVT=m | Số lượng=${10 + i}`, [String(10 + i)]))];
    const r = buildPrompts(units, ctx);
    expect(r.messages.length).toBe(3);
    for (const m of r.messages) {
      expect(m.text.length).toBeLessThanOrEqual(MAX_MESSAGE_CHARS);
      expect(classifyText(m.text)).toEqual([]);
    }
    expect(r.messages[0].text).toContain('[1] Công ty: Công ty TNHH Mẫu');
    expect(r.messages[0].text).toContain('tpl-ogv: Ống gió vải');
    expect(r.messages[0].text).toContain('diameter: Đường kính');
    expect(r.messages[1].units[0].no).toBe(r.messages[0].units[r.messages[0].units.length - 1].no + 1);
    expect(r.truncated).toBe(false);
  });
  it('quá nhiều dòng: cắt và báo', () => {
    const units = Array.from({ length: 400 }, (_, i) => unit(i + 1, `Tên hàng=Hàng ${i} | Số lượng=1`, ['1']));
    const r = buildPrompts(units, ctx);
    expect(r.messages.length).toBe(6);
    expect(r.truncated).toBe(true);
  });
});

describe('parseReply', () => {
  it('đọc JSON, kể cả khi bọc trong khối mã hoặc có chữ thừa', () => {
    expect(parseReply('```json\n{"congTy":"A","dong":[]}\n```')).toMatchObject({ congTy: 'A', dong: [] });
    expect(parseReply('Đây: {"duAn":"B"} xong')).toMatchObject({ duAn: 'B' });
    expect(parseReply('không có JSON')).toBeNull();
    expect(parseReply('{"dong": "x"}')).toBeNull();
  });
});

describe('mergeReplies', () => {
  const units = [unit(1, 'Công ty: Công ty TNHH Mẫu', [], 'text'), unit(2, 'STT=1 | Tên hàng=Ống gió vải D400 | ĐVT=m | Số lượng=120', ['120']), unit(3, 'STT=2 | Tên hàng=Co 90 độ D400 | ĐVT=cái | Số lượng=1.200', ['1.200'])];
  it('ghép ô đầu trang, dòng hàng theo nguồn, loại báo giá phải nằm trong danh sách', () => {
    const r = mergeReplies([{ units, reply: { khachHang: 'Anh Thử', congTy: 'Công ty TNHH Mẫu', duAn: '', diaChi: 'KCN Thử', hangMuc: 'Ống gió vải xưởng 2', loai: 'tpl-ogv', dong: [
      { nguon: 2, noiDung: 'Ống gió vải D400', dvt: 'm', sl: '120', ghiChu: '', cot: { diameter: '400', hack: 'x' } },
      { nguon: 3, noiDung: 'Co 90 độ D400', dvt: 'cái', sl: '1200' },
    ] } }], ctx);
    expect(r.head).toEqual({ clientName: 'Anh Thử', clientCompany: 'Công ty TNHH Mẫu', clientAddress: 'KCN Thử' });
    expect(r.itemName).toBe('Ống gió vải xưởng 2');
    expect(r.templateId).toBe('tpl-ogv');
    expect(r.lines).toEqual([
      { kind: 'ITEM', description: 'Ống gió vải D400', unit: 'm', quantity: '120', note: '', extra: { diameter: '400' }, source: 2 },
      { kind: 'ITEM', description: 'Co 90 độ D400', unit: 'cái', quantity: '1200', note: '', extra: {}, source: 3 },
    ]);
    expect(r.issues).toEqual([]);
  });
  it('số lượng không có trong dòng nguồn: để trống và báo; dòng không khớp nguồn bị bỏ; không nhận tiền', () => {
    const r = mergeReplies([{ units, reply: { loai: 'khong-co', dong: [
      { nguon: 2, noiDung: 'Ống gió vải D400', dvt: 'm', sl: '125' },
      { nguon: 9, noiDung: 'Hàng bịa' },
      { nguon: 3, noiDung: 'Máy lạnh trung tâm' },
      { nguon: 2, noiDung: 'Ống gió vải D400', ghiChu: 'Đơn giá 150.000 đ' },
      { nguon: 2, nhom: true, noiDung: 'PHẦN ỐNG GIÓ VẢI' },
    ] } }], ctx);
    expect(r.templateId).toBeNull();
    expect(r.lines.map((l) => [l.description, l.quantity, l.note, l.kind])).toEqual([['Ống gió vải D400', '', '', 'ITEM'], ['Ống gió vải D400', '', '', 'ITEM'], ['PHẦN ỐNG GIÓ VẢI', '', '', 'SECTION']]);
    expect(r.issues).toEqual([{ source: 2, code: 'QTY_MISMATCH' }, { source: 9, code: 'NO_SOURCE' }, { source: 3, code: 'NOT_IN_SOURCE' }, { source: 2, code: 'MONEY_REMOVED' }]);
  });
  it('ô đầu trang lấy từ phần đầu tiên có giá trị; chữ bị che không được dùng', () => {
    const r = mergeReplies([{ units, reply: { congTy: '', diaChi: '[điện thoại]', dong: [] } }, { units, reply: { congTy: 'Công ty B', dong: [] } }], ctx);
    expect(r.head).toEqual({ clientCompany: 'Công ty B' });
  });
});
