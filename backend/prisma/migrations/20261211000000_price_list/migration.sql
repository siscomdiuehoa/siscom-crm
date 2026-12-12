-- SISCOM CRM Bang gia (20261211000000_price_list). Thiet ke: docs/PRICE_LIST_DESIGN.md. CHI CONG THEM, tuong thich nguoc:
--   6 bang moi (price_list, price_list_version, price_node, price_item, price_factor, price_factor_log), 1 enum, 2 cot NULL tren quote_line
--   (price_key, section_level), CHECK, 2 chi muc duy nhat co dieu kien (1 ban DANG DUNG, 1 ban NHAP moi bang gia).
-- Du lieu cu: KHONG UPDATE bang nao; moi dong quote_line hien co nhan price_key = NULL, section_level = NULL => CHECK moi dat ngay.
--   KHONG nap gia tri that nao: bang gia that do Quan tri tai len qua trang "Bang gia"; khong nam trong kho ma (repo cong khai).
-- Lop du lieu: gia nhap (price_item.cost_vnd), he so (price_factor, price_factor_log) la Restricted (QD-11) - che o tang ung dung, chi ma quote.cost.
-- Quyen: KHONG GRANT/REVOKE o day. Quyen ghi cua siscom_app tren 6 bang moi: docs/B1.3_S1_APP_GRANTS_V5.sql.txt muc 2g (cung PR, quy tac M-3);
--   app doc theo quyen mac dinh + docs/B1.3_S1_APP_SELECT_ALLOWLIST.sql.txt. App KHONG DELETE: bo he so = UPDATE factor = NULL.
-- Khoa: ALTER TABLE quote_line ADD COLUMN (khong mac dinh) + ADD CONSTRAINT CHECK giu ACCESS EXCLUSIVE tren quote_line trong thoi gian ngan.
-- Khong co BEGIN/COMMIT tuong minh. Da thu tren PostgreSQL tam cach ly (DB thu). CHUA ap len database that nao.

-- CreateEnum
CREATE TYPE "price_list_version_status" AS ENUM ('DRAFT', 'ACTIVE', 'ARCHIVED');

-- AlterTable
ALTER TABLE "quote_line" ADD COLUMN     "price_key" VARCHAR(64),
ADD COLUMN     "section_level" SMALLINT;

-- CreateTable
CREATE TABLE "price_list" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "code" VARCHAR(30) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "template_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "price_list_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "price_list_version" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "price_list_id" UUID NOT NULL,
    "status" "price_list_version_status" NOT NULL DEFAULT 'DRAFT',
    "source_name" VARCHAR(200) NOT NULL DEFAULT '',
    "node_count" INTEGER NOT NULL,
    "item_count" INTEGER NOT NULL,
    "skipped" JSONB NOT NULL DEFAULT '[]',
    "accessories" JSONB NOT NULL DEFAULT '[]',
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "applied_by" UUID,
    "applied_at" TIMESTAMPTZ(3),

    CONSTRAINT "price_list_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "price_node" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "version_id" UUID NOT NULL,
    "parent_id" UUID,
    "seq" INTEGER NOT NULL,
    "level" SMALLINT NOT NULL,
    "label" VARCHAR(500) NOT NULL,
    "node_key" VARCHAR(64) NOT NULL,

    CONSTRAINT "price_node_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "price_item" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "version_id" UUID NOT NULL,
    "node_id" UUID NOT NULL,
    "seq" INTEGER NOT NULL,
    "item_key" VARCHAR(64) NOT NULL,
    "model" VARCHAR(80) NOT NULL,
    "description" VARCHAR(500) NOT NULL,
    "capacity_kw" VARCHAR(30) NOT NULL DEFAULT '',
    "origin" VARCHAR(100) NOT NULL DEFAULT '',
    "unit" VARCHAR(30) NOT NULL DEFAULT 'Bộ',
    "cost_vnd" BIGINT NOT NULL,
    "vat_percent" SMALLINT,

    CONSTRAINT "price_item_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "price_factor" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "price_list_id" UUID NOT NULL,
    "target_key" VARCHAR(70) NOT NULL,
    "factor" DECIMAL(9,4),
    "updated_by" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "price_factor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "price_factor_log" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "price_list_id" UUID NOT NULL,
    "target_key" VARCHAR(70) NOT NULL,
    "old_factor" DECIMAL(9,4),
    "new_factor" DECIMAL(9,4),
    "changed_by" UUID NOT NULL,
    "changed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "price_factor_log_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "price_list_code_key" ON "price_list"("code");

-- CreateIndex
CREATE UNIQUE INDEX "price_list_template_id_key" ON "price_list"("template_id");

-- CreateIndex
CREATE INDEX "price_list_version_price_list_id_idx" ON "price_list_version"("price_list_id");

