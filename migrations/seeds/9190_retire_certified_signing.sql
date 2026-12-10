-- ============================================================================
-- SEED (PLATFORM DB) — 9190 Certified signing (QES) leaves the platform.
--
-- Configure review, tracker SET-02 (10/12/2026): every signature feature except
-- My Signature goes, and Certified Signing through a third-party provider was
-- never used, so its platform data is wiped. The tenant half (the envelope
-- tables, the events, the CERTIFIED card and the tenant's own provider key) is
-- tenant migration 15200.
--
--   feature_catalogue / plan_feature  the `signatures.qes` switch (seed 9115).
--                                     plan_feature first: it references the
--                                     catalogue row.
--   platform_setting qes.*            the provider account (`qes.signwell`), its
--                                     pricing (`qes.pricing`) and the quota
--                                     alert state (`qes.quota_alerts`), set from
--                                     the platform console's provider card,
--                                     which went in the same change.
--
-- WHY A SEED AND NOT A PLATFORM MIGRATION. 9115 inserts the switch, and on a
-- fresh database every seed runs after every migration, so a migration would
-- delete a row that did not exist yet and 9115 would then create it. A seed
-- that sorts after it runs last on a fresh database and once on an existing
-- one. 9160 and 9180 are the precedent. The platform_setting rows ride along
-- so the whole platform half is one file.
-- ============================================================================

-- DESTRUCTIVE: the signatures.qes switch is gone with certified signing (SET-02)
DELETE FROM platform.plan_feature WHERE feature_key = 'signatures.qes';

-- DESTRUCTIVE: the signatures.qes switch is gone with certified signing (SET-02)
DELETE FROM platform.feature_catalogue WHERE feature_key = 'signatures.qes';

-- DESTRUCTIVE: the provider account, pricing and quota state of certified signing, wiped by owner decision (SET-02)
DELETE FROM platform.platform_setting WHERE section = 'qes';

-- DOWN
-- IRREVERSIBLE: certified signing was removed by owner decision (SET-02) and
-- the provider key was wiped on purpose. To restore the switch, re-run 9115's
-- signatures.qes rows. The provider key would have to be entered again.
