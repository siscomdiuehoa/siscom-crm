import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, normalize, relative, resolve, sep } from 'node:path';
import * as ts from 'typescript';

// T16 (docs/SISCOM_AI_R1_DB_PLAN.md mục 7.1): kiểm tĩnh tính độc lập với nhà cung cấp.
// PR280-R1-TEST-01: phân tích bằng cây cú pháp của TypeScript (gói `typescript` đã có sẵn trong devDependencies) và phân giải
// module bằng chính trình biên dịch với tsconfig của dự án — không dựa vào biểu thức chính quy trên văn bản.
const BACKEND = resolve(__dirname, '..', '..', '..', '..');
const SRC = join(BACKEND, 'src');
const PROVIDER_DIR = resolve(__dirname);
const ADAPTERS_DIR = join(PROVIDER_DIR, 'adapters');
const ADAPTERS_ENTRY = join(ADAPTERS_DIR, 'index.ts');
const ENTRY_ALLOWED_EXPORTS = ['buildProviderRegistry', 'ProviderEnv'];

type Source = { path: string; text: string };
type ViolationKind = 'ADAPTER_INTERNAL' | 'NON_LITERAL_MODULE' | 'ENTRY_REEXPORT' | 'ENTRY_EXPORT';
type Violation = { file: string; kind: ViolationKind; line: number };

const inside = (child: string, parent: string): boolean => {
  const c = normalize(child).toLowerCase();
  const p = normalize(parent).toLowerCase();
  return c === p || c.startsWith(p + sep);
};
const samePath = (a: string, b: string): boolean => normalize(a).toLowerCase() === normalize(b).toLowerCase();

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return name === 'generated' || name === 'node_modules' ? [] : walk(full);
    return /\.(ts|tsx|js|jsx|mts|cts|mjs|cjs)$/.test(name) ? [full] : [];
  });

const scriptKind = (path: string): ts.ScriptKind => {
  if (path.endsWith('.tsx')) return ts.ScriptKind.TSX;
  if (path.endsWith('.jsx')) return ts.ScriptKind.JSX;
  if (/\.(js|mjs|cjs)$/.test(path)) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
};
const parse = (s: Source): ts.SourceFile => ts.createSourceFile(s.path, s.text, ts.ScriptTarget.ES2022, true, scriptKind(s.path));

// Tuỳ chọn biên dịch thật của dự án: nếu sau này thêm baseUrl / paths thì phép phân giải ở đây tự theo.
const compilerOptions = ((): ts.CompilerOptions => {
  const configPath = join(BACKEND, 'tsconfig.json');
  const raw = ts.readConfigFile(configPath, (p) => ts.sys.readFile(p));
  return ts.parseJsonConfigFileContent(raw.config, ts.sys, BACKEND).options;
})();

// Mọi chỗ một tệp có thể tham chiếu tới module khác. `spec === null` nghĩa là đường dẫn không phải chuỗi cố định.
type ModuleRef = { spec: string | null; line: number };
const MODULE_LOADING_CALLS = ['require', 'requireActual', 'requireMock', 'mock', 'doMock', 'unmock', 'unstable_mockModule', 'isolateModules', 'resolve', 'createRequire'];

function moduleRefs(sf: ts.SourceFile): ModuleRef[] {
  const refs: ModuleRef[] = [];
  const lineOf = (n: ts.Node): number => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
  const literal = (n: ts.Node | undefined): string | null => (n && (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) ? n.text : null);

  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node)) {
      // import x from '…'; import type …; import '…';
      refs.push({ spec: literal(node.moduleSpecifier), line: lineOf(node) });
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier) {
      // export * from '…'; export { a } from '…'; export type { T } from '…'; export * as ns from '…';
      refs.push({ spec: literal(node.moduleSpecifier), line: lineOf(node) });
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      // import x = require('…');
      refs.push({ spec: literal(node.moduleReference.expression), line: lineOf(node) });
    } else if (ts.isImportTypeNode(node)) {
      // type T = import('…').T;
      refs.push({ spec: ts.isLiteralTypeNode(node.argument) ? literal(node.argument.literal) : null, line: lineOf(node) });
    } else if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const isDynamicImport = callee.kind === ts.SyntaxKind.ImportKeyword;
      const isRequire = ts.isIdentifier(callee) && callee.text === 'require';
      const isLoaderMethod = ts.isPropertyAccessExpression(callee) && MODULE_LOADING_CALLS.includes(callee.name.text)
        && ts.isIdentifier(callee.expression) && ['require', 'jest', 'module', 'vi'].includes(callee.expression.text);
      if (isDynamicImport || isRequire || isLoaderMethod) {
        const first = node.arguments[0];
        // jest.isolateModules(fn) và các lời gọi không có tham số chuỗi: không phải tham chiếu module.
        if (first && !ts.isArrowFunction(first) && !ts.isFunctionExpression(first)) refs.push({ spec: literal(first), line: lineOf(node) });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return refs;
}

