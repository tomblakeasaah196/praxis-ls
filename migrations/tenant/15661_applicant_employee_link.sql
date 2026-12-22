-- ============================================================================
-- TENANT: 15661 A hired candidate points at the employee record made for them.
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 0360   job_applicant, employee
-- 0703   onboarding_checklist.applicant_id
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- Every move into Hired inserted an employee and kept no link to it. Somebody
-- rejected by mistake, reopened and hired again became two active employees
-- with two onboarding checklists, and leaving Hired could not say that an
-- employee record exists. The link is what the second hire looks up.
--
-- The backfill reads the two places that did record the pair: the checklist the
-- hire raised, and the event the hire wrote. Where one candidate already became
-- several employees, the link takes a record that is still in service, oldest
-- first. It removes no employee: which of two records is the right one is for a
-- person to decide.
--
-- A plain column, with no foreign key: no constraint may be added to an existing
-- table above 13791 (tests/unit/migration-constraint-ordering.test.js). The
-- readers look the employee up, so a record deleted since reads as no record.
--
-- ── VERIFY ──────────────────────────────────────────────────────────────────
-- SELECT count(*) FROM job_applicant WHERE status = 'HIRED' AND employee_id IS NULL;
-- ============================================================================

ALTER TABLE job_applicant
  ADD COLUMN IF NOT EXISTS employee_id uuid;

CREATE INDEX IF NOT EXISTS ix_job_applicant_employee
  ON job_applicant (employee_id) WHERE employee_id IS NOT NULL;

COMMENT ON COLUMN job_applicant.employee_id IS
  'The employee record this candidate became when hired (15661). A second hire reuses it.';

UPDATE job_applicant a
   SET employee_id = pick.employee_id
  FROM (SELECT DISTINCT ON (link.applicant_id) link.applicant_id, e.employee_id
          FROM (SELECT c.applicant_id::text AS applicant_id, c.employee_id::text AS employee_id
                  FROM onboarding_checklist c
                 WHERE c.applicant_id IS NOT NULL AND c.employee_id IS NOT NULL
                UNION
                SELECT l.payload->>'provisioned_from_applicant', replace(l.entity_ref, 'employee:', '')
                  FROM event_log l
                 WHERE l.entity_ref LIKE 'employee:%'
                   AND l.payload ? 'provisioned_from_applicant') link
          JOIN employee e ON e.employee_id::text = link.employee_id
         ORDER BY link.applicant_id, (e.status = 'TERMINATED'), e.is_active DESC, e.created_at) pick
 WHERE a.applicant_id::text = pick.applicant_id
   AND a.employee_id IS NULL;

-- DOWN:
-- DROP INDEX IF EXISTS ix_job_applicant_employee;
-- ALTER TABLE job_applicant DROP COLUMN IF EXISTS employee_id;