-- CreateIndex
CREATE INDEX "price_node_parent_id_idx" ON "price_node"("parent_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_price_node_version_key" ON "price_node"("version_id", "node_key");

-- CreateIndex
CREATE INDEX "price_item_node_id_idx" ON "price_item"("node_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_price_item_version_key" ON "price_item"("version_id", "item_key");

-- CreateIndex
CREATE UNIQUE INDEX "uq_price_factor_target" ON "price_factor"("price_list_id", "target_key");

-- CreateIndex
CREATE INDEX "price_factor_log_price_list_id_idx" ON "price_factor_log"("price_list_id");

-- AddForeignKey
ALTER TABLE "price_list" ADD CONSTRAINT "price_list_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "quote_template"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price_list_version" ADD CONSTRAINT "price_list_version_price_list_id_fkey" FOREIGN KEY ("price_list_id") REFERENCES "price_list"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price_list_version" ADD CONSTRAINT "price_list_version_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price_list_version" ADD CONSTRAINT "price_list_version_applied_by_fkey" FOREIGN KEY ("applied_by") REFERENCES "employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price_node" ADD CONSTRAINT "price_node_version_id_fkey" FOREIGN KEY ("version_id") REFERENCES "price_list_version"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price_node" ADD CONSTRAINT "price_node_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "price_node"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price_item" ADD CONSTRAINT "price_item_version_id_fkey" FOREIGN KEY ("version_id") REFERENCES "price_list_version"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price_item" ADD CONSTRAINT "price_item_node_id_fkey" FOREIGN KEY ("node_id") REFERENCES "price_node"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price_factor" ADD CONSTRAINT "price_factor_price_list_id_fkey" FOREIGN KEY ("price_list_id") REFERENCES "price_list"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price_factor" ADD CONSTRAINT "price_factor_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price_factor_log" ADD CONSTRAINT "price_factor_log_price_list_id_fkey" FOREIGN KEY ("price_list_id") REFERENCES "price_list"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price_factor_log" ADD CONSTRAINT "price_factor_log_changed_by_fkey" FOREIGN KEY ("changed_by") REFERENCES "employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Bang gia: CHECK (Prisma khong mo ta duoc CHECK / chi muc co dieu kien)
ALTER TABLE "quote_line"
  ADD CONSTRAINT ck_ql_price_key     CHECK (price_key IS NULL OR price_key ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT ck_ql_section_level CHECK (section_level IS NULL OR (kind = 'SECTION' AND section_level BETWEEN 1 AND 3));
ALTER TABLE "price_list"
  ADD CONSTRAINT ck_pl_code CHECK (code ~ '^[A-Z0-9_]{2,30}$'),
  ADD CONSTRAINT ck_pl_name CHECK (btrim(name) <> '');
ALTER TABLE "price_list_version"
  ADD CONSTRAINT ck_plv_counts  CHECK (node_count >= 0 AND item_count >= 0),
  ADD CONSTRAINT ck_plv_skipped CHECK (jsonb_typeof(skipped) = 'array'),
  ADD CONSTRAINT ck_plv_applied CHECK ((applied_at IS NULL) = (applied_by IS NULL) AND (status <> 'DRAFT' OR applied_at IS NULL) AND (status <> 'ACTIVE' OR applied_at IS NOT NULL));
ALTER TABLE "price_node"
  ADD CONSTRAINT ck_pn_level CHECK (level BETWEEN 1 AND 3),
  ADD CONSTRAINT ck_pn_label CHECK (btrim(label) <> ''),
  ADD CONSTRAINT ck_pn_key   CHECK (node_key ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT ck_pn_seq   CHECK (seq >= 0);
ALTER TABLE "price_item"
  ADD CONSTRAINT ck_pi_model CHECK (btrim(model) <> ''),
  ADD CONSTRAINT ck_pi_desc  CHECK (btrim(description) <> ''),
  ADD CONSTRAINT ck_pi_key   CHECK (item_key ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT ck_pi_cost  CHECK (cost_vnd BETWEEN 1 AND 999999999999),
  ADD CONSTRAINT ck_pi_seq   CHECK (seq >= 0),
  ADD CONSTRAINT ck_pi_vat   CHECK (vat_percent IS NULL OR vat_percent IN (8, 10));
ALTER TABLE "price_factor"
  ADD CONSTRAINT ck_pf_target CHECK (target_key ~ '^(ALL|N:[0-9a-f]{64}|I:[0-9a-f]{64})$'),
  ADD CONSTRAINT ck_pf_factor CHECK (factor IS NULL OR factor > 0);
ALTER TABLE "price_factor_log"
  ADD CONSTRAINT ck_pfl_target CHECK (target_key ~ '^(ALL|N:[0-9a-f]{64}|I:[0-9a-f]{64})$'),
  ADD CONSTRAINT ck_pfl_change CHECK (old_factor IS DISTINCT FROM new_factor);

-- Moi bang gia: toi da 1 ban DANG DUNG va 1 ban NHAP.
CREATE UNIQUE INDEX uq_price_list_version_active ON "price_list_version"("price_list_id") WHERE status = 'ACTIVE';
CREATE UNIQUE INDEX uq_price_list_version_draft  ON "price_list_version"("price_list_id") WHERE status = 'DRAFT';

COMMENT ON TABLE  price_item                  IS 'Bang gia: model. cost_vnd = gia nhap MOT don vi truoc VAT - Restricted (QD-11), chi ma quote.cost; khong bao gio gui AI.';
COMMENT ON TABLE  price_factor                IS 'Bang gia: he so do Owner dat. target_key: ALL | N:<khoa dong cha> | I:<khoa model>; gan model nhat thang. Restricted.';
COMMENT ON COLUMN quote_line.price_key        IS 'Bang gia: khoa model (ITEM) hoac khoa dong cha (SECTION) nguon; NULL = dong go tay.';
COMMENT ON COLUMN quote_line.section_level    IS 'Bang gia: cap dong cha 1 he thong / 2 nhom / 3 loai (chi SECTION); NULL = tieu de go tay.';