// Phân giải bằng trình biên dịch; `virtual` cho phép bài kiểm đưa vào tệp không có trên đĩa.
function resolveTarget(spec: string, fromFile: string, virtual: Map<string, string>): string | null {
  const host: ts.ModuleResolutionHost = {
    fileExists: (p) => virtual.has(normalize(p)) || existsSync(p),
    readFile: (p) => virtual.get(normalize(p)) ?? (existsSync(p) ? readFileSync(p, 'utf8') : undefined),
    directoryExists: (p) => existsSync(p) || [...virtual.keys()].some((k) => inside(k, p)),
    realpath: (p) => p,
  };
  const resolved = ts.resolveModuleName(spec, fromFile, compilerOptions, host).resolvedModule?.resolvedFileName;
  if (resolved) return normalize(resolved);
  // Không phân giải được (tệp đích không tồn tại, phần mở rộng lạ): với đường dẫn tương đối vẫn tính vị trí để không bỏ sót.
  return spec.startsWith('.') ? normalize(resolve(dirname(fromFile), spec)) : null;
}

const isEntryTarget = (target: string): boolean => {
  const bare = target.replace(/\.(d\.ts|ts|tsx|js|jsx|mts|cts|mjs|cjs)$/, '');
  return samePath(target, ADAPTERS_DIR) || samePath(bare, ADAPTERS_ENTRY.replace(/\.ts$/, ''));
};

// Luật 1: ngoài thư mục adapters, chỉ được tham chiếu điểm vào adapters/index — bằng bất kỳ dạng import / export / require nào.
function findImportViolations(sources: Source[]): Violation[] {
  const virtual = new Map(sources.map((s) => [normalize(s.path), s.text]));
  const out: Violation[] = [];
  for (const s of sources) {
    if (inside(s.path, ADAPTERS_DIR)) continue;
    for (const ref of moduleRefs(parse(s))) {
      if (ref.spec === null) { out.push({ file: s.path, kind: 'NON_LITERAL_MODULE', line: ref.line }); continue; }
      const target = resolveTarget(ref.spec, s.path, virtual);
      const mentionsAdapters = /(^|[\\/])provider[\\/]adapters[\\/]./.test(ref.spec) && !/[\\/]adapters[\\/]index(\.[a-z]+)?$/.test(ref.spec);
      if ((target && inside(target, ADAPTERS_DIR) && !isEntryTarget(target)) || (!target && mentionsAdapters)) out.push({ file: s.path, kind: 'ADAPTER_INTERNAL', line: ref.line });
    }
  }
  return out;
}

