-- ============================================================================
-- TENANT: 15700 An answer to a disputed review, and rewards that reach payroll.
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 0701   appraisal_review, status FINALISED
-- 0120   employee_earning (source_ref, period_code, status)
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- 1. `dispute_answer`. An employee could disagree with a review, in writing,
--    and nobody could answer: the review stayed Disputed for good and Finalised
--    was a status nothing ever set. HR or the manager now answers once, with a
--    reason the employee reads beside their own words.
--
-- 2. `employee_earning.period_code`. A reward was filed under the ROUND's code
--    (H1-2026-REVIEW) while payroll looks for a MONTH (2027-01), so no reward
--    ever reached a payslip. The service files it under a month from now on.
--    Rows already waiting under a round's code are moved to the current month,
--    which is the next payroll that can take them. A paid one is not touched.
-- ============================================================================

ALTER TABLE appraisal_review ADD COLUMN IF NOT EXISTS dispute_answer      text;
ALTER TABLE appraisal_review ADD COLUMN IF NOT EXISTS dispute_answered_by uuid;
ALTER TABLE appraisal_review ADD COLUMN IF NOT EXISTS dispute_answered_at timestamptz;

COMMENT ON COLUMN appraisal_review.dispute_answer IS
  'What HR or the manager answered to a DISPUTED review. Written once, with the move to FINALISED; the employee reads it.';

UPDATE employee_earning
   SET period_code = to_char(CURRENT_DATE, 'YYYY-MM'), updated_at = now()
 WHERE status = 'PENDING'
   AND source_ref LIKE 'appraisal:%'
   AND period_code !~ '^[0-9]{4}-(0[1-9]|1[0-2])$';

-- DOWN
-- (The moved rewards stay under their month: the round's code never paid one.)
-- ALTER TABLE appraisal_review
--   DROP COLUMN IF EXISTS dispute_answered_at,
--   DROP COLUMN IF EXISTS dispute_answered_by,
--   DROP COLUMN IF EXISTS dispute_answer;
