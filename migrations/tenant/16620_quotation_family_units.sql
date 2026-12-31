-- ============================================================================
-- TENANT DB: 16620 a quotation keeps how many of each family it sells, and at
--                  what price for one.
--
-- ── DEPENDENCIES ───────────────────────────────────────────────────────────
-- 0230   invoice
-- 0345   quotation
-- 15825  quotation.family_prices
--
-- ── WHY ────────────────────────────────────────────────────────────────────
-- "The client would want to see the unit, probably 1, 2, 3, 4, 10 containers,
--  and we need to see the unit price before having the total price." (owner,
--  31/12/2026)
--
-- A family on one row said its total. Its quantity is now the one its lines
-- share, or one, unless somebody types another:
--
--   quotation.family_units   {"<family key>": {"qty": 4, "unit_price": 400000}}
--                            the quantity typed for a family, and the price for
--                            one when that was typed too. The keys are those of
--                            family_billing.
--   invoice.family_units     the same, on an invoice made from the quotation,
--                            in francs, so that both papers read alike. NULL on
--                            any other invoice.
--
-- It says how a total reads. Nothing is billed from it: the amounts stay on the
-- lines, and so do the quantities our costs are counted with.
--
-- ── THE 13791 RULE ─────────────────────────────────────────────────────────
-- Existing tables gain PLAIN columns only.
--
-- ── DATA ───────────────────────────────────────────────────────────────────
-- None is touched. A quotation saved before this has no quantity of its own.
--
-- DOWN
-- ALTER TABLE invoice DROP COLUMN IF EXISTS family_units;
-- ALTER TABLE quotation DROP COLUMN IF EXISTS family_units;
--
-- ── VERIFY ─────────────────────────────────────────────────────────────────
-- 2 rows:
-- SELECT table_name, column_name FROM information_schema.columns
--  WHERE table_schema = current_schema()
--    AND column_name = 'family_units' AND table_name IN ('quotation', 'invoice');
-- ============================================================================

ALTER TABLE quotation ADD COLUMN IF NOT EXISTS family_units jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE invoice ADD COLUMN IF NOT EXISTS family_units jsonb;

COMMENT ON COLUMN quotation.family_units IS
  'How many of each family, and the price for one typed with it (16620): {"<family key>": {"qty": 4, "unit_price": 400000}}. A family it does not name has the quantity its lines share, or one. Nothing is billed from here.';
COMMENT ON COLUMN invoice.family_units IS
  'How many of each family the client accepted, in francs (16620), copied from the quotation the invoice was made from. NULL on any other invoice.';
