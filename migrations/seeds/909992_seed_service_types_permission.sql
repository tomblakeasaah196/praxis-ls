-- ============================================================================
-- SEED (per tenant schema): 909992 Service Types (MOD-79) for organisations
-- created after tenant migration 15250. Tracker USR-02.
--
-- The same grant as 15250, for the organisations that migration cannot reach:
-- on a FRESH tenant every tenant migration runs before the seeds, so 15250's
-- `SELECT FROM role` finds no roles and grants nothing. This runs after 9020
-- has created them.
--
--   every role     can_read
--   SUPER_ADMIN    create, read, edit, delete
--   CEO            no row: the CEO bypasses RBAC
--
-- On an existing tenant it runs once, after 15250, and changes nothing:
-- ON CONFLICT DO NOTHING never widens a row the tenant has already narrowed.
-- ============================================================================

INSERT INTO permission (role_id, module_key, can_create, can_read, can_update, can_delete, can_approve)
SELECT r.role_id, 'MOD-79',
       r.code = 'SUPER_ADMIN', true, r.code = 'SUPER_ADMIN', r.code = 'SUPER_ADMIN', false
  FROM role r
ON CONFLICT (role_id, module_key) DO NOTHING;

-- DOWN
--   Shared with 15250; undo both together:
--   DELETE FROM permission WHERE module_key = 'MOD-79';
