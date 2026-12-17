-- ============================================================================
-- TENANT: 15520 Treasury: Transfers (MOD-82) and Treasury: Reconciliation
-- (MOD-83) grants, for the Finance split (platform 0148,
-- doc/TRANSACT_RESTRUCTURE_ENGINEERING_GUIDE.md §3.2).
--
-- Reconciliation and cash counts sit under MOD-09 (Treasury Accounts) today
-- and move to Treasury › Reconciliation under their own key. Every MOD-09 row
-- is copied to MOD-83 with the same flags, so nobody who reconciles today
-- loses it when the screen moves.
--
-- Transfers is new money movement, so it starts narrow: the roles that may
-- approve payment requests (MOD-49 can_approve) get read and approve, and no
-- one else. A company widens it on the Roles screen.
--
--   MOD-83   a copy of each role's MOD-09 row
--   MOD-82   read + approve, for roles with MOD-49 approve
--   CEO      no row needed: the CEO bypasses RBAC
--
-- Rerunnable: ON CONFLICT DO NOTHING never widens a row a tenant has already
-- set. On a FRESH tenant no roles exist yet when this runs; seed 9099993 gives
-- the same grants after 9021 has seeded the defaults.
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

-- VERIFY
--   SELECT module_key, count(*) FROM permission
--    WHERE module_key IN ('MOD-09','MOD-82','MOD-83') GROUP BY 1;
--
-- DOWN
--   Shared with seed 9099993; undo both together, then platform 0148 DOWN:
--   DELETE FROM permission WHERE module_key IN ('MOD-82','MOD-83');
