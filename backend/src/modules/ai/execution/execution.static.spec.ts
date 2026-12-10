import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import * as ts from 'typescript';

// Phần lõi Agent Execution chỉ được nói chuyện với bên ngoài qua các cổng ở ports.ts và qua tầng nhà cung cấp trung lập.
// Bài kiểm tĩnh này giữ ranh giới đó: không import cơ sở dữ liệu, khung web, mạng, biến môi trường hay adapter cụ thể.

const DIR = resolve(__dirname);
const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : /\.ts$/.test(name) ? [full] : [];
  });

const ALLOWED_OUTSIDE = [/^node:crypto$/, /^\.\.\/provider\/(neutral|ai-provider)$/, /^\.\.\/\.\.\/provider\/(neutral|ai-provider)$/, /^(\.\.\/){3,4}common\/auth\/actor$/];
const isProduction = (file: string): boolean => !file.endsWith('.spec.ts') && !relative(DIR, file).startsWith('testing');

const imports = (file: string): string[] => {
  const sf = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.ES2022, true);
  const out: string[] = [];
  const visit = (node: ts.Node): void => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) out.push(node.moduleSpecifier.text);
    else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) {
      const first = node.arguments[0];
      out.push(first && ts.isStringLiteral(first) ? first.text : '<không cố định>');
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
};

describe('ranh giới của phần lõi Agent Execution', () => {
  const files = walk(DIR);

  it('có đủ các tệp lõi', () => {
    expect(files.filter(isProduction).map((f) => relative(DIR, f)).sort()).toEqual(['agent-run.ts', 'budget.ts', 'data-policy.ts', 'egress.ts', 'limits.ts', 'ports.ts', 'sweeper.ts', 'tool.ts']);
  });

  it('mã lõi và phần hỗ trợ bài kiểm chỉ import tệp cùng thư mục, tầng trung lập, kiểu Actor và node:crypto', () => {
    const bad: string[] = [];
    for (const file of files.filter((f) => !f.endsWith('.spec.ts'))) {
      for (const spec of imports(file)) {
        const sibling = relative(DIR, file).startsWith('testing') ? /^\.\.\/[a-z-]+$/.test(spec) : /^\.\/[a-z-]+$/.test(spec);
        if (!sibling && !ALLOWED_OUTSIDE.some((re) => re.test(spec))) bad.push(`${relative(DIR, file)} → ${spec}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('mã lõi không đọc biến môi trường, không gọi mạng, không ghi nhật ký ra màn hình', () => {
    const bad: string[] = [];
    for (const file of files.filter(isProduction)) {
      const sf = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.ES2022, true);
      const visit = (node: ts.Node): void => {
        if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && ((node.expression.text === 'process' && node.name.text === 'env') || node.expression.text === 'console')) bad.push(`${relative(DIR, file)}: ${node.getText(sf)}`);
        if (ts.isIdentifier(node) && ['fetch', 'XMLHttpRequest', 'WebSocket', 'PrismaClient'].includes(node.text)) bad.push(`${relative(DIR, file)}: ${node.text}`);
        ts.forEachChild(node, visit);
      };
      visit(sf);
    }
    expect(bad).toEqual([]);
  });
});
