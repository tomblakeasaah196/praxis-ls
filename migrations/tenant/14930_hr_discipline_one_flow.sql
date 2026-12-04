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
--      Every fine already on file stays as it is, and readable.
--   3. A Suspension or a Dismissal waits for the CEO's approval
--      (PENDING_APPROVAL) unless the person issuing it may approve it. A
--      declined one is REJECTED, kept, never deleted.
--   4. A query carries its own answer deadline (default 48 hours, set by the
--      API). After it, HR may sanction without an answer, and the sanction
--      records that no answer came (`query_unanswered`).
--
-- NO DATA MOVES. Both tables stay exactly as they are and every existing row
-- keeps every value: this file only drops two CHECKs that were narrower than
-- the new rules and adds columns that default to NULL or false. The old Queries and Sanctions screens become one
-- Discipline tab in the client, and their addresses redirect there.
-- ============================================================================

-- ── Sanction type and status: the narrow CHECKs go, the rules stay ────────
--
-- The 0475 CHECKs (inline, so Postgres named them hr_sanction_type_check and
-- hr_sanction_status_check) refuse REPRIMAND, PENDING_APPROVAL and REJECTED.
-- They are DROPPED and not re-added: a constraint added to a pre-existing table
-- above 13791 aborts provisioning a new tenant (13791 mirrors live's
-- constraints into sandbox before sandbox has the column; see
-- tests/unit/migration-constraint-ordering.test.js and 13794). Same move as
-- 14040 made for comms_call.
--
-- WHAT ENFORCES THEM INSTEAD. There is one write path for each value:
--   · type   is parsed by @praxis/shared hrDiscipline.sanctionCreate, which
--            admits WARNING, REPRIMAND, SUSPENSION, DEMOTION, DISMISSAL only
--            (FINE stays readable on old rows, and is no longer writable);
--            sanctionUpdate cannot change it at all;
--   · status is never taken from a request: hr_sanction.service sets
--            PENDING_APPROVAL or ACTIVE on create, the repo moves it to
--            ACTIVE / REJECTED / LIFTED with guarded UPDATEs.
ALTER TABLE hr_sanction DROP CONSTRAINT IF EXISTS hr_sanction_type_check;
ALTER TABLE hr_sanction DROP CONSTRAINT IF EXISTS hr_sanction_status_check;

-- Plain columns only, for the same reason: approved_by and closed_by hold an
-- app_user id stamped by the service through resolveActorId (the guard emit.js
-- uses), so no foreign key is declared.
ALTER TABLE hr_sanction
  -- Who approved or declined it, and when. NULL on every sanction issued
  -- before this file, which took effect when it was recorded.
  ADD COLUMN IF NOT EXISTS approved_by   uuid,
  ADD COLUMN IF NOT EXISTS approved_at   timestamptz,
  -- The approver's note, mostly the reason for a decline.
  ADD COLUMN IF NOT EXISTS decision_note text,
  -- The query it followed had no answer when HR sanctioned. Stored rather than
  -- derived: an answer that arrives later must not rewrite what HR knew.
  ADD COLUMN IF NOT EXISTS query_unanswered boolean NOT NULL DEFAULT false;

-- ── A query can be closed with no sanction, and says who closed it ─────────
ALTER TABLE hr_query
  ADD COLUMN IF NOT EXISTS closed_at  timestamptz,
  ADD COLUMN IF NOT EXISTS closed_by  uuid,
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
-- ALTER TABLE hr_sanction ADD CONSTRAINT hr_sanction_status_check
--   CHECK (status IN ('ACTIVE','LIFTED'));
-- ALTER TABLE hr_sanction ADD CONSTRAINT hr_sanction_type_check
--   CHECK (type IN ('WARNING','SUSPENSION','DEMOTION','FINE','DISMISSAL'));
--
-- DESTRUCTIVE only for rows written after this file: re-adding the narrow
-- CHECKs fails while any REPRIMAND, PENDING_APPROVAL or REJECTED sanction
-- exists, and dropping the columns loses who approved, who closed, and whether
-- a sanction followed an unanswered query. Export those first.
