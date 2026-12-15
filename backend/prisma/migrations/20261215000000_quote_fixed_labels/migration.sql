-- SISCOM CRM Ten cot co dinh theo loai bao gia (20261215000000_quote_fixed_labels). Thiet ke: docs/QUOTES_DESIGN.md muc 36 (Owner duyet 15/12/2026).
-- CHI CONG THEM: 2 cot jsonb NOT NULL DEFAULT '{}' (quote_template.fixed_labels, quote_version.fixed_labels) + 2 CHECK, va THAY MOT HAM fn_quote_version_guard
--   (R-Q2a them cot fixed_labels vao danh sach cot bi khoa sau khi gui; phan con lai chep NGUYEN VAN tu 20261204000000_quote_pricing). KHONG ham moi.
-- fixed_labels = doi tuong CHI gom cac cot co dinh duoc doi ten: khoa thuoc {tt, description, unit, quantity, unit_price, vat, amount, note};
--   moi gia tri la chuoi mot dong 1-40 ky tu, khong khoang trang dau/cuoi. Khoa vang = ten mac dinh (TT, Noi dung cong viec, ...).
-- quote_version.fixed_labels = ban CHEP cua loai luc lap bao gia / tao ban moi (nhu columns); ung dung KHONG BAO GIO UPDATE cot nay sau khi chen;
--   phien ban da gui: trigger tu choi doi cot nay (QUOTE_VERSION_LOCKED), nhu columns / pricing.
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

-- fn_quote_version_guard: chep NGUYEN VAN tu 20261204000000_quote_pricing (muc 3), CHI them "OR NEW.fixed_labels IS DISTINCT FROM OLD.fixed_labels" vao R-Q2a.
--   Trigger trg_quote_version_guard giu nguyen (cung ten ham) => khong tao lai trigger. Rollback tra ham ve ban quote_pricing.
CREATE OR REPLACE FUNCTION public.fn_quote_version_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  v_opp uuid; v_expected uuid; v_primary boolean; v_deleted timestamptz;
  n_item int; n_rate int; s8 bigint; s10 bigint;
