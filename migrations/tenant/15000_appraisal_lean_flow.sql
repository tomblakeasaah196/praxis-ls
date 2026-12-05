-- ============================================================================
-- TENANT DB — 15000 appraisals: a lean round, a self-assessment, role templates
--
-- Owner, 5 Dec 2026: "very lean and straightforward". Four changes, none of
-- which touches an existing constraint:
--
--   1. THREE STAGES. A round is Open (targets set, employees self-assess),
--      Scoring (managers rate) and Released (everyone sees their result and
--      answers it), then Closed as an archive flag. Draft and Calibration are
--      gone: nobody prepared a round in Draft that the Open stage could not,
--      and HR calibration was a step the owner did not want. The CHECK from
--      0701 still lists the two old names, on purpose: widening or narrowing a
--      CHECK on a table that already holds data is the kind of change the
--      constraint-ordering gate exists to stop, and a superset is harmless
--      because the application never writes them. Existing rows are moved.
--
--   2. A SELF COLUMN on each KPI line (`self_rating`, `self_note`): the
--      employee rates themselves on the same scale, beside the manager's number.
--      It never enters the overall score; it is there to be compared.
--
--   3. AN OVERRIDE NOTE on the line. The manager decides, and the evidence is a
--      suggestion; disagreeing with it needs a short reason, kept where HR can
--      read it. Not shown to the employee: it is the manager's reasoning about
--      the data, and the evidence working is what the employee gets.
--
--   4. KPI TEMPLATES per job title. A round used to start with an empty grid,
--      and nothing in the product could even create a target. A template is a
--      named set of KPI lines for a job title (or, with no title, the default
--      for anyone without a template of their own). Starting a round copies the
--      matching template onto each person as ordinary `kpi_target` rows, which
--      the manager can then change person by person. Changing a template later
--      never changes a round already started.
-- ============================================================================

-- 1. Move rounds onto the three stages.
UPDATE appraisal_cycle SET status = 'OPEN', updated_at = now() WHERE status = 'DRAFT';
UPDATE appraisal_cycle SET status = 'SCORING', updated_at = now() WHERE status = 'CALIBRATION';
ALTER TABLE appraisal_cycle ALTER COLUMN status SET DEFAULT 'OPEN';

-- 2 and 3. The employee's own rating, and the reason for overriding evidence.
ALTER TABLE appraisal ADD COLUMN IF NOT EXISTS self_rating numeric(5,2);
ALTER TABLE appraisal ADD COLUMN IF NOT EXISTS self_note text;
ALTER TABLE appraisal ADD COLUMN IF NOT EXISTS self_rated_at timestamptz;
ALTER TABLE appraisal ADD COLUMN IF NOT EXISTS override_note text;

COMMENT ON COLUMN appraisal.self_rating IS
  'The employee''s own rating of this line, on the same scale as `rating`. Written only while the cycle is OPEN. Never part of the overall score.';
COMMENT ON COLUMN appraisal.override_note IS
  'Why the manager''s rating differs from the evidence suggestion. Required when it does; kept for HR, not shown to the employee.';

-- 4. Templates.
CREATE TABLE IF NOT EXISTS kpi_template (
  kpi_template_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL,
  -- NULL on the default template, which covers anyone no other template names.
  job_title   citext,
  is_default  boolean NOT NULL DEFAULT false,
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
-- One live template per job title, and at most one default.
CREATE UNIQUE INDEX IF NOT EXISTS ux_kpi_template_title
  ON kpi_template (job_title) WHERE is_active AND job_title IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_kpi_template_default
  ON kpi_template (is_default) WHERE is_default AND is_active;

CREATE TABLE IF NOT EXISTS kpi_template_line (
  kpi_template_line_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kpi_template_id uuid NOT NULL REFERENCES kpi_template(kpi_template_id) ON DELETE CASCADE,
  metric       text NOT NULL,
  target_value numeric(18,4),
  weight       numeric(5,2),
  auto_source  text,
  scale_max    numeric(5,2) NOT NULL DEFAULT 5,
  sort_order   integer NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ix_kpi_template_line_template ON kpi_template_line(kpi_template_id, sort_order);

COMMENT ON TABLE kpi_template IS
  'A named set of KPI lines for one job title (or the default). Starting an appraisal round copies the matching template onto each person as kpi_target rows; editing a template afterwards never changes a round already started.';

-- DOWN
-- DROP TABLE IF EXISTS kpi_template_line;
-- DROP TABLE IF EXISTS kpi_template;
-- ALTER TABLE appraisal
--   DROP COLUMN IF EXISTS override_note, DROP COLUMN IF EXISTS self_rated_at,
--   DROP COLUMN IF EXISTS self_note, DROP COLUMN IF EXISTS self_rating;
-- ALTER TABLE appraisal_cycle ALTER COLUMN status SET DEFAULT 'DRAFT';
--
-- Dropping the appraisal columns discards every employee's self-assessment and
-- every manager's override reason. The status UPDATEs above are not reversed:
-- a round that was in Calibration is simply in Scoring, which is a state the
-- 0701 constraint already accepts.
