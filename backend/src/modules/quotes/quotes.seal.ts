import { readFile } from 'node:fs/promises';

// Báo giá — con dấu công ty trên bản in (docs/QUOTES_DESIGN.md mục 30). Repo là CÔNG KHAI nên ảnh con dấu / chữ ký KHÔNG nằm trong mã nguồn:
// người vận hành đặt tệp PNG trên máy chủ và trỏ biến môi trường QUOTE_SEAL_FILE tới nó. Chưa cấu hình / tệp hỏng => không có con dấu, bản in vẫn chạy.
export const SEAL_ENV = 'QUOTE_SEAL_FILE';
export const SEAL_MAX_BYTES = 600 * 1024;
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// Chỉ nhận PNG (kiểm chữ ký đầu tệp) trong giới hạn kích thước — không bao giờ trả nội dung tệp loại khác ra ngoài.
export function sealDataUrl(bytes: Buffer | null): string | null {
  if (!bytes || bytes.length <= PNG_MAGIC.length || bytes.length > SEAL_MAX_BYTES || !bytes.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC)) return null;
  return 'data:image/png;base64,' + bytes.toString('base64');
}

export async function loadCompanySeal(path: string | undefined = process.env[SEAL_ENV], read: (p: string) => Promise<Buffer> = readFile): Promise<string | null> {
  const p = (path ?? '').trim();
  if (!p) return null;
  try { return sealDataUrl(await read(p)); } catch { return null; }
}
