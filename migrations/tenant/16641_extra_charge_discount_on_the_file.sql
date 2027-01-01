-- ============================================================================
-- TENANT DB: 16641 an operations file keeps the discount expected from the
--                  shipping line on its extra charges.
--
-- ── DEPENDENCIES ───────────────────────────────────────────────────────────
-- 15871  dossier_extra_charge
--
-- ── WHY ────────────────────────────────────────────────────────────────────
-- The estimate a client receives now prints the estimated discount and the new
-- total (owner, 31/12/2026; this replaces the decision of 26/12/2026). A saved
-- simulation always kept its discount in computed_charges.asked. The estimate of
-- a file did not: it was tried on the screen and lost, so its paper could not
-- print it.
--
--   dossier_extra_charge.discount_percent   what somebody saved, from 0 to 100.
--                                           NULL: no discount, and the paper
--                                           says nothing of one.
--
-- Nothing is billed or costed from it. The costing and the quotation keep the
-- full amounts: the shipping line has not agreed to it.
--
-- ── THE 13791 RULE ─────────────────────────────────────────────────────────
-- An existing table gains a PLAIN column only. Its bounds are in the shared
-- schema (packages/shared/schemas/extra-charge.js).
--
-- ── DATA ───────────────────────────────────────────────────────────────────
-- None is touched. A file saved before this has no discount.
--
-- DOWN
-- ALTER TABLE dossier_extra_charge DROP COLUMN IF EXISTS discount_percent;
--
-- ── VERIFY ─────────────────────────────────────────────────────────────────
-- 1 row:
-- SELECT column_name FROM information_schema.columns
--  WHERE table_schema = current_schema()
--    AND table_name = 'dossier_extra_charge' AND column_name = 'discount_percent';
-- ============================================================================

ALTER TABLE dossier_extra_charge ADD COLUMN IF NOT EXISTS discount_percent numeric;

COMMENT ON COLUMN dossier_extra_charge.discount_percent IS
  'The discount expected from the shipping line on demurrage and detention, in percent (16641). Printed on the estimate as subject to its agreement. NULL: none. Nothing is billed or costed from it.';