// Luật 2: điểm vào không xuất lại gì từ tệp khác và chỉ xuất đúng các tên trong danh sách cho phép.
function findEntryViolations(entry: Source): Violation[] {
  const sf = parse(entry);
  const out: Violation[] = [];
  const lineOf = (n: ts.Node): number => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
  const exported = (n: ts.Node): boolean => (ts.canHaveModifiers(n) ? ts.getModifiers(n) ?? [] : []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
  const checkName = (name: string, n: ts.Node): void => { if (!ENTRY_ALLOWED_EXPORTS.includes(name)) out.push({ file: entry.path, kind: 'ENTRY_EXPORT', line: lineOf(n) }); };

  for (const st of sf.statements) {
    if (ts.isExportDeclaration(st)) {
      if (st.moduleSpecifier || !st.exportClause) { out.push({ file: entry.path, kind: 'ENTRY_REEXPORT', line: lineOf(st) }); continue; }
      if (ts.isNamedExports(st.exportClause)) for (const el of st.exportClause.elements) checkName(el.name.text, el);
      else out.push({ file: entry.path, kind: 'ENTRY_REEXPORT', line: lineOf(st) });
    } else if (ts.isExportAssignment(st)) {
      out.push({ file: entry.path, kind: 'ENTRY_EXPORT', line: lineOf(st) });
    } else if (exported(st)) {
      const isDefault = (ts.canHaveModifiers(st) ? ts.getModifiers(st) ?? [] : []).some((m) => m.kind === ts.SyntaxKind.DefaultKeyword);
      if (isDefault) { out.push({ file: entry.path, kind: 'ENTRY_EXPORT', line: lineOf(st) }); continue; }
      if (ts.isVariableStatement(st)) {
        for (const d of st.declarationList.declarations) {
          if (ts.isIdentifier(d.name)) checkName(d.name.text, d);
          else out.push({ file: entry.path, kind: 'ENTRY_EXPORT', line: lineOf(d) });
        }
      } else {
        const name = (st as ts.Statement & { name?: ts.Node }).name;
        if (name && ts.isIdentifier(name)) checkName(name.text, st);
        else out.push({ file: entry.path, kind: 'ENTRY_EXPORT', line: lineOf(st) });
      }
    }
  }
  return out;
}

const readSources = (): Source[] => walk(SRC).map((path) => ({ path, text: readFileSync(path, 'utf8') }));

describe('T16 — mã thật của dự án', () => {
  const sources = readSources();

  it('có quét được mã nguồn, gồm cả thư mục adapters', () => {
    expect(sources.length).toBeGreaterThan(50);
    expect(sources.some((s) => inside(s.path, ADAPTERS_DIR))).toBe(true);
    expect(existsSync(ADAPTERS_ENTRY)).toBe(true);
  });

  it('không tệp nào ngoài thư mục adapters tham chiếu adapter cụ thể, và không có đường dẫn module không cố định', () => {
    const violations = findImportViolations(sources).map((v) => `${relative(SRC, v.file)}:${v.line} ${v.kind}`);
    expect(violations).toEqual([]);
  });

  it('điểm vào adapters/index chỉ xuất các tên được phép và không xuất lại từ tệp khác', () => {
    expect(findEntryViolations({ path: ADAPTERS_ENTRY, text: readFileSync(ADAPTERS_ENTRY, 'utf8') })).toEqual([]);
  });

  it('bài kiểm của điểm vào có phân giải được import hợp lệ về đúng tệp index', () => {
    const probe: Source = { path: join(SRC, 'modules', 'quotes', '__t16_probe__.ts'), text: `import { buildProviderRegistry } from '../ai/provider/adapters';\nimport x from '../ai/provider/adapters/index';\n` };
    expect(findImportViolations([...sources, probe])).toEqual([]);
  });
});

// PR280-R1-TEST-01: chứng minh bộ kiểm THỰC SỰ bắt được vi phạm — mỗi dạng cú pháp một tệp giả đặt ngoài thư mục adapters.
describe('T16 — bộ kiểm phát hiện được vi phạm', () => {
  const real = readSources();
  const outside = (text: string, name = '__t16_violation__.ts', dir = join(SRC, 'modules', 'quotes')): Source => ({ path: join(dir, name), text });
  const kindsOf = (s: Source): ViolationKind[] => findImportViolations([...real, s]).filter((v) => samePath(v.file, s.path)).map((v) => v.kind);
  const FAKE = '../ai/provider/adapters/fake.adapter';

  const FORBIDDEN: [string, string][] = [
    ['import mặc định', `import x from '${FAKE}';`],
    ['import có tên', `import { FakeAiProvider } from '${FAKE}';`],
    ['import toàn bộ', `import * as f from '${FAKE}';`],
    ['import chỉ kiểu', `import type { FakeStep } from '${FAKE}';`],
    ['import kiểu trong ngoặc', `import { type FakeStep } from '${FAKE}';`],
    ['import chỉ để chạy', `import '${FAKE}';`],
    ['import có phần mở rộng .ts', `import x from '${FAKE}.ts';`],
    ['import có phần mở rộng .js', `import x from '${FAKE}.js';`],
    ['export *', `export * from '${FAKE}';`],
    ['export * as', `export * as f from '${FAKE}';`],
    ['export có tên', `export { FakeAiProvider } from '${FAKE}';`],
    ['export chỉ kiểu', `export type { FakeStep } from '${FAKE}';`],
    ['import động', `export const load = () => import('${FAKE}');`],
    ['import động bằng chuỗi mẫu không biến', 'export const load = () => import(`' + FAKE + '`);'],
    ['require', `const f = require('${FAKE}');`],
    ['import = require', `import f = require('${FAKE}');`],
    ['require.resolve', `const p = require.resolve('${FAKE}');`],
    ['jest.requireActual', `const f = jest.requireActual('${FAKE}');`],
    ['jest.mock', `jest.mock('${FAKE}');`],
    ['kiểu import()', `export type T = import('${FAKE}').FakeStep;`],
    ['đường dẫn vòng qua thư mục khác', `import x from '../ai/provider/../provider/adapters/./fake.adapter';`],
    ['dấu gạch chéo thừa', `import x from '../ai/provider/adapters//fake.adapter';`],
    ['tệp adapter chưa tồn tại', `import x from '../ai/provider/adapters/real-vendor.adapter';`],
    ['thư mục con của adapters', `import x from '../ai/provider/adapters/vendor/client';`],
  ];

  it.each(FORBIDDEN)('bắt được: %s', (_label, text) => {
    expect(kindsOf(outside(text))).toContain('ADAPTER_INTERNAL');
  });

  it('bắt được từ tệp .js, .jsx, .tsx và từ chính thư mục provider (ngoài adapters)', () => {
    expect(kindsOf(outside(`const f = require('${FAKE}');`, '__t16__.js'))).toContain('ADAPTER_INTERNAL');
    expect(kindsOf(outside(`import x from '${FAKE}'; export const A = () => <div />;`, '__t16__.tsx'))).toContain('ADAPTER_INTERNAL');
    expect(kindsOf(outside(`import x from '${FAKE}'; export const A = () => <div />;`, '__t16__.jsx'))).toContain('ADAPTER_INTERNAL');
    expect(kindsOf(outside(`import x from './adapters/fake.adapter';`, '__t16__.ts', PROVIDER_DIR))).toContain('ADAPTER_INTERNAL');
  });

  it('bắt được vi phạm đi qua tệp trung gian: tệp trung gian chính là nơi vi phạm', () => {
    const bridge = outside(`export * from '${FAKE}';`, '__t16_bridge__.ts');
    const user = outside(`import { FakeAiProvider } from './__t16_bridge__';`, '__t16_user__.ts');
    const found = findImportViolations([...real, bridge, user]);
    expect(found.filter((v) => samePath(v.file, bridge.path)).map((v) => v.kind)).toEqual(['ADAPTER_INTERNAL']);
  });

  it.each([
    ['import động với biến', `export const load = (p: string) => import(p);`],
    ['import động nối chuỗi', `const d = 'adapters'; export const load = () => import('../ai/provider/' + d + '/fake.adapter');`],
    ['import động chuỗi mẫu có biến', 'const n = "fake.adapter"; export const load = () => import(`../ai/provider/adapters/${n}`);'],
    ['require với biến', `export const load = (p: string) => require(p);`],
  ])('đường dẫn module không cố định bị từ chối: %s', (_label, text) => {
    expect(kindsOf(outside(text))).toContain('NON_LITERAL_MODULE');
  });

  it('không báo nhầm: điểm vào, chuỗi trong chú thích / chuỗi thường, tên biến trùng tên', () => {
    const ok = [
      `import { buildProviderRegistry } from '../ai/provider/adapters';`,
      `import { buildProviderRegistry } from '../ai/provider/adapters/index';`,
      `// import x from '${FAKE}';\nexport const note = "import x from '${FAKE}'";`,
      `export const requireNothing = 1; const o = { require: (s: string) => s }; o.require('${FAKE}');`,
      `import { AiProviderError } from '../ai/provider/ai-provider';`,
    ];
    for (const text of ok) expect(kindsOf(outside(text))).toEqual([]);
  });

  it('tệp nằm trong thư mục adapters được import lẫn nhau', () => {
    const sibling: Source = { path: join(ADAPTERS_DIR, '__t16_sibling__.ts'), text: `import { FakeAiProvider } from './fake.adapter';` };
    expect(findImportViolations([...real, sibling]).filter((v) => samePath(v.file, sibling.path))).toEqual([]);
  });

  it.each([
    ['export * từ adapter', `export * from './fake.adapter';`, 'ENTRY_REEXPORT'],
    ['export có tên từ adapter', `export { FakeAiProvider } from './fake.adapter';`, 'ENTRY_REEXPORT'],
    ['export * as', `export * as fake from './fake.adapter';`, 'ENTRY_REEXPORT'],
    ['import rồi export lại', `import { FakeAiProvider } from './fake.adapter';\nexport { FakeAiProvider };`, 'ENTRY_EXPORT'],
    ['export đổi tên', `import { FakeAiProvider as F } from './fake.adapter';\nexport { F as buildSomething };`, 'ENTRY_EXPORT'],
    ['export const trỏ tới lớp', `import { FakeAiProvider } from './fake.adapter';\nexport const Provider = FakeAiProvider;`, 'ENTRY_EXPORT'],
    ['export default', `import { FakeAiProvider } from './fake.adapter';\nexport default FakeAiProvider;`, 'ENTRY_EXPORT'],
    ['export default hàm', `export default function build() { return 1; }`, 'ENTRY_EXPORT'],
    ['export lớp mới', `export class Another {}`, 'ENTRY_EXPORT'],
  ] as [string, string, ViolationKind][])('điểm vào vi phạm bị bắt: %s', (_label, text, kind) => {
    expect(findEntryViolations({ path: ADAPTERS_ENTRY, text }).map((v) => v.kind)).toContain(kind);
  });

  it('điểm vào hợp lệ không bị báo', () => {
    const text = `import { FakeAiProvider } from './fake.adapter';\nexport interface ProviderEnv { NODE_ENV: string }\nexport function buildProviderRegistry() { return new FakeAiProvider(); }`;
    expect(findEntryViolations({ path: ADAPTERS_ENTRY, text })).toEqual([]);
  });
});

describe('T16 — định dạng trung lập không mang dấu vết của nhà cung cấp', () => {
  const neutralFiles = ['neutral.ts', 'ai-provider.ts'].map((n) => join(PROVIDER_DIR, n));

  // Gom mọi tên định danh và chuỗi trong tệp (không tính chú thích) để soi.
  const tokensOf = (path: string): string[] => {
    const sf = parse({ path, text: readFileSync(path, 'utf8') });
    const out: string[] = [];
    const visit = (n: ts.Node): void => {
      if (ts.isIdentifier(n) || ts.isStringLiteralLike(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)) out.push(n.text);
      else if (ts.isRegularExpressionLiteral(n)) out.push(n.getText(sf));
      ts.forEachChild(n, visit);
    };
    visit(sf);
    return out;
  };

  it('không nhắc tên nhà cung cấp hay model cụ thể', () => {
    for (const f of neutralFiles) {
      const hits = tokensOf(f).filter((t) => /openai|anthropic|gemini|claude|gpt-|vertex|azure|bedrock|mistral|deepseek/i.test(t));
      expect(hits).toEqual([]);
    }
  });

  it('không có trường trạng thái phía nhà cung cấp (mã hội thoại, tệp, bộ nhớ đệm)', () => {
    for (const f of neutralFiles) {
      const hits = tokensOf(f).filter((t) => /thread_?id|conversation_?id|file_?id|cache_?control|previous_?response|session_?id/i.test(t));
      expect(hits).toEqual([]);
    }
  });

  it('định dạng trung lập không tham chiếu gì trong thư mục adapters — kể cả điểm vào', () => {
    for (const f of neutralFiles) {
      const sf = parse({ path: f, text: readFileSync(f, 'utf8') });
      for (const ref of moduleRefs(sf)) {
        expect(ref.spec).not.toBeNull();
        const target = resolveTarget(ref.spec as string, f, new Map());
        expect(target !== null && inside(target, ADAPTERS_DIR)).toBe(false);
      }
    }
  });

  it('bộ soi tên bắt được tên nhà cung cấp nếu có', () => {
    const sf = parse({ path: join(PROVIDER_DIR, '__t16_tokens__.ts'), text: `export interface X { thread_id: string } const m = 'gpt-4o';` });
    const out: string[] = [];
    const visit = (n: ts.Node): void => { if (ts.isIdentifier(n) || ts.isStringLiteralLike(n)) out.push(n.text); ts.forEachChild(n, visit); };
    visit(sf);
    expect(out).toEqual(expect.arrayContaining(['thread_id', 'gpt-4o']));
  });
});
