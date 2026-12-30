-- SISCOM CRM Hop dong dot 1 (20261223000000_contracts). Dac ta: DAC-TA_HOP-DONG_2026-12-23 (Owner duyet 23/12/2026). CHI CONG THEM, tuong thich nguoc:
--   1 enum (contract_status) + 4 bang moi (contract, contract_installment, contract_payment, contract_change) + CHECK + 2 chi muc duy nhat rieng phan
--   + trigger chi-them, va THAY MOT HAM fn_auth_perm_class (them tien to "contract." vao nhom BIZ).
-- Du lieu cu: KHONG UPDATE bang nao, KHONG them cot vao bang cu. Khong nap dong nao.
-- Tien: dong, so nguyen. total_vnd = subtotal_vnd + vat_vnd (sau VAT - so dung de theo doi thanh toan). vat_percent NULL khi lay tu bao gia co nhieu muc thue.
-- Bat bien kiem o tang ung dung trong mot giao dich co khoa dong hop dong (contracts.rules.ts): tong cac dot = total_vnd; tong da thu <= total_vnd.
-- contract_payment CHI THEM / HUY: UPDATE hop le duy nhat = dat voided_at/voided_by/void_reason cho lan thu chua huy; DELETE/TRUNCATE bi chan.
-- contract_change CHI THEM. contract KHONG xoa (huy = status CANCELLED kem ly do).
-- Quyen: KHONG GRANT/REVOKE o day. Quyen ghi cua siscom_app tren 4 bang: docs/B1.3_S1_APP_GRANTS_V5.sql.txt (cung PR); ma quyen contract.* cap bang
--   bootstrap.ts (DB moi) hoac CONTRACTS_PERMISSIONS.sql.txt (DB da bootstrap, yeu cau 2 nguoi).
-- Rollback viet san (KHONG tu chay; tu choi khi con hop dong hoac con ma contract.*): backend/docs/CONTRACTS_ROLLBACK.sql.txt.
-- Khong co BEGIN/COMMIT tuong minh (prisma migrate deploy chay ca file trong mot giao dich ngam). CHUA ap len database that nao.

-- CreateEnum
CREATE TYPE "contract_status" AS ENUM ('ACTIVE', 'PAID', 'CANCELLED');

-- CreateTable
CREATE TABLE "contract" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "contract_no" VARCHAR(100) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "customer_id" UUID NOT NULL,
    "opportunity_id" UUID,
    "quote_id" UUID,
    "quote_version_id" UUID,
    "owner_id" UUID NOT NULL,
    "signed_on" DATE NOT NULL,
    "subtotal_vnd" BIGINT NOT NULL,
    "vat_percent" SMALLINT,
    "vat_vnd" BIGINT NOT NULL,
    "total_vnd" BIGINT NOT NULL,
    "signed_url" VARCHAR(1000),
    "note" VARCHAR(2000),
    "status" "contract_status" NOT NULL DEFAULT 'ACTIVE',
    "cancel_reason" VARCHAR(500),
    "cancelled_at" TIMESTAMPTZ(3),
    "cancelled_by" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "contract_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contract_installment" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "contract_id" UUID NOT NULL,
    "seq" SMALLINT NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "amount_vnd" BIGINT NOT NULL,
    "due_date" DATE,

    CONSTRAINT "contract_installment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contract_payment" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "contract_id" UUID NOT NULL,
    "installment_id" UUID NOT NULL,
    "paid_on" DATE NOT NULL,
    "amount_vnd" BIGINT NOT NULL,
    "note" VARCHAR(500),
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "voided_at" TIMESTAMPTZ(3),
    "voided_by" UUID,
    "void_reason" VARCHAR(500),

    CONSTRAINT "contract_payment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contract_change" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "contract_id" UUID NOT NULL,
    "kind" VARCHAR(40) NOT NULL,
    "summary" VARCHAR(500) NOT NULL,
    "changed_by" UUID NOT NULL,
    "changed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "contract_change_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "contract_customer_id_idx" ON "contract"("customer_id");

-- CreateIndex
CREATE INDEX "contract_opportunity_id_idx" ON "contract"("opportunity_id");

-- CreateIndex
CREATE INDEX "contract_owner_id_idx" ON "contract"("owner_id");

-- CreateIndex
CREATE INDEX "contract_status_idx" ON "contract"("status");

-- CreateIndex
CREATE UNIQUE INDEX "contract_installment_contract_id_seq_key" ON "contract_installment"("contract_id", "seq");

-- CreateIndex
CREATE INDEX "contract_payment_contract_id_idx" ON "contract_payment"("contract_id");

-- CreateIndex
CREATE INDEX "contract_payment_installment_id_idx" ON "contract_payment"("installment_id");

-- CreateIndex
CREATE INDEX "contract_change_contract_id_changed_at_idx" ON "contract_change"("contract_id", "changed_at");

