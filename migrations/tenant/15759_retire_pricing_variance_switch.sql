-- ============================================================================
-- TENANT DB — 15759 The Pricing Variance switch leaves the company (Dec 2026).
--
-- The tenant half of platform seed 91991, which says why. Only the switch goes.
-- The `pricing_variance` table was retired by 10741 and has not been written
-- since; it stays, with whatever a company had in it. The settings row
-- `commercial.pricing_variance` stays too: Margin Simulation still reads its
-- thresholds.
-- ============================================================================

-- DESTRUCTIVE: the commercial.pricing_variance switch is gone with the Pricing Variance screen
DELETE FROM feature_state WHERE feature_key = 'commercial.pricing_variance';

-- DOWN
-- IRREVERSIBLE: the screen the switch named was removed by owner decision.
-- Nothing reads the switch, so there is nothing to put back.
