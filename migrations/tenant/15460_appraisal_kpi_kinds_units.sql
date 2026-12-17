-- ============================================================================
-- TENANT: 15460 appraisals: KPIs in words, targets with a unit, and a company
-- default template (MOD-13).
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 0360   kpi_target
-- 15000  kpi_template, kpi_template_line
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- Owner decisions, 16 and 17 Dec 2026 (Empower > Appraisals review):
--
--   1. A KPI is a NUMBER or WORDS, each with a weight. "Keeps clients informed
--      of every delay" has no figure: it is scored by hand by the reviewer, on
--      the same scale as every other line, so the weights still add up.
--      `kind` says which; `target_text` is what good looks like for a KPI in
--      words.
--   2. A numeric target carries a UNIT, so it reads "1 hour" or "80 %" rather
--      than a bare 1 or 80. The values the application writes are percent,
--      minutes, hours, days, count, XAF and EUR (appraisal.kpi.js), checked
--      there rather than here: a CHECK added to a table that already holds
--      data is the hazard tests/unit/migration-constraint-ordering.test.js
--      exists to stop.
--   3. A COMPANY DEFAULT template, seeded, editable, so a person whose job
--      title has no template is never skipped by a round. A round fills any
--      missing ROLE from the shared role library first (platform migration
--      0146); the default is for whoever has no job title at all.
--   4. `origin` on a template says where it came from: typed by HR (manual),
--      seeded here (seed), copied from the role library (library), or drafted
--      by Praxis AI from the job title (ai). The screen shows it, so nobody
--      mistakes a proposal for a decision.
--
-- Nothing is removed or narrowed. Rerunnable: every column is IF NOT EXISTS
-- and the default is inserted only when the company has none.
-- ============================================================================

ALTER TABLE kpi_template_line ADD COLUMN IF NOT EXISTS kind        text NOT NULL DEFAULT 'numeric';
ALTER TABLE kpi_template_line ADD COLUMN IF NOT EXISTS target_unit text;
ALTER TABLE kpi_template_line ADD COLUMN IF NOT EXISTS target_text text;

ALTER TABLE kpi_target ADD COLUMN IF NOT EXISTS kind        text NOT NULL DEFAULT 'numeric';
ALTER TABLE kpi_target ADD COLUMN IF NOT EXISTS target_unit text;
ALTER TABLE kpi_target ADD COLUMN IF NOT EXISTS target_text text;

ALTER TABLE kpi_template ADD COLUMN IF NOT EXISTS origin text NOT NULL DEFAULT 'manual';

COMMENT ON COLUMN kpi_target.kind IS
  'numeric (a figure against target_value in target_unit) or text (what good looks like, in target_text, scored by hand by the reviewer). Both carry a weight (15460).';
COMMENT ON COLUMN kpi_target.target_unit IS
  'The unit of target_value: percent, minutes, hours, days, count, XAF or EUR. Shown as "1 hour" or "80 %" (15460).';
COMMENT ON COLUMN kpi_template.origin IS
  'Where the template came from: manual (HR), seed (15460), library (the shared role library) or ai (drafted by Praxis AI from the job title).';

-- The company default: for anyone with no job title, or a role nothing covers.
DO $$
DECLARE
  t uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM kpi_template WHERE is_default AND is_active) THEN
    INSERT INTO kpi_template (name, job_title, is_default, origin)
    VALUES ('Company Default', NULL, true, 'seed')
    RETURNING kpi_template_id INTO t;

    INSERT INTO kpi_template_line
      (kpi_template_id, metric, kind, target_value, target_unit, target_text, weight, auto_source, scale_max, sort_order)
    VALUES
      (t, 'Punctuality',                'numeric', 95,   'percent', NULL, 20, 'attendance_punctuality', 5, 0),
      (t, 'Attendance',                 'numeric', 98,   'percent', NULL, 20, 'attendance_absence',     5, 1),
      (t, 'Conduct',                    'numeric', 0,    'count',   NULL, 10, 'rule_breaches',          5, 2),
      (t, 'Quality of Work',            'text',    NULL, NULL, 'Work is accurate, complete and on time.',                     30, NULL, 5, 3),
      (t, 'Teamwork and Communication', 'text',    NULL, NULL, 'Keeps colleagues and clients informed, and helps the team.', 20, NULL, 5, 4);
  END IF;
END $$;

-- DOWN
-- DELETE FROM kpi_template WHERE origin = 'seed' AND is_default;
-- ALTER TABLE kpi_template DROP COLUMN IF EXISTS origin;
-- ALTER TABLE kpi_target DROP COLUMN IF EXISTS target_text, DROP COLUMN IF EXISTS target_unit, DROP COLUMN IF EXISTS kind;
-- ALTER TABLE kpi_template_line DROP COLUMN IF EXISTS target_text, DROP COLUMN IF EXISTS target_unit, DROP COLUMN IF EXISTS kind;
--
-- Dropping the columns discards every unit and every KPI written in words:
-- a text KPI would read as a numeric one with no target.
