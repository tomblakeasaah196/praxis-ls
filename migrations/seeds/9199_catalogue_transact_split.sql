-- ============================================================================
-- SEED (PLATFORM DB): 9199 the families of platform 0147 and 0148, on a fresh
-- install (doc/TRANSACT_RESTRUCTURE_ENGINEERING_GUIDE.md §3.2).
--
-- Platform migrations run before the seeds. On an existing platform 0147 and
-- 0148 move rows the catalogue already holds; on a FRESH one the catalogue is
-- empty when they run, so their UPDATEs move nothing and seed 9100 then writes
-- the original families (ON CONFLICT DO NOTHING). A fresh install, a CI run
-- and a filming copy then filed Costing under Transact and Payables under
-- Engage. This applies the same moves after 9100:
--
--   MOD-46, MOD-47, MOD-48, MOD-76   Costing           -> fulfill   (0147)
--   MOD-61                           Payables          -> transact  (0148)
--
-- On an existing platform it runs once, after 0147 and 0148, and changes
-- nothing. MOD-82 and MOD-83 need nothing here: 0148 inserts them.
--
-- Idempotent: safe to re-run.
-- ============================================================================

UPDATE platform.module_catalogue
   SET group_key = 'fulfill'
 WHERE module_key IN ('MOD-46', 'MOD-47', 'MOD-48', 'MOD-76')
   AND group_key IS DISTINCT FROM 'fulfill';

UPDATE platform.module_catalogue
   SET group_key = 'transact'
 WHERE module_key = 'MOD-61'
   AND group_key IS DISTINCT FROM 'transact';

-- ============================================================================
-- VERIFY
--   SELECT module_key, group_key FROM platform.module_catalogue
--    WHERE module_key IN ('MOD-46','MOD-47','MOD-48','MOD-76','MOD-61') ORDER BY 1;
--
-- DOWN
--   Undo with platform 0148 and 0147 DOWN:
--   UPDATE platform.module_catalogue SET group_key = 'engage' WHERE module_key = 'MOD-61';
--   UPDATE platform.module_catalogue SET group_key = 'transact'
--    WHERE module_key IN ('MOD-46','MOD-47','MOD-48','MOD-76');
-- ============================================================================
