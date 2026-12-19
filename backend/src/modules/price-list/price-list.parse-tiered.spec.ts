import type { Cell, Extract, Row, TableBlock } from '../file-reader';
import { parseTieredSheet, TIERS, tierDescription } from './price-list.parse-tiered';
import { readTierPrices, tierLinePrice } from './price-list.parse-tiered';
import { parsePriceSheet } from './price-list.parse';
import { parseSizedSheets } from './price-list.parse-sized';

// Bảng giá giả dựng theo BỐ CỤC tệp giá ống gió nhựa HDPE thật (Owner gửi 19/12/2026). MỌI số và tên ở đây là giả.
type V = string | number;
function cell(col: number, v: V): Cell {
  return typeof v === 'number' ? { col, text: String(v), rawType: 'number', raw: v } : { col, text: v, rawType: 'string', raw: v };
}
const row = (n: number, vals: (V | undefined)[]): Row => ({ n, cells: vals.flatMap((v, col) => (v === undefined ? [] : [cell(col, v)])) });
const sheet = (name: string, rows: Row[]): TableBlock => ({ id: name, type: 'table', source: { sheet: name }, columnCount: 15, headerRows: [], columns: [], rows, hidden: false });
const extract = (...blocks: TableBlock[]): Extract => ({ version: 1, kind: 'xlsx', sha256: 'x', warnings: [], blocks });

const HEAD = ['STT ', 'Model ', 'Tên sản phẩm ', 'Thông Số Kỹ Thuật ', 'ĐVT ', 'Giá SC-VAP', 'Giá bán đại lí', 'Giá bán thợ', 'Giá bán lẻ', 'Hình Ảnh ', 'Mua tại kho LS China', 'Tệ', undefined, undefined, 'Giá'];
const G = 'Nhóm thử';
const HDPE = sheet('bảng giá đại lý', [
  row(2, ['BẢNG GIÁ ỐNG THỬ HDPE 2026', 'BẢNG GIÁ ỐNG THỬ HDPE 2026']),
  row(4, HEAD),
  row(5, ['A', 'Ống thử 2 lớp', 'Ống thử 2 lớp', 'Ống thử 2 lớp', undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, 0.95]),
  row(6, [1, 'TG75', 'Ống thử DN75', '- Đường kính ngoài: 75 mm\n- Quy cách: 50m/cuộn', 'm', 1000, 1100, 1200, 1500, undefined, 800, 3.6, undefined, 1600, 900]),
  row(7, [2, 'TG110', 'Ống thử DN110', undefined, 'm', 2000, 2200, 2400, 3000, undefined, 1600]),
  row(10, ['B', 'Phụ kiện thử', 'Phụ kiện thử', 'Phụ kiện thử']),
  row(11, [G, G, G, G]),
  row(12, [1, undefined, 'Cút thử DN75', 'DN75', 'cái', 300, 330, 360, 500, undefined, 200]),
  row(13, [2, 'YL75', 'Y thử DN75', undefined, 'cái', undefined, undefined, undefined, 700, undefined, 400]),          // chỉ có giá bán lẻ
  row(14, [3, 'OM115', 'Ống mềm thử DN115', undefined, 'cái', 500, 550, 600, 800, undefined, undefined, undefined, undefined, undefined, 450]),   // không có cột K, có cột "Giá"
  row(15, [4, 'VD75', 'Vòng đệm thử DN75', undefined, 'cái', 50, 55, 60, 80]),                                          // không giá vốn nào
  row(16, [5, 'C45', 'Cút 45 thử DN200', undefined, 'cái', undefined, undefined, undefined, undefined, undefined, 900]),  // chỉ giá vốn
  row(17, [6, 'DX300', 'Đai thử D300', undefined, 'cái']),                                                              // không giá nào
  row(18, [7, 'HC6', 'Hộp chia thử 6 cửa', undefined, 'cái', undefined, '-', '-', 9000, undefined, 4000]),                // ô "-" (M4 trống => 0)
  row(19, [8, 'BAD', 'Hàng sai giá', undefined, 'cái', 12.5, undefined, undefined, 100, undefined, 50]),
  row(20, ['Nhóm trống', 'Nhóm trống', 'Nhóm trống', 'Nhóm trống', 'cái']),
]);

