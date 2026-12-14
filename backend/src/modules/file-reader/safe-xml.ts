import { StringDecoder } from 'node:string_decoder';
import * as sax from 'sax';
import { LIMITS } from './limits';
import type { SafeZip } from './safe-zip';
import { ReadError } from './types';

// Đọc XML theo dòng chảy, không dựng cây (mục C.2.3):
//   - từ chối DOCTYPE, nên không có thực thể tự khai, không có XXE, không có "bom thực thể";
//   - trần độ sâu thẻ;
//   - XML sai cú pháp là tệp hỏng, không cố đọc tiếp.

export interface XmlHandlers {
  open?(name: string, attrs: Record<string, string>): void;
  close?(name: string): void;
  text?(text: string): void;
}

export interface XmlSink {
  write(chunk: Buffer): void;
  end(): void;
}

export function createXmlSink(handlers: XmlHandlers, maxDepth: number = LIMITS.maxXmlDepth): XmlSink {
  const parser = sax.parser(true, { trim: false, normalize: false, xmlns: false, position: false });
  const decoder = new StringDecoder('utf8');
  let depth = 0;
  parser.ondoctype = () => {
    throw new ReadError('XML_NOT_ALLOWED');
  };
  parser.onerror = () => {
    throw new ReadError('FILE_CORRUPT');
  };
  parser.onopentag = (node) => {
    if (++depth > maxDepth) throw new ReadError('XML_NOT_ALLOWED');
    handlers.open?.(node.name, node.attributes as Record<string, string>);
  };
  parser.onclosetag = (name) => {
    depth--;
    handlers.close?.(name);
  };
  parser.ontext = (text) => handlers.text?.(text);
  parser.oncdata = (text) => handlers.text?.(text);
  return {
    write: (chunk) => {
      const s = decoder.write(chunk);
      if (s) parser.write(s);
    },
    end: () => {
      const s = decoder.end();
      if (s) parser.write(s);
      parser.close();
    },
  };
}

export async function parseZipXml(zip: SafeZip, name: string, handlers: XmlHandlers): Promise<void> {
  const sink = createXmlSink(handlers);
  await zip.stream(name, (chunk) => sink.write(chunk));
  try {
    sink.end();
  } catch (error) {
    throw error instanceof ReadError ? error : new ReadError('FILE_CORRUPT');
  }
}
