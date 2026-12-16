-- ============================================================================
-- SEED (per tenant schema): 9099991 Help Center: Video Viewers (MOD-81) for
-- organisations created after tenant migration 15410. Owner request,
-- 16 Dec 2026.
--
-- The same grant as 15410, for the organisations that migration cannot reach:
-- on a FRESH tenant every tenant migration runs before the seeds, so 15410's
-- `SELECT FROM role` finds no roles and grants nothing. This runs after 9020
-- has created them.
--
--   SUPER_ADMIN    read
--   CEO            no row: the CEO bypasses RBAC
--   every other    nothing, until the company grants it
--
-- On an existing tenant it runs once, after 15410, and changes nothing:
-- ON CONFLICT DO NOTHING never widens a row the tenant has already narrowed.
-- ============================================================================

INSERT INTO permission (role_id, module_key, can_create, can_read, can_update, can_delete, can_approve)
SELECT r.role_id, 'MOD-81', false, true, false, false, false
  FROM role r
 WHERE r.code = 'SUPER_ADMIN'
ON CONFLICT (role_id, module_key) DO NOTHING;

-- DOWN
--   Shared with 15410; undo both together:
--   DELETE FROM permission WHERE module_key = 'MOD-81';
