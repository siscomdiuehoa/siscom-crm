-- SISCOM CRM Bang gia cua gio nhua AMIV (20261218000000_price_item_sizes). Thiet ke: docs/PRICE_LIST_DESIGN.md muc 8.
-- Owner chot 18/12/2026 (Q1-Q7 + quy tac cua dai): bang gia co KT mat / KT co, gia ban toi thieu cua nha cung cap, he so gia ban rieng
--   (luoi loc = gia mua x 1,3); cua ngoai bang tinh tu cua 1000 cung loai x chieu dai / 1000 (x 1,07 khi >= 3800 mm).
-- CHI CONG THEM: 4 cot tren price_item (2 chu mac dinh '', 2 so NULL) + 2 cot NULL tren quote_line + CHECK.
-- Du lieu cu: KHONG UPDATE; dong hien co nhan '' / NULL => CHECK dat ngay. Bang gia VRV doc nhu cu (cot moi de trong).
-- Lop du lieu: min_sell_vnd, markup, quote_line.min_price_vnd, quote_line.price_markup la Restricted (QD-11) nhu cost_vnd - khong gui AI.
-- Quyen: KHONG GRANT/REVOKE (quyen muc bang cua siscom_app tren price_item / quote_line phu san cot moi).
-- Khoa: ADD COLUMN + ADD CONSTRAINT CHECK giu ACCESS EXCLUSIVE tren price_item, quote_line trong thoi gian ngan.
-- Duong lui: backend/docs/PRICE_ITEM_SIZES_ROLLBACK.sql.txt (viet san, khong tu chay). CHUA ap len database that nao.

-- AlterTable
ALTER TABLE "price_item" ADD COLUMN     "face_size" VARCHAR(30) NOT NULL DEFAULT '',
ADD COLUMN     "neck_size" VARCHAR(30) NOT NULL DEFAULT '',
ADD COLUMN     "min_sell_vnd" BIGINT,
ADD COLUMN     "markup" DECIMAL(6,4);

-- AlterTable
ALTER TABLE "quote_line" ADD COLUMN     "min_price_vnd" BIGINT,
ADD COLUMN     "price_markup" DECIMAL(6,4);

ALTER TABLE "price_item"
  ADD CONSTRAINT ck_pi_min_sell CHECK (min_sell_vnd IS NULL OR min_sell_vnd BETWEEN 1 AND 999999999999),
  ADD CONSTRAINT ck_pi_markup   CHECK (markup IS NULL OR markup >= 1);

ALTER TABLE "quote_line"
  ADD CONSTRAINT ck_ql_min_price    CHECK (min_price_vnd IS NULL OR (kind = 'ITEM' AND price_key IS NOT NULL AND min_price_vnd BETWEEN 1 AND 999999999999)),
  ADD CONSTRAINT ck_ql_price_markup CHECK (price_markup IS NULL OR (kind = 'ITEM' AND price_key IS NOT NULL AND price_markup >= 1));

COMMENT ON COLUMN price_item.face_size    IS 'Bang gia: kich thuoc mat (vi du 1200x150). Rong voi bang gia khong theo kich thuoc (VRV).';
COMMENT ON COLUMN price_item.neck_size    IS 'Bang gia: kich thuoc co.';
COMMENT ON COLUMN price_item.min_sell_vnd IS 'Bang gia: gia ban toi thieu cua nha cung cap (mot don vi, truoc VAT) - Restricted (QD-11).';
COMMENT ON COLUMN price_item.markup       IS 'Bang gia: he so gia ban rieng cua dong (luoi loc 1.3); don gia = gia nhap x markup x he so loi nhuan. NULL = 1. Restricted.';
COMMENT ON COLUMN quote_line.min_price_vnd IS 'Bang gia: gia ban toi thieu cua dong luc luu (canh bao duoi gia). Restricted.';
COMMENT ON COLUMN quote_line.price_markup  IS 'Bang gia: he so gia ban rieng cua dong luc luu (luoi loc). Restricted.';
