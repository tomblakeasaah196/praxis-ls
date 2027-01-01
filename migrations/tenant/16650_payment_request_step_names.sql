-- ============================================================================
-- TENANT DB 16650: the two approvals of a payment request say which step each
-- one is (CST-23, decision D4 of 31/12/2026).
--
-- "Cash request" and "Cash request, second approval" (15130) did not say who
-- does what. They are now "Payment request, step 1: check" and "Payment
-- request, step 2: approval"; the optional one after them keeps its place,
-- "Payment request, before payment". The events they hang on are named alike,
-- and those of one kind of request say the kind: "(payroll)".
--
-- Only a name Praxis gave is changed: one a company typed is its own.
-- History keeps the name each version had.
--
-- A function, because a new company gets its chains and events from the seeds,
-- which run after the migrations: seed 909999998 calls it again there.
-- Rerunnable: each statement looks for the old name.
-- ============================================================================

CREATE OR REPLACE FUNCTION name_payment_request_steps() RETURNS void
LANGUAGE plpgsql AS $fn$
BEGIN
  UPDATE workflow SET name = CASE name
           WHEN 'Cash request'                  THEN 'Payment request, step 1: check'
           WHEN 'Cash request, second approval' THEN 'Payment request, step 2: approval'
           ELSE 'Payment request, before payment' END
   WHERE name IN ('Cash request', 'Cash request, second approval', 'Cash request, before payment')
     AND event_type_id IN (SELECT event_type_id FROM event_type WHERE key LIKE 'disbursal.%');

  UPDATE event_type SET name = CASE key
           WHEN 'disbursal.requested' THEN 'Payment request, step 1: check'
           WHEN 'disbursal.validated' THEN 'Payment request, step 2: approval'
           ELSE 'Payment request, before payment' END
   WHERE (key, name) IN (
     ('disbursal.requested', 'Disbursal / cash request'),
     ('disbursal.validated', 'Cash request validated'),
     ('disbursal.approved', 'Cash request approved for disbursement'));

  UPDATE event_type SET name = regexp_replace(name, '^Payment request validation: (.*)$', 'Payment request, step 1: check (\1)')
   WHERE key LIKE 'disbursal.requested.%' AND name LIKE 'Payment request validation: %';
  UPDATE event_type SET name = regexp_replace(name, '^Payment request approval: (.*)$', 'Payment request, step 2: approval (\1)')
   WHERE key LIKE 'disbursal.validated.%' AND name LIKE 'Payment request approval: %';
END
$fn$;

SELECT name_payment_request_steps();

-- DOWN
-- DROP FUNCTION IF EXISTS name_payment_request_steps();
-- UPDATE workflow SET name = 'Cash request' WHERE name = 'Payment request, step 1: check';
-- UPDATE workflow SET name = 'Cash request, second approval' WHERE name = 'Payment request, step 2: approval';
-- UPDATE workflow SET name = 'Cash request, before payment' WHERE name = 'Payment request, before payment';
-- UPDATE event_type SET name = 'Disbursal / cash request' WHERE key = 'disbursal.requested';
-- UPDATE event_type SET name = 'Cash request validated' WHERE key = 'disbursal.validated';
-- UPDATE event_type SET name = 'Cash request approved for disbursement' WHERE key = 'disbursal.approved';
-- UPDATE event_type SET name = regexp_replace(name, '^Payment request, step 1: check \((.*)\)$', 'Payment request validation: \1') WHERE key LIKE 'disbursal.requested.%';
-- UPDATE event_type SET name = regexp_replace(name, '^Payment request, step 2: approval \((.*)\)$', 'Payment request approval: \1') WHERE key LIKE 'disbursal.validated.%';
--
-- VERIFY: no row.
-- SELECT name FROM event_type WHERE key LIKE 'disbursal.%' AND name ILIKE '%cash request%';
