import type { RequestCtx } from '../../../common/auth/actor';
import { classifyText } from '../guard/rules';
import { IMAGE_LIMITS, checkImage, imagePrompt, inspectImage, suggestionFromImage } from './image';
import type { PromptContext } from './prompt';
import { QuoteFileAiService } from './quote-file-ai.service';

// AI đọc ẢNH yêu cầu báo giá (Owner chốt 22/12/2026: "Phần ảnh thì viết cho AI đọc").

const u32 = (n: number): Buffer => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
export const png = (w: number, h: number, pad = 0): Buffer =>
  Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), u32(13), Buffer.from('IHDR'), u32(w), u32(h), Buffer.from([8, 2, 0, 0, 0]), u32(0), Buffer.alloc(pad)]);
const jpeg = (w: number, h: number): Buffer =>
  Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), Buffer.from('JFIF\0'), Buffer.alloc(9),
    Buffer.from([0xff, 0xdb, 0x00, 0x04, 0x00, 0x00]),
    Buffer.from([0xff, 0xc2, 0x00, 0x11, 0x08, h >> 8, h & 255, w >> 8, w & 255, 0x03]), Buffer.alloc(9), Buffer.from([0xff, 0xd9]),
  ]);
const webpX = (w: number, h: number): Buffer => {
  const dims = Buffer.alloc(6); dims.writeUIntLE(w - 1, 0, 3); dims.writeUIntLE(h - 1, 3, 3);
  return Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8X'), Buffer.from([10, 0, 0, 0]), Buffer.alloc(4), dims]);
};
const ctxP: PromptContext = { templates: [{ id: 'tpl-a', name: 'Cửa gió nhựa' }, { id: 'tpl-b', name: 'Ống gió vải' }], templateId: 'tpl-a', columns: [{ key: 'kichThuoc', label: 'Kích thước' }] };

describe('inspectImage / checkImage', () => {
  it('nhận PNG, JPEG, WEBP theo chữ ký đầu tệp và đọc kích thước', () => {
    expect(inspectImage(png(800, 600))).toEqual({ mediaType: 'image/png', width: 800, height: 600 });
    expect(inspectImage(jpeg(1200, 900))).toEqual({ mediaType: 'image/jpeg', width: 1200, height: 900 });
    expect(inspectImage(webpX(640, 480))).toEqual({ mediaType: 'image/webp', width: 640, height: 480 });
  });
  it('không phải ảnh, ảnh cụt, loại khác (GIF, SVG, PDF): không nhận', () => {
    for (const b of [Buffer.from('GIF89a' + 'x'.repeat(40)), Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), Buffer.from('%PDF-1.7'), png(800, 600).subarray(0, 20), Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(0)]) {
      expect(inspectImage(b)).toBeNull();
      expect(checkImage(b)).toEqual({ ok: false, code: 'IMAGE_UNSUPPORTED' });
    }
  });
  it('giới hạn dung lượng và kích thước', () => {
    expect(checkImage(png(800, 600))).toMatchObject({ ok: true, image: { mediaType: 'image/png', width: 800, height: 600 } });
    expect(checkImage(png(800, 600, IMAGE_LIMITS.maxBytes))).toEqual({ ok: false, code: 'IMAGE_TOO_LARGE' });
    expect(checkImage(png(IMAGE_LIMITS.maxSide + 1, 600))).toEqual({ ok: false, code: 'IMAGE_TOO_BIG' });
    expect(checkImage(png(800, IMAGE_LIMITS.minSide - 1))).toEqual({ ok: false, code: 'IMAGE_TOO_SMALL' });
  });
});

describe('imagePrompt', () => {
  it('đủ ngắn cho một câu hỏi và không có từ nào làm bộ chặn đầu vào xếp loại cấm', () => {
    const t = imagePrompt(ctxP);
    expect(t.length).toBeLessThan(8_000);
    expect(classifyText(t)).toEqual([]);
    expect(t).toContain('L1: Cửa gió nhựa');
    expect(t).toContain('kichThuoc: Kích thước');
    expect(t).not.toContain('tpl-a');
  });
});

