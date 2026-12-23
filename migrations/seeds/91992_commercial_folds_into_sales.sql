-- ============================================================================
-- SEED (PLATFORM DB) — 91992 Commercial folds into Sales & CRM.
--
-- The Commercial area is gone (owner's decision, 23/12/2026). Quotations had
-- already moved to Sales & CRM; the Extra-charge Simulation follows it there,
-- and Margin Simulation is removed. The two permission keys stay as they are,
-- with every grant on them: MOD-27 is what Quotations and Margins read, MOD-28
-- the Extra-charge Simulation. Only their fallback names were still the old
-- screens' (9100), and so was the name of the switch over both.
--
-- The names here are the fallback: the permissions list reads
-- packages/shared/data/modules.js (catalogue.repo.js `named`).
--
-- WHY 91992. A platform seed runs only when its name starts with 91
-- (services/platform/migrator.js), and it must sort after 9100 and 9110, which
-- write these rows on a fresh database.
--
-- Idempotent: safe to re-run.
-- ============================================================================

UPDATE platform.module_catalogue
   SET name = 'Quotations', description = 'Quotations, their templates, and what they earn.'
 WHERE module_key = 'MOD-27'
   AND (name IS DISTINCT FROM 'Quotations'
        OR description IS DISTINCT FROM 'Quotations, their templates, and what they earn.');

UPDATE platform.module_catalogue
   SET name = 'Extra-charge Simulation', description = 'Simulates the extra charges on a shipment before quoting.'
 WHERE module_key = 'MOD-28'
   AND (name IS DISTINCT FROM 'Extra-charge Simulation'
        OR description IS DISTINCT FROM 'Simulates the extra charges on a shipment before quoting.');

UPDATE platform.feature_catalogue
   SET name = 'Extra-charge Simulation', module_key = 'MOD-28'
 WHERE feature_key = 'commercial.simulators'
   AND (name IS DISTINCT FROM 'Extra-charge Simulation' OR module_key IS DISTINCT FROM 'MOD-28');

-- DOWN
-- UPDATE platform.module_catalogue SET name = 'Margin Simulator', description = NULL WHERE module_key = 'MOD-27';
-- UPDATE platform.module_catalogue SET name = 'Extra-Charges Engine Simulator', description = NULL WHERE module_key = 'MOD-28';
-- UPDATE platform.feature_catalogue SET name = 'Margin & extra-charge simulators', module_key = 'MOD-27'
--  WHERE feature_key = 'commercial.simulators';
