// Báo giá — con dấu công ty trên bản in (docs/QUOTES_DESIGN.md mục 30). Ảnh KHÔNG nằm trong mã nguồn: máy chủ đọc từ tệp do biến môi trường chỉ tới.
import { SEAL_MAX_BYTES, loadCompanySeal, sealDataUrl } from './quotes.seal';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('xyz')]);

describe('con dấu công ty', () => {
  it('tệp PNG hợp lệ => chuỗi data URL; không phải PNG / rỗng / quá lớn => null', () => {
    expect(sealDataUrl(PNG)).toBe('data:image/png;base64,' + PNG.toString('base64'));
    expect(sealDataUrl(Buffer.from('<svg onload=x>'))).toBeNull();
    expect(sealDataUrl(null)).toBeNull();
    expect(sealDataUrl(Buffer.concat([PNG, Buffer.alloc(SEAL_MAX_BYTES)]))).toBeNull();
  });
  it('chưa cấu hình đường dẫn => null và KHÔNG đọc tệp; có đường dẫn => đọc đúng tệp đó; đọc lỗi => null (bản in vẫn chạy, chỉ thiếu con dấu)', async () => {
    const read = jest.fn(async () => PNG);
    expect(await loadCompanySeal(undefined, read)).toBeNull();
    expect(await loadCompanySeal('  ', read)).toBeNull();
    expect(read).not.toHaveBeenCalled();
    expect(await loadCompanySeal('/x/seal.png', read)).toBe(sealDataUrl(PNG));
    expect(read).toHaveBeenCalledWith('/x/seal.png');
    expect(await loadCompanySeal('/x/missing.png', async () => { throw new Error('ENOENT'); })).toBeNull();
  });
});
