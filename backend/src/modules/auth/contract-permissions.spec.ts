// Hợp đồng đợt 1 — 6 mã quyền contract.* phải nhất quán ở Permission union / KNOWN / BIZ (DB mới) và trùng với script cấp quyền 2 người
// docs/CONTRACTS_PERMISSIONS.sql.txt cho DB đã bootstrap. Ma trận: đặc tả DAC-TA_HOP-DONG_2026-12-23 mục 8 (Owner duyệt 23/12/2026).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONTRACT_PERMISSIONS } from '../../common/auth/actor';
import { KNOWN } from '../../common/auth/scope-merge';
import { BIZ, ROLE_CODE } from './bootstrap';

const MATRIX: Record<string, Record<string, string>> = {
  crm_admin: Object.fromEntries(['read', 'create', 'update', 'pay', 'pay_void', 'manage'].map((c) => ['contract.' + c, 'ALL'])),
  sales: Object.fromEntries(['read', 'create', 'update', 'pay'].map((c) => ['contract.' + c, 'OWN'])),
  accountant: { 'contract.read': 'ALL', 'contract.pay': 'ALL', 'contract.pay_void': 'ALL' },
};

function bizRowsByDbRole(): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  for (const [code, m] of Object.entries(BIZ)) {
    if (!code.startsWith('contract.')) continue;
    for (const [k, scope] of Object.entries(m)) { const db = ROLE_CODE[k as keyof typeof ROLE_CODE]; (out[db] ??= {})[code] = scope as string; }
  }
  return out;
}
const docFile = (name: string) => readFileSync(join(__dirname, '..', '..', '..', 'docs', name), 'utf8');
const migration = () => readFileSync(join(__dirname, '..', '..', '..', 'prisma', 'migrations', '20261223000000_contracts', 'migration.sql'), 'utf8');
function scriptRows(name: string): { rows: Record<string, Record<string, string>>; tuples: number } {
  const out: Record<string, Record<string, string>> = {};
  let tuples = 0;
  for (const m of docFile(name).matchAll(/\('(admin|crm_admin|sales|technician|accountant)',\s*'(contract\.[a-z_]+)',\s*'(ALL|DEPARTMENT|OWN)'\)/g)) { (out[m[1]] ??= {})[m[2]] = m[3]; tuples++; }
  return { rows: out, tuples };
}
const codesOf = (name: string): string[] => {
  const m = docFile(name).match(/set_config\('hd\.codes',\s*'([^']+)'/);
  expect(m).not.toBeNull();
  return m![1].split(',');
};

describe('Hợp đồng — mã quyền contract.* nhất quán', () => {
  it('đúng 6 mã, không trùng', () => {
    expect(CONTRACT_PERMISSIONS).toHaveLength(6);
    expect(new Set(CONTRACT_PERMISSIONS).size).toBe(6);
    for (const p of CONTRACT_PERMISSIONS) expect(p).toMatch(/^contract\.[a-z_]+$/);
  });
  it('KNOWN chứa đủ 6 mã (mã lạ bị bỏ qua => fail-closed nếu thiếu)', () => {
    for (const p of CONTRACT_PERMISSIONS) expect(KNOWN.has(p)).toBe(true);
  });
  it('BIZ (bootstrap DB mới) = ma trận mục 8: 13 dòng, crm_admin 6 / sales 4 / accountant 3; technician và admin (sysadmin) 0', () => {
    const rows = bizRowsByDbRole();
    expect(rows).toEqual(MATRIX);
    expect(Object.values(rows).reduce((n, m) => n + Object.keys(m).length, 0)).toBe(13);
    expect(rows['admin']).toBeUndefined();
    expect(rows['technician']).toBeUndefined();
    expect(new Set(Object.keys(BIZ).filter((c) => c.startsWith('contract.')))).toEqual(new Set(CONTRACT_PERMISSIONS));
  });
  it('Kinh doanh ghi được tiền về nhưng không huỷ được lần thu và không có quyền quản lý (mục 11 điểm 4, 5)', () => {
    const rows = bizRowsByDbRole();
    expect(rows['sales']['contract.pay']).toBe('OWN');
    expect(rows['sales']['contract.pay_void']).toBeUndefined();
    expect(rows['sales']['contract.manage']).toBeUndefined();
    expect(rows['accountant']['contract.create']).toBeUndefined();
    for (const m of Object.values(rows)) for (const s of Object.values(m)) expect(s).not.toBe('DEPARTMENT');
  });
  it('script 2 người (CONTRACTS_PERMISSIONS.sql.txt) có đúng 13 dòng trùng BIZ, không tuple trùng, danh sách mã = 6 mã', () => {
    const { rows, tuples } = scriptRows('CONTRACTS_PERMISSIONS.sql.txt');
    expect(rows).toEqual(bizRowsByDbRole());
    expect(tuples).toBe(13);
    expect(new Set(codesOf('CONTRACTS_PERMISSIONS.sql.txt'))).toEqual(new Set(CONTRACT_PERMISSIONS));
    expect(docFile('CONTRACTS_PERMISSIONS.sql.txt')).toMatch(/fn_auth_perm_class\('contract\.read'\) <> 'BIZ'/);
  });
  it('migration 20261223000000_contracts xếp contract.* vào nhóm BIZ và giữ nguyên các nhóm cũ', () => {
    const re = migration().match(/WHEN p_code ~ '\^\(([a-z|]+)\)\\\.' THEN 'BIZ'/);
    expect(re).not.toBeNull();
    expect(re![1].split('|')).toEqual(['customer', 'contact', 'activity', 'interaction', 'approval', 'opportunity', 'quote', 'ai', 'knowledge', 'contract']);
    const biz = new RegExp('^(' + re![1] + ')\\.');
    for (const p of CONTRACT_PERMISSIONS) expect(biz.test(p)).toBe(true);
    expect(biz.test('contractx.read')).toBe(false);
  });
});
