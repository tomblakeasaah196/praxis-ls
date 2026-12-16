-- ============================================================================
-- PLATFORM DB: 0145 who watched a training video becomes a permission (MOD-81
-- Help Center: Video Viewers). Owner request, 16 Dec 2026.
--
-- Each training video in the Help Center gets a Viewers button: which people
-- opened it, how many times, how long they actually played it, how far they got,
-- whether they finished it, and who has not opened it yet. That is a report on
-- people, so it is a line of its own in the permission matrix rather than
-- something every reader of Help holds:
--
--   View    see the Viewers button and the list behind it
--
-- CATALOGUE FIRST, THEN GATE. A key absent from platform.module_catalogue has
-- grants for nobody and never appears in the permission matrix. The tenant
-- half (Super Admin reads, the CEO bypasses RBAC) is tenant migration 15400 plus
-- seed 9099991 for organisations created after it.
--
-- group_key `monitor`, beside Support & Feedback and Praxis AI: Help sits under
-- Monitor in the ribbon.
--
-- The `name` written here is only the fallback: the permissions list reads
-- packages/shared/data/modules.js (catalogue.repo.js `named`).
--
-- Idempotent: safe to re-run.
-- ============================================================================

INSERT INTO platform.module_catalogue (module_key, group_key, name, description, sort_order, is_core) VALUES
 ('MOD-81', 'monitor', 'Help Center: Video Viewers',
  'See who opened each training video, how many times, how long they watched it and who has not opened it yet.',
  75, false)
ON CONFLICT (module_key) DO UPDATE
  SET group_key   = EXCLUDED.group_key,
      name        = EXCLUDED.name,
      description = EXCLUDED.description;

-- ============================================================================
-- VERIFY
--   SELECT module_key, group_key, name FROM platform.module_catalogue WHERE module_key = 'MOD-81';
--
-- DOWN
-- Leaving the row is inert; deleting it is not. Tenant permission rows key on
-- the module, so revoke them first (tenant 15400 DOWN), then:
--   DELETE FROM platform.module_catalogue WHERE module_key = 'MOD-81';
-- ============================================================================
