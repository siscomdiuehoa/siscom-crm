import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '../../generated/prisma/client';
import { ACTOR_PROVIDER, ActorProvider, RequestCtx } from '../../common/auth/actor';
import { AUDIT_PORT, AuditPort } from '../../common/audit/audit.port';
import { DomainException } from '../../common/errors/domain.exception';
import { PrismaService } from '../../prisma/prisma.service';
import type { ReadOutcome } from '../file-reader';
import { parsePriceSheet } from './price-list.parse';
import { parseSizedSheets } from './price-list.parse-sized';
import { isTierKey, parseTieredSheet, readTierPrices, TIER_DEFAULT, tierLinePrice } from './price-list.parse-tiered';
import { assignImages, readSheetImages, type SheetImage } from './price-list.images';
import { resolveSized, searchSized, sizedLinePrice, type SizedItem } from './price-list.sized';
import { findMatches, searchTokens } from './price-list.search';
import { readStoredAccessories, storedAccessories } from './price-list.accessory';
import { FACTOR_ALL, factorKeyOfItem, factorKeyOfNode, isFactorTarget, parseFactor, parseProfitFactor, PROFIT_FACTOR_DEFAULT, profitPrice, resolveFactor, sellPrice } from './price-list.price';

// Bảng giá (docs/PRICE_LIST_DESIGN.md). QĐ-11: giá nhập (price_item.cost_vnd) và hệ số (price_factor*) là Restricted, không bao giờ tới AI.
// Hệ số chỉ trả cho người có quote.cost. Giá nhập: Owner 12/12/2026 cho người lập báo giá (quote.create) thấy để cân đối giá bán —
// đường tìm model trả GIÁ BÁN do máy chủ tính kèm giá nhập (costVnd), không trả hệ số.
// Không có đường nào đưa bảng giá tới AI. Nhật ký chỉ ghi mã, số đếm — không ghi số tiền hay hệ số.

type Tx = Prisma.TransactionClient;
export const PRICE_LIST_READER = Symbol('PRICE_LIST_READER');
export interface PriceFileReadPort { read(buf: Buffer, opts?: { signal?: AbortSignal }): Promise<ReadOutcome> }
export interface UploadedPriceFile { buffer: Buffer; originalname?: string; size?: number }

const SEARCH_LIMIT = 20;
const SEARCH_MIN = 2;
const SOURCE_NAME_MAX = 200;

export const priceListErrors = {
  forbidden: () => new DomainException(403, 'FORBIDDEN', 'Chỉ Quản trị CRM (quyền xem giá vốn) được dùng trang Bảng giá.'),
  forbiddenUse: () => new DomainException(403, 'FORBIDDEN', 'Không có quyền lập báo giá.'),
  notFound: () => new DomainException(404, 'PRICE_LIST_NOT_FOUND', 'Không tìm thấy bảng giá.'),
  versionNotFound: () => new DomainException(404, 'PRICE_LIST_VERSION_NOT_FOUND', 'Không tìm thấy bản bảng giá.'),
  notDraft: () => new DomainException(409, 'PRICE_LIST_NOT_DRAFT', 'Bản này không còn là bản nháp — tải lại trang.'),
  readerOff: () => new DomainException(503, 'FILE_READER_DISABLED', 'Bộ đọc tệp đang tắt trên máy chủ này.'),
  noFile: () => new DomainException(400, 'NO_FILE', 'Chưa chọn tệp Excel.'),
  readFailed: (code: string) => new DomainException(422, 'PRICE_FILE_' + code, 'Không đọc được tệp (' + code + ').'),
  notXlsx: () => new DomainException(422, 'PRICE_FILE_NOT_XLSX', 'Bảng giá phải là tệp Excel .xlsx.'),
  parse: (code: 'HEADER_NOT_FOUND' | 'NO_ITEMS') => new DomainException(422, 'PRICE_FILE_' + code, code === 'HEADER_NOT_FOUND'
    ? 'Không thấy hàng tiêu đề: tệp VRV cần cột "Chi tiết" và cột giá nhập ("Đơn giá, chưa VAT" / "Giá mau vào" / "Giá nhập"); tệp cửa gió cần cột "Mã sản phẩm" hoặc "Tên sản phẩm", "Kích thước mặt" và "Giá mua vào".'
    : 'Tệp có hàng tiêu đề nhưng không có dòng nào có giá nhập.'),
  badTarget: () => new DomainException(400, 'INVALID_FACTOR_TARGET', 'Đối tượng đặt hệ số không hợp lệ.'),
  badFactor: () => new DomainException(400, 'INVALID_FACTOR', 'Hệ số phải là số lớn hơn 0, tối đa 5 chữ số nguyên và 4 chữ số thập phân (ví dụ 1.15).'),
};

const money = (v: bigint | null): string | null => (v === null ? null : v.toString());
const dec = (v: Prisma.Decimal | null): string | null => (v === null ? null : v.toFixed(4).replace(/\.?0+$/, '') || '0');

interface NodeRow { id: string; parentId: string | null; seq: number; level: number; label: string; nodeKey: string }
interface ItemRow { id: string; nodeId: string; seq: number; itemKey: string; model: string; description: string; capacityKw: string; origin: string; unit: string; costVnd: bigint; vatPercent: number | null;
  faceSize?: string; neckSize?: string; minSellVnd?: bigint | null; markup?: Prisma.Decimal | null; tierPrices?: unknown }

