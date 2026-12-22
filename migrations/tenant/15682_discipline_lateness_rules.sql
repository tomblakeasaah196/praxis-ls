-- ============================================================================
-- TENANT: 15682 Lateness queries and the warnings that follow them.
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 0300   employee
-- 0475   hr_query, hr_sanction (their CHECKs on sanctions were dropped in 14930)
-- 12746  the weekly lateness query and its index
-- 14930  one flow from query to sanction
--
-- ── WHY (owner decisions, 22 Dec 2026) ──────────────────────────────────────
-- 1. A lateness query goes out at 3 late days in a week, or above 4 hours late
--    in a week, and lists each day, so the person can justify each one.
--      hr_query.details              the days, as data: the screens show them
--                                    in the reader's own language
-- 2. Three of them in three months and Praxis PREPARES a formal warning. HR
--    issues it, picks another sanction or drops it.
--      hr_sanction.status            PROPOSED (prepared, seen by HR only) and
--                                    DROPPED (HR decided against it)
--      hr_sanction.basis_query_ids   the queries it answers for, so none of
--                                    them is ever counted twice
-- 3. Everyone but the person at the top, and anyone HR exempts.
--      employee.lateness_exempt*     who, why, by whom and since when
-- 4. A suspension ends by itself after its last day: status ENDED.
-- 5. A sanction taken while the employee can still answer says why.
--      hr_sanction.early_reason
-- 6. An answer given on paper, recorded by HR for somebody without a login.
--      hr_query.answer_recorded_by   who wrote it down (NULL: the employee
--                                    answered themselves)
--
-- Additive only: no row is changed here. Plain columns with no REFERENCES or
-- CHECK, because a constraint added to an existing table above 13791 breaks
-- provisioning a new company (13791); the statuses are held by the shared
-- schema and the service, as 14930 left them.
-- ============================================================================

ALTER TABLE hr_query
  ADD COLUMN IF NOT EXISTS details            jsonb,
  ADD COLUMN IF NOT EXISTS answer_recorded_by uuid;

ALTER TABLE hr_sanction
  ADD COLUMN IF NOT EXISTS early_reason    text,
  ADD COLUMN IF NOT EXISTS basis_query_ids uuid[];

ALTER TABLE employee
  ADD COLUMN IF NOT EXISTS lateness_exempt      boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS lateness_exempt_note text,
  ADD COLUMN IF NOT EXISTS lateness_exempt_by   uuid,
  ADD COLUMN IF NOT EXISTS lateness_exempt_at   timestamptz;

-- One prepared warning per person at a time, held by the database: the weekly
-- run may be repeated by hand while HR is still deciding.
CREATE UNIQUE INDEX IF NOT EXISTS ux_hr_sanction_proposed ON hr_sanction (employee_id) WHERE status = 'PROPOSED';
-- The nightly look for suspensions whose last day has passed.
CREATE INDEX IF NOT EXISTS ix_hr_sanction_suspension_end ON hr_sanction (end_date) WHERE type = 'SUSPENSION' AND status = 'ACTIVE';

COMMENT ON COLUMN hr_query.details IS
  'What an automatic query is about, as data. Weekly lateness: { days: [{ work_date, due, clock_in, minutes_late }], total_minutes, waived }.';
COMMENT ON COLUMN hr_query.answer_recorded_by IS
  'The person who recorded an answer given on paper or in person. NULL when the employee answered in My HR.';
COMMENT ON COLUMN hr_sanction.early_reason IS
  'Why the sanction did not wait for the answer. Set only when the employee still had time to give one.';
COMMENT ON COLUMN hr_sanction.basis_query_ids IS
  'The lateness queries a warning Praxis prepared answers for.';
COMMENT ON COLUMN hr_sanction.status IS
  'PROPOSED = a warning Praxis prepared, for HR to decide; the employee does not see it. PENDING_APPROVAL = a Suspension or Dismissal waiting for the CEO. ACTIVE = in effect. ENDED = a suspension whose last day has passed. LIFTED = ended early. REJECTED = declined by the approver. DROPPED = prepared, and HR decided against it.';
COMMENT ON COLUMN employee.lateness_exempt IS
  'HR takes this person out of lateness queries. The person at the top of the company never gets one, whatever this says.';

-- DOWN
-- DROP INDEX IF EXISTS ix_hr_sanction_suspension_end;
-- DROP INDEX IF EXISTS ux_hr_sanction_proposed;
-- ALTER TABLE employee
--   DROP COLUMN IF EXISTS lateness_exempt_at,
--   DROP COLUMN IF EXISTS lateness_exempt_by,
--   DROP COLUMN IF EXISTS lateness_exempt_note,
--   DROP COLUMN IF EXISTS lateness_exempt;
-- ALTER TABLE hr_sanction
--   DROP COLUMN IF EXISTS basis_query_ids,
--   DROP COLUMN IF EXISTS early_reason;
-- ALTER TABLE hr_query
--   DROP COLUMN IF EXISTS answer_recorded_by,
--   DROP COLUMN IF EXISTS details;
