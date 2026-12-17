-- ============================================================================
-- SEED (per tenant schema): 9099993 Treasury: Transfers (MOD-82) and Treasury:
-- Reconciliation (MOD-83) for organisations created after tenant migration
-- 15520 (doc/TRANSACT_RESTRUCTURE_ENGINEERING_GUIDE.md §3.2).
--
-- The same grants as 15520, for the organisations that migration cannot
-- reach: on a FRESH tenant every tenant migration runs before the seeds, so
-- 15520 finds no permission rows and grants nothing. This runs after 9021 has
-- seeded the default MOD-09 and MOD-49 rows.
--
--   MOD-83   a copy of each role's MOD-09 row
--   MOD-82   read + approve, for roles with MOD-49 approve
--
-- On an existing tenant it runs once, after 15520, and changes nothing:
-- ON CONFLICT DO NOTHING never widens a row the tenant has already narrowed.
-- ============================================================================

INSERT INTO permission (role_id, module_key, can_create, can_read, can_update, can_delete, can_approve)
SELECT p.role_id, 'MOD-83', p.can_create, p.can_read, p.can_update, p.can_delete, p.can_approve
  FROM permission p
 WHERE p.module_key = 'MOD-09'
ON CONFLICT (role_id, module_key) DO NOTHING;

INSERT INTO permission (role_id, module_key, can_create, can_read, can_update, can_delete, can_approve)
SELECT p.role_id, 'MOD-82', false, true, false, false, true
  FROM permission p
 WHERE p.module_key = 'MOD-49'
   AND p.can_approve
ON CONFLICT (role_id, module_key) DO NOTHING;

-- DOWN
--   Shared with 15520; undo both together:
--   DELETE FROM permission WHERE module_key IN ('MOD-82','MOD-83');
