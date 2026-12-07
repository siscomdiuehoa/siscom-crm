import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

// T16 (docs/SISCOM_AI_R1_DB_PLAN.md mục 7.1): kiểm tĩnh tính độc lập với nhà cung cấp.
const SRC = resolve(__dirname, '..', '..', '..');
const PROVIDER_DIR = resolve(__dirname);
const ADAPTERS_DIR = join(PROVIDER_DIR, 'adapters');
const ADAPTERS_ENTRY = join(ADAPTERS_DIR, 'index');

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return name === 'generated' || name === 'node_modules' ? [] : walk(full);
    return /\.(ts|tsx|js|jsx)$/.test(name) ? [full] : [];
  });

const importsOf = (file: string): string[] => {
  const text = readFileSync(file, 'utf8');
  const found: string[] = [];
  const re = /(?:from\s+|import\s*\(\s*|require\s*\(\s*|import\s+)['"]([^'"]+)['"]/g;
  for (let m = re.exec(text); m; m = re.exec(text)) found.push(m[1]);
  return found;
};

const inside = (child: string, parent: string): boolean => child === parent || child.startsWith(parent + sep);
const stripExt = (p: string): string => p.replace(/\.(ts|tsx|js|jsx)$/, '');

describe('T16 — không phần nào ngoài thư mục adapter biết tới adapter cụ thể', () => {
  const files = walk(SRC);

  it('có quét được mã nguồn', () => {
    expect(files.length).toBeGreaterThan(50);
    expect(files.some((f) => inside(f, ADAPTERS_DIR))).toBe(true);
  });

  it('bên ngoài chỉ được import điểm vào adapters/index', () => {
    const violations: string[] = [];
    for (const file of files) {
      if (inside(file, ADAPTERS_DIR)) continue;
      for (const spec of importsOf(file)) {
        if (!spec.startsWith('.')) continue;
        const target = stripExt(resolve(dirname(file), spec));
        if (!inside(target, ADAPTERS_DIR)) continue;
        if (target === ADAPTERS_DIR || target === ADAPTERS_ENTRY) continue;
        violations.push(`${relative(SRC, file)} -> ${spec}`);
      }
    }
    expect(violations).toEqual([]);
  });

  it('điểm vào adapters/index không xuất lại lớp adapter cụ thể', () => {
    const text = readFileSync(`${ADAPTERS_ENTRY}.ts`, 'utf8');
    expect(text).not.toMatch(/export\s+\*/);
    expect(text).not.toMatch(/export\s*\{[^}]*Provider[^}]*\}\s*from/);
  });
});

describe('T16 — định dạng trung lập không mang dấu vết của nhà cung cấp', () => {
  const neutralFiles = ['neutral.ts', 'ai-provider.ts'].map((n) => join(PROVIDER_DIR, n));

  it('không nhắc tên nhà cung cấp hay model cụ thể', () => {
    for (const f of neutralFiles) {
      expect(readFileSync(f, 'utf8')).not.toMatch(/openai|anthropic|gemini|claude|gpt-|vertex|azure/i);
    }
  });

  it('không có trường trạng thái phía nhà cung cấp (mã hội thoại, tệp, bộ nhớ đệm)', () => {
    for (const f of neutralFiles) {
      expect(readFileSync(f, 'utf8')).not.toMatch(/thread_?id|conversation_?id|file_?id|cache_?control|previous_?response|session_?id/i);
    }
  });

  it('định dạng trung lập không import gì từ thư mục adapter', () => {
    for (const f of neutralFiles) {
      for (const spec of importsOf(f)) expect(spec).not.toMatch(/adapters/);
    }
  });
});