// Đường dẫn dòng cha của mỗi node: [gốc..chính nó].
function pathsOf(nodes: readonly NodeRow[]): Map<string, NodeRow[]> {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const out = new Map<string, NodeRow[]>();
  for (const n of nodes) {
    const p: NodeRow[] = [];
    for (let c: NodeRow | undefined = n; c; c = c.parentId ? byId.get(c.parentId) : undefined) p.unshift(c);
    out.set(n.id, p);
  }
  return out;
}
async function factorMap(tx: Tx | PrismaService, priceListId: string): Promise<Map<string, string>> {
  const rows = await tx.priceFactor.findMany({ where: { priceListId, factor: { not: null } }, select: { targetKey: true, factor: true } });
  return new Map(rows.filter((r) => r.factor !== null).map((r) => [r.targetKey, dec(r.factor)!]));
}
const vatOf = (v: number | null): 8 | 10 | null => (v === 8 || v === 10 ? v : null);
export type PriceIssue = 'NO_FACTOR' | 'OUT_OF_RANGE';
function priceOf(item: ItemRow, path: readonly NodeRow[], factors: ReadonlyMap<string, string>): { sell: bigint | null; issue: PriceIssue | null; factor: { value: string; source: string } | null } {
  const f = resolveFactor(factors, item.itemKey, [...path].reverse().map((n) => n.nodeKey));
  if (!f) return { sell: null, issue: 'NO_FACTOR', factor: null };
  const sell = sellPrice(item.costVnd, parseFactor(f.factor)!);
  return { sell, issue: sell === null ? 'OUT_OF_RANGE' : null, factor: { value: f.factor, source: f.source } };
}

const ITEM_SELECT = { id: true, nodeId: true, seq: true, itemKey: true, model: true, description: true, capacityKw: true, origin: true, unit: true, costVnd: true, vatPercent: true, tierPrices: true } as const;
const SIZED_SELECT = { faceSize: true, neckSize: true, minSellVnd: true, markup: true } as const;
const sizedOf = (r: { itemKey: string; nodeId: string; model: string; faceSize: string; neckSize: string; costVnd: bigint; minSellVnd: bigint | null }): SizedItem =>
  ({ itemKey: r.itemKey, nodeId: r.nodeId, model: r.model, faceSize: r.faceSize, neckSize: r.neckSize, costVnd: r.costVnd, minSellVnd: r.minSellVnd });
const NODE_SELECT = { id: true, parentId: true, seq: true, level: true, label: true, nodeKey: true } as const;
// Model cho người lập báo giá: giá bán + giá nhập (Owner 12/12/2026; không hệ số — QĐ-11) + đường dẫn dòng cha để chèn đúng chỗ.
// Bảng giá theo kích thước (mục 8): KT mặt / KT cổ, giá bán tối thiểu, hệ số riêng của mã (lưới) — người lập cần để tính giá trên màn hình
// và cảnh báo dưới giá tối thiểu. `sized` (cửa dài tính từ cửa 1000) ghi đè KT + giá mua; priceKey vẫn là khoá cửa 1000.
type SizedOverride = { costVnd: bigint; minSellVnd: bigint | null; faceSize: string; neckSize: string; derived: boolean };
function userItem(it: ItemRow, paths: ReadonlyMap<string, NodeRow[]>, factors: ReadonlyMap<string, string>, sized?: SizedOverride) {
  const path = paths.get(it.nodeId) ?? [];
  const p = priceOf(it, path, factors);
  const size = it.faceSize ? {
    faceSize: sized?.faceSize ?? it.faceSize, neckSize: sized?.neckSize ?? it.neckSize ?? '', minSellVnd: money(sized ? sized.minSellVnd : it.minSellVnd ?? null), markup: dec(it.markup ?? null),
    ...(sized?.derived ? { derivedFrom: it.faceSize } : {}),
  } : {};
  // Bảng giá nhiều mức (mục 9): giá của từng mức cho người lập báo giá (giao diện chọn mức). Không gửi AI (QĐ-11).
  const tp = readTierPrices(it.tierPrices);
  const tiers = tp ? { tierPrices: Object.fromEntries(Object.entries(tp).map(([k, v]) => [k, v!.toString()])) } : {};
  return {
    ...size, ...tiers,
    key: it.itemKey, seq: it.seq, model: it.model, description: it.description, capacityKw: it.capacityKw, origin: it.origin, unit: it.unit, vatPercent: vatOf(it.vatPercent),
    unitPriceVnd: money(p.sell), priceIssue: p.issue, costVnd: (sized?.costVnd ?? it.costVnd).toString(),   // giá vốn: Owner 12/12/2026 cho người lập báo giá thấy; hệ số thì không
    path: path.map((n) => ({ key: n.nodeKey, level: n.level, label: n.label, seq: n.seq })),
  };
}

