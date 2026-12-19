-- SISCOM CRM Bang gia nhieu muc + hinh minh hoa (20261219000000_price_tiers_images). Thiet ke: docs/PRICE_LIST_DESIGN.md muc 9.
-- Owner chot 19/12/2026 (Q1-Q6): bang gia ong gio nhua HDPE co 4 muc gia ban (SC-VAP / dai ly / tho / ban le), bao gia chon muc (mac dinh
--   ban le); hinh minh hoa lay tu tep Excel, gan vao dong cha / ma; bao gia co o "Kem hinh anh minh hoa" (tick => PDF/Excel co cot hinh).
-- CHI CONG THEM: 3 cot tren price_item, 2 cot tren price_node, 2 cot tren quote_version + CHECK.
-- Du lieu cu: KHONG UPDATE; dong hien co nhan NULL / false => CHECK dat ngay. Bang gia VRV / cua gio doc nhu cu (cot moi de trong).
-- Lop du lieu: tier_prices la Restricted (gia dai ly / tho / SC-VAP - khong gui AI, QD-11). Hinh: chi PNG / JPEG <= 2 MiB.
-- Quyen: KHONG GRANT/REVOKE (quyen muc bang cua siscom_app tren price_item / price_node / quote_version phu san cot moi).
-- Khoa: ADD COLUMN + ADD CONSTRAINT CHECK giu ACCESS EXCLUSIVE tren 3 bang trong thoi gian ngan.
-- Duong lui: backend/docs/PRICE_TIERS_IMAGES_ROLLBACK.sql.txt (viet san, khong tu chay). CHUA ap len database that nao.

-- AlterTable
ALTER TABLE "price_item" ADD COLUMN     "tier_prices" JSONB,
ADD COLUMN     "image" BYTEA,
ADD COLUMN     "image_type" VARCHAR(10);

-- AlterTable
ALTER TABLE "price_node" ADD COLUMN     "image" BYTEA,
ADD COLUMN     "image_type" VARCHAR(10);

-- AlterTable
ALTER TABLE "quote_version" ADD COLUMN     "price_tier" VARCHAR(10),
ADD COLUMN     "show_images" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "price_item"
  ADD CONSTRAINT ck_pi_tier_prices CHECK (tier_prices IS NULL OR jsonb_typeof(tier_prices) = 'object'),
  ADD CONSTRAINT ck_pi_image CHECK ((image IS NULL) = (image_type IS NULL) AND (image_type IS NULL OR image_type IN ('png', 'jpeg')) AND (image IS NULL OR octet_length(image) BETWEEN 1 AND 2097152));

ALTER TABLE "price_node"
  ADD CONSTRAINT ck_pn_image CHECK ((image IS NULL) = (image_type IS NULL) AND (image_type IS NULL OR image_type IN ('png', 'jpeg')) AND (image IS NULL OR octet_length(image) BETWEEN 1 AND 2097152));

ALTER TABLE "quote_version"
  ADD CONSTRAINT ck_qv_price_tier CHECK (price_tier IS NULL OR price_tier IN ('SC_VAP', 'DAI_LY', 'THO', 'BAN_LE'));

COMMENT ON COLUMN price_item.tier_prices   IS 'Bang gia nhieu muc: gia ban mot don vi theo muc {"SC_VAP","DAI_LY","THO","BAN_LE"} -> chuoi so dong; thieu muc = khong co khoa. Restricted.';
COMMENT ON COLUMN price_item.image         IS 'Bang gia: hinh minh hoa rieng cua ma (PNG / JPEG <= 2 MiB, lay tu tep Excel).';
COMMENT ON COLUMN price_item.image_type    IS 'Bang gia: png | jpeg.';
COMMENT ON COLUMN price_node.image         IS 'Bang gia: hinh minh hoa cua dong cha (PNG / JPEG <= 2 MiB).';
COMMENT ON COLUMN price_node.image_type    IS 'Bang gia: png | jpeg.';
COMMENT ON COLUMN quote_version.price_tier  IS 'Bao gia: muc gia cua bang gia nhieu muc (NULL = bang gia khong co muc).';
COMMENT ON COLUMN quote_version.show_images IS 'Bao gia: true => ban PDF / Excel co cot hinh minh hoa.';
