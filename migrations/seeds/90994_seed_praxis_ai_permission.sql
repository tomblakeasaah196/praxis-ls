-- ============================================================================
-- SEED (per tenant schema): 90994 every role may use Praxis AI (MOD-78).
--
-- The same grant as tenant migration 14840, for the organisations that
-- migration cannot reach: on a FRESH tenant every tenant migration runs before
-- the seeds, so 14840's `SELECT FROM role` finds no roles and grants nothing.
-- This runs after 9020/9021 have created them.
--
-- On an existing tenant it runs once, after 14840, and changes nothing:
-- ON CONFLICT DO NOTHING never widens a row the tenant has already narrowed.
--
-- View = ask and see answers, charts and tables. Create and Edit = the
-- assistant may also prepare changes for the person to confirm.
-- ============================================================================

INSERT INTO permission (role_id, module_key, can_create, can_read, can_update, can_delete, can_approve)
SELECT r.role_id, 'MOD-78', true, true, true, false, false
  FROM role r
ON CONFLICT (role_id, module_key) DO NOTHING;

-- DOWN
--   Shared with 14840; undo both together:
--   DELETE FROM permission WHERE module_key = 'MOD-78';
