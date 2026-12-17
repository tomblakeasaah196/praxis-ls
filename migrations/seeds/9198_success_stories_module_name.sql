-- ============================================================================
-- SEED (PLATFORM DB): 9198 MOD-26 is Success Stories now that the Company
-- Profile is retired (ENG-02, Empower and Engage review, 16/12/2026).
--
-- MOD-26 gated two screens: the Company Profile and Success Stories. The
-- Company Profile is gone from the product (its screen, nightly refresh,
-- public share page, the quotation's About Us section and the AI draft's
-- facts), so the permission line keeps the one screen it still opens. The key
-- itself stays: every tenant grant on MOD-26 is the grant Success Stories
-- reads, and retiring the key would take that screen away from everybody.
--
-- The profile's own data is kept (overnight decision, reversible): its tables
-- are untouched and nothing reads them.
--
-- A seed rather than a platform migration because seed 9100 writes the MOD-26
-- row on a fresh database, after the platform migrations have run.
--
-- The `name` written here is only the fallback: the permissions list reads
-- packages/shared/data/modules.js (catalogue.repo.js `named`).
--
-- Idempotent: safe to re-run.
-- ============================================================================

UPDATE platform.module_catalogue
   SET name        = 'Success Stories',
       description = 'The success stories shown to clients.'
 WHERE module_key = 'MOD-26'
   AND (name IS DISTINCT FROM 'Success Stories'
        OR description IS DISTINCT FROM 'The success stories shown to clients.');

-- ============================================================================
-- VERIFY
--   SELECT module_key, group_key, name FROM platform.module_catalogue WHERE module_key = 'MOD-26';
--
-- DOWN
-- UPDATE platform.module_catalogue
--    SET name = 'Project Portfolio Builder', description = NULL
--  WHERE module_key = 'MOD-26';
-- ============================================================================