describe('suggestionFromImage', () => {
  it('lấy ô đầu trang, hạng mục, loại, dòng hàng; số nguồn là thứ tự dòng AI trả', () => {
    const s = suggestionFromImage({ khachHang: 'Anh Minh', congTy: 'Công ty TNHH Mẫu', duAn: 'Nhà xưởng A', diaChi: 'KCN Mẫu', hangMuc: 'Cửa gió', loai: 'L2',
      dong: [{ nhom: true, noiDung: 'Tầng 1' }, { noiDung: 'Cửa gió AMS-NB-W10 800x95', dvt: 'cái', sl: '12', ghiChu: 'màu trắng', cot: { kichThuoc: '800x95', la: 'x' } }] }, ctxP);
    expect(s.head).toEqual({ clientName: 'Anh Minh', clientCompany: 'Công ty TNHH Mẫu', projectName: 'Nhà xưởng A', clientAddress: 'KCN Mẫu' });
    expect(s).toMatchObject({ itemName: 'Cửa gió', templateId: 'tpl-b', issues: [] });
    expect(s.lines).toEqual([
      { kind: 'SECTION', description: 'Tầng 1', unit: '', quantity: '', note: '', extra: {}, source: 1 },
      { kind: 'ITEM', description: 'Cửa gió AMS-NB-W10 800x95', unit: 'cái', quantity: '12', note: 'màu trắng', extra: { kichThuoc: '800x95' }, source: 2 },
    ]);
  });
  it('không nhận số tiền, từ cấm, số lượng không phải số, tên chính công ty mình', () => {
    const s = suggestionFromImage({ congTy: 'Công ty SISCOM', dong: [
      { noiDung: 'Cửa gió A', sl: 'khoảng chục', ghiChu: 'đơn giá 150.000 đ' },
      { noiDung: 'Giá vốn 1.200.000 đ' },
      { noiDung: '' },
      'rác',
    ] }, ctxP);
    expect(s.head.clientCompany).toBeUndefined();
    expect(s.lines).toEqual([{ kind: 'ITEM', description: 'Cửa gió A', unit: '', quantity: '', note: '', extra: {}, source: 1 }]);
    expect(s.issues).toEqual([{ source: 1, code: 'MONEY_REMOVED' }, { source: 2, code: 'MONEY_REMOVED' }]);
  });
  it('tối đa 300 dòng', () => {
    expect(suggestionFromImage({ dong: Array.from({ length: 400 }, (_, i) => ({ noiDung: 'Hàng ' + i })) }, ctxP).lines).toHaveLength(300);
  });
});

describe('QuoteFileAiService.suggestFromImage', () => {
  const ctx = { actor: { employeeId: 'e1' }, requestId: 'r1' } as unknown as RequestCtx;
  const fields = (o: Record<string, unknown> = {}) => ({ confirm: 'true', context: JSON.stringify({ templates: ctxP.templates, templateId: 'tpl-a', columns: ctxP.columns }), ...o });
  function make(reply: string, allowed = true) {
    const files = { imageAllowed: jest.fn(() => allowed), aiAllowed: jest.fn(() => true), extractFor: jest.fn() };
    const chat = {
      createConversation: jest.fn(async () => ({ id: 'c1', agentCode: 'sales', createdAt: new Date() })),
      sendMessage: jest.fn(async (..._a: unknown[]) => ({ runId: 'run', text: reply, truncated: false, dataClasses: [] })),
    };
    return { svc: new QuoteFileAiService(files as never, chat as never), files, chat };
  }
  const file = { buffer: png(800, 600), size: 33 };

  it('gửi lời dẫn kèm đúng một ảnh (base64) cho Agent bán hàng trong cuộc trò chuyện mới; trả gợi ý', async () => {
    const { svc, chat } = make('{"hangMuc":"Cửa gió","dong":[{"noiDung":"Cửa gió A","dvt":"cái","sl":"3"}]}');
    const r = await svc.suggestFromImage(ctx, file, fields());
    expect(chat.createConversation).toHaveBeenCalledWith(ctx, 'sales');
    const [, , text, images] = chat.sendMessage.mock.calls[0] as [unknown, string, string, { mediaType: string; data: string }[]];
    expect(text).toBe(imagePrompt(ctxP));
    expect(images).toEqual([{ mediaType: 'image/png', data: file.buffer.toString('base64') }]);
    expect(r).toMatchObject({ itemName: 'Cửa gió', fromImage: true, messages: 1, failedMessages: 0, truncated: false });
    expect(r.lines).toHaveLength(1);
  });
  it('công tắc ảnh tắt hoặc người gọi không được dùng: 404, không gọi AI', async () => {
    const { svc, chat } = make('{}', false);
    await expect(svc.suggestFromImage(ctx, file, fields())).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(chat.sendMessage).not.toHaveBeenCalled();
  });
  it('chưa xác nhận: từ chối, không gọi AI', async () => {
    const { svc, chat } = make('{}');
    await expect(svc.suggestFromImage(ctx, file, fields({ confirm: 'false' }))).rejects.toMatchObject({ code: 'QUOTE_FILE_NOT_CONFIRMED' });
    await expect(svc.suggestFromImage(ctx, file, fields({ confirm: undefined }))).rejects.toMatchObject({ code: 'QUOTE_FILE_NOT_CONFIRMED' });
    expect(chat.sendMessage).not.toHaveBeenCalled();
  });
  it('tệp không phải ảnh được nhận, thiếu tệp, ngữ cảnh sai dạng: từ chối, không gọi AI', async () => {
    const { svc, chat } = make('{}');
    await expect(svc.suggestFromImage(ctx, { buffer: Buffer.from('%PDF-1.7'), size: 8 }, fields())).rejects.toMatchObject({ code: 'IMAGE_UNSUPPORTED' });
    await expect(svc.suggestFromImage(ctx, undefined, fields())).rejects.toMatchObject({ code: 'FILE_MISSING' });
    await expect(svc.suggestFromImage(ctx, file, fields({ context: '{không phải JSON' }))).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await expect(svc.suggestFromImage(ctx, file, fields({ context: JSON.stringify({ templates: 'x' }) }))).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    expect(chat.sendMessage).not.toHaveBeenCalled();
  });
  it('AI trả lời sai dạng: báo lỗi', async () => {
    const { svc } = make('xin lỗi');
    await expect(svc.suggestFromImage(ctx, file, fields())).rejects.toMatchObject({ code: 'AI_REPLY_INVALID' });
  });
});
