-- ============================================================================
-- TENANT DB: 15290 who may change the public website (MOD-80 Website).
-- Owner decision D1, Settings & Admin audit 15/12/2026, WS-01 and WS-02.
--
-- The catalogue half is platform seed 9200. Until today every website route
-- answered MOD-29 "Operations: Files", so the grant followed the files:
-- Operations could create, publish and delete public pages, the theme, the
-- wording and the trust documents, Finance, Warehouse and Fleet could read
-- them, and the Super Admin (view only on MOD-29) could not edit the company's
-- own website. The owner's rule:
--
--   SUPER_ADMIN    create, read, edit, delete
--   MANAGEMENT     read
--   CEO            no row: the CEO bypasses RBAC and holds everything
--   every other    nothing (Operations, Finance, Warehouse and Fleet lose it)
--
-- A DELIBERATE CHANGE ON EXISTING COMPANIES. This is not a copy of yesterday's
-- MOD-29 grants (that would hand the website back to Operations, the finding
-- itself). Existing companies are re-keyed to the same split as a new one, by
-- the owner's choice. A company that wants Operations to keep editing its site
-- grants MOD-80 to that role from the permission matrix.
--
-- ON CONFLICT DO NOTHING: MOD-80 is new, so no row exists on the first run, and
-- a row that exists later is the company's own choice. A FRESH tenant has no
-- roles yet when tenant migrations run (roles are seeded in 9020), so seed
-- 909995 makes the same grant there.
-- ============================================================================

INSERT INTO permission (role_id, module_key, can_create, can_read, can_update, can_delete, can_approve)
SELECT r.role_id, 'MOD-80',
       r.code = 'SUPER_ADMIN', true, r.code = 'SUPER_ADMIN', r.code = 'SUPER_ADMIN', false
  FROM role r
 WHERE r.code IN ('SUPER_ADMIN', 'MANAGEMENT')
ON CONFLICT (role_id, module_key) DO NOTHING;

-- ============================================================================
-- VERIFY
--   SELECT r.code, p.can_create, p.can_read, p.can_update, p.can_delete
--     FROM permission p JOIN role r USING (role_id)
--    WHERE p.module_key = 'MOD-80' ORDER BY r.code;   -- MANAGEMENT, SUPER_ADMIN
--
-- DOWN
--   DELETE FROM permission WHERE module_key = 'MOD-80';
--   -- Without the rows only the CEO can open the website screens; restore the
--   -- API build from before this change at the same time.
-- ============================================================================
