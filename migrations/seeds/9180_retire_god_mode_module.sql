-- ============================================================================
-- SEED (PLATFORM DB) — 9180 MOD-00B (God Mode) leaves the catalogue.
--
-- Decision Q3 of the Configure review (doc/CONFIGURE_REVIEW_ENGINEERING_GUIDE.md,
-- tracker CFG-04, 10/12/2026): God Mode leaves the tenant app completely.
-- Permanent deletion of LIVE data is done by Praxis from the platform console's
-- purge console (PRG-01, platform 0142), which is gated by platform
-- capabilities, not by a tenant module. Left in the catalogue, MOD-00B would
-- still be offered in plans, in the company dashboard's switches and in the
-- tenant access editor, granting access to nothing.
--
-- WHY A SEED AND NOT A PLATFORM MIGRATION. 9100 inserts the row and is frozen
-- byte for byte (scripts/db/migration-idempotency-baseline.json). On a fresh
-- database every seed runs after every migration, so a migration would delete
-- a row that did not exist yet and 9100 would then create it. A seed that sorts
-- after it runs last on a fresh database and once on an existing one. 9160 is
-- the precedent.
--
-- No feature_catalogue row names MOD-00B, so nothing cascades. The tenant side
-- (its grants, its event type and the PIN) is tenant seed 9027.
-- ============================================================================

-- DESTRUCTIVE: God Mode's code was removed (Q3, CFG-04); purges run from the platform purge console
DELETE FROM platform.module_catalogue WHERE module_key = 'MOD-00B';

-- DOWN
-- IRREVERSIBLE: the module was removed by decision (Q3). To restore the row,
-- re-run 9100's MOD-00B row.