describe('parseTieredSheet — bảng giá nhiều mức (ống gió nhựa HDPE)', () => {
  const r = parseTieredSheet(extract(HDPE));
  if (!r.ok) throw new Error('parse failed ' + r.code);
  const byModel = (m: string) => r.items.find((i) => i.model === m)!;

  it('nhận đủ 4 mức giá theo tên cột', () => {
    expect(TIERS.map((t) => t.key)).toEqual(['SC_VAP', 'DAI_LY', 'THO', 'BAN_LE']);
    expect(byModel('TG75').tierPrices).toEqual({ SC_VAP: 1000n, DAI_LY: 1100n, THO: 1200n, BAN_LE: 1500n });
  });

  it('dòng cha: chữ cái A/B => cấp 1 (tên ở cột Model), chữ ở cột STT => cấp 2', () => {
    const labels = r.nodes.map((n) => [n.level, n.label]);
    expect(labels).toEqual([[1, 'Ống thử 2 lớp'], [1, 'Phụ kiện thử'], [2, G]]);
    expect(r.nodes[2].parentIndex).toBe(1);
    expect(byModel('TG75').nodeIndex).toBe(0);
    expect(byModel('YL75').nodeIndex).toBe(2);
  });

  it('giá vốn: cột "Mua tại kho" trước, rồi cột "Giá", rồi mức giá thấp nhất', () => {
    expect(byModel('TG75').costVnd).toBe(800n);
    expect(byModel('OM115').costVnd).toBe(450n);
    expect(byModel('VD75').costVnd).toBe(50n);
    expect(byModel('VD75').costFallback).toBe('TIER');
    expect(byModel('OM115').costFallback).toBe('PRICE_COL');
    expect(byModel('TG75').costFallback).toBeUndefined();
  });

  it('Q5=B: mức thiếu để trống; ô "-" / 0 coi như trống', () => {
    expect(byModel('YL75').tierPrices).toEqual({ BAN_LE: 700n });
    expect(byModel('HC6').tierPrices).toEqual({ BAN_LE: 9000n });
    expect(byModel('C45').tierPrices).toEqual({});
    expect(byModel('C45').costVnd).toBe(900n);
  });

  it('không có giá vốn lẫn giá bán => bỏ qua NO_COST; số lẻ => BAD_COST', () => {
    expect(r.items.find((i) => i.model === 'DX300')).toBeUndefined();
    expect(r.skipped).toEqual(expect.arrayContaining([{ row: 17, reason: 'NO_COST', text: 'Đai thử D300' }, { row: 19, reason: 'BAD_COST', text: 'Hàng sai giá' }]));
    expect(JSON.stringify(r.skipped)).not.toMatch(/12\.5|100|50/);
  });

  it('không có Model => dùng tên làm mã; nội dung = tên + thông số; ĐVT theo tệp', () => {
    const it = r.items.find((i) => i.model === 'Cút thử DN75')!;
    expect(it.description).toBe('Cút thử DN75');
    expect(it.unit).toBe('cái');
    expect(byModel('TG75').description).toBe('Ống thử DN75');   // Owner 19/12/2026: chỉ tên, không kèm thông số dài
    expect(byModel('TG75').unit).toBe('m');
  });

  it('ghi số hàng Excel của mã và dòng cha (để gắn hình)', () => {
    expect(byModel('TG75').row).toBe(6);
    expect(r.nodes[2].row).toBe(11);
  });

  it('dòng cha không còn mã nào => bỏ', () => {
    expect(r.nodes.some((n) => n.label === 'Nhóm trống')).toBe(false);
  });

  it('khoá ổn định, không trùng', () => {
    const again = parseTieredSheet(extract(HDPE));
    if (!again.ok) throw new Error('x');
    expect(again.items.map((i) => i.key)).toEqual(r.items.map((i) => i.key));
    expect(new Set(r.items.map((i) => i.key)).size).toBe(r.items.length);
  });

  it('không nhận tệp VRV / cửa gió theo kích thước; hai bộ đọc kia cũng không nhận tệp HDPE', () => {
    const vrv = sheet('VRV', [row(3, ['STT', 'Chi tiết', 'ĐVT', 'Giá nhập']), row(4, [1, 'Model: X1', 'Bộ', 1000])]);
    expect(parseTieredSheet(extract(vrv))).toEqual({ ok: false, code: 'HEADER_NOT_FOUND' });
    expect(parsePriceSheet(extract(HDPE)).ok).toBe(false);
    expect(parseSizedSheets(extract(HDPE))).toEqual({ ok: false, code: 'HEADER_NOT_FOUND' });
  });

  it('mô tả mức giá cho người dùng', () => {
    expect(tierDescription('BAN_LE')).toBe('Giá bán lẻ');
    expect(tierDescription('XX')).toBeNull();
  });
});

