-- ============================================================================
-- PLATFORM DB: 0153 Operating Standards get a permission of their own (MOD-84).
-- Owner's decision, 29/12/2026.
--
-- The lists every form picks from (customs regimes, container types, document
-- types, units, carriers and the rest) were a small window behind the gear of
-- the Financial Dictionary, and behind another on Expense Rates. They are one
-- page of Master Data now, used by operations, sales and the library as much as
-- by finance, and changing them is a right a company gives by itself.
--
-- CATALOGUE FIRST, THEN GATE. A key absent from platform.module_catalogue has
-- grants for nobody and never appears in the permission matrix. The tenant half
-- (everyone reads; Finance and the CEO change) is tenant migration 16211 plus
-- seed 909999995 for companies created after it.
--
-- The `name` written here is only the fallback: the permissions list reads
-- packages/shared/data/modules.js (catalogue.repo.js `named`).
--
-- Idempotent: safe to re-run.
-- ============================================================================

INSERT INTO platform.module_catalogue (module_key, group_key, name, description, sort_order, is_core) VALUES
 ('MOD-84', 'configure', 'Master Data: Operating Standards',
  'The lists every form picks from: customs regimes, containers, documents, units, carriers.',
  84, false)
ON CONFLICT (module_key) DO UPDATE
  SET group_key   = EXCLUDED.group_key,
      name        = EXCLUDED.name,
      description = EXCLUDED.description;

-- ============================================================================
-- VERIFY
--   SELECT module_key, group_key, name FROM platform.module_catalogue WHERE module_key = 'MOD-84';
--
-- DOWN
-- Leaving the row is inert; deleting it is not. Revoke the tenant rows first
-- (tenant 16211 DOWN), then:
--   DELETE FROM platform.module_catalogue WHERE module_key = 'MOD-84';
-- ============================================================================