BEGIN
  IF TG_OP = 'DELETE' THEN
    -- R-Q2b
    IF OLD.status <> 'DRAFT' THEN
      RAISE EXCEPTION 'QUOTE_VERSION_LOCKED: chi xoa duoc phien ban nhap.' USING ERRCODE = 'restrict_violation', CONSTRAINT = 'QUOTE_VERSION_LOCKED';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'INSERT' THEN
    -- R-Q15 (+ R-Q14 cho dong moi)
    IF NEW.accepted_opportunity_id IS NOT NULL THEN
      RAISE EXCEPTION 'QUOTE_ACCEPTED_REF_FORBIDDEN: accepted_opportunity_id chi do database xac lap.' USING ERRCODE = 'restrict_violation', CONSTRAINT = 'QUOTE_ACCEPTED_REF_FORBIDDEN';
    END IF;
    IF NEW.status <> 'DRAFT' OR NEW.sent_by IS NOT NULL OR NEW.sent_at IS NOT NULL OR NEW.decided_by IS NOT NULL OR NEW.decided_at IS NOT NULL OR NEW.reject_reason IS NOT NULL THEN
      RAISE EXCEPTION 'QUOTE_VERSION_INSERT_NOT_DRAFT: phien ban moi phai la nhap, chua co thong tin gui / ket qua.' USING ERRCODE = 'restrict_violation', CONSTRAINT = 'QUOTE_VERSION_INSERT_NOT_DRAFT';
    END IF;
    RETURN NEW;
  END IF;

  -- R-Q13: bat bien ke ca khi con la nhap
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.quote_id IS DISTINCT FROM OLD.quote_id OR NEW.version_no IS DISTINCT FROM OLD.version_no
     OR NEW.vat_mode IS DISTINCT FROM OLD.vat_mode OR NEW.created_by IS DISTINCT FROM OLD.created_by OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'QUOTE_VERSION_IMMUTABLE: khong duoc doi bao gia / so phien ban / cach tinh VAT / nguoi tao / ngay tao cua phien ban.' USING ERRCODE = 'restrict_violation', CONSTRAINT = 'QUOTE_VERSION_IMMUTABLE';
  END IF;
  -- R-Q3
  IF NEW.status IS DISTINCT FROM OLD.status
     AND NOT ((OLD.status = 'DRAFT' AND NEW.status = 'SENT') OR (OLD.status = 'SENT' AND NEW.status IN ('ACCEPTED', 'REJECTED'))) THEN
    RAISE EXCEPTION 'QUOTE_STATUS_TRANSITION: khong chuyen duoc trang thai % -> %.', OLD.status, NEW.status USING ERRCODE = 'restrict_violation', CONSTRAINT = 'QUOTE_STATUS_TRANSITION';
  END IF;
  -- R-Q2a: sau khi gui CHI duoc doi status, decided_by, decided_at, reject_reason, accepted_opportunity_id, updated_at.
  --        Danh sach duoi day la TOAN BO cot con lai (bai kiem B9 doi chieu voi information_schema: them cot ma quen dua vao day => test do).
  IF OLD.status <> 'DRAFT' AND (
       NEW.code_snapshot IS DISTINCT FROM OLD.code_snapshot OR NEW.item_name IS DISTINCT FROM OLD.item_name OR NEW.print_template IS DISTINCT FROM OLD.print_template
    OR NEW.template_name IS DISTINCT FROM OLD.template_name OR NEW.title IS DISTINCT FROM OLD.title OR NEW.columns IS DISTINCT FROM OLD.columns
    OR NEW.quote_date IS DISTINCT FROM OLD.quote_date OR NEW.valid_until IS DISTINCT FROM OLD.valid_until
    OR NEW.client_name IS DISTINCT FROM OLD.client_name OR NEW.client_contact IS DISTINCT FROM OLD.client_contact OR NEW.client_company IS DISTINCT FROM OLD.client_company
    OR NEW.client_phone IS DISTINCT FROM OLD.client_phone OR NEW.client_email IS DISTINCT FROM OLD.client_email OR NEW.client_address IS DISTINCT FROM OLD.client_address
    OR NEW.project_name IS DISTINCT FROM OLD.project_name
    OR NEW.quoter_name IS DISTINCT FROM OLD.quoter_name OR NEW.quoter_title IS DISTINCT FROM OLD.quoter_title OR NEW.quoter_phone IS DISTINCT FROM OLD.quoter_phone
    OR NEW.quoter_email IS DISTINCT FROM OLD.quoter_email
    OR NEW.intro IS DISTINCT FROM OLD.intro OR NEW.terms IS DISTINCT FROM OLD.terms OR NEW.payment_info IS DISTINCT FROM OLD.payment_info
    OR NEW.subtotal_vnd IS DISTINCT FROM OLD.subtotal_vnd OR NEW.base8_vnd IS DISTINCT FROM OLD.base8_vnd OR NEW.base10_vnd IS DISTINCT FROM OLD.base10_vnd
    OR NEW.vat8_vnd IS DISTINCT FROM OLD.vat8_vnd OR NEW.vat10_vnd IS DISTINCT FROM OLD.vat10_vnd OR NEW.total_vnd IS DISTINCT FROM OLD.total_vnd
    OR NEW.note IS DISTINCT FROM OLD.note OR NEW.sent_by IS DISTINCT FROM OLD.sent_by OR NEW.sent_at IS DISTINCT FROM OLD.sent_at
    OR NEW.pricing IS DISTINCT FROM OLD.pricing
    OR NEW.fixed_labels IS DISTINCT FROM OLD.fixed_labels) THEN
    RAISE EXCEPTION 'QUOTE_VERSION_LOCKED: phien ban da gui - khong sua noi dung.' USING ERRCODE = 'restrict_violation', CONSTRAINT = 'QUOTE_VERSION_LOCKED';
  END IF;

  -- R-Q14: accepted_opportunity_id CHI do DB xac lap (quote_id va quote.opportunity_id deu bat bien => gia tri khong the lech)
  SELECT q.opportunity_id INTO v_opp FROM public.quote q WHERE q.id = NEW.quote_id;
  v_expected := CASE WHEN NEW.status = 'ACCEPTED' THEN v_opp END;
  IF NEW.accepted_opportunity_id IS DISTINCT FROM v_expected
     AND NOT (OLD.status = 'SENT' AND NEW.status = 'ACCEPTED' AND NEW.accepted_opportunity_id IS NULL) THEN
    RAISE EXCEPTION 'QUOTE_ACCEPTED_REF_FORBIDDEN: accepted_opportunity_id chi do database xac lap.' USING ERRCODE = 'restrict_violation', CONSTRAINT = 'QUOTE_ACCEPTED_REF_FORBIDDEN';
  END IF;
  NEW.accepted_opportunity_id := v_expected;

  -- R-Q11: doi danh sach cot (chi con xay ra o nhap) khi con dong dung khoa bi bo
  IF NEW.columns IS DISTINCT FROM OLD.columns AND EXISTS (
       SELECT 1 FROM public.quote_line l CROSS JOIN LATERAL jsonb_object_keys(l.extra) AS k(key)
       WHERE l.quote_version_id = NEW.id AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(NEW.columns) AS c(col) WHERE c.col ->> 'key' = k.key)) THEN
    RAISE EXCEPTION 'QUOTE_COLUMN_IN_USE: con dong hang dung cot rieng bi bo.' USING ERRCODE = 'check_violation', CONSTRAINT = 'QUOTE_COLUMN_IN_USE';
  END IF;

  -- R-Q1: gui
  IF OLD.status = 'DRAFT' AND NEW.status = 'SENT' THEN
    PERFORM 1 FROM public.opportunity WHERE id = v_opp FOR UPDATE;                     -- diem khoa chung (5.4): gui <-> xoa mem bao gia
    SELECT q.deleted_at INTO v_deleted FROM public.quote q WHERE q.id = NEW.quote_id;
    IF v_deleted IS NOT NULL THEN
      RAISE EXCEPTION 'QUOTE_DELETED: bao gia da xoa - khong gui.' USING ERRCODE = 'restrict_violation', CONSTRAINT = 'QUOTE_DELETED';
    END IF;
    PERFORM 1 FROM public.quote_line l WHERE l.quote_version_id = NEW.id FOR UPDATE;   -- khoa moi dong cua phien ban
    SELECT count(*) FILTER (WHERE l.kind = 'ITEM'), count(DISTINCT l.vat_percent) FILTER (WHERE l.kind = 'ITEM'),
           coalesce(sum(l.amount_vnd) FILTER (WHERE l.vat_percent = 8), 0), coalesce(sum(l.amount_vnd) FILTER (WHERE l.vat_percent = 10), 0)
      INTO n_item, n_rate, s8, s10
      FROM public.quote_line l WHERE l.quote_version_id = NEW.id;
    IF n_item = 0 THEN
      RAISE EXCEPTION 'QUOTE_EMPTY: phien ban chua co dong hang nao.' USING ERRCODE = 'check_violation', CONSTRAINT = 'QUOTE_EMPTY';
    END IF;
    IF s8 <> NEW.base8_vnd OR s10 <> NEW.base10_vnd THEN
      RAISE EXCEPTION 'QUOTE_TOTAL_MISMATCH: tong theo muc VAT khong khop cac dong hang.' USING ERRCODE = 'check_violation', CONSTRAINT = 'QUOTE_TOTAL_MISMATCH';
    END IF;
    IF NEW.vat_mode = 'QUOTE' AND n_rate > 1 THEN
      RAISE EXCEPTION 'QUOTE_VAT_MIXED: bao gia mot muc VAT nhung cac dong hang co hai muc.' USING ERRCODE = 'check_violation', CONSTRAINT = 'QUOTE_VAT_MIXED';
    END IF;
  END IF;

  -- R-Q7: chap nhan [QB6, QB7]
  IF OLD.status = 'SENT' AND NEW.status = 'ACCEPTED' THEN
    PERFORM 1 FROM public.opportunity WHERE id = v_opp FOR UPDATE;                     -- diem khoa chung (5.4)
    SELECT q.is_primary INTO v_primary FROM public.quote q WHERE q.id = NEW.quote_id;  -- doc SAU khi giu khoa
    IF NOT coalesce(v_primary, false) THEN
      RAISE EXCEPTION 'QUOTE_NOT_PRIMARY: chi chap nhan duoc phien ban cua bao gia dang theo duoi.' USING ERRCODE = 'restrict_violation', CONSTRAINT = 'QUOTE_NOT_PRIMARY';
    END IF;
    IF EXISTS (SELECT 1 FROM public.quote_version x WHERE x.accepted_opportunity_id = v_opp AND x.id <> NEW.id) THEN
      RAISE EXCEPTION 'QUOTE_ALREADY_ACCEPTED: co hoi da co phien ban bao gia duoc chap nhan.' USING ERRCODE = 'restrict_violation', CONSTRAINT = 'QUOTE_ALREADY_ACCEPTED';
    END IF;
  END IF;
  RETURN NEW;
END $$;
