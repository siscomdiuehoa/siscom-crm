-- SISCOM CRM AI R1-2 (20261209000000_ai_foundation). CHI CONG THEM, tuong thich nguoc: 5 enum, 3 ham kiem (IMMUTABLE), 9 bang ai_*, CHECK,
--   chi muc (ke ca chi muc duy nhat co dieu kien), 6 ham trigger, nap san HAI dong ai_agent (sales, knowledge - TAT, chua co cau hinh),
--   va THAY MOT HAM fn_auth_perm_class (them tien to "ai." va "knowledge." vao nhom BIZ).
-- Thiet ke: docs/SISCOM_AI_R1_DB_PLAN.md (PR #279, Owner duyet 07/12/2026) muc 2-5. Bo sung so voi ke hoach (Owner cho phep 09/12/2026, dieu kien 2
--   cua review PR #284): ai_run.cost_uncertain (chi phi ghi tren luot chua chac du) va ai_run.attempts (so lan goi nha cung cap trong luot).
-- Du lieu cu: KHONG UPDATE bang nao, KHONG them cot vao bang cu. Khong co bang nao chua khoa API hay bi mat.
-- Quyen: KHONG GRANT/REVOKE o day. Quyen cua siscom_app tren 9 bang = B1.3_S1_APP_GRANTS_V5 muc 2f (co dieu kien to_regclass); 6 ma quyen ai.*
--   = bootstrap.ts (DB moi) hoac AI_R1_PERMISSIONS.sql.txt (DB da bootstrap, yeu cau 2 nguoi). siscom_auth, siscom_acct: khong co quyen nao.
-- Ma loi: moi RAISE cua trigger mang CONSTRAINT = '<MA>' (vd AI_RUN_CLOSED) de ung dung doi thanh ma loi co dinh. SQLSTATE 23001 (restrict_violation)
--   cho bat bien / chieu trang thai; 23514 (check_violation) cho du lieu khong dat dieu kien; 42501 (insufficient_privilege) cho bang chi them (fn_block_mutation).
-- Rollback viet san (KHONG tu chay; tu choi khi con du lieu / con ma ai.* / co doi tuong ngoai phu thuoc): backend/docs/AI_R1_ROLLBACK.sql.txt.
-- Ham dung CREATE OR REPLACE de ap lai sau rollback khong loi 42723.
-- Nguyen tu (review R12-R1-DB-02): `prisma migrate deploy` gui CA file trong MOT lenh nhieu cau (simple query) => PostgreSQL chay trong MOT
--   transaction ngam: buoc nao loi (ke ca muc 15 tu choi khi admin giu ma ai.*) => huy het, khong de lai enum / bang / ham / trigger / dong nap
--   san. CO Y KHONG dung BEGIN/COMMIT tuong minh: da thu - loi o muc 15 khi do bi che thanh "current transaction is aborted" (Prisma ghi
--   so sach tiep trong transaction da hong), nguoi van hanh mat thong bao TU CHOI that. Chung minh moi lan CI: docs/AI_R1_ATOMIC_TEST.sql.txt
--   (admin giu ma ai.* thu => migrate deploy loi dung thong bao muc 15 => khong con doi tuong ai_* nao, fn_auth_perm_class giu ban cu).
--   Neu ap bang psql (khong qua Prisma): BAT BUOC `psql -1 -v ON_ERROR_STOP=1 -f migration.sql` (mot transaction).
-- Migration nay KHONG lam AI chay: hai Agent tat, chua co model, chua co han muc GLOBAL (khong co han muc = tu choi chay, muc 3.9).

-- 1. Enum
CREATE TYPE "ai_message_role" AS ENUM ('USER', 'ASSISTANT', 'TOOL');
CREATE TYPE "ai_run_status" AS ENUM ('RUNNING', 'SUCCEEDED', 'FAILED', 'REFUSED_BUDGET', 'CANCELLED', 'TIMED_OUT', 'ABANDONED');
CREATE TYPE "ai_approval_status" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'EXPIRED', 'EXECUTED', 'FAILED');
CREATE TYPE "ai_budget_scope" AS ENUM ('GLOBAL', 'AGENT', 'EMPLOYEE_DEFAULT', 'EMPLOYEE');
CREATE TYPE "ai_budget_period" AS ENUM ('DAY', 'MONTH');

-- 2. Ham kiem dung trong CHECK (IMMUTABLE, khong doc bang)
-- 2a. Lop du lieu (muc 3.10): mang khong NULL, moi phan tu thuoc 7 lop cua kien truc R0, khong trung. Mang rong hop le.
CREATE OR REPLACE FUNCTION public.fn_ai_data_classes_ok(p text[]) RETURNS boolean LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog, public AS $$
  SELECT p IS NOT NULL AND coalesce(array_ndims(p), 1) = 1
     AND NOT EXISTS (SELECT 1 FROM unnest(p) AS c(v) WHERE v IS NULL
                       OR v NOT IN ('PUBLIC_KNOWLEDGE', 'INTERNAL_KNOWLEDGE', 'CUSTOMER_DATA', 'SELLING_PRICE', 'PURCHASE_PRICE', 'GROSS_MARGIN', 'FINANCIAL_DATA'))
     AND (SELECT count(*) = count(DISTINCT v) FROM unnest(p) AS c(v)) $$;
-- 2b. Doi tuong nguon (muc 3.11): mang JSON 0..50 phan tu { "type": <customer|contact|activity|opportunity|quote>, "id": <uuid chu thuong> },
--     dung 2 khoa, khong trung (type, id). Danh sach loai va so phan tu toi da khop data-policy.ts (SOURCE_REF_TYPES, MAX_SOURCE_REFS).
CREATE OR REPLACE FUNCTION public.fn_ai_source_refs_ok(p jsonb) RETURNS boolean LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog, public AS $$
DECLARE e jsonb; seen text[] := '{}'; k text;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'array' OR jsonb_array_length(p) > 50 THEN RETURN false; END IF;
  FOR e IN SELECT x FROM jsonb_array_elements(p) AS t(x) LOOP
    IF jsonb_typeof(e) <> 'object' THEN RETURN false; END IF;
    IF (SELECT count(*) FROM jsonb_object_keys(e)) <> 2 OR NOT (e ? 'type' AND e ? 'id') THEN RETURN false; END IF;
    IF jsonb_typeof(e -> 'type') <> 'string' OR jsonb_typeof(e -> 'id') <> 'string' THEN RETURN false; END IF;
    IF (e ->> 'type') NOT IN ('customer', 'contact', 'activity', 'opportunity', 'quote') THEN RETURN false; END IF;
    IF (e ->> 'id') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RETURN false; END IF;
    k := (e ->> 'type') || ':' || (e ->> 'id');
    IF k = ANY (seen) THEN RETURN false; END IF;
    seen := seen || k;
  END LOOP;
  RETURN true;
END $$;
-- 2c. Danh sach cong cu cua mot phien ban cau hinh: 0..50 ma, moi ma ^[a-z][a-z0-9_.]{0,59}$, khong NULL, khong trung.
CREATE OR REPLACE FUNCTION public.fn_ai_tool_codes_ok(p text[]) RETURNS boolean LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog, public AS $$
  SELECT p IS NOT NULL AND coalesce(array_ndims(p), 1) = 1 AND coalesce(array_length(p, 1), 0) <= 50
     AND NOT EXISTS (SELECT 1 FROM unnest(p) AS c(v) WHERE v IS NULL OR v !~ '^[a-z][a-z0-9_.]{0,59}$')
     AND (SELECT count(*) = count(DISTINCT v) FROM unnest(p) AS c(v)) $$;

