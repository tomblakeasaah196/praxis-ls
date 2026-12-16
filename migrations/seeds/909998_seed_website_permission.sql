-- ============================================================================
-- SEED (per tenant schema): 909998 Website (MOD-80) for organisations created
-- after tenant migration 15290. Owner decision D1, WS-01 and WS-02.
--
-- The same grant as 15290, for the organisations that migration cannot reach:
-- on a FRESH tenant every tenant migration runs before the seeds, so 15290's
-- `SELECT FROM role` finds no roles and grants nothing. This runs after 9020
-- has created them.
--
--   SUPER_ADMIN    create, read, edit, delete
--   MANAGEMENT     read
--   CEO            no row: the CEO bypasses RBAC
--   every other    nothing
--
-- On an existing tenant it runs once, after 15290, and changes nothing:
-- ON CONFLICT DO NOTHING never widens a row the tenant has already narrowed.
-- ============================================================================

INSERT INTO permission (role_id, module_key, can_create, can_read, can_update, can_delete, can_approve)
SELECT r.role_id, 'MOD-80',
       r.code = 'SUPER_ADMIN', true, r.code = 'SUPER_ADMIN', r.code = 'SUPER_ADMIN', false
  FROM role r
 WHERE r.code IN ('SUPER_ADMIN', 'MANAGEMENT')
ON CONFLICT (role_id, module_key) DO NOTHING;

-- DOWN
--   Shared with 15290; undo both together:
--   DELETE FROM permission WHERE module_key = 'MOD-80';