// ───── Tính giá các dòng báo giá lấy từ bảng giá (gọi từ đường lưu nháp của báo giá, trong transaction của nó) ─────
// faceSize: KT mặt người lập gõ ở dòng (bảng giá theo kích thước, mục 8) — khác KT của mã => tính theo cửa cùng họ (price-list.sized.ts).
// typedPriceVnd: đơn giá người lập gõ — chỉ dùng khi mức giá của báo giá không có giá cho model (bảng giá nhiều mức, mục 9, Q5=B).
export interface PricedLineIn { kind: 'ITEM' | 'SECTION'; priceKey?: string | null; priceFactor?: string | null; factorSent?: boolean; faceSize?: string | null; typedPriceVnd?: unknown }
export interface PricedLineOut { index: number; unitPriceVnd: bigint; costPriceVnd: bigint; vatPercent: 8 | 10 | null; capacityKw?: string; origin?: string; faceSize?: string; neckSize?: string; minPriceVnd?: bigint | null; priceMarkup?: string | null }
export interface PriceLineErr { field: string; code: string; message: string }
export async function priceQuoteLines(tx: Tx, templateId: string, lines: readonly PricedLineIn[], opts: { tier?: string | null } = {}): Promise<{ priced: PricedLineOut[]; errs: PriceLineErr[] }> {
  const tier = opts.tier && isTierKey(opts.tier) ? opts.tier : TIER_DEFAULT;
  const want = lines.map((l, index) => ({ l, index })).filter((x) => x.l.kind === 'ITEM' && x.l.priceKey);
  if (want.length === 0) return { priced: [], errs: [] };
  const errs: PriceLineErr[] = [];
  const pl = await tx.priceList.findUnique({ where: { templateId }, select: { id: true } });
  const active = pl ? await tx.priceListVersion.findFirst({ where: { priceListId: pl.id, status: 'ACTIVE' }, select: { id: true } }) : null;
  if (!pl || !active) {
    return { priced: [], errs: want.map((x) => ({ field: 'lines[' + x.index + '].priceKey', code: 'PRICE_LIST_MISSING', message: 'Dòng ' + (x.index + 1) + ': loại báo giá này chưa có bảng giá đang dùng.' })) };
  }
  const keys = [...new Set(want.map((x) => x.l.priceKey as string))];
  const items = await tx.priceItem.findMany({ where: { versionId: active.id, itemKey: { in: keys } }, select: { ...ITEM_SELECT, ...SIZED_SELECT } });
  const byKey = new Map(items.map((i) => [i.itemKey, i]));
  // Bảng giá theo kích thước: các mã cùng dòng cha (để đổi KT mặt / tính cửa dài) — đọc một lần cho mọi dòng cha cần.
  const sizedNodes = [...new Set(items.filter((i) => i.faceSize).map((i) => i.nodeId))];
  const sibRows = sizedNodes.length ? await tx.priceItem.findMany({ where: { versionId: active.id, nodeId: { in: sizedNodes } }, select: { itemKey: true, nodeId: true, model: true, costVnd: true, ...SIZED_SELECT } }) : [];
  const sibs = new Map<string, SizedItem[]>();
  for (const r of sibRows) { const a = sibs.get(r.nodeId) ?? []; a.push(sizedOf(r)); sibs.set(r.nodeId, a); }
  const priced: PricedLineOut[] = [];
  for (const { l, index } of want) {
    const it = byKey.get(l.priceKey as string);
    const at = 'lines[' + index + ']';
    if (!it) { errs.push({ field: at + '.priceKey', code: 'PRICE_ITEM_NOT_FOUND', message: 'Dòng ' + (index + 1) + ': model không còn trong bảng giá đang dùng — xoá dòng rồi thêm lại.' }); continue; }
    // Owner 14/12/2026: đơn giá = giá nhập × hệ số lợi nhuận của báo giá (thay hệ số Quản trị), mặc định 1.02.
    const pf = parseProfitFactor(l.priceFactor ?? PROFIT_FACTOR_DEFAULT);
    if (pf === null) { errs.push({ field: at + '.priceFactor', code: 'PRICE_FACTOR_TOO_LOW', message: 'Dòng ' + (index + 1) + ': hệ số lợi nhuận không được nhỏ hơn 1.' }); continue; }
    const tp = readTierPrices(it.tierPrices);
    if (tp) {   // mục 9: bảng giá nhiều mức — đơn giá theo mức giá của báo giá (mặc định bán lẻ); hệ số chỉ nhân khi người lập gửi
      const r = tierLinePrice(tp, tier, l.priceFactor, l.factorSent === true, l.typedPriceVnd);
      if (!r.ok) {
        const msg = r.code === 'PRICE_TIER_MISSING' ? ': bảng giá chưa có giá mức này cho model — gõ đơn giá.' : r.code === 'PRICE_FACTOR_TOO_LOW' ? ': hệ số không được nhỏ hơn 1.' : ': đơn giá phải là số nguyên, 0 – 999 999 999 999.';
        errs.push({ field: at + (r.code === 'PRICE_FACTOR_TOO_LOW' ? '.priceFactor' : '.unitPriceVnd'), code: r.code, message: 'Dòng ' + (index + 1) + msg }); continue;
      }
      priced.push({ index, unitPriceVnd: r.sell, costPriceVnd: it.costVnd, vatPercent: vatOf(it.vatPercent), minPriceVnd: r.min });
      continue;
    }
    if (it.faceSize) {   // mục 8: cửa gió theo kích thước — giá theo KT mặt; đơn giá = giá tối thiểu × hệ số (lưới: giá mua × 1,3 × hệ số)
      const rs = resolveSized(sizedOf(it), sibs.get(it.nodeId) ?? [], l.faceSize);
      if (!rs.ok) { errs.push({ field: at + '.extra', code: rs.code, message: 'Dòng ' + (index + 1) + (rs.code === 'PRICE_SIZE_MISMATCH' ? ': KT mặt khác chiều cao của mã đã chọn — chọn mã đúng chiều cao.' : ': không có cửa dài 1000 cùng loại để tính KT mặt này — nhập giá tay (dòng gõ tay).') }); continue; }
      const mk = rs.item.itemKey === it.itemKey ? dec(it.markup) : dec(sibRows.find((x) => x.itemKey === rs.item.itemKey)?.markup ?? null);
      const r = sizedLinePrice(rs.item.model, rs.costVnd, rs.minSellVnd, mk, l.priceFactor, l.factorSent === true);   // Owner 18/12: cửa theo giá tối thiểu; lưới × hệ số lưới
      if (r === null) { errs.push({ field: at + '.priceFactor', code: 'PRICE_FACTOR_TOO_LOW', message: 'Dòng ' + (index + 1) + ': hệ số không được nhỏ hơn 1.' }); continue; }
      const sell = r.sell;
      if (sell === null) { errs.push({ field: at + '.unitPriceVnd', code: 'AMOUNT_OUT_OF_RANGE', message: 'Dòng ' + (index + 1) + ': đơn giá tính ra vượt giới hạn.' }); continue; }
      priced.push({ index, unitPriceVnd: sell, costPriceVnd: rs.costVnd, vatPercent: vatOf(it.vatPercent), faceSize: rs.faceSize, neckSize: rs.neckSize, minPriceVnd: rs.minSellVnd, priceMarkup: r.markup });
      continue;
    }
    const sell = profitPrice(it.costVnd, pf);
    if (sell === null) { errs.push({ field: at + '.unitPriceVnd', code: 'AMOUNT_OUT_OF_RANGE', message: 'Dòng ' + (index + 1) + ': đơn giá tính ra vượt giới hạn.' }); continue; }
    priced.push({ index, unitPriceVnd: sell, costPriceVnd: it.costVnd, vatPercent: vatOf(it.vatPercent), capacityKw: it.capacityKw, origin: it.origin });
  }
  return { priced, errs };
}

