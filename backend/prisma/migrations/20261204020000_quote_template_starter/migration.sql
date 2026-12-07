-- SISCOM CRM Bao gia - hang mac dinh theo loai bao gia (20261204020000_quote_template_starter). CHI CONG THEM, tuong thich nguoc:
--   1 cot jsonb NULL (quote_template.starter), 1 ham kiem JSON fn_quote_starter_ok, 1 CHECK (ck_qt_starter). Khong bang, khong trigger, khong enum.
-- Thiet ke: docs/QUOTES_DESIGN.md muc 32. Bang dong hang cua trang "Tao bao gia" mo san `rows` hang, cac hang `lines` duoc dien san va ghim o CUOI bang.
--   May chu CHI luu va kiem cau hinh tren loai bao gia; KHONG dung no khi lap bao gia, KHONG chep vao phien ban (quote_version khong doi,
--   fn_quote_version_guard khong doi).
-- Du lieu cu: KHONG UPDATE bang nao; moi dong hien co nhan starter = NULL (= loai khong co hang mac dinh) => CHECK moi dat ngay.
--   KHONG nap gia tri that nao: noi dung that do mot buoc RIENG (Quan tri nap tren may chu) dua vao, khong nam trong kho ma.
-- Quyen: KHONG GRANT/REVOKE. Quyen cua siscom_app tren quote_template la quyen MUC BANG (APP_GRANTS_V5 muc 2e + quyen doc mac dinh)
--   nen cot moi duoc phu san. siscom_auth, siscom_acct: van khong co quyen nao tren bang.
-- Khoa: ALTER TABLE ... ADD COLUMN (khong mac dinh) + ADD CONSTRAINT CHECK giu ACCESS EXCLUSIVE tren quote_template trong thoi gian ngan (quet bang de kiem CHECK).
-- Rollback viet san (KHONG tu chay; tu choi khi con dong co starter): backend/docs/QUOTES_STARTER_ROLLBACK.sql.txt.
--   QUOTES_Q2_ROLLBACK (go ca 5 bang) cung go ham fn_quote_starter_ok va dong _prisma_migrations cua migration nay.
-- Ham dung CREATE OR REPLACE de ap lai sau rollback khong loi 42723. Khong co BEGIN/COMMIT tuong minh.
-- Da thu tren PostgreSQL tam cach ly. CHUA ap len database that nao.

