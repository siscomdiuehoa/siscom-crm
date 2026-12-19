-- SISCOM CRM Bang gia nhieu muc + hinh minh hoa (20261219000000_price_tiers_images). Thiet ke: docs/PRICE_LIST_DESIGN.md muc 9.
-- Owner chot 19/12/2026 (Q1-Q6): bang gia ong gio nhua HDPE co 4 muc gia ban (SC-VAP / dai ly / tho / ban le), bao gia chon muc (mac dinh
--   ban le); hinh minh hoa lay tu tep Excel, gan vao dong cha / ma; bao gia co o "Kem hinh anh minh hoa" (tick => PDF/Excel co cot hinh).
-- CHI CONG THEM: 3 cot tren price_item, 2 cot tren price_node, 2 cot tren quote_version + CHECK.
-- Du lieu cu: KHONG UPDATE; dong hien co nhan NULL / false => CHECK dat ngay. Bang gia VRV / cua gio doc nhu cu (cot moi de trong).
-- Lop du lieu: tier_prices la Restricted (gia dai ly / tho / SC-VAP - khong gui AI, QD-11). Hinh: chi PNG / JPEG <= 2 MiB.
-- Quyen: KHONG GRANT/REVOKE (quyen muc bang cua siscom_app tren price_item / price_node / quote_version phu san cot moi).
-- Khoa: ADD COLUMN + ADD CONSTRAINT CHECK giu ACCESS EXCLUSIVE tren 3 bang trong thoi gian ngan.
-- Thay MOT ham fn_quote_version_guard: R-Q2a khoa them price_tier, show_images sau khi gui (con lai chep NGUYEN VAN tu 20261215000000_quote_fixed_labels).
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

-- fn_quote_version_guard: chep NGUYEN VAN tu 20261215000000_quote_fixed_labels, CHI them price_tier + show_images vao R-Q2a (phien ban da gui khong doi muc gia / kem hinh).
--   Trigger trg_quote_version_guard giu nguyen (cung ten ham). Rollback tra ham ve ban quote_fixed_labels.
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
    OR NEW.fixed_labels IS DISTINCT FROM OLD.fixed_labels
    OR NEW.price_tier IS DISTINCT FROM OLD.price_tier OR NEW.show_images IS DISTINCT FROM OLD.show_images) THEN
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
