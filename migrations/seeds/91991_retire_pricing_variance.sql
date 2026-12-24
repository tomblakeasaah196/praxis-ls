-- ============================================================================
-- SEED (PLATFORM DB) — 91991 The Pricing Variance switch leaves the platform.
--
-- Pricing Variance (Commercial) became the Variance Over Time view of Budget
-- Reconciliation (owner's decision, December 2026). Its switch,
-- `commercial.pricing_variance` (9100, 9110), never gated the screen and now
-- names one that does not exist, so left in the catalogue it would still be
-- offered in plans and in a company's switches. The tenant half (feature_state)
-- is tenant migration 15759.
--
-- WHY A SEED AND NOT A PLATFORM MIGRATION. 9100 and 9110 insert the switch, and
-- on a fresh database every seed runs after every migration: 9196 is the
-- precedent. plan_feature first, because it references the catalogue row.
--
-- WHY 91991. The migrator runs a platform seed only when its name starts with
-- 91 (services/platform/migrator.js), and 9199 is taken. A file called 9200
-- would be skipped without a word.
-- ============================================================================

-- DESTRUCTIVE: the commercial.pricing_variance switch is gone with the Pricing Variance screen
DELETE FROM platform.plan_feature WHERE feature_key = 'commercial.pricing_variance';

-- DESTRUCTIVE: the commercial.pricing_variance switch is gone with the Pricing Variance screen
DELETE FROM platform.feature_catalogue WHERE feature_key = 'commercial.pricing_variance';

-- DOWN
-- IRREVERSIBLE: the screen the switch named was removed by owner decision. To
-- restore the switch, re-run 9110's commercial.pricing_variance row.
