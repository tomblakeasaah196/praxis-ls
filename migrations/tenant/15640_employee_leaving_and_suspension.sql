-- ============================================================================
-- TENANT: 15640 End Employment, and the days somebody was suspended.
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 0300   employee
-- 12763  employee.status, terminated_on, termination_reason
-- 0120   event_log (the backfill reads the day a person was suspended), event_type
-- 0700   hr_contract
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- HR had no way to record that someone left. The only control was Suspend,
-- which carries no date, so payroll dropped the person from the whole month:
-- worked 1 to 12, no payslip. The columns 12763 gave a termination were never
-- reachable, and could not hold a departure still to come.
--
-- employee.termination_note, leaving_close_login, leaving_end_contract,
-- employee.leaving_recorded_at
--   What End Employment was told besides the last day and the reason. A last
--   day in the future leaves the person Active and working; the daily job
--   (employee-lifecycle) finishes the departure the morning after, and these
--   say whether the login and the contract go with them. The job only finishes
--   a departure End Employment recorded (leaving_recorded_at): an old record
--   made Active again could still carry a past terminated_on.
--
-- employee_suspension
--   One row per suspension: the first day off work, and the last one (NULL
--   while it runs). `employee.status` says somebody is suspended NOW; payroll
--   has to know which days of the month they were, or a person suspended on the
--   22nd loses the 21 days they worked. Written by employees.service with every
--   status change.
--
--   Backfilled for whoever is suspended today, from the last time they were
--   deactivated in the event log, else from the record's last change: without
--   it their next payslip would have no first day to count from.
--
-- event_type
--   A first day and a departure had no event of their own: both were written as
--   "reactivated" and "deleted/archived".
--
-- hr_contract.ended_on
--   The day a contract stopped, whatever its agreed `end_on` says. The agreed
--   date is on a signed document and is not rewritten.
--
-- Additive only: nothing is dropped or rewritten here.
-- ============================================================================

ALTER TABLE employee
  ADD COLUMN IF NOT EXISTS termination_note     text,
  ADD COLUMN IF NOT EXISTS leaving_close_login  boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS leaving_end_contract boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS leaving_recorded_at  timestamptz;

COMMENT ON COLUMN employee.terminated_on IS
  'Last working day. With status TERMINATED they have left; with any other status they are leaving on this day and the employee-lifecycle job finishes it.';
COMMENT ON COLUMN employee.termination_reason IS
  'Why they left: a code from @praxis/shared employeeLeaving, or free text on older records.';

CREATE TABLE IF NOT EXISTS employee_suspension (
  employee_suspension_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES employee(employee_id) ON DELETE CASCADE,
  starts_on   date NOT NULL,
  ends_on     date,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ck_employee_suspension_days CHECK (ends_on IS NULL OR ends_on >= starts_on)
);
CREATE INDEX IF NOT EXISTS ix_employee_suspension_employee ON employee_suspension (employee_id, starts_on);
-- One suspension at a time: a second Suspend while one runs changes nothing.
CREATE UNIQUE INDEX IF NOT EXISTS ux_employee_suspension_open ON employee_suspension (employee_id) WHERE ends_on IS NULL;

COMMENT ON TABLE employee_suspension IS
  'The days an employee was suspended: first and last day off work, ends_on NULL while it runs. Payroll pays none of them.';

INSERT INTO employee_suspension (employee_id, starts_on)
SELECT e.employee_id,
       COALESCE(
         (SELECT max(l.created_at)::date FROM event_log l
           WHERE l.entity_ref = 'employee:' || e.employee_id::text AND l.event_type_key = 'employee.deactivated'),
         e.updated_at::date,
         CURRENT_DATE)
  FROM employee e
 WHERE e.status = 'SUSPENDED'
   AND NOT EXISTS (SELECT 1 FROM employee_suspension s WHERE s.employee_id = e.employee_id AND s.ends_on IS NULL)
ON CONFLICT DO NOTHING;

INSERT INTO event_type (key, module_key, name, description, is_security_critical, is_approvable)
VALUES ('employee.started', 'MOD-02', 'Employee started work', 'The start date came, or HR made a pending person active.', false, false),
       ('employee.left', 'MOD-02', 'Employee left', 'End Employment: the last working day has passed.', false, false)
ON CONFLICT (key) DO NOTHING;

ALTER TABLE hr_contract ADD COLUMN IF NOT EXISTS ended_on date;
COMMENT ON COLUMN hr_contract.ended_on IS
  'The day the contract stopped (End Contract, End Employment, or a signed renewal). end_on stays the agreed date on the document.';

-- DOWN
-- ALTER TABLE hr_contract DROP COLUMN IF EXISTS ended_on;
-- DROP TABLE IF EXISTS employee_suspension;
-- (event_type rows stay: event_log rows name them.)
-- ALTER TABLE employee
--   DROP COLUMN IF EXISTS leaving_recorded_at,
--   DROP COLUMN IF EXISTS leaving_end_contract,
--   DROP COLUMN IF EXISTS leaving_close_login,
--   DROP COLUMN IF EXISTS termination_note;
