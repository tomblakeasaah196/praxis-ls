-- ============================================================================
-- SEED (per tenant schema): 9099996 Treasury: Transfers (MOD-82), the makers,
-- for organisations created after tenant migration 15550
-- (doc/TRANSACT_RESTRUCTURE_ENGINEERING_GUIDE.md §7.2).
--
-- The same grant as 15550, for the organisations that migration cannot reach:
-- on a FRESH tenant every tenant migration runs before the seeds, so 15550
-- finds no permission rows. This runs after 9021 (the default MOD-09 rows)
-- and 9099993 (MOD-82 read and approve for the checkers).
--
--   MOD-82   create, read, update, disburse, for roles with MOD-09 edit
--
-- On an existing tenant it runs once, after 15550, and changes nothing:
-- ON CONFLICT DO NOTHING never widens a row the tenant has already set.
-- ============================================================================

INSERT INTO permission (role_id, module_key, can_create, can_read, can_update, can_delete, can_approve, can_disburse)
SELECT p.role_id, 'MOD-82', true, true, true, false, false, true
  FROM permission p
 WHERE p.module_key = 'MOD-09'
   AND p.can_update
ON CONFLICT (role_id, module_key) DO NOTHING;

-- DOWN
--   Shared with 15550; undo both together:
--   DELETE FROM permission WHERE module_key = 'MOD-82' AND NOT can_approve;
