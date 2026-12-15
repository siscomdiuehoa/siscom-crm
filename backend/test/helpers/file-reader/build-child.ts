import * as fs from 'node:fs';
import * as path from 'node:path';
import * as ts from 'typescript';

// Dịch mã của bộ đọc tệp sang JavaScript vào một thư mục tạm, để bài kiểm khởi chạy được TIẾN TRÌNH CON THẬT
// mà không cần đổi cấu hình Jest và không cần chạy build trước (mục C.5, K4). KHÔNG phải mã sản phẩm.
// Thư mục tạm nằm trong node_modules/.cache nên Node vẫn tìm thấy yauzl, sax, unpdf của backend.

const BACKEND = path.resolve(__dirname, '..', '..', '..');
const SRC = path.join(BACKEND, 'src', 'modules', 'file-reader');
const OUT = path.join(BACKEND, 'node_modules', '.cache', 'siscom-file-reader-test');

let built: string | undefined;

function walk(dir: string, rel = ''): string[] {
  return fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).flatMap((e) => {
    const r = path.join(rel, e.name);
    if (e.isDirectory()) return walk(dir, r);
    return e.name.endsWith('.ts') && !e.name.endsWith('.spec.ts') ? [r] : [];
  });
}

// Trả về đường dẫn tệp main.js của tiến trình con đã dịch.
export function buildChild(): string {
  if (built) return built;
  for (const rel of walk(SRC)) {
    const out = path.join(OUT, rel.replace(/\.ts$/, '.js'));
    fs.mkdirSync(path.dirname(out), { recursive: true });
    const js = ts.transpileModule(fs.readFileSync(path.join(SRC, rel), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText;
    fs.writeFileSync(out, js);
  }
  built = path.join(OUT, 'child', 'main.js');
  return built;
}

// Tiến trình con đã qua bước build thật của dự án (dist/), nếu có. Trên CI bước build chạy trước bài kiểm.
export function distChild(): string | undefined {
  const p = path.join(BACKEND, 'dist', 'modules', 'file-reader', 'child', 'main.js');
  return fs.existsSync(p) ? p : undefined;
}

// Tiến trình con giả cho các ca không dựng được bằng tệp: lặp vô hạn, in biến môi trường, xả đầu ra quá lớn.
export function fakeChild(name: 'loop' | 'env' | 'flood' | 'garbage' | 'crash' | 'deepValid' | 'deepInvalid'): string {
  const bodies: Record<string, string> = {
    loop: 'process.stdin.resume(); for (;;) {}',
    // Windows tự cấp một số biến hệ thống cho mọi tiến trình dù cha truyền môi trường rỗng; trên Linux phải rỗng hẳn.
    // Trả FILE_CORRUPT khi KHÔNG thấy biến môi trường nào của tiến trình cha và tham số đúng như cố định; ngược lại trả READER_CRASHED.
    env: 'process.stdin.resume(); process.stdin.on("end", () => { const os = process.platform === "win32" ? /^(SYSTEMROOT|SYSTEMDRIVE|WINDIR|COMSPEC|PATHEXT|TEMP|TMP|PATH|HOMEDRIVE|HOMEPATH|LOGONSERVER|USERDOMAIN|USERNAME|USERPROFILE)$/i : /^$/; const leaked = Object.keys(process.env).filter((k) => !os.test(k)); const argvOk = process.argv.length === 4 && /^[0-9]+$/.test(process.argv[2]) && /^[01]$/.test(process.argv[3]) && process.execArgv.length === 1 && process.execArgv[0].startsWith("--max-old-space-size="); process.stdout.write(JSON.stringify({ ok: false, code: leaked.length === 0 && argvOk ? "FILE_CORRUPT" : "READER_CRASHED" }), () => process.exit(0)); });',
    flood: 'process.stdin.resume(); const b = Buffer.alloc(1024 * 1024, 0x61); const w = () => { while (process.stdout.write(b)); process.stdout.once("drain", w); }; w();',
    garbage: 'process.stdin.resume(); process.stdin.on("end", () => process.stdout.write("{\\"ok\\":true,\\"body\\":{\\"version\\":99}}", () => process.exit(0)));',
    crash: 'process.stdin.resume(); process.stdin.on("end", () => process.exit(134));',
    // Vỏ ngoài đúng dạng (version, kind, blocks, warnings); hai bản chỉ khác nhau ở MỘT cờ của một ô nằm sâu bên trong.
    deepValid: "process.stdin.resume(); process.stdin.on(\"end\", () => process.stdout.write(\"{\\\"ok\\\":true,\\\"body\\\":{\\\"version\\\":1,\\\"kind\\\":\\\"xlsx\\\",\\\"warnings\\\":[],\\\"blocks\\\":[{\\\"id\\\":\\\"s1\\\",\\\"type\\\":\\\"table\\\",\\\"source\\\":{\\\"sheet\\\":\\\"S\\\"},\\\"columnCount\\\":1,\\\"headerRows\\\":[],\\\"columns\\\":[],\\\"rows\\\":[{\\\"n\\\":1,\\\"cells\\\":[{\\\"col\\\":0,\\\"text\\\":\\\"x\\\",\\\"rawType\\\":\\\"string\\\",\\\"flags\\\":[\\\"MONEY_TEXT\\\"]}]}]}]}}\", () => process.exit(0)));",
    deepInvalid: "process.stdin.resume(); process.stdin.on(\"end\", () => process.stdout.write(\"{\\\"ok\\\":true,\\\"body\\\":{\\\"version\\\":1,\\\"kind\\\":\\\"xlsx\\\",\\\"warnings\\\":[],\\\"blocks\\\":[{\\\"id\\\":\\\"s1\\\",\\\"type\\\":\\\"table\\\",\\\"source\\\":{\\\"sheet\\\":\\\"S\\\"},\\\"columnCount\\\":1,\\\"headerRows\\\":[],\\\"columns\\\":[],\\\"rows\\\":[{\\\"n\\\":1,\\\"cells\\\":[{\\\"col\\\":0,\\\"text\\\":\\\"x\\\",\\\"rawType\\\":\\\"string\\\",\\\"flags\\\":[\\\"SAFE_TO_SEND\\\"]}]}]}]}}\", () => process.exit(0)));",
  };
  const dir = path.join(OUT, 'fake');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${name}.js`);
  fs.writeFileSync(file, bodies[name]);
  return file;
}