-- AddForeignKey
ALTER TABLE "contract" ADD CONSTRAINT "contract_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contract" ADD CONSTRAINT "contract_opportunity_id_fkey" FOREIGN KEY ("opportunity_id") REFERENCES "opportunity"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contract" ADD CONSTRAINT "contract_quote_id_fkey" FOREIGN KEY ("quote_id") REFERENCES "quote"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contract" ADD CONSTRAINT "contract_quote_version_id_fkey" FOREIGN KEY ("quote_version_id") REFERENCES "quote_version"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contract" ADD CONSTRAINT "contract_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contract" ADD CONSTRAINT "contract_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contract" ADD CONSTRAINT "contract_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contract" ADD CONSTRAINT "contract_cancelled_by_fkey" FOREIGN KEY ("cancelled_by") REFERENCES "employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contract_installment" ADD CONSTRAINT "contract_installment_contract_id_fkey" FOREIGN KEY ("contract_id") REFERENCES "contract"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contract_payment" ADD CONSTRAINT "contract_payment_contract_id_fkey" FOREIGN KEY ("contract_id") REFERENCES "contract"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contract_payment" ADD CONSTRAINT "contract_payment_installment_id_fkey" FOREIGN KEY ("installment_id") REFERENCES "contract_installment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contract_payment" ADD CONSTRAINT "contract_payment_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contract_payment" ADD CONSTRAINT "contract_payment_voided_by_fkey" FOREIGN KEY ("voided_by") REFERENCES "employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contract_change" ADD CONSTRAINT "contract_change_contract_id_fkey" FOREIGN KEY ("contract_id") REFERENCES "contract"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contract_change" ADD CONSTRAINT "contract_change_changed_by_fkey" FOREIGN KEY ("changed_by") REFERENCES "employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- CHECK
ALTER TABLE "contract"
  ADD CONSTRAINT ck_contract_no        CHECK (btrim(contract_no) <> '' AND contract_no = btrim(contract_no)),
  ADD CONSTRAINT ck_contract_name      CHECK (btrim(name) <> ''),
  ADD CONSTRAINT ck_contract_amounts   CHECK (subtotal_vnd > 0 AND vat_vnd >= 0 AND total_vnd = subtotal_vnd + vat_vnd),
  ADD CONSTRAINT ck_contract_vat_pct   CHECK (vat_percent IS NULL OR vat_percent BETWEEN 0 AND 100),
  ADD CONSTRAINT ck_contract_url       CHECK (signed_url IS NULL OR signed_url ~ '^https://[^[:space:]]+$'),
  ADD CONSTRAINT ck_contract_quote     CHECK ((quote_id IS NULL) = (quote_version_id IS NULL)),
  ADD CONSTRAINT ck_contract_cancelled CHECK ((status = 'CANCELLED' AND cancelled_at IS NOT NULL AND cancelled_by IS NOT NULL AND cancel_reason IS NOT NULL AND btrim(cancel_reason) <> '')
                                              OR (status <> 'CANCELLED' AND cancelled_at IS NULL AND cancelled_by IS NULL AND cancel_reason IS NULL)),
  ADD CONSTRAINT ck_contract_version   CHECK (version >= 1);
ALTER TABLE "contract_installment"
  ADD CONSTRAINT ck_ci_seq    CHECK (seq BETWEEN 1 AND 12),
  ADD CONSTRAINT ck_ci_name   CHECK (btrim(name) <> ''),
  ADD CONSTRAINT ck_ci_amount CHECK (amount_vnd > 0);
ALTER TABLE "contract_payment"
  ADD CONSTRAINT ck_cp_amount CHECK (amount_vnd > 0),
  ADD CONSTRAINT ck_cp_voided CHECK ((voided_at IS NULL AND voided_by IS NULL AND void_reason IS NULL)
                                     OR (voided_at IS NOT NULL AND voided_by IS NOT NULL AND void_reason IS NOT NULL AND btrim(void_reason) <> ''));
ALTER TABLE "contract_change"
  ADD CONSTRAINT ck_cc_kind    CHECK (btrim(kind) <> ''),
  ADD CONSTRAINT ck_cc_summary CHECK (btrim(summary) <> '');

-- Chi muc duy nhat rieng phan: so hop dong (khong phan biet hoa thuong) va bao gia - chi tinh hop dong CON HIEU LUC (khong tinh da huy).
CREATE UNIQUE INDEX uq_contract_no_live    ON "contract" (lower(contract_no)) WHERE status <> 'CANCELLED';
CREATE UNIQUE INDEX uq_contract_quote_live ON "contract" (quote_id) WHERE status <> 'CANCELLED' AND quote_id IS NOT NULL;

-- Trigger: lan thu chi them / huy. UPDATE hop le DUY NHAT = huy mot lan thu chua huy, khong doi cot nao khac.
CREATE OR REPLACE FUNCTION public.fn_contract_payment_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.voided_at IS NOT NULL THEN
    RAISE EXCEPTION 'Lan thu % da huy, khong sua duoc.', OLD.id USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.voided_at IS NULL
     OR NEW.id IS DISTINCT FROM OLD.id OR NEW.contract_id IS DISTINCT FROM OLD.contract_id OR NEW.installment_id IS DISTINCT FROM OLD.installment_id
     OR NEW.paid_on IS DISTINCT FROM OLD.paid_on OR NEW.amount_vnd IS DISTINCT FROM OLD.amount_vnd OR NEW.note IS DISTINCT FROM OLD.note
     OR NEW.created_by IS DISTINCT FROM OLD.created_by OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Lan thu % chi duoc them hoac huy, khong sua.', OLD.id USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_contract_payment_guard       BEFORE UPDATE   ON contract_payment FOR EACH ROW EXECUTE FUNCTION public.fn_contract_payment_guard();
