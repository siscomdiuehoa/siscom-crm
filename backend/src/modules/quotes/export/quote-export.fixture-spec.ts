import { crc32, deflateSync, inflateRawSync } from 'node:zlib';
import type { ExportLine, ExportVersion } from './quote-export.layout';

// Dữ liệu GIẢ dùng chung cho bài kiểm Q9 / Q10 (tên đuôi -spec.ts: không vào bản build, jest không chạy như một bộ kiểm).

export const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(8), Buffer.from([0, 0, 0, 100, 0, 0, 0, 50]), Buffer.alloc(20)]);

export function unzip(buf: Buffer): Map<string, string> {
  const out = new Map<string, string>(); let p = 0;
  while (buf.readUInt32LE(p) === 0x04034b50) {
    const comp = buf.readUInt32LE(p + 18); const nameLen = buf.readUInt16LE(p + 26); const extra = buf.readUInt16LE(p + 28);
    const name = buf.subarray(p + 30, p + 30 + nameLen).toString('utf8'); const data = buf.subarray(p + 30 + nameLen + extra, p + 30 + nameLen + extra + comp);
    out.set(name, inflateRawSync(data).toString(name.endsWith('.png') ? 'latin1' : 'utf8')); p += 30 + nameLen + extra + comp;
  }
  return out;
}
export const item = (lineNo: number, o: Partial<ExportLine>): ExportLine => ({ lineNo, kind: 'ITEM', description: '', unit: 'Bộ', note: null, extra: null, quantity: '1', unitPriceVnd: '0', vatPercent: 10, amountVnd: '0', ...o });
export const sec = (lineNo: number, description: string, sectionLevel: number | null): ExportLine => ({ lineNo, kind: 'SECTION', description, unit: null, note: null, extra: null, quantity: null, unitPriceVnd: null, vatPercent: null, amountVnd: null, sectionLevel });

// Báo giá kiểu bảng giá VRV giả: VAT theo dòng (10 % và 8 %), hai cột riêng, nội dung độc hại.
export function fakeVrv(status = 'SENT'): ExportVersion & { lines: ExportLine[] } {
  const lines: ExportLine[] = [
    sec(1, 'Hệ thống điều hoà thử', 1), sec(2, 'Dàn nóng thử, Model:', 2),
    item(3, { description: 'MODEL-A1', priceKey: 'm:A1', quantity: '2', unitPriceVnd: '12345679', amountVnd: '24691358', vatPercent: 10, extra: { kw: '14.0', origin: 'Thái Lan' } }),
    sec(4, 'Dàn lạnh thử:', 2), sec(5, 'Loại giấu trần thử', 3),
    item(6, { description: 'MODEL-B2', priceKey: 'm:B2', quantity: '1.5', unitPriceVnd: '3333333', amountVnd: '5000000', vatPercent: 10, extra: { kw: '9.0', origin: 'Việt Nam' } }),
    item(7, { description: 'Điều khiển dây thử', priceKey: 'm:C3', quantity: '3', unitPriceVnd: '777777', amountVnd: '2333331', vatPercent: 8, note: '=1+1' }),
    item(8, { description: '+HYPERLINK("http://x")', quantity: '1', unitPriceVnd: '1001', amountVnd: '1001', vatPercent: 10, note: '@SUM(A1)' }),
  ];
  // Tổng theo đúng quy tắc máy chủ (quotes.money.ts): VAT làm tròn trên từng mức.
  const base10 = 24691358n + 5000000n + 1001n; const base8 = 2333331n;
  const vat10 = (base10 * 10n + 50n) / 100n; const vat8 = (base8 * 8n + 50n) / 100n;
  return {
    versionNo: 2, status, codeSnapshot: 'BG-0099', printTemplate: 'siscom-pl1', title: 'BÁO GIÁ THỬ', columns: [{ key: 'kw', label: 'Công suất', unit: 'kW' }, { key: 'origin', label: 'Xuất xứ' }],
    vatMode: 'LINE', quoteDate: '2026-12-14', validUntil: '2026-12-29', projectName: 'Dự án thử', intro: null, terms: 'Điều khoản thử 1\nĐiều khoản thử 2', paymentInfo: null,
    client: { name: 'Khách thử', company: 'Công ty thử', phone: '0900000000', email: 'khach@example.test', address: 'Địa chỉ thử' },
    quoter: { name: 'Người lập thử', title: 'Kinh doanh', phone: '0911111111', email: 'nv@example.test' },
    subtotalVnd: String(base10 + base8), base8Vnd: String(base8), base10Vnd: String(base10), vat8Vnd: String(vat8), vat10Vnd: String(vat10), totalVnd: String(base10 + base8 + vat8 + vat10),
    lines,
  };
}


// PNG hợp lệ 2 x 2 điểm màu đỏ — ảnh thử thay con dấu (con dấu thật không nằm trong repo).
export function tinyPng(): Buffer {
  const chunk = (type: string, data: Buffer) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type, 'latin1'), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(2, 0); ihdr.writeUInt32BE(2, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.from([0, 255, 0, 0, 255, 0, 0, 0, 255, 0, 0, 255, 0, 0]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
