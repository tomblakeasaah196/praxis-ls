-- ============================================================================
-- PLATFORM DB: 0144 Service Types get a permission of their own (MOD-79).
-- Tracker USR-02, owner decision 10/12/2026.
--
-- Service types rode MOD-29 "Operations: Files", so a role that could work on
-- an operations file could also create and change the service types every
-- costing, file form and document of that type is built from. On LIVE the
-- Operations role could create them. The owner's rule: not every operations
-- person edits Service Types.
--
-- CATALOGUE FIRST, THEN GATE. A key absent from platform.module_catalogue has
-- grants for nobody and never appears in the permission matrix. The tenant
-- half (everyone reads, Super Admin holds it in full, the CEO bypasses RBAC) is
-- tenant migration 15250 plus seed 909992 for organisations created after it.
--
-- group_key `configure`, beside MOD-01..MOD-10: the screen is in Master Data.
-- The service type's Website tab stays on MOD-29 (the website's permission).
--
-- Idempotent: safe to re-run.
-- ============================================================================

INSERT INTO platform.module_catalogue (module_key, group_key, name, description, sort_order, is_core) VALUES
 ('MOD-79', 'configure', 'Master Data: Service Types',
  'The service types files, costings and quotes are built on, and the form each one asks for.',
  79, false)
ON CONFLICT (module_key) DO UPDATE
  SET group_key   = EXCLUDED.group_key,
      name        = EXCLUDED.name,
      description = EXCLUDED.description;

-- ============================================================================
-- VERIFY
--   SELECT module_key, group_key, name FROM platform.module_catalogue WHERE module_key = 'MOD-79';
--
-- DOWN
-- Leaving the row is inert; deleting it is not. Revoke the tenant rows first
-- (tenant 15250 DOWN), then:
--   DELETE FROM platform.module_catalogue WHERE module_key = 'MOD-79';
-- ============================================================================
