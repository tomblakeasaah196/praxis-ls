-- ============================================================================
-- TENANT: 15660 Re-scoring a whole role runs in the background, and the star
-- average on a candidate matches the ratings behind it again.
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 0360   vacancy, job_applicant
-- 0525   job_applicant.ai_summary, ai_provisional, rating; applicant_answer
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- 1. "Re-score All with AI" read every CV on the role one after another inside
--    one request. A role with many candidates held the page for minutes with no
--    progress, and a proxy could cut it off half way. The work moves to the
--    worker; this table is what the page reads while it runs.
-- 2. "Redraft with AI" on the scorecard deleted the rated questions, and their
--    ratings with them (ON DELETE CASCADE), while `job_applicant.rating` kept
--    the average of ratings that no longer exist. The service keeps rated
--    questions now; the averages left behind are recounted here once.
-- 3. The estimate's own sentence carried a long dash. Rows written before this
--    change get the new wording, exact old wording only.
--
-- vacancy_score_run.stop_reason
--   NULL unless the run stopped early: 'ai_paused' (Praxis AI is paused) or
--   'interrupted' (the worker went away and nothing picked the run up again).
--
-- ── VERIFY ──────────────────────────────────────────────────────────────────
-- SELECT status, total, scored, failed FROM vacancy_score_run ORDER BY started_at DESC;
-- ============================================================================

CREATE TABLE IF NOT EXISTS vacancy_score_run (
  vacancy_score_run_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vacancy_id           uuid NOT NULL REFERENCES vacancy(vacancy_id) ON DELETE CASCADE,
  status               text NOT NULL DEFAULT 'RUNNING' CHECK (status IN ('RUNNING','DONE','STOPPED')),
  stop_reason          text,
  total                integer NOT NULL DEFAULT 0,
  scored               integer NOT NULL DEFAULT 0,
  failed               integer NOT NULL DEFAULT 0,
  started_by           uuid REFERENCES app_user(user_id) ON DELETE SET NULL,
  started_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  finished_at          timestamptz
);

-- One run at a time per role: pressing the button twice must not pay twice.
CREATE UNIQUE INDEX IF NOT EXISTS ux_vacancy_score_run_running
  ON vacancy_score_run (vacancy_id) WHERE status = 'RUNNING';
CREATE INDEX IF NOT EXISTS ix_vacancy_score_run_vacancy
  ON vacancy_score_run (vacancy_id, started_at DESC);

-- `rating` is derived from applicant_answer and has never been entered by hand.
UPDATE job_applicant a
   SET rating = r.average
  FROM (SELECT j.applicant_id,
               (SELECT round(avg(x.rating)::numeric, 1)
                  FROM applicant_answer x
                 WHERE x.applicant_id = j.applicant_id AND x.rating IS NOT NULL) AS average
          FROM job_applicant j
         WHERE j.rating IS NOT NULL) r
 WHERE r.applicant_id = a.applicant_id
   AND a.rating IS DISTINCT FROM r.average;

UPDATE job_applicant
   SET ai_summary = 'Estimate from the stated skills, experience and salary. The CV has not been read yet.'
 WHERE ai_provisional
   AND ai_summary = 'Estimate from stated skills, experience and salary ' || chr(8212)
                    || ' a full AI read of the CV is still pending (tap Score to run it).';

-- DOWN
-- The recount and the reworded sentence are corrections and have no way back.
-- DROP TABLE IF EXISTS vacancy_score_run;
