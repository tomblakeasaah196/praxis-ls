-- ============================================================================
-- SEED (PLATFORM DB): 9197 the public website gets a permission of its own
-- (MOD-80 Website). Owner decision D1, Settings & Admin audit 15/12/2026,
-- findings WS-01 and WS-02.
--
-- The website rode MOD-29 "Operations: Files". Operations held full rights on
-- that key for its files, so every Operations user could publish and delete
-- public pages, the theme, the wording, the trust documents and the AI profile,
-- while the Super Admin, who holds view only on MOD-29, could not edit the
-- company's own website.
--
-- CATALOGUE FIRST, THEN GATE. A key absent from platform.module_catalogue has
-- grants for nobody and never appears in the permission matrix. The tenant
-- half (Super Admin in full, Management reads, the CEO bypasses RBAC) is
-- tenant migration 15290 plus seed 909995 for organisations created after it.
--
-- A seed rather than a platform migration for the same reason as 9170: the
-- `website` feature row it re-files is written by seed 9116.
--
-- The `name` written here is only the fallback: the permissions list reads
-- packages/shared/data/modules.js (catalogue.repo.js `named`).
--
-- Idempotent: safe to re-run.
-- ============================================================================

INSERT INTO platform.module_catalogue (module_key, group_key, name, description, sort_order, is_core) VALUES
 ('MOD-80', 'configure', 'Website',
  'The public website: its pages, articles, theme, wording, documents and AI profile.',
  124, false)
ON CONFLICT (module_key) DO UPDATE
  SET group_key   = EXCLUDED.group_key,
      name        = EXCLUDED.name,
      description = EXCLUDED.description;

-- The website package follows the permission it switches on, so the console
-- files it there.
UPDATE platform.feature_catalogue SET module_key = 'MOD-80' WHERE feature_key = 'website';

-- ============================================================================
-- VERIFY
--   SELECT module_key, group_key, name FROM platform.module_catalogue WHERE module_key = 'MOD-80';
--   SELECT feature_key, module_key FROM platform.feature_catalogue WHERE feature_key = 'website';
--
-- DOWN
-- Revoke the tenant rows first (tenant 15290 DOWN), then:
--   UPDATE platform.feature_catalogue SET module_key = 'MOD-29' WHERE feature_key = 'website';
--   DELETE FROM platform.module_catalogue WHERE module_key = 'MOD-80';
-- ============================================================================