// ───── Hình minh hoạ cho tệp PDF / Excel (mục 9): theo khoá của dòng báo giá (khoá mã => hình mã, khoá dòng cha => hình nhóm), bản đang dùng ─────
type ImageTx = Pick<Tx, 'priceList' | 'priceListVersion' | 'priceItem' | 'priceNode'>;
export async function priceImages(tx: ImageTx, templateId: string, keys: ReadonlyArray<string | null | undefined>): Promise<Map<string, { bytes: Buffer; type: 'png' | 'jpeg' }>> {
  const out = new Map<string, { bytes: Buffer; type: 'png' | 'jpeg' }>();
  const ks = [...new Set(keys.filter((k): k is string => typeof k === 'string' && /^[0-9a-f]{64}$/.test(k)))];
  if (ks.length === 0) return out;
  const pl = await tx.priceList.findUnique({ where: { templateId }, select: { id: true } });
  const active = pl ? await tx.priceListVersion.findFirst({ where: { priceListId: pl.id, status: 'ACTIVE' }, select: { id: true } }) : null;
  if (!active) return out;
  const items = await tx.priceItem.findMany({ where: { versionId: active.id, itemKey: { in: ks }, image: { not: null } }, select: { itemKey: true, image: true, imageType: true } });
  const nodes = await tx.priceNode.findMany({ where: { versionId: active.id, nodeKey: { in: ks }, image: { not: null } }, select: { nodeKey: true, image: true, imageType: true } });
  const put = (k: string, b: Uint8Array | null, t: string | null) => { if (b && (t === 'png' || t === 'jpeg')) out.set(k, { bytes: Buffer.from(b), type: t }); };
  for (const i of items) put(i.itemKey, i.image, i.imageType);
  for (const n of nodes) put(n.nodeKey, n.image, n.imageType);
  return out;
}

