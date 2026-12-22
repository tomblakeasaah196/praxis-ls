-- ============================================================================
-- TENANT: 15664 an onboarding checklist can be called off, and a procedure
-- knows when its words last changed.
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 0360/0703  onboarding_checklist
-- 0704       sop_document.body_md, pdf_rendered_at
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- 1. A checklist raised for somebody who never turned up stayed open for ever
--    (Empower QA HIR-31). CANCELLED keeps what was already done on it, with
--    who called it off and why. One made by mistake, with nothing ticked, is
--    deleted instead.
-- 2. The PDF of a procedure is a photograph of its text. Nothing said when the
--    text had moved on, so the button that makes the PDF disappeared after the
--    first one and the filed copy went stale (HIR-35). `text_changed_at` is
--    when anything the PDF prints last changed.
--
-- ── VERIFY ──────────────────────────────────────────────────────────────────
-- SELECT status, count(*) FROM onboarding_checklist GROUP BY 1;
-- SELECT count(*) FROM sop_document WHERE pdf_rendered_at < text_changed_at;
-- ============================================================================

-- Dropped and made again, so a second run meets the same end. Unqualified: it
-- acts on the schema being migrated, never on its twin.
DO $$
BEGIN
  ALTER TABLE onboarding_checklist DROP CONSTRAINT IF EXISTS onboarding_checklist_status_check;
  ALTER TABLE onboarding_checklist DROP CONSTRAINT IF EXISTS ck_onboarding_checklist_status;
  ALTER TABLE onboarding_checklist ADD CONSTRAINT ck_onboarding_checklist_status
    CHECK (status IN ('OPEN', 'COMPLETED', 'CANCELLED'));
END $$;

ALTER TABLE onboarding_checklist
  ADD COLUMN IF NOT EXISTS cancelled_at  timestamptz,
  ADD COLUMN IF NOT EXISTS cancelled_by  uuid REFERENCES app_user(user_id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS cancel_reason text;

CREATE INDEX IF NOT EXISTS ix_onboarding_checklist_cancelled_by
  ON onboarding_checklist(cancelled_by) WHERE cancelled_by IS NOT NULL;

ALTER TABLE sop_document ADD COLUMN IF NOT EXISTS text_changed_at timestamptz;

COMMENT ON COLUMN sop_document.text_changed_at IS
  'When anything the PDF prints last changed (15664). Later than pdf_rendered_at means the filed PDF is out of date. NULL: not since this column was added.';

-- DOWN:
-- ALTER TABLE sop_document DROP COLUMN IF EXISTS text_changed_at;
-- DROP INDEX IF EXISTS ix_onboarding_checklist_cancelled_by;
-- ALTER TABLE onboarding_checklist
--   DROP COLUMN IF EXISTS cancel_reason, DROP COLUMN IF EXISTS cancelled_by, DROP COLUMN IF EXISTS cancelled_at;
-- UPDATE onboarding_checklist SET status = 'COMPLETED' WHERE status = 'CANCELLED';
-- ALTER TABLE onboarding_checklist DROP CONSTRAINT IF EXISTS ck_onboarding_checklist_status;
-- ALTER TABLE onboarding_checklist ADD CONSTRAINT onboarding_checklist_status_check CHECK (status IN ('OPEN','COMPLETED'));