-- 3. ai_model (muc 3.1): danh muc model. Sua duoc (bat / tat, don gia); KHONG xoa.
CREATE TABLE "ai_model" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "provider_key" VARCHAR(40) NOT NULL,
    "model_id" VARCHAR(120) NOT NULL,
    "display_name" VARCHAR(120) NOT NULL,
    "supports_tools" BOOLEAN NOT NULL DEFAULT false,
    "input_price_micro_usd_per_mtok" BIGINT NOT NULL,
    "output_price_micro_usd_per_mtok" BIGINT NOT NULL,
    "is_enabled" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "ai_model_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ai_model_provider_key_model_id_key" ON "ai_model"("provider_key", "model_id");
ALTER TABLE "ai_model" ADD CONSTRAINT "ai_model_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ai_model"
  ADD CONSTRAINT ck_aim_provider_key CHECK (provider_key ~ '^[a-z][a-z0-9_-]{0,39}$'),
  ADD CONSTRAINT ck_aim_model_id     CHECK (btrim(model_id) <> '' AND model_id = btrim(model_id)),
  ADD CONSTRAINT ck_aim_display_name CHECK (btrim(display_name) <> ''),
  ADD CONSTRAINT ck_aim_prices       CHECK (input_price_micro_usd_per_mtok >= 0 AND output_price_micro_usd_per_mtok >= 0);

-- 4. ai_agent (muc 3.2): Agent Registry. Chi 'sales', 'knowledge'. Sua trang thai va phien ban hien hanh; KHONG xoa; ma bat bien.
CREATE TABLE "ai_agent" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "code" VARCHAR(40) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "is_enabled" BOOLEAN NOT NULL DEFAULT false,
    "current_version_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "ai_agent_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ai_agent_code_key" ON "ai_agent"("code");
CREATE UNIQUE INDEX "ai_agent_current_version_id_key" ON "ai_agent"("current_version_id");
ALTER TABLE "ai_agent" ADD CONSTRAINT "ai_agent_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ai_agent"
  ADD CONSTRAINT ck_aia_code    CHECK (code IN ('sales', 'knowledge')),
  ADD CONSTRAINT ck_aia_name    CHECK (btrim(name) <> ''),
  -- Agent chi bat duoc khi da co cau hinh (muc 3.2: "khong chay cho toi khi quan tri cau hinh va bat")
  ADD CONSTRAINT ck_aia_enabled CHECK (NOT is_enabled OR current_version_id IS NOT NULL);

-- 5. ai_agent_version (muc 3.3): CHI THEM. Doi cau hinh = them dong moi roi tro ai_agent.current_version_id sang.
CREATE TABLE "ai_agent_version" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "agent_id" UUID NOT NULL,
    "version_no" INTEGER NOT NULL,
    "model_id" UUID NOT NULL,
    "fallback_model_id" UUID,
    "system_prompt" TEXT NOT NULL,
    "tool_codes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "max_tool_rounds" INTEGER NOT NULL,
    "max_output_tokens" INTEGER NOT NULL,
    "timeout_seconds" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID NOT NULL,

    CONSTRAINT "ai_agent_version_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ai_agent_version_agent_id_version_no_key" ON "ai_agent_version"("agent_id", "version_no");
CREATE INDEX "ai_agent_version_model_id_idx" ON "ai_agent_version"("model_id");
CREATE INDEX "ai_agent_version_fallback_model_id_idx" ON "ai_agent_version"("fallback_model_id");
ALTER TABLE "ai_agent_version" ADD CONSTRAINT "ai_agent_version_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "ai_agent"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ai_agent_version" ADD CONSTRAINT "ai_agent_version_model_id_fkey" FOREIGN KEY ("model_id") REFERENCES "ai_model"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ai_agent_version" ADD CONSTRAINT "ai_agent_version_fallback_model_id_fkey" FOREIGN KEY ("fallback_model_id") REFERENCES "ai_model"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ai_agent_version" ADD CONSTRAINT "ai_agent_version_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ai_agent" ADD CONSTRAINT "ai_agent_current_version_id_fkey" FOREIGN KEY ("current_version_id") REFERENCES "ai_agent_version"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ai_agent_version"
  ADD CONSTRAINT ck_aiav_version_no    CHECK (version_no >= 1),
  ADD CONSTRAINT ck_aiav_prompt        CHECK (btrim(system_prompt) <> '' AND char_length(system_prompt) <= 20000),
  ADD CONSTRAINT ck_aiav_tool_codes    CHECK (public.fn_ai_tool_codes_ok(tool_codes)),
  ADD CONSTRAINT ck_aiav_tool_rounds   CHECK (max_tool_rounds BETWEEN 1 AND 20),
  ADD CONSTRAINT ck_aiav_output_tokens CHECK (max_output_tokens BETWEEN 1 AND 200000),
  ADD CONSTRAINT ck_aiav_timeout       CHECK (timeout_seconds BETWEEN 5 AND 300),
  ADD CONSTRAINT ck_aiav_fallback      CHECK (fallback_model_id IS NULL OR fallback_model_id <> model_id);

-- 6. ai_conversation (muc 3.4): cua rieng mot nhan vien voi mot Agent. Chi sua tieu de, tap lop du lieu (chi them) va thoi diem tin cuoi; KHONG xoa.
CREATE TABLE "ai_conversation" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "agent_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "title" VARCHAR(200),
    "subject_type" VARCHAR(40),
    "subject_id" UUID,
    "data_classes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_message_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_conversation_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ai_conversation_employee_id_last_message_at_idx" ON "ai_conversation"("employee_id", "last_message_at" DESC);
CREATE INDEX "ai_conversation_agent_id_idx" ON "ai_conversation"("agent_id");
ALTER TABLE "ai_conversation" ADD CONSTRAINT "ai_conversation_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "ai_agent"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ai_conversation" ADD CONSTRAINT "ai_conversation_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ai_conversation"
  ADD CONSTRAINT ck_aic_title        CHECK (title IS NULL OR btrim(title) <> ''),
  -- Ca cap cung rong hoac cung co (R12-R1-DB-03: subject_type IS NOT NULL tuong minh, tranh NULL IN (...) = UNKNOWN lot CHECK)
  ADD CONSTRAINT ck_aic_subject      CHECK ((subject_type IS NULL AND subject_id IS NULL)
                                            OR (subject_type IS NOT NULL AND subject_id IS NOT NULL
                                                AND subject_type IN ('customer', 'contact', 'activity', 'opportunity', 'quote'))),
  ADD CONSTRAINT ck_aic_data_classes CHECK (public.fn_ai_data_classes_ok(data_classes)),
  ADD CONSTRAINT ck_aic_last_message CHECK (last_message_at >= created_at);

