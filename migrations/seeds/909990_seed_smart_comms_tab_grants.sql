-- ============================================================================
-- SEED (per tenant schema): 909990 one permission per Smart Comms tab, granted
-- exactly as before (owner, 08/12/2026). The catalogue half is 9170.
--
-- NOBODY GAINS OR LOSES ANYTHING ON THE DAY. Every route keeps answering the
-- same people it answered yesterday:
--
--   Chat (MOD-64T) and Calls (MOD-64V)
--       Their routes were on MOD-64, so each role gets its MOD-64 row, tick
--       for tick. That includes the Test tick behind test calls.
--
--   Email Setup (MOD-64S)
--       Its own routes (`/smartcomm/config…`, the system email) were on MOD-64,
--       so it is first the MOD-64 row, tick for tick. The page itself was
--       offered to MOD-72 holders too (screen-registry), so a role that reads
--       Mail and had no MOD-64 row gets View: the page still opens for them and
--       they can still look at the system email they could already see there.
--
--   Mail (MOD-72) and Client Inbox (MOD-64C) are untouched.
--
-- Personal extras are a role (14950), so they are copied with everything else.
-- The CEO bypasses RBAC and has no rows to copy. On a fresh tenant this runs
-- after 9021 and 90997, which made the rows it copies from.
-- ============================================================================

INSERT INTO permission (role_id, module_key, can_create, can_read, can_update, can_delete,
                        can_approve, can_export, can_validate, can_disburse, can_test)
SELECT p.role_id, k.module_key, p.can_create, p.can_read, p.can_update, p.can_delete,
       p.can_approve, p.can_export, p.can_validate, p.can_disburse, p.can_test
  FROM permission p
 CROSS JOIN (VALUES ('MOD-64T'), ('MOD-64V'), ('MOD-64S')) AS k(module_key)
 WHERE p.module_key = 'MOD-64'
ON CONFLICT (role_id, module_key) DO NOTHING;

INSERT INTO permission (role_id, module_key, can_read)
SELECT p.role_id, 'MOD-64S', true
  FROM permission p
 WHERE p.module_key = 'MOD-72' AND p.can_read = true
ON CONFLICT (role_id, module_key) DO NOTHING;

-- DOWN
-- DELETE FROM permission WHERE module_key IN ('MOD-64T', 'MOD-64V', 'MOD-64S');