-- 1. Ham kiem JSON (IMMUTABLE, dung trong CHECK), cung cach fn_quote_columns_ok / fn_quote_pricing_ok.
-- C-10: starter = NULL (khong co hang mac dinh) HOAC doi tuong co DUNG 2 khoa:
--   rows  = so nguyen 1..50 (so hang mo san cua bang, KE CA cac hang dien san);
--   lines = mang 1..10 phan tu va khong dai hon rows; moi phan tu la doi tuong co DUNG 6 khoa:
--     description  = chuoi 1..500 ky tu, khong chi gom khoang trang;
--     unit         = chuoi 0..20 ky tu;
--     unitPriceVnd = null HOAC chuoi chu so ^[0-9]{1,12}$ (cung mau voi don gia cua dong hang);
--     vatPercent   = null HOAC so 8 / 10;
--     quantityFactor = null HOAC chuoi thap phan ^[0-9]{1,9}(\.[0-9]{1,4})?$ va > 0 (cung mau voi `factor` cua cau hinh tinh gia, muc 28).
--       May chu chi luu; giao dien dung de tu tinh so luong cua hang (muc 32).
--     quantity     = null HOAC chuoi ^[0-9]{1,6}(\.[0-9]{1,3})?$ va > 0 (cung mau voi so luong cua dong hang); KHONG di cung quantityFactor.
--   Bo khoang trang hai dau cua description / unit la viec cua tang API (quotes.starter.ts); DB chi kiem do dai.
CREATE OR REPLACE FUNCTION public.fn_quote_starter_ok(p jsonb) RETURNS boolean LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog, public AS $$
DECLARE n int; r int; l jsonb; k text;
BEGIN
  IF p IS NULL THEN RETURN true; END IF;
  IF jsonb_typeof(p) <> 'object' OR (SELECT count(*) FROM jsonb_object_keys(p)) <> 2 THEN RETURN false; END IF;
  IF NOT (p ?& ARRAY['rows', 'lines']) THEN RETURN false; END IF;
  IF jsonb_typeof(p -> 'rows') <> 'number' OR jsonb_typeof(p -> 'lines') <> 'array' THEN RETURN false; END IF;
  IF p ->> 'rows' !~ '^[0-9]{1,2}$' THEN RETURN false; END IF;
  r := (p ->> 'rows')::int;
  n := jsonb_array_length(p -> 'lines');
  IF r < 1 OR r > 50 OR n < 1 OR n > 10 OR n > r THEN RETURN false; END IF;
  FOR l IN SELECT e.value FROM jsonb_array_elements(p -> 'lines') AS e(value) LOOP
    IF jsonb_typeof(l) <> 'object' OR (SELECT count(*) FROM jsonb_object_keys(l)) <> 6 THEN RETURN false; END IF;
    IF NOT (l ?& ARRAY['description', 'unit', 'unitPriceVnd', 'vatPercent', 'quantityFactor', 'quantity']) THEN RETURN false; END IF;
    IF jsonb_typeof(l -> 'description') <> 'string' OR jsonb_typeof(l -> 'unit') <> 'string' THEN RETURN false; END IF;
    IF char_length(l ->> 'description') > 500 OR btrim(l ->> 'description') = '' OR char_length(l ->> 'unit') > 20 THEN RETURN false; END IF;
    k := jsonb_typeof(l -> 'unitPriceVnd');
    IF k <> 'null' AND k <> 'string' THEN RETURN false; END IF;
    IF k = 'string' AND l ->> 'unitPriceVnd' !~ '^[0-9]{1,12}$' THEN RETURN false; END IF;
    k := jsonb_typeof(l -> 'vatPercent');
    IF k <> 'null' AND k <> 'number' THEN RETURN false; END IF;
    IF k = 'number' AND l ->> 'vatPercent' NOT IN ('8', '10') THEN RETURN false; END IF;
    k := jsonb_typeof(l -> 'quantityFactor');
    IF k <> 'null' AND k <> 'string' THEN RETURN false; END IF;
    IF k = 'string' THEN
      IF l ->> 'quantityFactor' !~ '^[0-9]{1,9}(\.[0-9]{1,4})?$' THEN RETURN false; END IF;
      IF (l ->> 'quantityFactor')::numeric <= 0 THEN RETURN false; END IF;
    END IF;
    k := jsonb_typeof(l -> 'quantity');
    IF k <> 'null' AND k <> 'string' THEN RETURN false; END IF;
    IF k = 'string' THEN
      IF l ->> 'quantity' !~ '^[0-9]{1,6}(\.[0-9]{1,3})?$' THEN RETURN false; END IF;
      IF (l ->> 'quantity')::numeric <= 0 THEN RETURN false; END IF;
      IF jsonb_typeof(l -> 'quantityFactor') <> 'null' THEN RETURN false; END IF;
    END IF;
  END LOOP;
  RETURN true;
END $$;

-- 2. Cot + CHECK. Chi o quote_template: phien ban bao gia KHONG giu ban chep cua cau hinh nay.
ALTER TABLE "quote_template" ADD COLUMN "starter" JSONB;
ALTER TABLE "quote_template" ADD CONSTRAINT ck_qt_starter CHECK (public.fn_quote_starter_ok(starter));

-- 3. Tai lieu trong DB
COMMENT ON COLUMN quote_template.starter IS 'Hang mac dinh cua loai bao gia: so hang mo san (rows) + cac hang dien san ghim o cuoi bang (lines); NULL = khong co. May chu chi luu va kiem (ck_qt_starter), khong dung khi lap bao gia.';
