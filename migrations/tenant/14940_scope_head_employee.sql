-- ============================================================================
-- TENANT — 14940 A department's head: scope.head_employee_id
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 0110   scope
-- 0490   departments are scopes (employee.scope_id)
-- 0493   employee.reports_to
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- The owner's decision of 4 Dec 2026: Security › Scopes becomes Organisation, a
-- tab of People & HR, drawn as a chart of every employee in HR records. A box on
-- that chart is a department (a scope, since 0490), and the first thing anybody
-- asks of a department box is who runs it. Nothing recorded that: `user_scope`
-- lists app users placed in a scope, which is a different question (a head may
-- have no login at all) and has no notion of one person leading the others.
--
-- ── NO FOREIGN KEY, ON PURPOSE ──────────────────────────────────────────────
-- Same reason as 0489 and 0490, in the other direction. `scope` is identity data
-- pinned to the LIVE schema, so every department row lives in `live.scope`,
-- whichever environment the reader has selected. `employee` is business data in
-- the env-selected schema, so in TEST the head somebody picks is a sandbox
-- employee whose id does not exist in `live.employee`. A declared
-- `REFERENCES employee` would resolve inside the scope row's own schema and
-- refuse that pick with a bare 23503. The reference is checked in code instead
-- (scope.service.setHead reads the employee on the env-selected connection), and
-- the chart resolves it against the employees it is drawing: a head who is not
-- among them (deleted, or picked in the other environment) reads as no head,
-- never as a stranger's name.
--
-- No default and no CHECK: a migration above 13791 may not constrain a table it
-- did not create, and NULL (no head recorded) is the true state of every
-- existing department.
-- ============================================================================

ALTER TABLE scope
  ADD COLUMN IF NOT EXISTS head_employee_id uuid;

COMMENT ON COLUMN scope.head_employee_id IS
  'The employee who heads this department or branch. No FK on purpose: scope is identity data in the live schema, employee is env-selected business data (see 0490). Checked in scope.service.setHead. 14940.';

-- ============================================================================
-- VERIFY
--   SELECT column_name, data_type FROM information_schema.columns
--    WHERE table_name = 'scope' AND column_name = 'head_employee_id';
--     -- expect one row, uuid
--
-- DOWN
--   -- Forgets every department head. Nothing else reads the column, and the
--   -- chart draws a department with no head as "No Head" rather than failing.
--   ALTER TABLE scope DROP COLUMN IF EXISTS head_employee_id;
-- ============================================================================
