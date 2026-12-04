-- ============================================================================
-- TENANT — 14960 HR can correct one person's reconciled day.
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 0697  attendance_day
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- The owner's decision of 4 Dec 2026: days reconcile themselves every night,
-- HR keeps a button to run a day again, and HR can change the result for ONE
-- person ("he forgot to clock in but was here", "she was at the port all day").
-- Until now the only lever on a reconciled day was waiving its deduction, which
-- leaves the day saying ABSENT on a day the person worked.
--
-- A correction is a DECISION, like a waiver, so the nightly run must not undo
-- it: the reconciler reads `corrected_status` and writes that status (and the
-- money that follows from it) instead of the one it would have derived. Clearing
-- the column hands the day back to the reconciler.
--
-- Additive only. Every existing row keeps its status, figures and waiver;
-- `corrected_status` is null on all of them, which means "not corrected".
--
-- No CHECK and no default: a migration above 13791 may not constrain a table
-- it did not create. The allowed values (PRESENT, ABSENT, ON_LEAVE, OFF) are
-- enforced by the shared validator and by attendance.rules.reconcileDay.
-- ============================================================================

ALTER TABLE attendance_day
  ADD COLUMN IF NOT EXISTS corrected_status text,
  ADD COLUMN IF NOT EXISTS correction_reason text,
  ADD COLUMN IF NOT EXISTS corrected_by uuid,
  ADD COLUMN IF NOT EXISTS corrected_at timestamptz;

-- DOWN
-- ALTER TABLE attendance_day
--   DROP COLUMN IF EXISTS corrected_at,
--   DROP COLUMN IF EXISTS corrected_by,
--   DROP COLUMN IF EXISTS correction_reason,
--   DROP COLUMN IF EXISTS corrected_status;
