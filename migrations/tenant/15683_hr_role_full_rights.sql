-- ============================================================================
-- TENANT: 15683 the HR role can finish its own work (HIR-09).
--
-- Owner decision, 22 Dec 2026: HR has full rights in People and HR, House Rules
-- included. The seeded HR role could create, change and delete there and approve
-- nothing, so on a new company only the CEO could publish a vacancy, end a
-- training session, turn on a house rule or decide a suspension, and nothing on
-- the screen said why the button was missing.
--
--   HR   can_approve = true on Employees (MOD-02), the HR modules (MOD-11 to
--        MOD-19) and Discipline (MOD-71)
--
-- What this means for Discipline: a Suspension or Dismissal waits for the CEO
-- "unless the person issuing it may approve it" (4 Dec 2026). HR now may.
--
-- ── A RIGHT THE COMPANY SET ITSELF IS LEFT ALONE ───────────────────────────
-- A row is changed only while it still reads exactly as it was shipped, and
-- only if nobody has ever changed it: every change made on the Roles screen is
-- in the ledger, on the row (`permission:<id>`) or on the role with the modules
-- it touched (`role:<id>`). A module the company took away from HR has no row,
-- and gets none.
--
-- On a FRESH tenant the roles are seeded after this runs (9020, 9021, 9022), so
-- seed 9099998 makes the same change there. Idempotent: a second run finds
-- nothing.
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

-- ============================================================================
-- VERIFY
--   SELECT p.module_key, p.can_approve FROM permission p JOIN role r USING (role_id)
--    WHERE r.code = 'HR' AND p.module_key LIKE 'MOD-1%' ORDER BY 1;
--
-- DOWN
--   UPDATE permission p SET can_approve = false FROM role r
--    WHERE r.role_id = p.role_id AND r.code = 'HR'
--      AND p.module_key IN ('MOD-02','MOD-11','MOD-12','MOD-13','MOD-14','MOD-15','MOD-16','MOD-17','MOD-18','MOD-19','MOD-71');
-- ============================================================================
