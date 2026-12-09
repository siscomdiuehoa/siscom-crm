-- AI R1-5b-1: luu ket qua ma loi chay Agent (R1-5a) da tinh ra nhung bang cua R1-2 chua co cho luu.
--   (1) ai_run.served_models, ai_run.served_model_unknown: model THUC TE nha cung cap bao ve (dieu kien nghiem thu R1-5b cua review PR #285 / PR283-R1-AUDIT-01,
--       PR284-R1-AUDIT-01). Chi chua gia tri nha cung cap that su bao; khong bao gio dien model da yeu cau thay cho gia tri thieu.
--   (2) ai_tool_call.outcome: ket qua cua lan goi cong cu (OK / DENIED / BAD_ARGS / ERROR / TIMEOUT / WITHHELD) - ToolCallLog cua R1-5a co truong nay,
--       cot "allowed" cua R1-2 chi phan biet DENIED voi phan con lai.
--   (3) ai_run.attempts_exact (Owner duyet 09/12/2026 cho PR286-R1-COST-02 / AUDIT-01): attempts co CHAC CHAN dung khong. false = attempts chi la
--       can duoi (loi sau khi co the da gui, adapter co the tu gui lai ma khong bao, luot do bo quet dong). Doi soat chi nha han muc khi chac chan.
--   (4) fn_ai_run_guard: ba cot moi cung bi khoa khi luot da ket thuc (doi soat khong duoc doi), luot moi khong mang san gia tri.
-- Nguyen tu: Prisma gui ca tep trong MOT lenh nhieu cau (transaction ngam), giong 20261209000000_ai_foundation; ap bang psql thi bat buoc
--   psql -1 -v ON_ERROR_STOP=1. Rollback: docs/AI_R1_ROLLBACK.sql.txt go ca hai migration AI (bang ai_* bi xoa nen khong can go tung cot).

-- 0. Tu choi neu ai_run hoac ai_tool_call da co du lieu (PR286-R1-DB-01): cac cot moi khong co gia tri dung cho dong cu - khong biet model thuc te,
--    khong biet so lan gui co chac chan khong, khong biet ket qua cong cu - nen KHONG doan. Migration chi ap tren DB chua co luot AI nao
--    (20261209000000_ai_foundation chua chay tren DB that nao). Neu sau nay can ap len DB da co luot thi phai co ke hoach du lieu cu rieng, Owner duyet.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.ai_run) THEN
    RAISE EXCEPTION 'TU CHOI: ai_run da co du lieu - khong the them served_models / served_model_unknown / attempts_exact ma khong doan gia tri cho luot cu.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.ai_tool_call) THEN
    RAISE EXCEPTION 'TU CHOI: ai_tool_call da co du lieu - khong the them cot outcome NOT NULL ma khong doan ket qua cho dong cu.';
  END IF;
END $$;

-- 1. Ham kiem danh sach model thuc te (IMMUTABLE, khong doc bang): mang mot chieu, 0..10 phan tu, moi phan tu 1..120 ky tu da cat khoang trang, khong trung.
CREATE OR REPLACE FUNCTION public.fn_ai_served_models_ok(p text[]) RETURNS boolean LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog, public AS $$
  SELECT p IS NOT NULL AND coalesce(array_ndims(p), 1) = 1 AND cardinality(p) <= 10
     AND NOT EXISTS (SELECT 1 FROM unnest(p) AS m(v) WHERE v IS NULL OR btrim(v) = '' OR v <> btrim(v) OR length(v) > 120)
     AND (SELECT count(*) = count(DISTINCT v) FROM unnest(p) AS m(v)) $$;

-- 2. ai_run
ALTER TABLE "ai_run"
  ADD COLUMN "served_models" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "served_model_unknown" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "attempts_exact" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ai_run"
  ADD CONSTRAINT ck_air_served_models CHECK (public.fn_ai_served_models_ok(served_models)),
  -- Dang chay hoac bi tu choi vi han muc: chua goi nha cung cap => chua co model thuc te nao
  ADD CONSTRAINT ck_air_served_open   CHECK (status NOT IN ('RUNNING', 'REFUSED_BUDGET') OR (cardinality(served_models) = 0 AND NOT served_model_unknown)),
  -- Dang chay: chua chot so lan gui; bo quet dong luot thi giu false (khong biet tien trinh da gui bao nhieu lan)
  ADD CONSTRAINT ck_air_attempts_open CHECK (status <> 'RUNNING' OR NOT attempts_exact);

