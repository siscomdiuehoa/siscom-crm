import { DomainException } from '../../../common/errors/domain.exception';
import type { RequestCtx } from '../../../common/auth/actor';
import type { Extract } from '../../file-reader';
import { QuoteFileAiService } from './quote-file-ai.service';

// Dịch vụ nối cổng kiểm Phần C với Agent bán hàng (Owner "Theo đề xuất" 10/12/2026, chỉ bản thử).
const ctx = { actor: { employeeId: 'e1' }, requestId: 'r1' } as unknown as RequestCtx;
const extract: Extract = {
  version: 1, kind: 'xlsx', sha256: 'x', warnings: [],
  blocks: [{
    id: 't1', type: 'table', source: { sheet: 'Yêu cầu' }, columnCount: 4, headerRows: [2],
    columns: [
      { col: 0, header: 'Tên hàng', cls: 'allowed', role: 'description' },
      { col: 1, header: 'ĐVT', cls: 'allowed', role: 'unit' },
      { col: 2, header: 'Số lượng', cls: 'allowed', role: 'quantity' },
      { col: 3, header: 'Đơn giá', cls: 'money' },
    ],
    rows: [
      { n: 1, cells: [{ col: 0, text: 'Công ty TNHH Mẫu - ĐT 0901 234 567', rawType: 'string' }] },
      { n: 2, cells: [{ col: 0, text: 'Tên hàng', rawType: 'string' }] },
      { n: 3, cells: [{ col: 0, text: 'Ống gió vải D400', rawType: 'string' }, { col: 1, text: 'm', rawType: 'string' }, { col: 2, text: '120', rawType: 'number' }, { col: 3, text: '150000', rawType: 'number' }] },
    ],
  }],
};
const body = (selection: Record<string, unknown> = {}) => ({ readId: 'id-1', selection: { confirmRfq: true, extraColumns: {}, texts: ['t1#1'], ...selection }, context: { templates: [{ id: 'tpl-a', name: 'Ống gió vải' }], templateId: 'tpl-a', columns: [] } });

function make(replies: string[]) {
  const sent: string[] = [];
  const files = { extractFor: jest.fn(() => extract), aiAllowed: jest.fn(() => true) };
  const chat = {
    createConversation: jest.fn(async () => ({ id: `c${sent.length}`, agentCode: 'sales', createdAt: new Date() })),
    sendMessage: jest.fn(async (_c: RequestCtx, _id: string, text: string) => { sent.push(text); return { runId: 'run', text: replies[sent.length - 1] ?? '', truncated: false, dataClasses: [] }; }),
  };
  const svc = new QuoteFileAiService(files as never, chat as never);
  return { svc, files, chat, sent };
}

describe('QuoteFileAiService', () => {
  it('xem trước: đúng nội dung sẽ gửi (đã che, không cột giá), không gọi AI', () => {
    const { svc, chat } = make([]);
    const r = svc.preview(ctx, body({ confirmRfq: false }));
    expect(r.units.map((u) => u.text)).toEqual(['Công ty TNHH Mẫu - ĐT [điện thoại]', 'Tên hàng=Ống gió vải D400 | ĐVT=m | Số lượng=120']);
    expect(r).toMatchObject({ messages: 1, truncated: false, counts: { rows: 1, texts: 1, lockedColumns: 1 } });
    expect(chat.createConversation).not.toHaveBeenCalled();
  });

  it('gửi AI: phải xác nhận là tệp yêu cầu báo giá', async () => {
    const { svc, chat } = make([]);
    await expect(svc.suggest(ctx, body({ confirmRfq: false }))).rejects.toMatchObject({ code: 'QUOTE_FILE_NOT_CONFIRMED' });
    expect(chat.sendMessage).not.toHaveBeenCalled();
  });

  it('gửi AI: mỗi phần một cuộc trò chuyện mới của Agent bán hàng; trả gợi ý đã đối chiếu', async () => {
    const { svc, chat, sent } = make(['{"congTy":"Công ty TNHH Mẫu","hangMuc":"Ống gió vải","loai":"tpl-a","dong":[{"nguon":2,"noiDung":"Ống gió vải D400","dvt":"m","sl":"120"}]}']);
    const r = await svc.suggest(ctx, body());
    expect(chat.createConversation).toHaveBeenCalledWith(ctx, 'sales');
    expect(sent).toHaveLength(1);
    expect(sent[0]).not.toMatch(/0901|150000|Đơn giá=/);
    expect(r).toMatchObject({ head: { clientCompany: 'Công ty TNHH Mẫu' }, itemName: 'Ống gió vải', templateId: 'tpl-a', messages: 1, failedMessages: 0 });
    expect(r.lines).toEqual([{ kind: 'ITEM', description: 'Ống gió vải D400', unit: 'm', quantity: '120', note: '', extra: {}, source: 2 }]);
  });

  it('AI trả lời sai dạng: báo lỗi', async () => {
    const { svc } = make(['xin lỗi, tôi không làm được']);
    await expect(svc.suggest(ctx, body())).rejects.toMatchObject({ code: 'AI_REPLY_INVALID' });
  });

  it('dữ liệu gửi lên sai dạng: 400', () => {
    const { svc } = make([]);
    expect(() => svc.preview(ctx, { readId: 'id-1', selection: 'x' })).toThrow(expect.objectContaining({ code: 'BAD_REQUEST' }));
    expect(() => svc.preview(ctx, { ...body(), context: { templates: 'x' } })).toThrow(expect.objectContaining({ code: 'BAD_REQUEST' }));
  });

  it('cột giá bị chọn gửi: từ chối (C.1.6)', () => {
    const { svc } = make([]);
    expect(() => svc.preview(ctx, body({ extraColumns: { t1: [3] } }))).toThrow(expect.objectContaining({ code: 'QUOTE_FILE_LOCKED_COLUMN' }));
  });

  it('mỗi người một lượt gửi AI một lúc', async () => {
    let release: (v: unknown) => void = () => undefined;
    const { svc, chat } = make([]);
    chat.sendMessage.mockImplementationOnce(() => new Promise((res) => { release = res; }) as never);
    const first = svc.suggest(ctx, body());
    await new Promise((r) => setImmediate(r));
    await expect(svc.suggest(ctx, body())).rejects.toMatchObject({ code: 'QUOTE_FILE_AI_IN_PROGRESS' });
    release({ runId: 'x', text: '{"dong":[]}', truncated: false, dataClasses: [] });
    await expect(first).resolves.toMatchObject({ lines: [] });
  });
});

describe('QuoteFileAiService — người gọi không được dùng AI (vd. Kinh doanh trong tuần đầu production)', () => {
  it('xem trước và gửi đều 404, không đọc bản trích, không gọi AI', async () => {
    const { svc, files, chat } = make([]);
    files.aiAllowed.mockReturnValue(false);
    expect(() => svc.preview(ctx, body())).toThrow(DomainException);
    await expect(svc.suggest(ctx, body())).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(files.extractFor).not.toHaveBeenCalled();
    expect(chat.sendMessage).not.toHaveBeenCalled();
  });
});
