-- ============================================================================
-- SEED (per tenant schema): 909995 the Library's vault administrator for
-- organisations created after tenant migration 15330. Library audit X-02, D1.
--
-- The same change as 15330, for the organisations that migration cannot reach:
-- on a FRESH tenant every tenant migration runs before the seeds, so 15330
-- finds no roles. This runs after 9021 has written Super Admin's MOD-64 row.
--
--   SUPER_ADMIN    MOD-64 can_approve = true
--
-- On an existing tenant it runs once, after 15330, and changes nothing.
-- ============================================================================

UPDATE permission p
   SET can_approve = true
  FROM role r
 WHERE r.role_id = p.role_id
   AND r.code = 'SUPER_ADMIN'
   AND p.module_key = 'MOD-64'
   AND p.can_approve IS DISTINCT FROM true;

-- DOWN
--   Shared with 15330; undo both together:
--   UPDATE permission p SET can_approve = false FROM role r
--    WHERE r.role_id = p.role_id AND r.code = 'SUPER_ADMIN' AND p.module_key = 'MOD-64';