-- 3. ai_tool_call (bang dang rong - muc 0)
ALTER TABLE "ai_tool_call" ADD COLUMN "outcome" VARCHAR(12) NOT NULL;
ALTER TABLE "ai_tool_call"
  ADD CONSTRAINT ck_aitc_outcome CHECK (outcome IN ('OK', 'DENIED', 'BAD_ARGS', 'ERROR', 'TIMEOUT', 'WITHHELD')),
  -- Khop tool.ts: allowed = (outcome <> 'DENIED')
  ADD CONSTRAINT ck_aitc_allowed CHECK (allowed = (outcome <> 'DENIED'));

-- 4. fn_ai_run_guard: ban cua 20261209000000_ai_foundation + ba cot moi trong nhom "khoa khi da ket thuc".
CREATE OR REPLACE FUNCTION public.fn_ai_run_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE v_owner uuid; v_agent uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT (NEW.status = 'RUNNING' OR (NEW.status = 'REFUSED_BUDGET' AND NEW.closed_by = 'WORKER')) THEN
      RAISE EXCEPTION 'AI_RUN_INSERT_STATE: luot moi chi o trang thai RUNNING hoac REFUSED_BUDGET (closed_by WORKER).' USING ERRCODE = 'restrict_violation', CONSTRAINT = 'AI_RUN_INSERT_STATE';
    END IF;
    IF NEW.reconciled_at IS NOT NULL OR NEW.attempts_exact THEN
      RAISE EXCEPTION 'AI_RUN_INSERT_STATE: luot moi khong mang san ket qua doi soat / so lan gui chac chan.' USING ERRCODE = 'restrict_violation', CONSTRAINT = 'AI_RUN_INSERT_STATE';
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

  -- Da ket thuc: chi cho MOT lan ghi nhom cot doi soat khi con rong; moi cot khac giu nguyen (R1-5b-1: ke ca served_models, served_model_unknown, attempts_exact).
  IF OLD.reconciled_at IS NULL AND NEW.reconciled_at IS NOT NULL
     AND (NEW.status, NEW.provider_key, NEW.model_id_text, NEW.input_tokens, NEW.output_tokens, NEW.cost_micro_usd, NEW.cost_uncertain, NEW.attempts,
          NEW.heartbeat_at, NEW.worker_id, NEW.provider_request_id, NEW.closed_by, NEW.tool_rounds, NEW.data_classes, NEW.error_code, NEW.request_id, NEW.finished_at,
          NEW.served_models, NEW.served_model_unknown, NEW.attempts_exact)
         IS NOT DISTINCT FROM
         (OLD.status, OLD.provider_key, OLD.model_id_text, OLD.input_tokens, OLD.output_tokens, OLD.cost_micro_usd, OLD.cost_uncertain, OLD.attempts,
          OLD.heartbeat_at, OLD.worker_id, OLD.provider_request_id, OLD.closed_by, OLD.tool_rounds, OLD.data_classes, OLD.error_code, OLD.request_id, OLD.finished_at,
          OLD.served_models, OLD.served_model_unknown, OLD.attempts_exact) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'AI_RUN_CLOSED: luot % da ket thuc (%) - khong sua; doi soat chi ghi mot lan.', OLD.id, OLD.status USING ERRCODE = 'restrict_violation', CONSTRAINT = 'AI_RUN_CLOSED';
END $$;

-- 5. Tai lieu trong DB
COMMENT ON COLUMN "ai_run"."served_models" IS 'Model THUC TE nha cung cap bao ve, theo thu tu xuat hien, khong trung. Chi gia tri nha cung cap bao; khong dien model da yeu cau thay cho gia tri thieu.';
COMMENT ON COLUMN "ai_run"."served_model_unknown" IS 'true = co it nhat mot loi goi ma nha cung cap khong bao (hoac bao sai dang) model da tra loi.';
COMMENT ON COLUMN "ai_run"."attempts_exact" IS 'true = attempts la so lan gui CHAC CHAN (tien trinh dong luot, moi loi goi deu biet so lan). false = attempts chi la can duoi; doi soat khong nha han muc dua tren no.';
COMMENT ON COLUMN "ai_tool_call"."outcome" IS 'OK | DENIED | BAD_ARGS | ERROR | TIMEOUT | WITHHELD (khop ToolCallLog.outcome cua R1-5a); allowed = (outcome <> DENIED).';
