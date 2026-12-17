-- ============================================================================
-- PLATFORM DB: 0147 Costing moves from Transact to Fulfil (ENG-03).
--
-- Owner, 16/12/2026 (22:48, again 23:25): "costing will come under Fulfil, not
-- under Transact anymore". Costing prices the work an operations file does and
-- tracks what it really cost; Operations do it, beside their files, and with
-- ENG-04 they price a request before the file exists. Finance stays the money.
--
-- WHAT MOVES: the family (group_key) of the Costing area's modules, so the top
-- bar files Costing under Fulfil (ribbon-model.ts places an area by its
-- modules' vote). WHAT DOES NOT: the addresses (/costing/...), the module keys
-- and therefore every grant, every bookmark and every notification link.
--
--   MOD-46 Costing · MOD-47 Cost Tracking · MOD-48 Project Cost Reconciliation
--   MOD-76 Budget Reconciliation
--
-- MOD-49 (Cash Requests and Régie) stays in Transact: the Transact restructure
-- (doc/TRANSACT_RESTRUCTURE_ENGINEERING_GUIDE.md, D5 and §1.1) moves those two
-- screens to its Payments area. The Costing area is still placed in Fulfil:
-- four of its screens' modules vote Fulfil against Cash Requests and Régie.
--
-- Idempotent: safe to re-run.
-- ============================================================================

UPDATE platform.module_catalogue
   SET group_key = 'fulfill'
 WHERE module_key IN ('MOD-46', 'MOD-47', 'MOD-48', 'MOD-76')
   AND group_key IS DISTINCT FROM 'fulfill';

-- ============================================================================
-- VERIFY
--   SELECT module_key, group_key FROM platform.module_catalogue
--    WHERE module_key IN ('MOD-46','MOD-47','MOD-48','MOD-76');
--
-- DOWN
--   UPDATE platform.module_catalogue SET group_key = 'transact'
--    WHERE module_key IN ('MOD-46','MOD-47','MOD-48','MOD-76');
-- ============================================================================
