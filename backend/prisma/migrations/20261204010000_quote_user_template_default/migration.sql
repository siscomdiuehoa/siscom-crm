-- SISCOM CRM Bao gia - mac dinh theo LOAI bao gia cua tung nguoi (20261204010000_quote_user_template_default). CHI CONG THEM, tuong thich nguoc:
--   1 bang moi quote_user_template_default (khoa chinh ghep employee_id + template_id), 2 khoa ngoai RESTRICT. Khong ham, khong trigger, khong enum.
-- Thiet ke: docs/QUOTES_DESIGN.md muc 29. Nho bon o chu cua khoi "Cau chao / Dieu khoan / Thong tin tai khoan / Ghi chu noi bo" ma mot nguoi dung lan
--   gan nhat cho MOT loai bao gia, de dien san bao gia KE TIEP cua chinh nguoi do voi loai do (cung y tuong quote_user_default - mac dinh ca nhan [QB15]).
-- Do dai: bang do dai cua chinh cac cot tuong ung o quote_version (intro 300, terms 4000, payment_info 2000, note 2000 - 20261125000000_quotes).
-- Du lieu cu: KHONG UPDATE bang nao, KHONG nap dong nao. Chua co dong = hanh vi cu (dien san tu loai bao gia + mac dinh ca nhan).
-- Khoa ngoai: employee RESTRICT (nhu quote_user_default); quote_template RESTRICT - loai bao gia KHONG BAO GIO bi xoa cung (R-Q12,
--   trg_quote_template_no_delete) nen RESTRICT khong chan thao tac nghiep vu nao.
-- Quyen: KHONG GRANT/REVOKE trong migration (nhu 20261125000000_quotes). Sau tach role, bang moi nhan SELECT cho siscom_app theo quyen mac dinh
--   (APP_GRANTS_V5 muc 6) - da them vao B1.3_S1_APP_SELECT_ALLOWLIST; quyen ghi INSERT + UPDATE (KHONG DELETE) cap o APP_GRANTS_V5 muc 2e,
--   PHAI chay lai APP_GRANTS_V5 sau migrate deploy. siscom_auth, siscom_acct: khong co quyen nao tren bang.
-- Khoa: CREATE TABLE + 2 FOREIGN KEY (SHARE ROW EXCLUSIVE ngan tren employee va quote_template luc them rang buoc; bang moi rong nen khong quet).
-- Rollback viet san (KHONG tu chay; tu choi khi con dong): backend/docs/QUOTES_TEMPLATE_DEFAULT_ROLLBACK.sql.txt.
--   QUOTES_Q2_ROLLBACK (go ca Bao gia) cung go bang nay va dong _prisma_migrations cua migration nay.
-- Khong co BEGIN/COMMIT tuong minh. Da thu tren PostgreSQL tam cach ly. CHUA ap len database that nao.

CREATE TABLE "quote_user_template_default" (
    "employee_id" UUID NOT NULL,
    "template_id" UUID NOT NULL,
    "intro" VARCHAR(300) NOT NULL DEFAULT '',
    "terms" VARCHAR(4000) NOT NULL DEFAULT '',
    "payment_info" VARCHAR(2000) NOT NULL DEFAULT '',
    "note" VARCHAR(2000) NOT NULL DEFAULT '',
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "quote_user_template_default_pkey" PRIMARY KEY ("employee_id","template_id")
);
ALTER TABLE "quote_user_template_default" ADD CONSTRAINT "quote_user_template_default_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "quote_user_template_default" ADD CONSTRAINT "quote_user_template_default_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "quote_template"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

COMMENT ON TABLE quote_user_template_default IS 'Bao gia: mac dinh theo loai bao gia cua tung nguoi (cau chao, dieu khoan, thong tin tai khoan, ghi chu noi bo) - dien san bao gia ke tiep cua chinh nguoi do voi loai do.';
