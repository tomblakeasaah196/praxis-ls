-- ============================================================================
-- SEED (per tenant schema): 9099998 the HR role's rights in People and HR for
-- organisations created after tenant migration 15683 (HIR-09).
--
-- The same change as 15683, for the organisations that migration cannot reach:
-- on a FRESH tenant every tenant migration runs before the seeds, so 15683
-- finds no roles. This runs after 9021 and 9022 have written HR's rows.
--
-- On an existing tenant it runs once, after 15683, with the same conditions, and
-- changes nothing.
-- ============================================================================

UPDATE permission p
   SET can_approve = true
  FROM role r
 WHERE r.role_id = p.role_id
   AND r.code = 'HR'
   AND p.module_key IN ('MOD-02','MOD-11','MOD-12','MOD-13','MOD-14','MOD-15','MOD-16','MOD-17','MOD-18','MOD-19','MOD-71')
   AND NOT p.can_approve
   AND p.can_create AND p.can_read AND p.can_update AND p.can_delete
   AND NOT EXISTS (
         SELECT 1 FROM immutable_ledger l
          WHERE l.action LIKE 'permission.%'
            AND (l.entity_ref = 'permission:' || p.permission_id::text
                 OR (l.entity_ref = 'role:' || p.role_id::text
                     AND (jsonb_typeof(l.after_json->'modules') IS DISTINCT FROM 'array'
                          OR l.after_json->'modules' ? p.module_key::text))));

-- DOWN
--   Shared with 15683; undo both together:
--   UPDATE permission p SET can_approve = false FROM role r
--    WHERE r.role_id = p.role_id AND r.code = 'HR'
--      AND p.module_key IN ('MOD-02','MOD-11','MOD-12','MOD-13','MOD-14','MOD-15','MOD-16','MOD-17','MOD-18','MOD-19','MOD-71');