-- 7. ai_run (muc 3.6, 3.6a): mot luot chay. Them; CHI KET THUC MOT LAN; KHONG xoa.
CREATE TABLE "ai_run" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "conversation_id" UUID NOT NULL,
    "agent_version_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "provider_key" VARCHAR(40) NOT NULL,
    "model_id_text" VARCHAR(120) NOT NULL,
    "status" "ai_run_status" NOT NULL DEFAULT 'RUNNING',
    "input_tokens" INTEGER NOT NULL DEFAULT 0,
    "output_tokens" INTEGER NOT NULL DEFAULT 0,
    "cost_micro_usd" BIGINT NOT NULL DEFAULT 0,
    "cost_uncertain" BOOLEAN NOT NULL DEFAULT false,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "reserved_cost_micro_usd" BIGINT NOT NULL,
    "deadline_at" TIMESTAMPTZ(3) NOT NULL,
    "heartbeat_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "worker_id" VARCHAR(64) NOT NULL,
    "provider_request_id" VARCHAR(120),
    "closed_by" VARCHAR(12),
    "reconciled_at" TIMESTAMPTZ(3),
    "reconciled_input_tokens" INTEGER,
    "reconciled_output_tokens" INTEGER,
    "reconciled_cost_micro_usd" BIGINT,
    "reconcile_note" VARCHAR(500),
    "tool_rounds" INTEGER NOT NULL DEFAULT 0,
    "data_classes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "error_code" VARCHAR(60),
    "request_id" VARCHAR(64),
    "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(3),

    CONSTRAINT "ai_run_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ai_run_employee_id_started_at_idx" ON "ai_run"("employee_id", "started_at");
