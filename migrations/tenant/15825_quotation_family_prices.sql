-- ============================================================================
-- TENANT DB: 15825 a quotation keeps the price typed for a family.
--
-- ── DEPENDENCIES ───────────────────────────────────────────────────────────
-- 15590  quotation.family_billing
-- 15810  quotation_line.line_ht
--
-- ── WHY ────────────────────────────────────────────────────────────────────
-- One Price on a family (launch review, QUO-07) was worked out into the prices
-- of its lines and then forgotten. A line with no cost got none of it, so one
-- charge could carry the whole margin; a price for one has two decimals, so
-- 12,500 of them could not come to the price typed; and a line added
-- afterwards changed a price somebody had agreed with the client.
--
--   quotation.family_prices   {"<family key>": amount}, the price typed for a
--                             family that prints as One Price, before our VAT,
--                             in the quotation's currency. The keys are those
--                             of family_billing.
--
-- It is what was typed, and nothing is billed from it: each line keeps its own
-- exact share in `quotation_line.line_ht`, which is what every total, the
-- margin, the approval and the invoice read.
--
-- ── THE 13791 RULE ─────────────────────────────────────────────────────────
-- An existing table gains a PLAIN column only. Which amounts are allowed is the
-- service's to say (packages/shared `quotation.shareFamilyPrice`).
--
-- ── DATA ───────────────────────────────────────────────────────────────────
-- None is touched. A quotation saved before this has no family price: its lines
-- keep the prices they have, whether it is a draft or already sent.
--
-- DOWN
-- ALTER TABLE quotation DROP COLUMN IF EXISTS family_prices;
--
-- ── VERIFY ─────────────────────────────────────────────────────────────────
-- 1 row:
-- SELECT column_name FROM information_schema.columns
--  WHERE table_schema = current_schema()
--    AND table_name = 'quotation' AND column_name = 'family_prices';
-- ============================================================================

ALTER TABLE quotation ADD COLUMN IF NOT EXISTS family_prices jsonb NOT NULL DEFAULT '{}'::jsonb;

COMMENT ON COLUMN quotation.family_prices IS
  'The price typed for each family that prints as One Price (15825): {"<family key>": amount}, before our VAT, in the quotation''s currency. Each line holds its exact share in line_ht; nothing is billed from here.';
