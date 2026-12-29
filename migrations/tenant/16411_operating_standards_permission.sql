-- ============================================================================
-- TENANT DB: 16411 Operating Standards (MOD-84): who reads the lists every form
-- picks from, and who changes them. Owner's decision, 29/12/2026.
--
-- The customs regimes, container types, document types, units and the rest were
-- changed by whoever could change the Financial Dictionary (MOD-05), and the
-- carriers and authorities by whoever could change Expense Rates (MOD-10). They
-- have a page and a right of their own now, and it starts narrow:
--
--   every role     can_read
--   FINANCE, CEO   everything the page offers
--
-- Nobody else, on purpose: an Accountant or a Super Admin who could change these
-- lists through MOD-05 or MOD-10 reads them until the company grants it on Roles.
-- Every form still offers its lists to everyone (middleware/pick-list.js), and
-- whoever opens files still adds a haulier from the file.
--
-- CATALOGUE FIRST, THEN GATE: platform 0155 names the right.
--
-- Rerunnable: ON CONFLICT DO NOTHING never widens a row a company has set. On a
-- FRESH tenant no role exists when this runs; seed 909999997 gives the same
-- grants once the roles are there.
-- ============================================================================

INSERT INTO permission (role_id, module_key, can_create, can_read, can_update, can_delete, can_approve)
SELECT r.role_id, 'MOD-84',
       r.code IN ('FINANCE', 'CEO'), true, r.code IN ('FINANCE', 'CEO'), r.code IN ('FINANCE', 'CEO'), false
  FROM role r
ON CONFLICT (role_id, module_key) DO NOTHING;

-- VERIFY
--   SELECT r.code, p.can_create, p.can_read, p.can_update FROM permission p
--     JOIN role r USING (role_id) WHERE p.module_key = 'MOD-84' ORDER BY 1;
--
-- DOWN
--   Shared with seed 909999997; undo both together, then platform 0155 DOWN:
--   DELETE FROM permission WHERE module_key = 'MOD-84';
