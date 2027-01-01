-- ============================================================================
-- TENANT DB: 16643 a costing an approver sends back is kept as they refused it.
--
-- ── DEPENDENCIES ───────────────────────────────────────────────────────────
-- 0320   costing
-- 15872  costing_version: every next version of an approved costing, with its lines
--
-- ── WHY (CST-39, 01/01/2027) ────────────────────────────────────────────────
-- An approver refuses a costing, its author corrects it and sends it again. The
-- approver reads it a second time, and nothing tells them what was corrected: the
-- lines they refused were written over. The next version of an approved costing
-- is already kept with its lines when it is refused, so the costing itself is
-- kept the same way, in the same table, at the moment of the refusal.
--
--   sent_back              true for the costing itself, sent back to its author.
--                          False for a next version, which is every row so far.
--                          Its status is REJECTED, like a refused next version's.
--   currency, exchange_rate_to_xaf, remarks
--                          what else the approver read on it. A next version has
--                          those of its costing, so they are empty on one.
--
-- ── DATA ───────────────────────────────────────────────────────────────────
-- None is touched. A costing refused before this was not kept, and the screens
-- say nothing of what changed in it.
--
-- ── THE 13791 RULE ─────────────────────────────────────────────────────────
-- An existing table gains PLAIN columns only, one with a constant default. So
-- the status CHECK of 15872 stays as it is.
--
-- Rerunnable: every column is guarded.
--
-- DOWN
-- DELETE FROM costing_version WHERE sent_back;
-- ALTER TABLE costing_version
--   DROP COLUMN IF EXISTS remarks,
--   DROP COLUMN IF EXISTS exchange_rate_to_xaf,
--   DROP COLUMN IF EXISTS currency,
--   DROP COLUMN IF EXISTS sent_back;
--
-- ── VERIFY ─────────────────────────────────────────────────────────────────
-- 4 rows:
-- SELECT column_name FROM information_schema.columns
--  WHERE table_schema = current_schema() AND table_name = 'costing_version'
--    AND column_name IN ('sent_back', 'currency', 'exchange_rate_to_xaf', 'remarks');
-- ============================================================================

ALTER TABLE costing_version
  ADD COLUMN IF NOT EXISTS sent_back boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS currency char(3),
  ADD COLUMN IF NOT EXISTS exchange_rate_to_xaf numeric(18,8),
  ADD COLUMN IF NOT EXISTS remarks text;

COMMENT ON TABLE costing_version IS
  'A new version of an approved costing, waiting beside it: the approved sheet stays in force until this one is approved. Also the costing itself as an approver refused it (sent_back, 16643).';
COMMENT ON COLUMN costing_version.sent_back IS
  'True when this is the costing itself as its approver sent it back, kept to say what its author corrected since (16643). False for a next version.';