CREATE INDEX "ai_run_conversation_id_idx" ON "ai_run"("conversation_id");
CREATE INDEX "ai_run_started_at_idx" ON "ai_run"("started_at");
CREATE INDEX "ai_run_agent_version_id_idx" ON "ai_run"("agent_version_id");
ALTER TABLE "ai_run" ADD CONSTRAINT "ai_run_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "ai_conversation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ai_run" ADD CONSTRAINT "ai_run_agent_version_id_fkey" FOREIGN KEY ("agent_version_id") REFERENCES "ai_agent_version"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ai_run" ADD CONSTRAINT "ai_run_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ai_run"
  ADD CONSTRAINT ck_air_provider_key  CHECK (provider_key ~ '^[a-z][a-z0-9_-]{0,39}$'),
  ADD CONSTRAINT ck_air_model_id_text CHECK (btrim(model_id_text) <> ''),
  ADD CONSTRAINT ck_air_counts        CHECK (input_tokens >= 0 AND output_tokens >= 0 AND cost_micro_usd >= 0 AND reserved_cost_micro_usd >= 0
                                             AND tool_rounds BETWEEN 0 AND 1000 AND attempts BETWEEN 0 AND 1000),
  ADD CONSTRAINT ck_air_deadline      CHECK (deadline_at > started_at),
  ADD CONSTRAINT ck_air_worker_id     CHECK (worker_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  ADD CONSTRAINT ck_air_data_classes  CHECK (public.fn_ai_data_classes_ok(data_classes)),
  ADD CONSTRAINT ck_air_error_code    CHECK (error_code IS NULL OR error_code ~ '^[A-Z][A-Z0-9_]{0,59}$'),
  ADD CONSTRAINT ck_air_closed_by     CHECK (closed_by IS NULL OR closed_by IN ('WORKER', 'SWEEPER')),
  -- Dang chay: chua co finished_at / closed_by. Da ket thuc: bat buoc co ca hai (muc 3.6).
  ADD CONSTRAINT ck_air_finished      CHECK ((status = 'RUNNING' AND finished_at IS NULL AND closed_by IS NULL)
                                             OR (status <> 'RUNNING' AND finished_at IS NOT NULL AND closed_by IS NOT NULL AND finished_at >= started_at)),
  -- Bo quet chi dong luot bang TIMED_OUT / ABANDONED (muc 3.6a)
  ADD CONSTRAINT ck_air_sweeper       CHECK (closed_by IS DISTINCT FROM 'SWEEPER' OR status IN ('TIMED_OUT', 'ABANDONED')),
  -- Nhom cot doi soat: tat ca rong, hoac du ca nam (ghi chu khong rong), va chi tren luot da ket thuc (muc 3.6a).
  -- R12-R1-DB-01: moi cot so IS NOT NULL tuong minh - thieu mot so thi CHECK phai SAI (khong duoc UNKNOWN roi lot, khoa luot vinh vien).
  ADD CONSTRAINT ck_air_reconciled    CHECK ((reconciled_at IS NULL AND reconciled_input_tokens IS NULL AND reconciled_output_tokens IS NULL
                                              AND reconciled_cost_micro_usd IS NULL AND reconcile_note IS NULL)
                                             OR (status <> 'RUNNING' AND reconciled_at IS NOT NULL
                                                 AND reconciled_input_tokens IS NOT NULL AND reconciled_input_tokens >= 0
                                                 AND reconciled_output_tokens IS NOT NULL AND reconciled_output_tokens >= 0
                                                 AND reconciled_cost_micro_usd IS NOT NULL AND reconciled_cost_micro_usd >= 0
                                                 AND reconcile_note IS NOT NULL AND btrim(reconcile_note) <> ''));
-- Moi cuoc tro chuyen toi da MOT luot dang chay (muc 3.6)
CREATE UNIQUE INDEX "uq_ai_run_one_running_per_conversation" ON "ai_run"("conversation_id") WHERE status = 'RUNNING';

-- 8. ai_message (muc 3.5): CHI THEM. Dinh dang trung lap cua SISCOM; khong cot nao cua nha cung cap.
CREATE TABLE "ai_message" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "conversation_id" UUID NOT NULL,
    "seq" INTEGER NOT NULL,
    "run_id" UUID,
    "role" "ai_message_role" NOT NULL,
    "content" JSONB NOT NULL,
    "content_version" SMALLINT NOT NULL DEFAULT 1,
    "data_classes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "source_refs" JSONB NOT NULL DEFAULT '[]',
    "is_reusable" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_message_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ai_message_conversation_id_seq_key" ON "ai_message"("conversation_id", "seq");
CREATE INDEX "ai_message_run_id_idx" ON "ai_message"("run_id");
ALTER TABLE "ai_message" ADD CONSTRAINT "ai_message_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "ai_conversation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ai_message" ADD CONSTRAINT "ai_message_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "ai_run"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ai_message"
  ADD CONSTRAINT ck_aimsg_seq          CHECK (seq >= 1),
  ADD CONSTRAINT ck_aimsg_content      CHECK (jsonb_typeof(content) = 'object' AND octet_length(content::text) <= 262144),
  ADD CONSTRAINT ck_aimsg_version      CHECK (content_version >= 1),
  ADD CONSTRAINT ck_aimsg_data_classes CHECK (public.fn_ai_data_classes_ok(data_classes)),
  ADD CONSTRAINT ck_aimsg_source_refs  CHECK (public.fn_ai_source_refs_ok(source_refs)),
  -- Muc 3.11: co CUSTOMER_DATA thi HOAC co doi tuong nguon, HOAC khong duoc tai dung
  ADD CONSTRAINT ck_aimsg_provenance   CHECK (NOT ('CUSTOMER_DATA' = ANY (data_classes)) OR jsonb_array_length(source_refs) > 0 OR NOT is_reusable);

-- 9. ai_tool_call (muc 3.7): CHI THEM. Nhat ky "doc" ma audit_log chua co.
CREATE TABLE "ai_tool_call" (
    "id" BIGSERIAL NOT NULL,
    "run_id" UUID NOT NULL,
    "seq" INTEGER NOT NULL,
    "tool_code" VARCHAR(60) NOT NULL,
    "permission_code" VARCHAR(80),
    "scope" VARCHAR(12),
    "allowed" BOOLEAN NOT NULL,
    "args_redacted" JSONB NOT NULL DEFAULT '{}',
    "data_classes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "source_refs" JSONB NOT NULL DEFAULT '[]',
    "is_reusable" BOOLEAN NOT NULL DEFAULT true,
    "row_count" INTEGER NOT NULL DEFAULT 0,
    "duration_ms" INTEGER NOT NULL DEFAULT 0,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_tool_call_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ai_tool_call_run_id_seq_key" ON "ai_tool_call"("run_id", "seq");
ALTER TABLE "ai_tool_call" ADD CONSTRAINT "ai_tool_call_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "ai_run"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ai_tool_call"
  ADD CONSTRAINT ck_aitc_seq          CHECK (seq >= 1),
  ADD CONSTRAINT ck_aitc_tool_code    CHECK (tool_code ~ '^[a-z][a-z0-9_.]{0,59}$'),
  ADD CONSTRAINT ck_aitc_permission   CHECK (permission_code IS NULL OR permission_code ~ '^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$'),
  ADD CONSTRAINT ck_aitc_scope        CHECK (scope IS NULL OR scope IN ('ALL', 'DEPARTMENT', 'OWN')),
  ADD CONSTRAINT ck_aitc_args         CHECK (jsonb_typeof(args_redacted) = 'object' AND octet_length(args_redacted::text) <= 16384),
  ADD CONSTRAINT ck_aitc_data_classes CHECK (public.fn_ai_data_classes_ok(data_classes)),
  ADD CONSTRAINT ck_aitc_source_refs  CHECK (public.fn_ai_source_refs_ok(source_refs)),
  ADD CONSTRAINT ck_aitc_counts       CHECK (row_count >= 0 AND duration_ms >= 0),
  ADD CONSTRAINT ck_aitc_provenance   CHECK (NOT ('CUSTOMER_DATA' = ANY (data_classes)) OR jsonb_array_length(source_refs) > 0 OR NOT is_reusable);

-- 10. ai_approval (muc 3.8): de xuat cho duyet. Chi doi trang thai theo dung chieu; noi dung bat bien; KHONG xoa.
CREATE TABLE "ai_approval" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "run_id" UUID NOT NULL,
    "kind" VARCHAR(40) NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "payload" JSONB NOT NULL,
    "payload_hash" VARCHAR(64) NOT NULL,
    "data_classes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "source_refs" JSONB NOT NULL DEFAULT '[]',
    "status" "ai_approval_status" NOT NULL DEFAULT 'PENDING',
    "requested_for" UUID NOT NULL,
    "decided_by" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "executed_at" TIMESTAMPTZ(3),
    "decision_note" VARCHAR(2000),
    "result_entity_type" VARCHAR(40),
    "result_entity_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ai_approval_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ai_approval_status_expires_at_idx" ON "ai_approval"("status", "expires_at");
CREATE INDEX "ai_approval_requested_for_created_at_idx" ON "ai_approval"("requested_for", "created_at");
CREATE INDEX "ai_approval_run_id_idx" ON "ai_approval"("run_id");
ALTER TABLE "ai_approval" ADD CONSTRAINT "ai_approval_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "ai_run"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ai_approval" ADD CONSTRAINT "ai_approval_requested_for_fkey" FOREIGN KEY ("requested_for") REFERENCES "employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ai_approval" ADD CONSTRAINT "ai_approval_decided_by_fkey" FOREIGN KEY ("decided_by") REFERENCES "employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ai_approval"
  ADD CONSTRAINT ck_aiap_kind         CHECK (kind ~ '^[a-z][a-z0-9_.]{0,39}$'),
  ADD CONSTRAINT ck_aiap_title        CHECK (btrim(title) <> ''),
  ADD CONSTRAINT ck_aiap_payload      CHECK (jsonb_typeof(payload) = 'object' AND octet_length(payload::text) <= 65536),
  -- payload_hash = SHA-256 (hex) cua payload o dang van ban chuan cua jsonb: ung dung khong the ghi ma bam lech noi dung
  ADD CONSTRAINT ck_aiap_payload_hash CHECK (payload_hash = encode(sha256(convert_to(payload::text, 'UTF8')), 'hex')),
  ADD CONSTRAINT ck_aiap_data_classes CHECK (public.fn_ai_data_classes_ok(data_classes)),
  ADD CONSTRAINT ck_aiap_source_refs  CHECK (public.fn_ai_source_refs_ok(source_refs)),
  -- Muc 3.11: de xuat co CUSTOMER_DATA thi BAT BUOC co doi tuong nguon
  ADD CONSTRAINT ck_aiap_provenance   CHECK (NOT ('CUSTOMER_DATA' = ANY (data_classes)) OR jsonb_array_length(source_refs) > 0),
  ADD CONSTRAINT ck_aiap_expires      CHECK (expires_at > created_at),
  ADD CONSTRAINT ck_aiap_decided      CHECK ((status IN ('APPROVED', 'REJECTED', 'EXECUTED', 'FAILED')) = (decided_by IS NOT NULL)
                                             AND (status IN ('APPROVED', 'REJECTED', 'EXECUTED', 'FAILED')) = (decided_at IS NOT NULL)),
  ADD CONSTRAINT ck_aiap_executed     CHECK ((status = 'EXECUTED') = (executed_at IS NOT NULL)),
  -- Cap ket qua cung rong hoac cung co, va chi khi EXECUTED (R12-R1-DB-04: result_entity_type IS NOT NULL tuong minh, tranh NULL ~ ... = UNKNOWN)
  ADD CONSTRAINT ck_aiap_result       CHECK ((result_entity_type IS NULL AND result_entity_id IS NULL)
                                             OR (status = 'EXECUTED' AND result_entity_type IS NOT NULL AND result_entity_id IS NOT NULL
                                                 AND result_entity_type ~ '^[a-z][a-z0-9_]{0,39}$')),
  ADD CONSTRAINT ck_aiap_note         CHECK (decision_note IS NULL OR btrim(decision_note) <> '');

-- 11. ai_budget (muc 3.9): han muc chi phi / so luot. Sua duoc; KHONG xoa (tat bang is_active). Migration KHONG dat con so nao.
CREATE TABLE "ai_budget" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "scope_type" "ai_budget_scope" NOT NULL,
    "agent_id" UUID,
    "employee_id" UUID,
    "period" "ai_budget_period" NOT NULL,
    "max_cost_micro_usd" BIGINT,
    "max_runs" INTEGER,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "ai_budget_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ai_budget_agent_id_idx" ON "ai_budget"("agent_id");
CREATE INDEX "ai_budget_employee_id_idx" ON "ai_budget"("employee_id");
ALTER TABLE "ai_budget" ADD CONSTRAINT "ai_budget_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "ai_agent"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ai_budget" ADD CONSTRAINT "ai_budget_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ai_budget" ADD CONSTRAINT "ai_budget_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ai_budget"
  ADD CONSTRAINT ck_aib_scope  CHECK ((scope_type IN ('GLOBAL', 'EMPLOYEE_DEFAULT') AND agent_id IS NULL AND employee_id IS NULL)
                                      OR (scope_type = 'AGENT' AND agent_id IS NOT NULL AND employee_id IS NULL)
                                      OR (scope_type = 'EMPLOYEE' AND employee_id IS NOT NULL AND agent_id IS NULL)),
  -- Phai co it nhat mot tran; tran bang 0 = chan han
  ADD CONSTRAINT ck_aib_limits CHECK ((max_cost_micro_usd IS NOT NULL OR max_runs IS NOT NULL)
                                      AND (max_cost_micro_usd IS NULL OR max_cost_micro_usd >= 0) AND (max_runs IS NULL OR max_runs >= 0));
-- Moi (pham vi, doi tuong, ky) chi MOT dong dang bat. NULLS NOT DISTINCT: GLOBAL / EMPLOYEE_DEFAULT (doi tuong rong) cung chi mot dong.
CREATE UNIQUE INDEX "uq_ai_budget_active" ON "ai_budget"("scope_type", "agent_id", "employee_id", "period") NULLS NOT DISTINCT WHERE is_active;

-- 12. Trigger. Deu SECURITY INVOKER (mac dinh), search_path co dinh, moi ten bang ghi kem schema.
-- 12a. Bang chi them (muc 4): tai dung fn_block_mutation dang bao ve audit_log (42501).
CREATE TRIGGER trg_ai_agent_version_append_only BEFORE UPDATE OR DELETE ON ai_agent_version FOR EACH ROW EXECUTE FUNCTION public.fn_block_mutation();
CREATE TRIGGER trg_ai_agent_version_no_truncate BEFORE TRUNCATE ON ai_agent_version FOR EACH STATEMENT EXECUTE FUNCTION public.fn_block_mutation();
CREATE TRIGGER trg_ai_message_append_only BEFORE UPDATE OR DELETE ON ai_message FOR EACH ROW EXECUTE FUNCTION public.fn_block_mutation();
CREATE TRIGGER trg_ai_message_no_truncate BEFORE TRUNCATE ON ai_message FOR EACH STATEMENT EXECUTE FUNCTION public.fn_block_mutation();
CREATE TRIGGER trg_ai_tool_call_append_only BEFORE UPDATE OR DELETE ON ai_tool_call FOR EACH ROW EXECUTE FUNCTION public.fn_block_mutation();
CREATE TRIGGER trg_ai_tool_call_no_truncate BEFORE TRUNCATE ON ai_tool_call FOR EACH STATEMENT EXECUTE FUNCTION public.fn_block_mutation();
-- Bang con lai: khong xoa dong, khong TRUNCATE (tat bang co / dong bang trang thai).
CREATE TRIGGER trg_ai_model_no_delete BEFORE DELETE ON ai_model FOR EACH ROW EXECUTE FUNCTION public.fn_block_mutation();
CREATE TRIGGER trg_ai_model_no_truncate BEFORE TRUNCATE ON ai_model FOR EACH STATEMENT EXECUTE FUNCTION public.fn_block_mutation();
CREATE TRIGGER trg_ai_agent_no_delete BEFORE DELETE ON ai_agent FOR EACH ROW EXECUTE FUNCTION public.fn_block_mutation();
CREATE TRIGGER trg_ai_agent_no_truncate BEFORE TRUNCATE ON ai_agent FOR EACH STATEMENT EXECUTE FUNCTION public.fn_block_mutation();
CREATE TRIGGER trg_ai_conversation_no_delete BEFORE DELETE ON ai_conversation FOR EACH ROW EXECUTE FUNCTION public.fn_block_mutation();
CREATE TRIGGER trg_ai_conversation_no_truncate BEFORE TRUNCATE ON ai_conversation FOR EACH STATEMENT EXECUTE FUNCTION public.fn_block_mutation();
CREATE TRIGGER trg_ai_run_no_delete BEFORE DELETE ON ai_run FOR EACH ROW EXECUTE FUNCTION public.fn_block_mutation();
CREATE TRIGGER trg_ai_run_no_truncate BEFORE TRUNCATE ON ai_run FOR EACH STATEMENT EXECUTE FUNCTION public.fn_block_mutation();
CREATE TRIGGER trg_ai_approval_no_delete BEFORE DELETE ON ai_approval FOR EACH ROW EXECUTE FUNCTION public.fn_block_mutation();
CREATE TRIGGER trg_ai_approval_no_truncate BEFORE TRUNCATE ON ai_approval FOR EACH STATEMENT EXECUTE FUNCTION public.fn_block_mutation();
CREATE TRIGGER trg_ai_budget_no_delete BEFORE DELETE ON ai_budget FOR EACH ROW EXECUTE FUNCTION public.fn_block_mutation();
CREATE TRIGGER trg_ai_budget_no_truncate BEFORE TRUNCATE ON ai_budget FOR EACH STATEMENT EXECUTE FUNCTION public.fn_block_mutation();

-- 12b. ai_agent: ma bat bien; phien ban hien hanh phai thuoc DUNG Agent nay (muc 3.2).
CREATE OR REPLACE FUNCTION public.fn_ai_agent_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.id IS DISTINCT FROM OLD.id OR NEW.code IS DISTINCT FROM OLD.code OR NEW.created_at IS DISTINCT FROM OLD.created_at) THEN
    RAISE EXCEPTION 'AI_AGENT_IMMUTABLE: khong doi ma / ngay tao cua Agent.' USING ERRCODE = 'restrict_violation', CONSTRAINT = 'AI_AGENT_IMMUTABLE';
  END IF;
  IF NEW.current_version_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.ai_agent_version v WHERE v.id = NEW.current_version_id AND v.agent_id = NEW.id) THEN
    RAISE EXCEPTION 'AI_AGENT_VERSION_MISMATCH: phien ban cau hinh khong thuoc Agent %.', NEW.code USING ERRCODE = 'restrict_violation', CONSTRAINT = 'AI_AGENT_VERSION_MISMATCH';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_ai_agent_guard BEFORE INSERT OR UPDATE ON ai_agent FOR EACH ROW EXECUTE FUNCTION public.fn_ai_agent_guard();