const on = (config: ConfigService | undefined, key: string): boolean => config?.get<unknown>(key) === true;
// Nút tải tệp: công tắc riêng PRICE_LIST_UPLOAD_ENABLED (production chỉ bật khi đạt K7, env.validation + os-memory-guard), hoặc công tắc
// đọc tệp của khách QUOTE_FILE_READER_ENABLED (máy dev / bản thử; production cấm).
const uploadOn = (config: ConfigService | undefined): boolean => on(config, 'PRICE_LIST_UPLOAD_ENABLED') || on(config, 'QUOTE_FILE_READER_ENABLED');
// Mọi lệnh ghi của MỘT bảng giá (tải tệp, áp dụng, đổi hệ số) xếp hàng bằng khoá tư vấn theo giao dịch. Không dùng SELECT … FOR UPDATE:
// PostgreSQL đòi quyền UPDATE trên price_list mà role ứng dụng không có (docs/B1.3_S1_APP_GRANTS_V5.sql.txt mục 2g).
const lockList = (tx: Prisma.TransactionClient, priceListId: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'price-list:' + priceListId}, 0))`;

export interface PriceDraftInput { pl: { id: string; code: string }; buffer: Buffer; sourceName: string; actorEmployeeId: string; requestId?: string; signal?: AbortSignal }
export interface PriceDraftResult { versionId: string; nodeCount: number; itemCount: number; skippedCount: number }
type DraftPrisma = Pick<PrismaService, '$transaction'>;
// Đọc tệp => bản NHÁP mới (bản nháp cũ chuyển sang lưu trữ). Dùng chung cho nút tải trên web và lệnh nạp trên VPS (cli/price-list-import.ts).
// Nhật ký chỉ ghi số đếm — không ghi giá nhập.
export async function writePriceDraft(prisma: DraftPrisma, audit: AuditPort, reader: PriceFileReadPort, input: PriceDraftInput): Promise<PriceDraftResult> {
  const { pl } = input;
  const out = await reader.read(input.buffer, { signal: input.signal });
  if (!out.ok) throw priceListErrors.readFailed(out.code);
  if (out.extract.kind !== 'xlsx') throw priceListErrors.notXlsx();
  // Tệp giá VRV (cột "Chi tiết") trước; không có => bảng giá theo kích thước (cửa gió nhựa AMIV, PRICE_LIST_DESIGN mục 8).
  // Tiếp theo: bảng giá nhiều mức (ống gió nhựa HDPE, mục 9) — có cột "Giá SC-VAP / đại lý / thợ / bán lẻ".
  const v0 = parsePriceSheet(out.extract);
  const t0 = v0.ok || v0.code === 'NO_ITEMS' ? v0 : parseTieredSheet(out.extract);
  const r = t0.ok || t0.code === 'NO_ITEMS' ? t0 : parseSizedSheets(out.extract);
  if (!r.ok) throw priceListErrors.parse(r.code);
  const nodeIds = r.nodes.map(() => randomUUID());
  // Hình minh hoạ chỉ cho bảng giá nhiều mức. Tệp hình hỏng => bỏ hình, vẫn nạp giá.
  let nodeImages = new Map<number, SheetImage>(); let itemImages = new Map<number, SheetImage>();
  if (r.items.some((it) => it.tierPrices)) {
    try {
      const im = await readSheetImages(input.buffer, r.sheet);
      ({ nodeImages, itemImages } = assignImages(r.nodes, r.items, im.images));
    } catch { /* không đọc được hình */ }
  }
  const tiers = (t: Partial<Record<string, bigint>> | undefined): Prisma.InputJsonValue | undefined =>
    t ? Object.fromEntries(Object.entries(t).map(([k, v]) => [k, String(v)])) : undefined;   // {} giữ lại: model của bảng nhiều mức chưa có giá mức nào
  const created = await prisma.$transaction(async (tx) => {
    await lockList(tx, pl.id);
    await tx.priceListVersion.updateMany({ where: { priceListId: pl.id, status: 'DRAFT' }, data: { status: 'ARCHIVED' } });
    const v = await tx.priceListVersion.create({
      data: { priceListId: pl.id, status: 'DRAFT', sourceName: input.sourceName, nodeCount: r.nodes.length, itemCount: r.items.length, skipped: r.skipped as unknown as Prisma.InputJsonValue, accessories: storedAccessories(r) as unknown as Prisma.InputJsonValue, createdById: input.actorEmployeeId },
      select: { id: true },
    });
    // Node cha luôn đứng trước node con (thứ tự đọc) => chèn theo thứ tự là đủ cho khoá ngoại parent_id.
    await tx.priceNode.createMany({ data: r.nodes.map((n, i) => ({ id: nodeIds[i], versionId: v.id, parentId: n.parentIndex === null ? null : nodeIds[n.parentIndex], seq: n.seq, level: n.level, label: n.label, nodeKey: n.key,
      ...(nodeImages.has(i) ? { image: new Uint8Array(nodeImages.get(i)!.bytes), imageType: nodeImages.get(i)!.type } : {}) })) });
    await tx.priceItem.createMany({ data: r.items.map((it, i) => ({ versionId: v.id, nodeId: nodeIds[it.nodeIndex], seq: it.seq, itemKey: it.key, model: it.model, description: it.description, capacityKw: it.capacityKw, origin: it.origin, unit: it.unit, costVnd: it.costVnd, vatPercent: it.vatPercent, faceSize: it.faceSize ?? '', neckSize: it.neckSize ?? '', minSellVnd: it.minSellVnd ?? null, markup: it.markup ?? null,
      ...(tiers(it.tierPrices) ? { tierPrices: tiers(it.tierPrices) } : {}),
      ...(itemImages.has(i) ? { image: new Uint8Array(itemImages.get(i)!.bytes), imageType: itemImages.get(i)!.type } : {}) })) });
    await audit.record(tx, {
      action: 'price_list.upload', entityType: 'price_list_version', entityId: v.id, entityCode: pl.code, summary: 'Tải bảng giá ' + pl.code + ' (bản nháp)',
      changes: { nodeCount: r.nodes.length, itemCount: r.items.length, skippedCount: r.skipped.length, accessoryCount: r.accessories.length, ...(nodeImages.size + itemImages.size > 0 ? { imageCount: nodeImages.size + itemImages.size } : {}) }, actorEmployeeId: input.actorEmployeeId, requestId: input.requestId,
    });
    return v;
  }, { timeout: 30000 });
  return { versionId: created.id, nodeCount: r.nodes.length, itemCount: r.items.length, skippedCount: r.skipped.length };
}

@Injectable()
export class PriceListService implements OnModuleInit {
  private readonly log = new Logger('PriceList');
  constructor(
    private readonly prisma: PrismaService,
    @Inject(ACTOR_PROVIDER) private readonly actors: ActorProvider,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(PRICE_LIST_READER) private readonly reader: PriceFileReadPort,
    @Optional() @Inject(ConfigService) private readonly config: ConfigService | undefined,
  ) {}

  // Bật PRICE_LIST_UPLOAD_ENABLED trên production mà máy chủ chưa đạt K7 => nút tải TẮT; ghi lý do để người vận hành thấy.
  onModuleInit(): void {
    const why = this.config?.get<unknown>('PRICE_LIST_UPLOAD_BLOCKED');
    if (typeof why === 'string' && why) this.log.warn('Nut Tai bang gia TAT: may chu chua dat dieu kien K7 (' + why + ').');
  }

  private admin(ctx: RequestCtx): void { if (this.actors.scopeFor(ctx.actor, 'quote.cost') === null) throw priceListErrors.forbidden(); }
  private user(ctx: RequestCtx): void {
    if (this.actors.scopeFor(ctx.actor, 'quote.create') === null && this.actors.scopeFor(ctx.actor, 'quote.cost') === null) throw priceListErrors.forbiddenUse();
  }
  private async list(code: string) {
    const pl = await this.prisma.priceList.findUnique({ where: { code }, select: { id: true, code: true, name: true, templateId: true } });
    if (!pl) throw priceListErrors.notFound();
    return pl;
  }
  private versionSummary = { id: true, status: true, sourceName: true, nodeCount: true, itemCount: true, skipped: true, createdAt: true, appliedAt: true } as const;

  // ───── Người lập báo giá: loại báo giá nào có bảng giá (để hiện ô "Thêm model") ─────
  async forTemplates(ctx: RequestCtx) {
    this.user(ctx);
    const rows = await this.prisma.priceList.findMany({ where: { templateId: { not: null } }, select: { code: true, name: true, templateId: true, versions: { where: { status: 'ACTIVE' }, select: { id: true } } }, orderBy: { code: 'asc' } });
    // Bảng giá nhiều mức (mục 9): tiers => hiện ô Mức giá; images => hiện ô "Kèm hình ảnh minh hoạ".
    return Promise.all(rows.map(async (r) => {
      const vid = r.versions[0]?.id;
      const tiers = vid ? (await this.prisma.priceItem.findFirst({ where: { versionId: vid, tierPrices: { not: Prisma.DbNull } }, select: { id: true } })) !== null : false;
      const images = vid ? (await this.prisma.priceItem.findFirst({ where: { versionId: vid, image: { not: null } }, select: { id: true } })) !== null
        || (await this.prisma.priceNode.findFirst({ where: { versionId: vid, image: { not: null } }, select: { id: true } })) !== null : false;
      return { code: r.code, name: r.name, templateId: r.templateId, hasActive: r.versions.length > 0, tiers, images };
    }));
  }

  // ───── Người lập báo giá: tìm model trong bảng giá đang dùng; trả GIÁ BÁN và GIÁ VỐN (Owner 12/12/2026), không trả hệ số ─────
  async search(ctx: RequestCtx, templateId: string, q: string) {
    this.user(ctx);
    const term = (q ?? '').trim();
    const pl = await this.prisma.priceList.findUnique({ where: { templateId }, select: { id: true, code: true, name: true } });
    if (!pl) throw priceListErrors.notFound();
    if (term.length < SEARCH_MIN) return { priceList: { code: pl.code, name: pl.name }, items: [] };
    const active = await this.prisma.priceListVersion.findFirst({ where: { priceListId: pl.id, status: 'ACTIVE' }, select: { id: true } });
    if (!active) return { priceList: { code: pl.code, name: pl.name }, items: [] };
    // Bảng giá theo kích thước (cửa gió nhựa): tìm từng từ + KT mặt trong bộ nhớ (một bản ~1.400 mã), cửa dài tính sẵn.
    const sizedList = await this.prisma.priceItem.findFirst({ where: { versionId: active.id, faceSize: { not: '' } }, select: { id: true } });
    if (sizedList) {
      const all = await this.prisma.priceItem.findMany({ where: { versionId: active.id }, select: { ...ITEM_SELECT, ...SIZED_SELECT } });
      const nodes = await this.prisma.priceNode.findMany({ where: { versionId: active.id }, select: NODE_SELECT });
      const paths = pathsOf(nodes);
      const labels = new Map([...paths].map(([id, p]) => [id, p.map((n) => n.label).join(' ')]));
      const factors = await factorMap(this.prisma, pl.id);
      const hits = searchSized(term, all.map((x) => ({ ...x, ...sizedOf(x) })), (id) => labels.get(id) ?? '', SEARCH_LIMIT);
      return { priceList: { code: pl.code, name: pl.name }, items: hits.map((h) => ({ ...userItem(h.item, paths, factors, h), ...(h.fuzzy ? { fuzzy: true } : {}) })) };
    }
    // Owner 21/12/2026 "Làm cả 2 mức": tìm từng từ bỏ dấu trong mã + tên + dòng cha; không ra => gợi ý gần đúng (fuzzy). Tìm trong bộ nhớ (một bản vài trăm mã).
    const all = await this.prisma.priceItem.findMany({ where: { versionId: active.id }, select: ITEM_SELECT, orderBy: { seq: 'asc' } });
    const nodes = await this.prisma.priceNode.findMany({ where: { versionId: active.id }, select: NODE_SELECT });
    const paths = pathsOf(nodes);
    const labels = new Map([...paths].map(([id, p]) => [id, p.map((n) => n.label).join(' ')]));
    const found = findMatches(searchTokens(term), all, (it) => it.model + ' ' + it.description + ' ' + (labels.get(it.nodeId) ?? ''), (it) => it.model, (it) => it.seq, SEARCH_LIMIT, (it) => it.model + ' ' + it.description);
    const factors = await factorMap(this.prisma, pl.id);
    return {
      priceList: { code: pl.code, name: pl.name },
      items: found.items.map((it) => ({ ...userItem(it, paths, factors), ...(found.fuzzy ? { fuzzy: true } : {}) })),
    };
  }

  // ───── Người lập báo giá: quy tắc hàng đi kèm của bảng giá đang dùng (Owner 11/12/2026) — hàng đi kèm có đủ thông tin để chèn như "Thêm model" ─────
  async accessories(ctx: RequestCtx, templateId: string) {
    this.user(ctx);
    const pl = await this.prisma.priceList.findUnique({ where: { templateId }, select: { id: true } });
    if (!pl) throw priceListErrors.notFound();
    const active = await this.prisma.priceListVersion.findFirst({ where: { priceListId: pl.id, status: 'ACTIVE' }, select: { id: true, accessories: true } });
    const rules = active ? readStoredAccessories(active.accessories) : [];
    if (!active || rules.length === 0) return { rules: [] };
    const items = await this.prisma.priceItem.findMany({ where: { versionId: active.id, itemKey: { in: rules.map((r) => r.target) } }, select: ITEM_SELECT });
    const nodes = await this.prisma.priceNode.findMany({ where: { versionId: active.id }, select: NODE_SELECT });
    const paths = pathsOf(nodes);
    const factors = await factorMap(this.prisma, pl.id);
    const byKey = new Map(items.map((it) => [it.itemKey, it]));
    return {
      rules: rules.flatMap((r) => {
        const it = byKey.get(r.target);
        return it ? [{ group: r.group, optional: r.optional, on: r.on, sources: r.sources, target: userItem(it, paths, factors) }] : [];
      }),
    };
  }

  // ───── Người lập báo giá: số hàng (thứ tự trong tệp) của các dòng bảng giá đang có trên báo giá — để chèn model mới đúng chỗ ─────
  async positions(ctx: RequestCtx, templateId: string, keys: readonly string[]) {
    this.user(ctx);
    const pl = await this.prisma.priceList.findUnique({ where: { templateId }, select: { id: true } });
    const active = pl ? await this.prisma.priceListVersion.findFirst({ where: { priceListId: pl.id, status: 'ACTIVE' }, select: { id: true } }) : null;
    if (!active || keys.length === 0) return {};
    const [nodes, items] = await Promise.all([
      this.prisma.priceNode.findMany({ where: { versionId: active.id, nodeKey: { in: [...keys] } }, select: { nodeKey: true, seq: true } }),
      this.prisma.priceItem.findMany({ where: { versionId: active.id, itemKey: { in: [...keys] } }, select: { itemKey: true, seq: true } }),
    ]);
    return Object.fromEntries([...nodes.map((n) => [n.nodeKey, n.seq]), ...items.map((i) => [i.itemKey, i.seq])]);
  }

  // ───── Quản trị (quote.cost) ─────
  async overview(ctx: RequestCtx) {
    this.admin(ctx);
    const rows = await this.prisma.priceList.findMany({
      select: { code: true, name: true, template: { select: { id: true, name: true } }, versions: { where: { status: { in: ['ACTIVE', 'DRAFT'] } }, select: this.versionSummary } },
      orderBy: { code: 'asc' },
    });
    return rows.map((r) => ({
      code: r.code, name: r.name, template: r.template,
      active: r.versions.find((v) => v.status === 'ACTIVE') ?? null,
      draft: r.versions.find((v) => v.status === 'DRAFT') ?? null,
      readerEnabled: uploadOn(this.config),
    }));
  }

  // Chi tiết một bản: cây dòng cha, model kèm giá nhập + hệ số + giá bán; bản nháp kèm so sánh với bản đang dùng.
  async version(ctx: RequestCtx, code: string, versionId: string) {
    this.admin(ctx);
    const pl = await this.list(code);
    const v = await this.prisma.priceListVersion.findFirst({ where: { id: versionId, priceListId: pl.id }, select: this.versionSummary });
    if (!v) throw priceListErrors.versionNotFound();
    const [nodes, items, factors] = await Promise.all([
      this.prisma.priceNode.findMany({ where: { versionId: v.id }, select: { id: true, parentId: true, seq: true, level: true, label: true, nodeKey: true }, orderBy: { seq: 'asc' } }),
      this.prisma.priceItem.findMany({ where: { versionId: v.id }, select: { id: true, nodeId: true, seq: true, itemKey: true, model: true, description: true, capacityKw: true, origin: true, unit: true, costVnd: true, vatPercent: true }, orderBy: { seq: 'asc' } }),
      factorMap(this.prisma, pl.id),
    ]);
    const paths = pathsOf(nodes);
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const acc = await this.prisma.priceListVersion.findUnique({ where: { id: v.id }, select: { accessories: true } });
    const itemByKey = new Map(items.map((it) => [it.itemKey, it]));
    // Hàng đi kèm (bản nháp / bản đang dùng): Quản trị xem trước khi Áp dụng — hàng đi kèm, model kéo theo, ô chọn, các chỗ đã chỉnh theo chữ trong ô.
    const accessories = readStoredAccessories(acc?.accessories).flatMap((a) => {
      const t = itemByKey.get(a.target);
      const sourceModels = Array.from(new Set(a.sources.map((k) => itemByKey.get(k)?.model).filter((m): m is string => !!m)));
      return t ? [{ group: a.group, optional: a.optional, on: a.on, fixes: a.fixes, target: { key: t.itemKey, seq: t.seq, model: t.model }, sourceModels }] : [];
    });
    let diff: { added: number; removed: number; changed: Array<{ key: string; model: string; oldCostVnd: string; newCostVnd: string }> } | null = null;
    if (v.status === 'DRAFT') {
      const act = await this.prisma.priceListVersion.findFirst({ where: { priceListId: pl.id, status: 'ACTIVE' }, select: { id: true } });
      if (act) {
        const old = await this.prisma.priceItem.findMany({ where: { versionId: act.id }, select: { itemKey: true, costVnd: true } });
        const oldMap = new Map(old.map((o) => [o.itemKey, o.costVnd]));
        const newKeys = new Set(items.map((i) => i.itemKey));
        diff = {
          added: items.filter((i) => !oldMap.has(i.itemKey)).length,
          removed: old.filter((o) => !newKeys.has(o.itemKey)).length,
          changed: items.filter((i) => oldMap.has(i.itemKey) && oldMap.get(i.itemKey) !== i.costVnd).map((i) => ({ key: i.itemKey, model: i.model, oldCostVnd: oldMap.get(i.itemKey)!.toString(), newCostVnd: i.costVnd.toString() })),
        };
      } else diff = { added: items.length, removed: 0, changed: [] };
    }
    return {
      priceList: { code: pl.code, name: pl.name }, version: v, diff, accessories,
      factorAll: factors.get(FACTOR_ALL) ?? null,
      nodes: nodes.map((n) => ({ key: n.nodeKey, level: n.level, label: n.label, seq: n.seq, parentKey: n.parentId ? byId.get(n.parentId)?.nodeKey ?? null : null, factor: factors.get(factorKeyOfNode(n.nodeKey)) ?? null })),
      items: items.map((it) => {
        const p = priceOf(it, paths.get(it.nodeId) ?? [], factors);
        return {
          key: it.itemKey, nodeKey: byId.get(it.nodeId)?.nodeKey ?? null, seq: it.seq, model: it.model, description: it.description, capacityKw: it.capacityKw, origin: it.origin, unit: it.unit, vatPercent: vatOf(it.vatPercent),
          costVnd: it.costVnd.toString(), ownFactor: factors.get(factorKeyOfItem(it.itemKey)) ?? null, factor: p.factor, unitPriceVnd: money(p.sell), priceIssue: p.issue,
        };
      }),
    };
  }

  // Tải tệp => bản NHÁP mới (bản nháp cũ chuyển sang lưu trữ). Bảng giá đang dùng không đổi cho tới khi bấm Áp dụng.
  async upload(ctx: RequestCtx, code: string, file: UploadedPriceFile | undefined, signal?: AbortSignal) {
    this.admin(ctx);
    if (!uploadOn(this.config)) throw priceListErrors.readerOff();
    const pl = await this.list(code);
    if (!file || !Buffer.isBuffer(file.buffer)) throw priceListErrors.noFile();
    const sourceName = (file.originalname ?? '').normalize('NFC').slice(0, SOURCE_NAME_MAX);
    const r = await writePriceDraft(this.prisma, this.audit, this.reader, { pl, buffer: file.buffer, sourceName, actorEmployeeId: ctx.actor.employeeId, requestId: ctx.requestId, signal });
    return this.version(ctx, code, r.versionId);
  }

  async apply(ctx: RequestCtx, code: string, versionId: string) {
    this.admin(ctx);
    const pl = await this.list(code);
    await this.prisma.$transaction(async (tx) => {
      await lockList(tx, pl.id);
      const v = await tx.priceListVersion.findFirst({ where: { id: versionId, priceListId: pl.id }, select: { id: true, status: true } });
      if (!v) throw priceListErrors.versionNotFound();
      if (v.status !== 'DRAFT') throw priceListErrors.notDraft();
      await tx.priceListVersion.updateMany({ where: { priceListId: pl.id, status: 'ACTIVE' }, data: { status: 'ARCHIVED' } });
      await tx.priceListVersion.update({ where: { id: v.id }, data: { status: 'ACTIVE', appliedAt: new Date(), appliedById: ctx.actor.employeeId } });
      await this.audit.record(tx, { action: 'price_list.apply', entityType: 'price_list_version', entityId: v.id, entityCode: pl.code, summary: 'Áp dụng bảng giá ' + pl.code, actorEmployeeId: ctx.actor.employeeId, requestId: ctx.requestId });
    });
    return this.overview(ctx);
  }

  // Đặt / bỏ hệ số. factor null = bỏ hệ số riêng (về hệ số của cấp trên). Mỗi lần đổi ghi lịch sử (không ghi giá trị vào nhật ký chung).
  async setFactor(ctx: RequestCtx, code: string, targetKey: string, factor: string | null) {
    this.admin(ctx);
    if (typeof targetKey !== 'string' || !isFactorTarget(targetKey)) throw priceListErrors.badTarget();
    if (factor !== null && parseFactor(factor) === null) throw priceListErrors.badFactor();
    const pl = await this.list(code);
    const value = factor === null ? null : new Prisma.Decimal(factor);
    await this.prisma.$transaction(async (tx) => {
      await lockList(tx, pl.id);
      const cur = await tx.priceFactor.findUnique({ where: { priceListId_targetKey: { priceListId: pl.id, targetKey } }, select: { id: true, factor: true } });
      // App không có DELETE (B1.3_S1_APP_GRANTS_V5 mục 2g): bỏ hệ số = UPDATE factor = NULL; hàng đã bỏ mà đặt lại = UPDATE.
      const old = cur?.factor ?? null;
      if (old === null ? value === null : value !== null && old.equals(value)) return;
      if (cur) await tx.priceFactor.update({ where: { id: cur.id }, data: { factor: value, updatedById: ctx.actor.employeeId, updatedAt: new Date() } });
      else await tx.priceFactor.create({ data: { priceListId: pl.id, targetKey, factor: value, updatedById: ctx.actor.employeeId } });
      await tx.priceFactorLog.create({ data: { priceListId: pl.id, targetKey, oldFactor: old, newFactor: value, changedById: ctx.actor.employeeId } });
      await this.audit.record(tx, { action: 'price_list.factor', entityType: 'price_list', entityId: pl.id, entityCode: pl.code, summary: 'Đổi hệ số bảng giá ' + pl.code, changes: { target: targetKey === FACTOR_ALL ? 'ALL' : targetKey.slice(0, 1) }, actorEmployeeId: ctx.actor.employeeId, requestId: ctx.requestId });
    });
    return { ok: true };
  }

  async factorLog(ctx: RequestCtx, code: string) {
    this.admin(ctx);
    const pl = await this.list(code);
    const rows = await this.prisma.priceFactorLog.findMany({ where: { priceListId: pl.id }, select: { targetKey: true, oldFactor: true, newFactor: true, changedAt: true, changedBy: { select: { code: true, fullName: true } } }, orderBy: { changedAt: 'desc' }, take: 200 });
    return rows.map((r) => ({ targetKey: r.targetKey, oldFactor: dec(r.oldFactor), newFactor: dec(r.newFactor), changedAt: r.changedAt, changedBy: r.changedBy }));
  }
}
