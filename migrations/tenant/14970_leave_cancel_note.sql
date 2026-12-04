-- ============================================================================
-- TENANT — 14970 A cancelled leave says why.
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 0696  leave_request.cancelled_at, leave_ledger
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- Cancelling an APPROVED leave gives the days back (a RETURNED ledger entry).
-- Until now nothing recorded why, and nobody was told: the employee found a
-- "Cancelled" pill and a balance that had moved. The owner's decision of
-- 4 Dec 2026: a cancellation must carry a note, and the employee reads it.
--
-- Old rows keep NULL: a cancellation made before this migration had no note,
-- and inventing one would be a lie in the record.

ALTER TABLE leave_request ADD COLUMN IF NOT EXISTS cancel_note text;
-- No REFERENCES: a constraint on an existing table must not ride in a migration
-- above 13791 (migration-constraint-ordering). The writer resolves a live user.
ALTER TABLE leave_request ADD COLUMN IF NOT EXISTS cancelled_by uuid;

-- DOWN
-- ALTER TABLE leave_request
--   DROP COLUMN IF EXISTS cancelled_by,
--   DROP COLUMN IF EXISTS cancel_note;