-- 12c. ai_agent_version: so phien ban tang dan lien tiep theo tung Agent (khoa dong Agent => hai lan them dong thoi khong cung so).
CREATE OR REPLACE FUNCTION public.fn_ai_agent_version_ins() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE v_next integer;
BEGIN
  PERFORM 1 FROM public.ai_agent WHERE id = NEW.agent_id FOR UPDATE;
  SELECT coalesce(max(version_no), 0) + 1 INTO v_next FROM public.ai_agent_version WHERE agent_id = NEW.agent_id;
  IF NEW.version_no IS DISTINCT FROM v_next THEN
    RAISE EXCEPTION 'AI_AGENT_VERSION_NO: phien ban moi cua Agent phai la % (nhan %).', v_next, NEW.version_no USING ERRCODE = 'check_violation', CONSTRAINT = 'AI_AGENT_VERSION_NO';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_ai_agent_version_ins BEFORE INSERT ON ai_agent_version FOR EACH ROW EXECUTE FUNCTION public.fn_ai_agent_version_ins();

-- 12d. ai_conversation: chu, Agent, chu de, ngay tao bat bien; tap lop du lieu CHI THEM; last_message_at khong lui (muc 3.4).
CREATE OR REPLACE FUNCTION public.fn_ai_conversation_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.agent_id IS DISTINCT FROM OLD.agent_id OR NEW.employee_id IS DISTINCT FROM OLD.employee_id
     OR NEW.subject_type IS DISTINCT FROM OLD.subject_type OR NEW.subject_id IS DISTINCT FROM OLD.subject_id OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'AI_CONVERSATION_IMMUTABLE: khong doi chu / Agent / chu de / ngay tao cua cuoc tro chuyen.' USING ERRCODE = 'restrict_violation', CONSTRAINT = 'AI_CONVERSATION_IMMUTABLE';
  END IF;
  IF NOT (NEW.data_classes @> OLD.data_classes) THEN
    RAISE EXCEPTION 'AI_CONVERSATION_CLASSES_SHRINK: tap lop du lieu cua cuoc tro chuyen chi duoc them, khong duoc bot.' USING ERRCODE = 'restrict_violation', CONSTRAINT = 'AI_CONVERSATION_CLASSES_SHRINK';
  END IF;
  IF NEW.last_message_at < OLD.last_message_at THEN
    RAISE EXCEPTION 'AI_CONVERSATION_TIME_BACK: last_message_at khong duoc lui.' USING ERRCODE = 'restrict_violation', CONSTRAINT = 'AI_CONVERSATION_TIME_BACK';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_ai_conversation_guard BEFORE UPDATE ON ai_conversation FOR EACH ROW EXECUTE FUNCTION public.fn_ai_conversation_guard();

