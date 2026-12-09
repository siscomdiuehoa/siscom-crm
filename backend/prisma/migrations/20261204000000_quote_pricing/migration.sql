-- SISCOM CRM Bao gia - cau hinh tinh gia theo loai bao gia (20261204000000_quote_pricing). CHI CONG THEM, tuong thich nguoc:
--   2 cot jsonb NULL (quote_template.pricing, quote_version.pricing), 1 ham kiem JSON fn_quote_pricing_ok, 2 CHECK, va THAY MOT HAM
--   fn_quote_version_guard (R-Q2a them cot pricing vao danh sach cot bi khoa sau khi gui; phan con lai chep NGUYEN VAN tu 20261125000000_quotes).
-- Thiet ke: docs/QUOTES_DESIGN.md muc 28. May chu CHI luu va kiem cau hinh; KHONG tinh don gia (don gia van la gia tri cua dong hang do nguoi lap gui).
-- Du lieu cu: KHONG UPDATE bang nao; moi dong hien co nhan pricing = NULL (= loai / phien ban khong co cau hinh tinh gia) => CHECK moi dat ngay.
--   KHONG nap gia tri that nao: so lieu that do mot buoc RIENG (Owner duyet) nap tren may chu, khong nam trong kho ma.
-- Quyen: KHONG GRANT/REVOKE. Quyen cua siscom_app tren quote_template / quote_version la quyen MUC BANG (APP_GRANTS_V5 muc 2e + quyen doc mac dinh)
--   nen cot moi duoc phu san. siscom_auth, siscom_acct: van khong co quyen nao tren hai bang.
-- Khoa: ALTER TABLE ... ADD COLUMN (khong mac dinh) + ADD CONSTRAINT CHECK giu ACCESS EXCLUSIVE tren hai bang trong thoi gian ngan (quet bang de kiem CHECK).
-- Rollback viet san (KHONG tu chay; tu choi khi con dong co pricing): backend/docs/QUOTES_PRICING_ROLLBACK.sql.txt.
--   QUOTES_Q2_ROLLBACK (go ca 5 bang) cung go ham fn_quote_pricing_ok va dong _prisma_migrations cua migration nay.
-- Ham dung CREATE OR REPLACE de ap lai sau rollback khong loi 42723. Khong co BEGIN/COMMIT tuong minh.
-- Da thu tren PostgreSQL tam cach ly. CHUA ap len database that nao.

-- 1. Ham kiem JSON (IMMUTABLE, dung trong CHECK), cung cach fn_quote_columns_ok.
-- C-9: pricing = NULL (khong co cau hinh) HOAC doi tuong co DUNG 11 khoa, moi gia tri la CHUOI:
--   kind = 'DUCT_AREA'; diameterKey, lengthKey = key cua HAI cot KHAC NHAU trong danh sach cot cua chinh dong do (cols);
--   pi, extraLengthM, calcUsdPerM2, exchangeRate, factor, costUsdPerM2, bulkCostUsdPerM2, bulkThresholdUsd = chuoi thap phan
--   ^[0-9]{1,9}(\.[0-9]{1,4})?$; extraLengthM >= 0, cac so con lai > 0.
CREATE OR REPLACE FUNCTION public.fn_quote_pricing_ok(p jsonb, cols jsonb) RETURNS boolean LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog, public AS $$
DECLARE k text; v text;
BEGIN
  IF p IS NULL THEN RETURN true; END IF;
  IF jsonb_typeof(p) <> 'object' OR (SELECT count(*) FROM jsonb_object_keys(p)) <> 11 THEN RETURN false; END IF;
  IF NOT (p ?& ARRAY['kind', 'diameterKey', 'lengthKey', 'pi', 'extraLengthM', 'calcUsdPerM2', 'exchangeRate', 'factor', 'costUsdPerM2', 'bulkCostUsdPerM2', 'bulkThresholdUsd']) THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_each(p) AS e(key, value) WHERE jsonb_typeof(e.value) <> 'string') THEN RETURN false; END IF;
  IF p ->> 'kind' <> 'DUCT_AREA' OR p ->> 'diameterKey' = p ->> 'lengthKey' THEN RETURN false; END IF;
  IF cols IS NULL OR jsonb_typeof(cols) <> 'array' THEN RETURN false; END IF;
  FOREACH k IN ARRAY ARRAY['diameterKey', 'lengthKey'] LOOP
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(cols) AS c(col) WHERE jsonb_typeof(c.col) = 'object' AND c.col ->> 'key' = p ->> k) THEN RETURN false; END IF;
  END LOOP;
  FOREACH k IN ARRAY ARRAY['pi', 'extraLengthM', 'calcUsdPerM2', 'exchangeRate', 'factor', 'costUsdPerM2', 'bulkCostUsdPerM2', 'bulkThresholdUsd'] LOOP
    v := p ->> k;
    IF v !~ '^[0-9]{1,9}(\.[0-9]{1,4})?$' THEN RETURN false; END IF;
    IF k <> 'extraLengthM' AND v::numeric <= 0 THEN RETURN false; END IF;
  END LOOP;
  RETURN true;
END $$;

-- 2. Cot + CHECK. quote_template.pricing: cau hinh cua loai; quote_version.pricing: ban chep luc lap bao gia / tao ban moi (nhu columns).
ALTER TABLE "quote_template" ADD COLUMN "pricing" JSONB;
ALTER TABLE "quote_version" ADD COLUMN "pricing" JSONB;
ALTER TABLE "quote_template" ADD CONSTRAINT ck_qt_pricing CHECK (public.fn_quote_pricing_ok(pricing, columns));
ALTER TABLE "quote_version" ADD CONSTRAINT ck_qv_pricing CHECK (public.fn_quote_pricing_ok(pricing, columns));

-- 3. fn_quote_version_guard: chep NGUYEN VAN tu 20261125000000_quotes (muc 9b), CHI them "OR NEW.pricing IS DISTINCT FROM OLD.pricing" vao R-Q2a.
--    Trigger trg_quote_version_guard giu nguyen (cung ten ham) => khong tao lai trigger.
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
    OR NEW.pricing IS DISTINCT FROM OLD.pricing) THEN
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

-- 4. Tai lieu trong DB
COMMENT ON COLUMN quote_template.pricing IS 'Cau hinh tinh gia cua loai bao gia (ong gio vai, kind DUCT_AREA); NULL = khong co. May chu chi luu va kiem (ck_qt_pricing), khong tinh gia.';
COMMENT ON COLUMN quote_version.pricing  IS 'Ban chep cau hinh tinh gia luc lap bao gia / tao ban moi; NULL = khong co. Khoa sau khi gui (R-Q2a, fn_quote_version_guard).';
