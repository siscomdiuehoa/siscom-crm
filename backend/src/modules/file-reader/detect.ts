// Nhận diện loại tệp bằng nội dung, không tin đuôi tệp (Phần A mục 5).

export type Container = 'zip' | 'pdf' | 'ole-encrypted' | 'ole' | 'unknown';

const OLE_MAGIC = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
// Tệp Office đặt mật khẩu là một gói OLE có luồng tên "EncryptedPackage" (tên lưu dạng UTF-16LE).
const ENCRYPTED_PACKAGE = Buffer.from('EncryptedPackage', 'utf16le');

export function detectContainer(buf: Buffer): Container {
  if (buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && (buf[2] === 0x03 || buf[2] === 0x05) && (buf[3] === 0x04 || buf[3] === 0x06)) {
    return 'zip';
  }
  if (buf.subarray(0, 1024).includes('%PDF-')) return 'pdf';
  if (buf.length >= 8 && buf.subarray(0, 8).equals(OLE_MAGIC)) {
    return buf.includes(ENCRYPTED_PACKAGE) ? 'ole-encrypted' : 'ole';
  }
  return 'unknown';
}
