-- ============================================================================
-- SEED (per tenant schema) — 90993 My Workspace's write grants, on a tenant
-- that was created after 13820.
--
-- WHAT WAS WRONG
--
-- 13820 gives every role MOD-00A create and update (SUPER_ADMIN and CEO also
-- delete), so people can write their own tasks and calendar events. It does
-- that with `INSERT ... SELECT FROM role`. But a NEW tenant runs every tenant
-- migration first and its seeds after (provisioning.service.js
-- migrateTenantDb), and its roles are created by a seed (9020). So on a tenant
-- provisioned after 13820 that INSERT found no role and granted nothing; then
-- 9022 seeded MOD-00A read-only for every role. On such a tenant nobody but the
-- CEO bypass could create a task or book an event: New Task, New Event and the
-- task Move menu were simply missing. Found writing the My Workspace Help
-- Center chapter (08/12/2026), on a freshly provisioned filming copy.
--
-- WHAT THIS DOES
--
-- Brings a MOD-00A row that is still EXACTLY 9022's read-only default up to
-- 13820's grants. A row anyone has changed is left alone: a tenant that tuned
-- My Workspace from the permission screen keeps its own choice. A tenant that
-- 13820 reached (its roles already existed) has rows that are no longer the
-- default, so this changes nothing there.
--
-- Numbered 90993 so it sorts after 9020 (roles) and 9022 (the read-only
-- default): `migrator.files.tenantSeeds` runs /^90/ in plain string order.
-- ============================================================================

UPDATE permission p
   SET can_create = true,
       can_update = true,
       can_delete = (r.code IN ('SUPER_ADMIN', 'CEO'))
  FROM role r
 WHERE r.role_id = p.role_id
   AND p.module_key = 'MOD-00A'
   AND p.can_read
   AND NOT p.can_create
   AND NOT p.can_update
   AND NOT p.can_delete
   AND NOT p.can_approve;

-- DOWN
-- Grants are tenant data once seeded, and a tenant may have tuned them since;
-- putting them back to read-only would take away what people use every day.
-- Left in place. To return a role to read-only, use the permission screen, or:
--
--   UPDATE permission SET can_create = false, can_update = false, can_delete = false
--    WHERE module_key = 'MOD-00A';
