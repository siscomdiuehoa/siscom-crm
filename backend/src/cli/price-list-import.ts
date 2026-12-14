import 'reflect-metadata';
import { readFileSync, statSync } from 'node:fs';
import { basename } from 'node:path';
import { ConfigService } from '@nestjs/config';
import { DbAuditPort } from '../common/audit/db-audit.port';
import { validateEnv } from '../config/env.validation';
import { FileReaderRunner } from '../modules/file-reader';
import { importTargetRefusal, parseImportArgs } from '../modules/price-list/price-list.import';
import { writePriceDraft } from '../modules/price-list/price-list.service';
import { PrismaService } from '../prisma/prisma.service';

// CLI nạp bảng giá => bản NHÁP: node dist/cli/price-list-import.js <MA> <tep.xlsx> <ma nhan vien>. Trên VPS chạy qua
// scripts/linux/price-list-import.sh (giới hạn bộ nhớ hệ điều hành). Ghi bằng DATABASE_URL (siscom_app, cùng quyền với nút tải trên web).
// Người đứng tên phải là nhân viên đang làm việc có quyền quote.cost (Quản trị CRM). Chỉ in số đếm — không in giá.
const MAX_BYTES = 10 * 1024 * 1024;

async function main(): Promise<void> {
  const a = parseImportArgs(process.argv.slice(2));
  const st = statSync(a.file);
  if (!st.isFile() || st.size === 0 || st.size > MAX_BYTES) throw new Error('Tep rong hoac lon hon 10 MB.');
  const env = validateEnv(process.env as Record<string, unknown>);
  const url = String(env.DATABASE_URL);
  const dbName = decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
  const refusal = importTargetRefusal(dbName);
  if (refusal) throw new Error(refusal);
  const prisma = new PrismaService({ getOrThrow: () => url } as unknown as ConfigService);
  try {
    const [{ db }] = await prisma.$queryRaw<{ db: string }[]>`SELECT current_database() AS db`;
    if (db !== dbName) throw new Error('Dang noi vao "' + db + '" thay vi "' + dbName + '". Dung lai.');
    const pl = await prisma.priceList.findUnique({ where: { code: a.code }, select: { id: true, code: true } });
    if (!pl) throw new Error('Chua co bang gia ' + a.code + ' tren ' + dbName + '.');
    const emp = await prisma.$queryRaw<{ id: string }[]>`
      SELECT e.id FROM employee e WHERE e.code = ${a.employeeCode} AND e.status = 'ACTIVE' AND EXISTS (
        SELECT 1 FROM employee_role er JOIN role_permission rp ON rp.role_id = er.role_id JOIN permission p ON p.id = rp.permission_id
        WHERE er.employee_id = e.id AND p.code = 'quote.cost')`;
    if (emp.length !== 1) throw new Error('Nhan vien ' + a.employeeCode + ' khong ton tai, da nghi, hoac khong co quyen quote.cost.');
    const r = await writePriceDraft(prisma, new DbAuditPort(), new FileReaderRunner({ formulas: true }), {
      pl, buffer: readFileSync(a.file), sourceName: basename(a.file).normalize('NFC').slice(0, 200), actorEmployeeId: emp[0].id, requestId: 'cli-price-list-import',
    });
    console.log('Da nap ban NHAP bang gia ' + pl.code + ' tren ' + dbName + ': ' + r.nodeCount + ' dong cha, ' + r.itemCount + ' model, bo qua ' + r.skippedCount + ' hang.');
    console.log('Ban nhap ' + r.versionId + ' CHUA dung cho bao gia: Quan tri vao trang Bang gia, xem roi bam Ap dung.');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  const e = err as { code?: string; message?: string };
  console.error('Nap bang gia that bai: ' + (e?.code ? e.code + ' ' : '') + (e?.message ?? String(err)));
  process.exit(1);
});