-- 12e. ai_run (muc 3.6, 3.6a):
--   INSERT: chi RUNNING (chua co ket qua) hoac REFUSED_BUDGET (dong ngay, closed_by WORKER); khong mang san doi soat; luot thuoc DUNG chu cuoc tro
--           chuyen; phien ban cau hinh thuoc DUNG Agent cua cuoc tro chuyen.
--   UPDATE: cot dinh danh (conversation_id, agent_version_id, employee_id, started_at, deadline_at, reserved_cost_micro_usd, worker_id) bat bien; status chi
--           di mot chieu RUNNING -> trang thai ket thuc; luot da ket thuc thi KHOA HAN, tru MOT lan ghi nhom cot doi soat khi chung con rong.
CREATE OR REPLACE FUNCTION public.fn_ai_run_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE v_owner uuid; v_agent uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT (NEW.status = 'RUNNING' OR (NEW.status = 'REFUSED_BUDGET' AND NEW.closed_by = 'WORKER')) THEN
      RAISE EXCEPTION 'AI_RUN_INSERT_STATE: luot moi chi o trang thai RUNNING hoac REFUSED_BUDGET (closed_by WORKER).' USING ERRCODE = 'restrict_violation', CONSTRAINT = 'AI_RUN_INSERT_STATE';
    END IF;
    IF NEW.reconciled_at IS NOT NULL THEN
      RAISE EXCEPTION 'AI_RUN_INSERT_STATE: luot moi khong mang san ket qua doi soat.' USING ERRCODE = 'restrict_violation', CONSTRAINT = 'AI_RUN_INSERT_STATE';
    END IF;
    SELECT c.employee_id, c.agent_id INTO v_owner, v_agent FROM public.ai_conversation c WHERE c.id = NEW.conversation_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Cuoc tro chuyen % khong ton tai.', NEW.conversation_id USING ERRCODE = 'foreign_key_violation'; END IF;
    IF NEW.employee_id IS DISTINCT FROM v_owner THEN
      RAISE EXCEPTION 'AI_RUN_NOT_OWNER: luot chay phai cua chinh chu cuoc tro chuyen.' USING ERRCODE = 'restrict_violation', CONSTRAINT = 'AI_RUN_NOT_OWNER';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.ai_agent_version v WHERE v.id = NEW.agent_version_id AND v.agent_id = v_agent) THEN
      RAISE EXCEPTION 'AI_RUN_VERSION_MISMATCH: phien ban cau hinh khong thuoc Agent cua cuoc tro chuyen.' USING ERRCODE = 'restrict_violation', CONSTRAINT = 'AI_RUN_VERSION_MISMATCH';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.conversation_id IS DISTINCT FROM OLD.conversation_id OR NEW.agent_version_id IS DISTINCT FROM OLD.agent_version_id
     OR NEW.employee_id IS DISTINCT FROM OLD.employee_id OR NEW.started_at IS DISTINCT FROM OLD.started_at OR NEW.deadline_at IS DISTINCT FROM OLD.deadline_at
     OR NEW.reserved_cost_micro_usd IS DISTINCT FROM OLD.reserved_cost_micro_usd OR NEW.worker_id IS DISTINCT FROM OLD.worker_id THEN
    -- R12-R1-STATE-02: worker_id (tien trinh giu luot) BAT BIEN tu luc tao: khong co co che chuyen giao luot giua tien trinh trong R1 (muc 3.6a:
    --   tien trinh chet => bo quet dong luot TIMED_OUT / ABANDONED, khong nhan lai). Moi lenh cua tien trinh deu loc theo worker_id cua chinh no.
    RAISE EXCEPTION 'AI_RUN_IMMUTABLE: khong doi cuoc tro chuyen / cau hinh / nguoi hoi / luc bat dau / han chot / phan giu cho / tien trinh giu luot.' USING ERRCODE = 'restrict_violation', CONSTRAINT = 'AI_RUN_IMMUTABLE';
  END IF;

  IF OLD.status = 'RUNNING' THEN
    -- Dang chay: duoc cap nhat nhip bao, so lieu, va dong luot. Khong duoc ghi doi soat (chi sau khi dong).
    IF NEW.reconciled_at IS NOT NULL OR NEW.reconciled_input_tokens IS NOT NULL OR NEW.reconciled_output_tokens IS NOT NULL
       OR NEW.reconciled_cost_micro_usd IS NOT NULL OR NEW.reconcile_note IS NOT NULL THEN
      RAISE EXCEPTION 'AI_RUN_RECONCILE_OPEN: chi doi soat duoc luot da ket thuc.' USING ERRCODE = 'restrict_violation', CONSTRAINT = 'AI_RUN_RECONCILE_OPEN';
    END IF;
    IF NEW.status = 'REFUSED_BUDGET' THEN
      RAISE EXCEPTION 'AI_RUN_STATUS_TRANSITION: REFUSED_BUDGET chi ghi khi tao luot.' USING ERRCODE = 'restrict_violation', CONSTRAINT = 'AI_RUN_STATUS_TRANSITION';
    END IF;
    RETURN NEW;
  END IF;

  -- Da ket thuc: chi cho MOT lan ghi nhom cot doi soat khi con rong; moi cot khac giu nguyen.
  IF OLD.reconciled_at IS NULL AND NEW.reconciled_at IS NOT NULL
     AND (NEW.status, NEW.provider_key, NEW.model_id_text, NEW.input_tokens, NEW.output_tokens, NEW.cost_micro_usd, NEW.cost_uncertain, NEW.attempts,
          NEW.heartbeat_at, NEW.worker_id, NEW.provider_request_id, NEW.closed_by, NEW.tool_rounds, NEW.data_classes, NEW.error_code, NEW.request_id, NEW.finished_at)
         IS NOT DISTINCT FROM
         (OLD.status, OLD.provider_key, OLD.model_id_text, OLD.input_tokens, OLD.output_tokens, OLD.cost_micro_usd, OLD.cost_uncertain, OLD.attempts,
          OLD.heartbeat_at, OLD.worker_id, OLD.provider_request_id, OLD.closed_by, OLD.tool_rounds, OLD.data_classes, OLD.error_code, OLD.request_id, OLD.finished_at) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'AI_RUN_CLOSED: luot % da ket thuc (%) - khong sua; doi soat chi ghi mot lan.', OLD.id, OLD.status USING ERRCODE = 'restrict_violation', CONSTRAINT = 'AI_RUN_CLOSED';
