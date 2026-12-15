-- SISCOM CRM Ten cot co dinh theo loai bao gia (20261215000000_quote_fixed_labels). Thiet ke: docs/QUOTES_DESIGN.md muc 37 (Owner duyet 15/12/2026).
-- CHI CONG THEM: 2 cot jsonb NOT NULL DEFAULT '{}' (quote_template.fixed_labels, quote_version.fixed_labels) + 2 CHECK. KHONG ham moi, KHONG doi trigger.
-- fixed_labels = doi tuong CHI gom cac cot co dinh duoc doi ten: khoa thuoc {tt, description, unit, quantity, unit_price, vat, amount, note};
--   moi gia tri la chuoi mot dong 1-40 ky tu, khong khoang trang dau/cuoi. Khoa vang = ten mac dinh (TT, Noi dung cong viec, ...).
-- quote_version.fixed_labels = ban CHEP cua loai luc lap bao gia / tao ban moi (nhu columns); ung dung KHONG BAO GIO UPDATE cot nay sau khi chen.
-- Du lieu cu: KHONG UPDATE; moi dong nhan '{}' (ADD COLUMN ... DEFAULT hang so: PostgreSQL 11+ khong viet lai bang) => giao dien nhu cu, CHECK dat ngay.
-- Quyen: KHONG GRANT/REVOKE (quyen muc bang cua siscom_app tren hai bang phu san cot moi).
-- Khoa: ALTER TABLE ADD COLUMN + ADD CONSTRAINT CHECK giu ACCESS EXCLUSIVE tren hai bang trong thoi gian ngan (quet bang de kiem CHECK).
-- Duong lui: backend/docs/QUOTE_FIXED_LABELS_ROLLBACK.sql.txt (viet san, khong tu chay). CHUA ap len database that nao.

-- AlterTable
ALTER TABLE "quote_template" ADD COLUMN     "fixed_labels" JSONB NOT NULL DEFAULT '{}';

-- AlterTable
ALTER TABLE "quote_version" ADD COLUMN     "fixed_labels" JSONB NOT NULL DEFAULT '{}';

ALTER TABLE "quote_template" ADD CONSTRAINT ck_qt_fixed_labels CHECK (
  jsonb_typeof(fixed_labels) = 'object'
  AND (fixed_labels - ARRAY['tt', 'description', 'unit', 'quantity', 'unit_price', 'vat', 'amount', 'note']) = '{}'::jsonb
  AND NOT jsonb_path_exists(fixed_labels, '$.* ? (@.type() != "string" || !(@ like_regex "^[^\\s](.{0,38}[^\\s])?$"))'));

ALTER TABLE "quote_version" ADD CONSTRAINT ck_qv_fixed_labels CHECK (
  jsonb_typeof(fixed_labels) = 'object'
  AND (fixed_labels - ARRAY['tt', 'description', 'unit', 'quantity', 'unit_price', 'vat', 'amount', 'note']) = '{}'::jsonb
  AND NOT jsonb_path_exists(fixed_labels, '$.* ? (@.type() != "string" || !(@ like_regex "^[^\\s](.{0,38}[^\\s])?$"))'));

COMMENT ON COLUMN quote_template.fixed_labels IS 'Ten cot co dinh da doi ({khoa: ten}); khoa vang = ten mac dinh.';
COMMENT ON COLUMN quote_version.fixed_labels IS 'Ban chep fixed_labels cua loai luc lap / tao ban moi; khong doi sau khi chen.';
