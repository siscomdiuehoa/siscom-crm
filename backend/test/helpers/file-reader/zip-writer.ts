import * as zlib from 'node:zlib';

// Bộ ghi tệp nén tối thiểu cho bài kiểm của bộ đọc tệp (F-2). KHÔNG phải mã sản phẩm.
// Cho phép dựng cả các tệp sai có chủ ý: khai gian kích thước, đánh dấu mã hoá, trùng tên.

export interface ZipEntry {
  name: string;
  data?: Buffer | string;
  // Dữ liệu đã nén sẵn (deflate thô), dùng cho "bom nén" để không phải cấp phát hàng GB trong bài kiểm.
  precompressed?: { raw: Buffer; crc: number; size: number };
  store?: boolean;
  // Kích thước sau giải nén GHI TRONG MỤC LỤC (để khai gian).
  declaredSize?: number;
  encrypted?: boolean;
}

export function makeZip(entries: ZipEntry[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8');
    const plain = Buffer.isBuffer(e.data) ? e.data : Buffer.from(e.data ?? '', 'utf8');
    const method = e.store ? 0 : 8;
    const body = e.precompressed ? e.precompressed.raw : e.store ? plain : zlib.deflateRawSync(plain);
    const crc = e.precompressed ? e.precompressed.crc : zlib.crc32(plain);
    const size = e.declaredSize ?? (e.precompressed ? e.precompressed.size : plain.length);
    const flags = 0x0800 | (e.encrypted ? 1 : 0);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(0, 10);
    local.writeUInt32LE(crc >>> 0, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(size >>> 0, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(flags, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(0, 12);
    central.writeUInt32LE(crc >>> 0, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(size >>> 0, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, body);
    centrals.push(central, name);
    offset += 30 + name.length + body.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

// Nén một khúc lặp lại nhiều lần theo dòng chảy: kết quả nhỏ, sau giải nén rất lớn.
export function deflateRepeated(chunk: Buffer, times: number, raw = true): Promise<{ raw: Buffer; crc: number; size: number }> {
  return new Promise((resolve, reject) => {
    const z = raw ? zlib.createDeflateRaw({ level: 9 }) : zlib.createDeflate({ level: 9 });
    const out: Buffer[] = [];
    let crc = 0;
    let i = 0;
    z.on('data', (c: Buffer) => out.push(c));
    z.on('error', reject);
    z.on('end', () => resolve({ raw: Buffer.concat(out), crc, size: chunk.length * times }));
    const pump = (): void => {
      while (i < times) {
        i++;
        crc = zlib.crc32(chunk, crc);
        if (!z.write(chunk)) {
          z.once('drain', pump);
          return;
        }
      }
      z.end();
    };
    pump();
  });
}
