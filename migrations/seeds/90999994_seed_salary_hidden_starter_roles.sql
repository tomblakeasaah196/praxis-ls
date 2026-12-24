-- ============================================================================
-- SEED (per tenant schema): 90999994 the starter roles do not see salaries
-- (PEO-59; owner decision, 24/12/2026).
--
-- A field with no rule is shown. Finance and Management were given the rule by
-- 9020; the other starter roles were not, so the day an administrator gave one
-- of them Staff, it read every salary. A role made in Praxis now starts with
-- the salary hidden (iam_role.service.js), and the starter roles start the same.
--
-- Left alone: CEO, which no rule applies to; HR and SUPER_ADMIN, which work on
-- pay; and every role an organisation made itself, because it may already pay
-- people with it.
--
-- An organisation that has already set the salary on one of these roles keeps
-- its own choice (ON CONFLICT DO NOTHING). Safe to run again.
-- ============================================================================

INSERT INTO field_visibility (role_id, field_key, visibility)
SELECT r.role_id, 'employee.salary', 'masked'
  FROM role r
 WHERE r.code IN ('ACCOUNTANT', 'FLEET', 'OPERATIONS', 'PROCUREMENT', 'SALES', 'WAREHOUSE')
   AND r.is_system
ON CONFLICT (role_id, field_key) DO NOTHING;

-- DOWN
--   DELETE FROM field_visibility v USING role r
--    WHERE r.role_id = v.role_id AND r.is_system AND v.field_key = 'employee.salary'
--      AND r.code IN ('ACCOUNTANT', 'FLEET', 'OPERATIONS', 'PROCUREMENT', 'SALES', 'WAREHOUSE');
