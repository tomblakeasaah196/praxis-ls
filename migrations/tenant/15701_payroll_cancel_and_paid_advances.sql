-- ============================================================================
-- TENANT: 15701 A payroll that can be cancelled and run again, and deductions
--               that know whether the money was handed over.
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 0330   payroll_run, payroll_run_item
-- 0698   salary_advance, salary_advance_repayment
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- 1. `payroll_run.cancelled_*`. A validated payroll could not be corrected: no
--    reopen, no reverse, one run per company and month. Until the money goes
--    out an approver now cancels it with a reversing entry and runs it again
--    (owner, 22/12/2026). The run page says who did it, when and why.
--
-- 2. `salary_advance.paid_outside`. An advance could be taken back from pay
--    though nobody had paid it out. Recovery now waits for the payment, and one
--    handed over before payment requests existed is marked as already paid.
--    Anything payroll has already recovered from was plainly paid out, so those
--    rows are marked here and carry on as before.
--
-- 3. `salary_advance.cancel_reason`. A deduction recorded by mistake can be
--    cancelled, and the reason stays on it.
--
-- 4. One payslip per person and run. Two people pressing Recompute together
--    could put everybody on the run twice. The compute now locks the run; the
--    index is what makes it impossible. A tenant that already holds a double
--    keeps its rows and is told: recomputing the run clears them.
-- ============================================================================

ALTER TABLE payroll_run ADD COLUMN IF NOT EXISTS cancelled_at  timestamptz;
ALTER TABLE payroll_run ADD COLUMN IF NOT EXISTS cancelled_by  uuid;
ALTER TABLE payroll_run ADD COLUMN IF NOT EXISTS cancel_reason text;

ALTER TABLE salary_advance ADD COLUMN IF NOT EXISTS paid_outside    boolean NOT NULL DEFAULT false;
ALTER TABLE salary_advance ADD COLUMN IF NOT EXISTS paid_outside_on date;
ALTER TABLE salary_advance ADD COLUMN IF NOT EXISTS cancel_reason   text;

COMMENT ON COLUMN salary_advance.paid_outside IS
  'The money was handed over without a payment request (before they existed, or outside Praxis). Payroll recovers an advance only once it is paid: by a request, or by this.';

UPDATE salary_advance a
   SET paid_outside = true
 WHERE NOT a.paid_outside
   AND EXISTS (SELECT 1 FROM salary_advance_repayment r
                WHERE r.salary_advance_id = a.salary_advance_id AND r.status = 'APPLIED')
   AND NOT EXISTS (SELECT 1 FROM cash_request c
                    WHERE c.source_kind = 'SALARY_ADVANCE' AND c.source_id = a.salary_advance_id
                      AND c.status <> 'REJECTED');

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM payroll_run_item GROUP BY payroll_run_id, employee_id HAVING count(*) > 1) THEN
    RAISE NOTICE '15701: a payroll run holds two payslips for one person; recompute it, then create ux_payroll_run_item_person';
  ELSE
    CREATE UNIQUE INDEX IF NOT EXISTS ux_payroll_run_item_person ON payroll_run_item (payroll_run_id, employee_id);
  END IF;
END $$;

-- DOWN
-- DROP INDEX IF EXISTS ux_payroll_run_item_person;
-- ALTER TABLE salary_advance
--   DROP COLUMN IF EXISTS cancel_reason,
--   DROP COLUMN IF EXISTS paid_outside_on,
--   DROP COLUMN IF EXISTS paid_outside;
-- ALTER TABLE payroll_run
--   DROP COLUMN IF EXISTS cancel_reason,
--   DROP COLUMN IF EXISTS cancelled_by,
--   DROP COLUMN IF EXISTS cancelled_at;
