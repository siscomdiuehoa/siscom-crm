-- SISCOM CRM He so loi nhuan cua bao gia bang gia (20261214000000_quote_line_price_factor). Thiet ke: docs/PRICE_LIST_DESIGN.md muc 2.4.
-- Owner 14/12/2026: bao gia VRV Daikin - nhan vien nhap he so loi nhuan (mac dinh 1.02, khong duoi 1; =1 de xem tong gia mua vao),
--   THAY he so Quan tri khi tinh don gia dong bang gia. Luu tren tung dong bang gia (cung mot gia tri cho ca bao gia).
-- CHI CONG THEM: 1 cot NULL tren quote_line + 1 CHECK. Du lieu cu: KHONG UPDATE; moi dong hien co nhan NULL => CHECK dat ngay.
-- Dong da gui bi khoa san boi fn_quote_line_guard (theo trang thai phien ban, khong liet ke cot) => khong doi ham guard.
-- Lop du lieu: Restricted (QD-11) nhu cost_price_vnd - he so + don gia suy ra gia nhap; khong bao gio gui AI.
-- Quyen: KHONG GRANT/REVOKE (quyen muc bang cua siscom_app tren quote_line phu san cot moi).
-- Khoa: ALTER TABLE ADD COLUMN (khong mac dinh) + ADD CONSTRAINT CHECK giu ACCESS EXCLUSIVE tren quote_line trong thoi gian ngan.
-- Duong lui: backend/docs/QUOTE_LINE_PRICE_FACTOR_ROLLBACK.sql.txt (viet san, khong tu chay). CHUA ap len database that nao.

-- AlterTable
ALTER TABLE "quote_line" ADD COLUMN     "price_factor" DECIMAL(6,4);

ALTER TABLE "quote_line"
  ADD CONSTRAINT ck_ql_price_factor CHECK (price_factor IS NULL OR (kind = 'ITEM' AND price_key IS NOT NULL AND price_factor >= 1));

COMMENT ON COLUMN quote_line.price_factor IS 'Bang gia: he so loi nhuan nhan vien nhap (>= 1, mac dinh 1.02); don gia = gia nhap x he so. NULL = dong go tay / tieu de. Restricted.';