END $$;
CREATE TRIGGER trg_ai_run_guard BEFORE INSERT OR UPDATE ON ai_run FOR EACH ROW EXECUTE FUNCTION public.fn_ai_run_guard();

-- 12f. ai_message, ai_tool_call (khi them): gan voi luot thi luot phai CON DANG CHAY (khoa FOR SHARE => tranh chap voi lenh dong luot: cau tra loi
--      den muon sau khi luot da dong khong ghi duoc - muc 3.6a). Tin nhan gan luot phai cung cuoc tro chuyen voi luot.
CREATE OR REPLACE FUNCTION public.fn_ai_run_child_ins() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE v_run uuid; v_status public.ai_run_status; v_conv uuid;
BEGIN
  v_run := NEW.run_id;
  IF v_run IS NULL THEN RETURN NEW; END IF;
  SELECT r.status, r.conversation_id INTO v_status, v_conv FROM public.ai_run r WHERE r.id = v_run FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Luot chay % khong ton tai.', v_run USING ERRCODE = 'foreign_key_violation'; END IF;
  IF v_status <> 'RUNNING' THEN
    RAISE EXCEPTION 'AI_RUN_NOT_RUNNING: luot % da ket thuc (%) - khong ghi them.', v_run, v_status USING ERRCODE = 'restrict_violation', CONSTRAINT = 'AI_RUN_NOT_RUNNING';
  END IF;
  -- IF long nhau (khong dung AND): PL/pgSQL dich ca bieu thuc mot lan, ai_tool_call khong co cot conversation_id.
  IF TG_TABLE_NAME = 'ai_message' THEN
    IF NEW.conversation_id IS DISTINCT FROM v_conv THEN
      RAISE EXCEPTION 'AI_MESSAGE_RUN_MISMATCH: tin nhan va luot chay khac cuoc tro chuyen.' USING ERRCODE = 'restrict_violation', CONSTRAINT = 'AI_MESSAGE_RUN_MISMATCH';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_ai_message_ins BEFORE INSERT ON ai_message FOR EACH ROW EXECUTE FUNCTION public.fn_ai_run_child_ins();
CREATE TRIGGER trg_ai_tool_call_ins BEFORE INSERT ON ai_tool_call FOR EACH ROW EXECUTE FUNCTION public.fn_ai_run_child_ins();

-- 12g. ai_approval (muc 3.8): chieu chuyen PENDING -> APPROVED / REJECTED / EXPIRED; APPROVED -> EXECUTED / FAILED. Noi dung bat bien.
--      Tao moi chi o PENDING; nguoi duoc lam thay = nguoi hoi cua luot. Het han thi khong duyet duoc; chi danh dau EXPIRED khi da qua han.
CREATE OR REPLACE FUNCTION public.fn_ai_approval_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'PENDING' OR NEW.decided_by IS NOT NULL OR NEW.decided_at IS NOT NULL OR NEW.executed_at IS NOT NULL
       OR NEW.decision_note IS NOT NULL OR NEW.result_entity_type IS NOT NULL OR NEW.result_entity_id IS NOT NULL THEN
      RAISE EXCEPTION 'AI_APPROVAL_INSERT_STATE: de xuat moi phai o PENDING, chua co quyet dinh / ket qua.' USING ERRCODE = 'restrict_violation', CONSTRAINT = 'AI_APPROVAL_INSERT_STATE';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.ai_run r WHERE r.id = NEW.run_id AND r.employee_id = NEW.requested_for) THEN
      RAISE EXCEPTION 'AI_APPROVAL_NOT_OWNER: de xuat phai lam thay dung nguoi hoi cua luot.' USING ERRCODE = 'restrict_violation', CONSTRAINT = 'AI_APPROVAL_NOT_OWNER';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.run_id IS DISTINCT FROM OLD.run_id OR NEW.kind IS DISTINCT FROM OLD.kind OR NEW.title IS DISTINCT FROM OLD.title
     OR NEW.payload IS DISTINCT FROM OLD.payload OR NEW.payload_hash IS DISTINCT FROM OLD.payload_hash OR NEW.data_classes IS DISTINCT FROM OLD.data_classes
     OR NEW.source_refs IS DISTINCT FROM OLD.source_refs OR NEW.requested_for IS DISTINCT FROM OLD.requested_for
     OR NEW.created_at IS DISTINCT FROM OLD.created_at OR NEW.expires_at IS DISTINCT FROM OLD.expires_at THEN
    RAISE EXCEPTION 'AI_APPROVAL_IMMUTABLE: noi dung de xuat bat bien.' USING ERRCODE = 'restrict_violation', CONSTRAINT = 'AI_APPROVAL_IMMUTABLE';
  END IF;
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
    IF ROW(NEW.decided_by, NEW.decided_at, NEW.executed_at, NEW.decision_note, NEW.result_entity_type, NEW.result_entity_id)
       IS DISTINCT FROM ROW(OLD.decided_by, OLD.decided_at, OLD.executed_at, OLD.decision_note, OLD.result_entity_type, OLD.result_entity_id) THEN
      RAISE EXCEPTION 'AI_APPROVAL_IMMUTABLE: quyet dinh / ket qua chi ghi cung luc doi trang thai.' USING ERRCODE = 'restrict_violation', CONSTRAINT = 'AI_APPROVAL_IMMUTABLE';
    END IF;
    RETURN NEW;
  END IF;
  IF NOT ((OLD.status = 'PENDING' AND NEW.status IN ('APPROVED', 'REJECTED', 'EXPIRED'))
          OR (OLD.status = 'APPROVED' AND NEW.status IN ('EXECUTED', 'FAILED'))) THEN
    RAISE EXCEPTION 'AI_APPROVAL_STATUS_TRANSITION: khong chuyen duoc % -> %.', OLD.status, NEW.status USING ERRCODE = 'restrict_violation', CONSTRAINT = 'AI_APPROVAL_STATUS_TRANSITION';
  END IF;
  IF OLD.status = 'APPROVED' AND ROW(NEW.decided_by, NEW.decided_at, NEW.decision_note) IS DISTINCT FROM ROW(OLD.decided_by, OLD.decided_at, OLD.decision_note) THEN
    RAISE EXCEPTION 'AI_APPROVAL_IMMUTABLE: khong doi nguoi / luc / ghi chu duyet khi thuc thi.' USING ERRCODE = 'restrict_violation', CONSTRAINT = 'AI_APPROVAL_IMMUTABLE';
  END IF;
  -- R12-R1-STATE-01: so voi GIO THUC luc kiem (clock_timestamp), KHONG dung now() (= luc BAT DAU transaction): transaction mo truoc han
  --   roi keo dai qua han van KHONG duyet duoc; va khong danh dau EXPIRED som khi transaction bat dau truoc han nhung han da qua.
  IF NEW.status IN ('APPROVED', 'REJECTED') AND OLD.expires_at <= clock_timestamp() THEN
    RAISE EXCEPTION 'AI_APPROVAL_EXPIRED: de xuat da het han - khong duyet / tu choi duoc.' USING ERRCODE = 'restrict_violation', CONSTRAINT = 'AI_APPROVAL_EXPIRED';
  END IF;
  IF NEW.status = 'EXPIRED' AND OLD.expires_at > clock_timestamp() THEN
    RAISE EXCEPTION 'AI_APPROVAL_NOT_EXPIRED: de xuat chua het han.' USING ERRCODE = 'restrict_violation', CONSTRAINT = 'AI_APPROVAL_NOT_EXPIRED';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_ai_approval_guard BEFORE INSERT OR UPDATE ON ai_approval FOR EACH ROW EXECUTE FUNCTION public.fn_ai_approval_guard();

