-- ============================================================================
-- SEED (PLATFORM DB) — 9195 `mail.deliverability` leaves the catalogue.
--
-- SET-04, owner decision of 10/12/2026: deliverability moved from the tenant's
-- Settings to the admin console's Email Deliverability page, which monitors
-- every LIVE tenant whatever its plan. The flag gated the tenant's
-- /mail/deliverability routes and nothing else; those routes are gone. Left in
-- the catalogue it would still be offered in plans and in the company
-- dashboard's feature switches, switching nothing.
--
-- WHY A SEED AND NOT A PLATFORM MIGRATION. 9114 inserts the row and is applied
-- on every database. On a fresh database every seed runs after every migration,
-- so a migration would delete a row that did not exist yet and 9114 would then
-- create it. A seed that sorts after it runs last on a fresh database and once
-- on an existing one. 9160 is the precedent.
--
-- `plan_feature` and `tenant_feature_override` rows for the feature cascade
-- (platform 0020). No catalogue row depends on `mail.deliverability`. The tenant
-- side (its feature_state row and its event type) is tenant migration 15220.
-- ============================================================================

-- DESTRUCTIVE: the feature gates nothing since the tenant deliverability routes were removed (SET-04)
DELETE FROM platform.feature_catalogue WHERE feature_key = 'mail.deliverability';

-- DOWN
-- IRREVERSIBLE: the tenant surface was removed by decision (SET-04). To restore
-- the row, re-run 9114's `mail.deliverability` row and its two plan_feature
-- inserts.
