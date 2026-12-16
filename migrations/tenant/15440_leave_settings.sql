-- ============================================================================
-- TENANT: 15440 leave settings: personal allowances, the law's missing leave
-- types, and use it or lose it (MOD-15).
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 0696   leave_type, leave_ledger, employee.hired_on
-- app_user
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- Owner decisions, 16 Dec 2026 (Empower > Leave review):
--
--   1. A gear in Leave opens Leave Settings: every leave type's company default
--      is editable, and HR may give one person their own allowance of any type,
--      with a reason and a date it counts from. The person's HR record shows it.
--      A date in the past TOPS UP the months already credited since then; a
--      month before it is never touched.
--   2. Praxis adds none of the Labour Code's extra days by itself (seniority,
--      mothers, under 18, art. 90): HR sets them per person, here.
--   3. Annual leave is use it or lose it: unused days lapse on 31 December,
--      first-year days included. The 18-day carry-over the seed put on annual
--      leave was never applied by anything, so this only makes the stored
--      figure say what already happened. HR can raise it in settings.
--   4. Three leave types the Labour Code has and Praxis lacked: the six-week
--      maternity extension for illness (art. 84), unpaid workers' education
--      leave of up to 18 days that still counts as service (art. 91), and paid
--      family-event leave of up to 10 days a year (art. 89(4)), beside
--      Compassionate leave.
--
-- ONE ROW PER PERSON AND TYPE. The current personal allowance; its history is
-- the audit log (leave_override.set / .removed) and the ledger lines it posted.
-- `days` reads in the type's own unit: days a MONTH for a type that accrues
-- monthly (annual), days a YEAR for one granted whole on 1 January (sick).
--
-- The ledger is not changed here. A top-up is an ADJUSTMENT line that carries
-- the month it tops up in `period_month` (manual adjustments never do), so the
-- accrual job can recompute it every night and post only the difference: set
-- an allowance, change it, move its date or remove it, and the months it
-- covers follow. See src/modules/hr/leave_allowance/leave.accrual.js.
--
-- A NEW table, so its constraints are not the 13791 hazard
-- (tests/unit/migration-constraint-ordering.test.js). Nothing is added to an
-- existing table.
-- ============================================================================

CREATE TABLE IF NOT EXISTS leave_entitlement_override (
  override_id     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id     uuid NOT NULL REFERENCES employee(employee_id) ON DELETE CASCADE,
  leave_type_id   uuid NOT NULL REFERENCES leave_type(leave_type_id) ON DELETE CASCADE,
  days            numeric(6,3) NOT NULL CHECK (days >= 0 AND days <= 366),
  effective_from  date NOT NULL,
  reason          text NOT NULL CHECK (length(btrim(reason)) >= 3),
  created_by      uuid REFERENCES app_user(user_id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_by      uuid REFERENCES app_user(user_id),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (employee_id, leave_type_id)
);

CREATE INDEX IF NOT EXISTS idx_leave_override_type
  ON leave_entitlement_override (leave_type_id);

COMMENT ON TABLE leave_entitlement_override IS
  'One person''s own allowance of one leave type, from a date, with the reason (15440). days = per month for a type that accrues monthly, per year for one granted on 1 January. The accrual job tops up the months it covers.';

-- The law's three missing types. Defaults the company edits in Leave Settings.
-- Maternity extension and education leave count calendar and working days as
-- their parents do (maternity runs straight through; education is days off work).
INSERT INTO leave_type (code, name, is_paid, accrual_days_per_month, max_days_per_year,
                        max_carryover_days, requires_document, counts_working_days, is_system)
VALUES
  ('MATERNITY_EXTENSION', 'Maternity extension (illness)', true,  NULL, 42, 0, true,  false, true),
  ('EDUCATION',           'Workers'' education leave',     false, NULL, 18, 0, false, true,  true),
  ('FAMILY_EVENTS',       'Family events leave',           true,  NULL, 10, 0, false, true,  true)
ON CONFLICT (code) DO NOTHING;

-- Use it or lose it. Only the seeded figure moves: a company that already set
-- its own carry-over keeps it.
UPDATE leave_type SET max_carryover_days = 0
 WHERE code = 'ANNUAL' AND max_carryover_days = 18;

-- DOWN
-- UPDATE leave_type SET max_carryover_days = 18 WHERE code = 'ANNUAL' AND max_carryover_days = 0;
-- DELETE FROM leave_ledger WHERE kind = 'ADJUSTMENT' AND period_month IS NOT NULL;
-- DELETE FROM leave_type t WHERE t.code IN ('MATERNITY_EXTENSION','EDUCATION','FAMILY_EVENTS')
--    AND NOT EXISTS (SELECT 1 FROM leave_request r WHERE r.leave_type_id = t.leave_type_id)
--    AND NOT EXISTS (SELECT 1 FROM leave_ledger l WHERE l.leave_type_id = t.leave_type_id);
-- DROP TABLE IF EXISTS leave_entitlement_override;