-- 13. Nap san HAI Agent (du lieu he thong, khong phai du lieu kinh doanh): TAT, chua co phien ban cau hinh (muc 3.2).
INSERT INTO "ai_agent" ("code", "name") VALUES ('sales', 'Sales Agent'), ('knowledge', 'Knowledge Agent');

-- 14. Tai lieu trong DB
COMMENT ON TABLE  ai_model                        IS 'AI R1: danh muc model (nha cung cap = ma adapter). Don gia chi de UOC TINH chi phi. Khong xoa; tat bang is_enabled.';
COMMENT ON TABLE  ai_agent                        IS 'AI R1: Agent Registry (sales, knowledge). Mac dinh TAT; bat duoc khi da co phien ban cau hinh. Khong xoa.';
COMMENT ON TABLE  ai_agent_version                IS 'AI R1: lich su cau hinh Agent - CHI THEM; luot chay cu luon truy duoc dung cau hinh da dung.';
COMMENT ON TABLE  ai_conversation                 IS 'AI R1: cuoc tro chuyen cua RIENG mot nhan vien voi mot Agent. data_classes chi them. Khong xoa.';
COMMENT ON TABLE  ai_message                      IS 'AI R1: tin nhan o dinh dang trung lap cua SISCOM - CHI THEM. Ngu canh moi luot dung lai tu day, khong tu trang thai cua nha cung cap.';
COMMENT ON TABLE  ai_run                          IS 'AI R1: mot luot chay. Chi ket thuc mot lan (fn_ai_run_guard); doi soat ghi mot lan; khong xoa.';
COMMENT ON TABLE  ai_tool_call                    IS 'AI R1: nhat ky tung lan Agent goi cong cu (ke ca bi tu choi) - CHI THEM.';
COMMENT ON TABLE  ai_approval                     IS 'AI R1: de xuat cho duyet. Noi dung bat bien; trang thai chi di theo chieu cho phep; khong xoa.';
COMMENT ON TABLE  ai_budget                       IS 'AI R1: han muc chi phi / so luot. Khong co dong GLOBAL dang bat = tu choi chay AI. Khong xoa; tat bang is_active.';
COMMENT ON COLUMN ai_run.model_id_text            IS 'Model SISCOM da yeu cau o loi goi cuoi (ke ca khi roi ve model du phong). Chi la nhat ky; khong doc lai de dung ngu canh.';
COMMENT ON COLUMN ai_run.cost_uncertain           IS 'Bo sung R1-2 (Owner 09/12/2026): true = cost_micro_usd chua chac du (vd nha cung cap khong bao so token); phan giu cho duoc giu toi khi doi soat.';
COMMENT ON COLUMN ai_run.attempts                 IS 'Bo sung R1-2 (Owner 09/12/2026): so lan goi nha cung cap trong luot, ke ca lan thu lai va lan roi ve model du phong.';
COMMENT ON COLUMN ai_run.reserved_cost_micro_usd  IS 'Phan han muc giu cho khi luot bat dau (tran chi phi mot luot); bat bien. Luot RUNNING tinh vao han muc bang so nay.';
COMMENT ON COLUMN ai_run.worker_id                IS 'Ma ngau nhien cua tien trinh backend giu luot (sinh moi lan khoi dong) - khong phai ten may.';
COMMENT ON COLUMN ai_run.provider_request_id      IS 'Ma yeu cau phia nha cung cap cua loi goi cuoi - CHI de doi soat, khong dung de nap lai hoi thoai.';
COMMENT ON COLUMN ai_message.content              IS 'Dinh dang trung lap SISCOM (content_version). Ma loi goi cong cu do SISCOM sinh; khong chua ma hoi thoai / thread / tep cua nha cung cap.';
COMMENT ON COLUMN ai_message.is_reusable          IS 'false = chi co gia tri trong dung luot sinh ra no; khong nap lai vao ngu canh luot sau (muc 3.11).';
COMMENT ON COLUMN ai_approval.payload_hash        IS 'SHA-256 (hex) cua payload::text (CHECK ck_aiap_payload_hash); bat bien.';

-- 15. fn_auth_perm_class: xep them tien to "ai." (R1) va "knowledge." (san cho R2) vao nhom BIZ => SoD cua M1 cam vai tro `admin` giu cac ma nay
--     (cung cach Sales S5 / Bao gia Q2, cung thu tu khoa: bang permission, role_permission TRUOC, khoa tu van siscom.rbac SAU).
--     TU CHOI neu da co vai tro admin giu ma ai.* / knowledge.*.
DO $mig$
BEGIN
  IF to_regprocedure('public.fn_auth_perm_class(text)') IS NULL THEN
    RAISE EXCEPTION 'AI R1-2: thieu fn_auth_perm_class(text) (chua ap M1).';
  END IF;
  LOCK TABLE public.permission, public.role_permission IN SHARE ROW EXCLUSIVE MODE;
  PERFORM pg_advisory_xact_lock(hashtext('siscom.rbac'));
  IF EXISTS (SELECT 1 FROM public.role_permission rp JOIN public.permission p ON p.id = rp.permission_id JOIN public.role r ON r.id = rp.role_id
             WHERE r.code = 'admin' AND p.code ~ '^(ai|knowledge)\.') THEN
    RAISE EXCEPTION 'TU CHOI: vai tro admin dang giu quyen ai.* / knowledge.* - go qua yeu cau 2 nguoi truoc khi ap migration nay.';
  END IF;
  EXECUTE $fn$
CREATE OR REPLACE FUNCTION public.fn_auth_perm_class(p_code text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog, public AS $body$
  SELECT CASE
    WHEN p_code = 'access.approve' THEN 'APPROVE'
    WHEN p_code IN ('employee.manage', 'role.manage', 'auth.credential.manage', 'auth.reset.request', 'access.request') THEN 'REQUEST'
    WHEN p_code ~ '^(customer|contact|activity|interaction|approval|opportunity|quote|ai|knowledge)\.' THEN 'BIZ'
    ELSE 'OTHER' END $body$
  $fn$;
  EXECUTE $cm$COMMENT ON FUNCTION public.fn_auth_perm_class(text) IS 'B1.3 + Sales S5 + Bao gia Q2 + AI R1-2: phan loai quyen APPROVE/REQUEST/BIZ/OTHER cho SoD (BIZ gom opportunity.*, quote.*, ai.*, knowledge.*). Doi = migration moi.'$cm$;
END $mig$;
