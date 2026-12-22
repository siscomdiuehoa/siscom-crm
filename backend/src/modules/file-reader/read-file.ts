import { detectContainer } from './detect';
import { readDocx } from './docx/docx-reader';
import { LIMITS } from './limits';
import { openSafeZip } from './safe-zip';
import { ReadError } from './types';
import { readXls } from './xls/xls-reader';
import { readXlsx } from './xlsx/xlsx-reader';
import type { ExtractBody } from './xlsx/xlsx-reader';

// Điểm vào của bộ đọc: thuần mã, không gọi mạng, không đụng cơ sở dữ liệu (Phần A mục 4, phần A).
// Trong sản phẩm, hàm này chỉ chạy bên trong tiến trình con (mục C.2.1). Không gọi thẳng từ mã phục vụ yêu cầu.
// opts.formulas: trả kèm nội dung công thức của ô Excel (mặc định tắt; đường đọc tệp của khách không bật).
export interface ReadOptions { formulas?: boolean }
export async function readFileBuffer(buf: Buffer, opts: ReadOptions = {}): Promise<ExtractBody> {
  if (buf.length === 0) throw new ReadError('FILE_EMPTY');
  if (buf.length > LIMITS.maxFileBytes) throw new ReadError('FILE_TOO_LARGE');
  switch (detectContainer(buf)) {
    case 'zip': {
      const zip = await openSafeZip(buf);
      try {
        if (zip.has('xl/workbook.xml')) return await readXlsx(zip, { formulas: opts.formulas === true });
        if (zip.has('word/document.xml')) return await readDocx(zip);
        throw new ReadError('UNSUPPORTED_TYPE');
      } finally {
        zip.close();
      }
    }
    case 'pdf': {
      // Nạp muộn để gói PDF (chỉ-ESM) không bị kéo vào khi chỉ đọc Excel / Word.
      const mod = require('./pdf/pdf-reader') as typeof import('./pdf/pdf-reader');
      return mod.readPdf(buf);
    }
    case 'ole':
      // Gói OLE không mật khẩu: chỉ đọc khi là sổ làm việc Excel đời cũ; Word .doc và loại khác bị từ chối ở trong.
      return readXls(buf);
    case 'ole-encrypted':
      throw new ReadError('PASSWORD_PROTECTED');
    default:
      throw new ReadError('UNSUPPORTED_TYPE');
  }
}
