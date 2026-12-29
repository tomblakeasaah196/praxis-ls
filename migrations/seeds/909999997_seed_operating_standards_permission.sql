-- ============================================================================
-- SEED (per tenant schema): 909999997 Operating Standards (MOD-84) for companies
-- created after tenant migration 16411.
--
-- The same grants as 16411, for the companies that migration cannot reach: on a
-- FRESH tenant every tenant migration runs before the seeds, so 16411 finds no
-- roles and grants nothing. This runs after 9020 has created them.
--
--   every role     can_read
--   FINANCE, CEO   everything the page offers
--
-- On an existing tenant it runs once, after 16411, and changes nothing:
-- ON CONFLICT DO NOTHING never widens a row the tenant has already narrowed.
-- ============================================================================

INSERT INTO permission (role_id, module_key, can_create, can_read, can_update, can_delete, can_approve)
SELECT r.role_id, 'MOD-84',
       r.code IN ('FINANCE', 'CEO'), true, r.code IN ('FINANCE', 'CEO'), r.code IN ('FINANCE', 'CEO'), false
  FROM role r
ON CONFLICT (role_id, module_key) DO NOTHING;

-- DOWN
--   Shared with 16411; undo both together:
--   DELETE FROM permission WHERE module_key = 'MOD-84';