// Owner 19/12/2026 (Q1=A, Q5=B): đơn giá theo mức giá của báo giá; mức thiếu giá => nhân viên gõ tay. Số giả.
describe('tierLinePrice — đơn giá dòng bảng giá nhiều mức', () => {
  const tp = { SC_VAP: 11_500n, DAI_LY: 12_000n, BAN_LE: 14_000n };
  it('đọc lại cột tier_prices (JSON chuỗi số); {} = bảng nhiều mức nhưng model không có giá mức nào; sai dạng => null', () => {
    expect(readTierPrices({ BAN_LE: '14000', THO: '13000' })).toEqual({ BAN_LE: 14_000n, THO: 13_000n });
    expect(readTierPrices(null)).toBeNull();
    expect(readTierPrices({})).toEqual({});
    expect(readTierPrices({ BAN_LE: 'abc', XX: '1' })).toBeNull();
    expect(readTierPrices([1])).toBeNull();
  });
  it('không gửi hệ số => đúng giá của mức (không làm tròn, không nhân 1,02)', () => {
    expect(tierLinePrice(tp, 'SC_VAP', '1.02', false, undefined)).toEqual({ ok: true, sell: 11_500n, min: 11_500n });
    expect(tierLinePrice(tp, 'BAN_LE', null, false, undefined)).toEqual({ ok: true, sell: 14_000n, min: 14_000n });
  });
  it('có hệ số => giá mức × hệ số, làm tròn lên nghìn; hệ số 1 => đúng giá', () => {
    expect(tierLinePrice(tp, 'SC_VAP', '1.1', true, undefined)).toEqual({ ok: true, sell: 13_000n, min: 11_500n });
    expect(tierLinePrice(tp, 'SC_VAP', '1', true, undefined)).toEqual({ ok: true, sell: 11_500n, min: 11_500n });
    expect(tierLinePrice(tp, 'SC_VAP', '0.9', true, undefined)).toEqual({ ok: false, code: 'PRICE_FACTOR_TOO_LOW' });
  });
  it('mức không có giá (Q5=B) => lấy đơn giá nhân viên gõ; không gõ => báo thiếu', () => {
    expect(tierLinePrice(tp, 'THO', null, false, '13500')).toEqual({ ok: true, sell: 13_500n, min: null });
    expect(tierLinePrice(tp, 'THO', null, false, '')).toEqual({ ok: false, code: 'PRICE_TIER_MISSING' });
    expect(tierLinePrice(tp, 'THO', null, false, undefined)).toEqual({ ok: false, code: 'PRICE_TIER_MISSING' });
    expect(tierLinePrice(tp, 'THO', null, false, '1e5')).toEqual({ ok: false, code: 'AMOUNT_OUT_OF_RANGE' });
    expect(tierLinePrice(tp, 'THO', null, false, '1000000000000')).toEqual({ ok: false, code: 'AMOUNT_OUT_OF_RANGE' });
  });
  it('model không có giá mức nào (Q5=B) => mọi mức đều gõ tay', () => {
    expect(tierLinePrice({}, 'BAN_LE', null, false, undefined)).toEqual({ ok: false, code: 'PRICE_TIER_MISSING' });
    expect(tierLinePrice({}, 'BAN_LE', null, false, '9000')).toEqual({ ok: true, sell: 9_000n, min: null });
  });
  it('mức có giá thì bỏ qua đơn giá gửi lên', () => {
    expect(tierLinePrice(tp, 'BAN_LE', null, false, '1')).toEqual({ ok: true, sell: 14_000n, min: 14_000n });
  });
});
