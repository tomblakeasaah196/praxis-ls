-- ============================================================================
-- TENANT DB — 14930 Discipline: one flow from query to sanction (tracker I-07)
--
-- The SmartLS CEO asked (meeting 03/12/2026) for Queries and Sanctions to be one
-- flow: HR opens a query, reads the employee's answer and sanctions from the
-- same place. The owner's answers (4 Dec 2026) set the rules this file stores:
--
--   1. A sanction may follow a query or stand alone. `hr_sanction.hr_query_id`
--      already links them (0475); nothing about that changes.
--   2. HR chooses from Warning, Reprimand, Suspension, Demotion, Dismissal.
--      REPRIMAND (blâme) is new. FINE is no longer offered: money taken from pay
--      belongs to the payroll deductions engine, not to a disciplinary record.
--      FINE stays in the CHECK so every fine already on file stays readable.
--   3. A Suspension or a Dismissal waits for the CEO's approval
--      (PENDING_APPROVAL) unless the person issuing it may approve it. A
--      declined one is REJECTED, kept, never deleted.
--   4. A query carries its own answer deadline (default 48 hours, set by the
--      API). After it, HR may sanction without an answer, and the sanction
--      records that no answer came (`query_unanswered`).
--
-- NO DATA MOVES. Both tables stay exactly as they are and every existing row
-- keeps every value: this file only widens two CHECKs and adds columns that
-- default to NULL or false. The old Queries and Sanctions screens become one
-- Discipline tab in the client, and their addresses redirect there.
-- ============================================================================

-- ── Sanction types: add REPRIMAND, keep every type already on file ─────────
--
-- The 0475 CHECKs were declared inline, so Postgres named them
-- hr_sanction_type_check / hr_sanction_status_check. Dropped and re-added under
-- our own names, guarded per schema (live and sandbox each get their own).
ALTER TABLE hr_sanction DROP CONSTRAINT IF EXISTS hr_sanction_type_check;
ALTER TABLE hr_sanction DROP CONSTRAINT IF EXISTS ck_hr_sanction_type;
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint c
      JOIN pg_class t      ON t.oid = c.conrelid
      JOIN pg_namespace n  ON n.oid = t.relnamespace
     WHERE c.conname = 'ck_hr_sanction_type'
       AND t.relname = 'hr_sanction'
       AND n.nspname = current_schema()
  ) THEN
    ALTER TABLE hr_sanction ADD CONSTRAINT ck_hr_sanction_type
      CHECK (type IN ('WARNING','REPRIMAND','SUSPENSION','DEMOTION','FINE','DISMISSAL'));
  END IF;
END $$;

-- ── Sanction status: a serious one can wait for approval, or be declined ───
ALTER TABLE hr_sanction DROP CONSTRAINT IF EXISTS hr_sanction_status_check;
ALTER TABLE hr_sanction DROP CONSTRAINT IF EXISTS ck_hr_sanction_status;
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint c
      JOIN pg_class t      ON t.oid = c.conrelid
      JOIN pg_namespace n  ON n.oid = t.relnamespace
     WHERE c.conname = 'ck_hr_sanction_status'
       AND t.relname = 'hr_sanction'
       AND n.nspname = current_schema()
  ) THEN
    ALTER TABLE hr_sanction ADD CONSTRAINT ck_hr_sanction_status
      CHECK (status IN ('PENDING_APPROVAL','ACTIVE','LIFTED','REJECTED'));
  END IF;
END $$;

ALTER TABLE hr_sanction
  -- Who approved or declined it, and when. NULL on every sanction issued
  -- before this file, which took effect when it was recorded.
  ADD COLUMN IF NOT EXISTS approved_by   uuid REFERENCES app_user(user_id),
  ADD COLUMN IF NOT EXISTS approved_at   timestamptz,
  -- The approver's note, mostly the reason for a decline.
  ADD COLUMN IF NOT EXISTS decision_note text,
  -- The query it followed had no answer when HR sanctioned. Stored rather than
  -- derived: an answer that arrives later must not rewrite what HR knew.
  ADD COLUMN IF NOT EXISTS query_unanswered boolean NOT NULL DEFAULT false;

-- ── A query can be closed with no sanction, and says who closed it ─────────
ALTER TABLE hr_query
  ADD COLUMN IF NOT EXISTS closed_at  timestamptz,
  ADD COLUMN IF NOT EXISTS closed_by  uuid REFERENCES app_user(user_id),
  ADD COLUMN IF NOT EXISTS close_note text;

-- ── The Discipline list: newest first, filtered by stage, at any volume ────
--
-- Attendance raises queries on its own (clock-in, nightly, weekly), so this
-- table grows by the hundreds a month. The list orders by created_at and
-- filters by status; these keep both an index scan.
CREATE INDEX IF NOT EXISTS ix_hr_query_status_created
  ON hr_query (status, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_hr_sanction_status_created
  ON hr_sanction (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_hr_sanction_approved_by ON hr_sanction (approved_by);
CREATE INDEX IF NOT EXISTS idx_hr_query_closed_by ON hr_query (closed_by);

COMMENT ON COLUMN hr_sanction.query_unanswered IS
  'The query this sanction followed had no answer when HR decided. Stored, not derived, so a late answer cannot rewrite what HR knew.';
COMMENT ON COLUMN hr_sanction.status IS
  'PENDING_APPROVAL = a Suspension or Dismissal waiting for the CEO. ACTIVE = in effect. LIFTED = ended early. REJECTED = declined by the approver, kept for the record.';

-- DOWN
-- DROP INDEX IF EXISTS idx_hr_query_closed_by;
-- DROP INDEX IF EXISTS idx_hr_sanction_approved_by;
-- DROP INDEX IF EXISTS ix_hr_sanction_status_created;
-- DROP INDEX IF EXISTS ix_hr_query_status_created;
-- ALTER TABLE hr_query
--   DROP COLUMN IF EXISTS close_note, DROP COLUMN IF EXISTS closed_by,
--   DROP COLUMN IF EXISTS closed_at;
-- ALTER TABLE hr_sanction
--   DROP COLUMN IF EXISTS query_unanswered, DROP COLUMN IF EXISTS decision_note,
--   DROP COLUMN IF EXISTS approved_at, DROP COLUMN IF EXISTS approved_by;
-- ALTER TABLE hr_sanction DROP CONSTRAINT IF EXISTS ck_hr_sanction_status;
-- ALTER TABLE hr_sanction ADD CONSTRAINT hr_sanction_status_check
--   CHECK (status IN ('ACTIVE','LIFTED'));
-- ALTER TABLE hr_sanction DROP CONSTRAINT IF EXISTS ck_hr_sanction_type;
-- ALTER TABLE hr_sanction ADD CONSTRAINT hr_sanction_type_check
--   CHECK (type IN ('WARNING','SUSPENSION','DEMOTION','FINE','DISMISSAL'));
--
-- DESTRUCTIVE only for rows written after this file: re-adding the narrow
-- CHECKs fails while any REPRIMAND, PENDING_APPROVAL or REJECTED sanction
-- exists, and dropping the columns loses who approved, who closed, and whether
-- a sanction followed an unanswered query. Export those first.
