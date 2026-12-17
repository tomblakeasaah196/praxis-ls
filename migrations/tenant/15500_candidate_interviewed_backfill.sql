-- ============================================================================
-- TENANT: 15500 recruitment: a candidate with a recorded interview stands at
-- Interviewed (REC-03, MOD-11).
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 0360   job_applicant (status CHECK already allows INTERVIEWED)
-- 14760  candidate_interview, candidate_interview_feedback, candidate_activity
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- Smart LS review, 16/12/2026: 14 interviews and 3 feedback notes were
-- recorded on LIVE and every one of the 15 candidates still sat in Applied,
-- because nothing moved a candidate when an interview was booked. From this
-- release candidate.service moves them (booking one, marking one held, or a
-- panelist's verdict). This file applies the same rule to what was recorded
-- before it shipped.
--
-- ── THE RULE (the same as candidate.service movesToInterviewed) ─────────────
--   * Counts: an interview that is SCHEDULED or DONE, or a verdict on an
--     interview that was not cancelled. A cancelled interview alone does not.
--   * Only forwards. The board's order is Applied, Shortlisted, Interviewed,
--     Hired. Applied and Shortlisted move up. Interviewed and Hired are left
--     alone. Rejected is left alone: it is a decision, and an interview
--     recorded before it must not undo it.
--   * Talent Pool moves only with an interview AND a vacancy. A Talent Pool
--     candidate with no interview is never touched, nor an open application
--     with no vacancy (no board to stand on).
--   * Shortlisted is NOT stamped on the way: nobody shortlisted them. One move.
--
-- ── AUDIT ───────────────────────────────────────────────────────────────────
-- Each move writes one immutable_ledger row (action
-- 'candidate.stage_backfilled', entity 'applicant:<id>', before and after
-- status, metadata.migration = '15500') and one timeline line on the
-- candidate's page. No actor: the system did it, and the line says why.
--
-- Rerunnable: a second run finds nobody left in Applied or Shortlisted with an
-- interview, so it moves and audits nothing. Nothing is dropped or narrowed.
-- ============================================================================

WITH counted AS (
  SELECT i.applicant_id
    FROM candidate_interview i
   WHERE i.status IN ('SCHEDULED', 'DONE')
  UNION
  SELECT f.applicant_id
    FROM candidate_interview_feedback f
    JOIN candidate_interview i ON i.candidate_interview_id = f.candidate_interview_id
   WHERE f.verdict IS NOT NULL
     AND i.status <> 'CANCELLED'
), todo AS (
  SELECT a.applicant_id, a.vacancy_id, a.status AS old_status
    FROM job_applicant a
    JOIN counted c ON c.applicant_id = a.applicant_id
   WHERE a.status IN ('APPLIED', 'SHORTLISTED')
      OR (a.status = 'TALENT_POOL' AND a.vacancy_id IS NOT NULL)
), moved AS (
  UPDATE job_applicant a
     SET status = 'INTERVIEWED'
    FROM todo t
   WHERE a.applicant_id = t.applicant_id
     AND a.status = t.old_status
  RETURNING a.applicant_id, t.vacancy_id, t.old_status
), ledger AS (
  INSERT INTO immutable_ledger (action, module_key, entity_ref, before_json, after_json, metadata)
  SELECT 'candidate.stage_backfilled', 'MOD-11', 'applicant:' || m.applicant_id,
         jsonb_build_object('status', m.old_status, 'vacancy_id', m.vacancy_id),
         jsonb_build_object('status', 'INTERVIEWED', 'vacancy_id', m.vacancy_id),
         jsonb_build_object('migration', '15500', 'reason', 'interview recorded before the stage moved on its own', 'automatic', true)
    FROM moved m
  ON CONFLICT DO NOTHING
  RETURNING 1
)
INSERT INTO candidate_activity (applicant_id, kind, summary, detail)
SELECT m.applicant_id, 'stage',
       'Moved from ' || CASE m.old_status WHEN 'APPLIED' THEN 'Applied' WHEN 'SHORTLISTED' THEN 'Shortlisted' ELSE 'Talent Pool' END
         || ' to Interviewed: interview recorded',
       jsonb_build_object('from', m.old_status, 'to', 'INTERVIEWED', 'reason', 'interview recorded', 'automatic', true, 'migration', '15500')
  FROM moved m
ON CONFLICT DO NOTHING;

-- ============================================================================
-- VERIFY
--   SELECT a.status, count(*) FROM job_applicant a
--    WHERE EXISTS (SELECT 1 FROM candidate_interview i
--                   WHERE i.applicant_id = a.applicant_id AND i.status <> 'CANCELLED')
--    GROUP BY 1;
--   (expect no APPLIED or SHORTLISTED row)
--   SELECT count(*) FROM immutable_ledger WHERE action = 'candidate.stage_backfilled';
--
-- DOWN
-- -- Puts back the stage each backfilled candidate had, unless somebody has
-- -- moved them since (only rows still at INTERVIEWED are restored).
-- UPDATE job_applicant a SET status = l.before_json->>'status'
--   FROM immutable_ledger l
--  WHERE l.action = 'candidate.stage_backfilled'
--    AND l.metadata->>'migration' = '15500'
--    AND l.entity_ref = 'applicant:' || a.applicant_id
--    AND a.status = 'INTERVIEWED';
-- DELETE FROM candidate_activity WHERE detail->>'migration' = '15500';
-- ============================================================================