CREATE TRIGGER trg_contract_payment_no_delete   BEFORE DELETE   ON contract_payment FOR EACH ROW EXECUTE FUNCTION public.fn_block_mutation();
CREATE TRIGGER trg_contract_payment_no_truncate BEFORE TRUNCATE ON contract_payment FOR EACH STATEMENT EXECUTE FUNCTION public.fn_block_mutation();
CREATE TRIGGER trg_contract_change_append_only  BEFORE UPDATE OR DELETE ON contract_change FOR EACH ROW EXECUTE FUNCTION public.fn_block_mutation();
CREATE TRIGGER trg_contract_change_no_truncate  BEFORE TRUNCATE ON contract_change FOR EACH STATEMENT EXECUTE FUNCTION public.fn_block_mutation();
CREATE TRIGGER trg_contract_no_delete           BEFORE DELETE   ON contract FOR EACH ROW EXECUTE FUNCTION public.fn_block_mutation();
CREATE TRIGGER trg_contract_no_truncate         BEFORE TRUNCATE ON contract FOR EACH STATEMENT EXECUTE FUNCTION public.fn_block_mutation();

-- Lan thu phai thuoc dung hop dong cua dot (khong ghep dot cua hop dong khac).
CREATE OR REPLACE FUNCTION public.fn_contract_payment_same_contract() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.contract_installment i WHERE i.id = NEW.installment_id AND i.contract_id = NEW.contract_id) THEN
    RAISE EXCEPTION 'Dot thanh toan % khong thuoc hop dong %.', NEW.installment_id, NEW.contract_id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_contract_payment_same_contract BEFORE INSERT ON contract_payment FOR EACH ROW EXECUTE FUNCTION public.fn_contract_payment_same_contract();

COMMENT ON TABLE contract             IS 'Hop dong dot 1: ghi nhan hop dong (khong luu tep, chi duong dan https). total_vnd = sau VAT. Khong xoa; huy = CANCELLED kem ly do.';
COMMENT ON TABLE contract_installment IS 'Hop dong dot 1: dot thanh toan. Tong cac dot = contract.total_vnd (kiem o tang ung dung).';
COMMENT ON TABLE contract_payment     IS 'Hop dong dot 1: lan thu tien. Chi them / huy kem ly do (trg_contract_payment_guard).';
COMMENT ON TABLE contract_change      IS 'Hop dong dot 1: lich su thay doi, chi them.';

-- fn_auth_perm_class: xep them tien to "contract." vao nhom BIZ => SoD cua M1 cam vai tro `admin` giu cac ma nay (cung cach Sales S5 / Bao gia Q2 / AI R1-2,
--   cung thu tu khoa: bang permission, role_permission TRUOC, khoa tu van siscom.rbac SAU). TU CHOI neu da co vai tro admin giu ma contract.*.
DO $mig$
BEGIN
  IF to_regprocedure('public.fn_auth_perm_class(text)') IS NULL THEN
    RAISE EXCEPTION 'Hop dong: thieu fn_auth_perm_class(text) (chua ap M1).';
  END IF;
  LOCK TABLE public.permission, public.role_permission IN SHARE ROW EXCLUSIVE MODE;
  PERFORM pg_advisory_xact_lock(hashtext('siscom.rbac'));
  IF EXISTS (SELECT 1 FROM public.role_permission rp JOIN public.permission p ON p.id = rp.permission_id JOIN public.role r ON r.id = rp.role_id
             WHERE r.code = 'admin' AND p.code ~ '^contract\.') THEN
    RAISE EXCEPTION 'TU CHOI: vai tro admin dang giu quyen contract.* - go qua yeu cau 2 nguoi truoc khi ap migration nay.';
  END IF;
  EXECUTE $fn$
CREATE OR REPLACE FUNCTION public.fn_auth_perm_class(p_code text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog, public AS $body$
  SELECT CASE
    WHEN p_code = 'access.approve' THEN 'APPROVE'
    WHEN p_code IN ('employee.manage', 'role.manage', 'auth.credential.manage', 'auth.reset.request', 'access.request') THEN 'REQUEST'
    WHEN p_code ~ '^(customer|contact|activity|interaction|approval|opportunity|quote|ai|knowledge|contract)\.' THEN 'BIZ'
    ELSE 'OTHER' END $body$
  $fn$;
  EXECUTE $cm$COMMENT ON FUNCTION public.fn_auth_perm_class(text) IS 'B1.3 + Sales S5 + Bao gia Q2 + AI R1-2 + Hop dong: phan loai quyen APPROVE/REQUEST/BIZ/OTHER cho SoD (BIZ gom opportunity.*, quote.*, ai.*, knowledge.*, contract.*). Doi = migration moi.'$cm$;
END $mig$;
