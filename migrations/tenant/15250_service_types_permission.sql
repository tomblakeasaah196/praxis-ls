-- ============================================================================
-- TENANT DB: 15250 who may change Service Types (MOD-79). Tracker USR-02.
--
-- The catalogue half is platform migration 0144. Owner decision, 10/12/2026:
-- at start ONLY the CEO and Super Admin may create, change or archive a
-- service type; every other role may read them.
--
--   every role     can_read                 the service type pickers on files,
--                                            quotes and the dictionary keep
--                                            working, and the screen still opens
--   SUPER_ADMIN    create, read, edit, delete
--   CEO            no row: the CEO bypasses RBAC and holds everything
--
-- Until today these routes answered MOD-29, so READ is granted to every role,
-- not only to the MOD-29 holders: the picker (`GET /service-types`) was open to
-- anyone who picks a service on a quote or a dictionary line, and a role that
-- reads service types today must still read them tomorrow. What changes is
-- only who WRITES: Operations and anyone else with MOD-29 create or edit lose
-- the right to change service types, which is the point.
--
-- The Website tab of a service type (its public page, pillars and quote
-- routing) stays on MOD-29 and is not touched here.
--
-- ON CONFLICT DO NOTHING: MOD-79 is new, so no row exists on the first run, and
-- a row that exists later is the tenant's own choice. A FRESH tenant has no
-- roles yet when tenant migrations run (roles are seeded in 9020), so seed
-- 909992 makes the same grant there.
-- ============================================================================

INSERT INTO permission (role_id, module_key, can_create, can_read, can_update, can_delete, can_approve)
SELECT r.role_id, 'MOD-79',
       r.code = 'SUPER_ADMIN', true, r.code = 'SUPER_ADMIN', r.code = 'SUPER_ADMIN', false
  FROM role r
ON CONFLICT (role_id, module_key) DO NOTHING;

-- ============================================================================
-- VERIFY
--   SELECT r.code, p.can_create, p.can_read, p.can_update, p.can_delete
--     FROM permission p JOIN role r USING (role_id)
--    WHERE p.module_key = 'MOD-79' ORDER BY r.code;   -- one row per role
--
-- DOWN
--   DELETE FROM permission WHERE module_key = 'MOD-79';
--   -- Without the rows only the CEO can open Service Types; restore the API
--   -- build from before this change at the same time.
-- ============================================================================
