-- ============================================================================
-- TENANT DB: 15781 a supplier's bill says the VAT of each of its lines.
--
-- ── DEPENDENCIES ───────────────────────────────────────────────────────────
-- 0342   supplier_invoice, supplier_invoice_line
--
-- ── WHY ────────────────────────────────────────────────────────────────────
-- The VAT was typed once for the whole bill, so nothing said which charge it
-- was on. Two things need to know:
--
--   the ledger    VAT on transport is deducted on 4453 and VAT on purchases on
--                 4452, and VAT on a charge paid for the client is not ours to
--                 deduct at all: it stays with the charge on 4731 (KB §8).
--   the invoice   a charge paid for the client is billed at what we really
--                 paid, the supplier's VAT included.
--
--   supplier_invoice_line.vat_amount   the VAT printed on that line of the
--                                      bill. `supplier_invoice.vat_total` stays
--                                      the bill's own total, their sum.
--
-- ── THE 13791 RULE ─────────────────────────────────────────────────────────
-- An existing table gains a PLAIN column only.
--
-- ── DATA ───────────────────────────────────────────────────────────────────
-- None is touched. A bill entered before this has one VAT total and no VAT on
-- its lines, and posts by sharing that total over them.
--
-- DOWN
-- ALTER TABLE supplier_invoice_line DROP COLUMN IF EXISTS vat_amount;
--
-- ── VERIFY ─────────────────────────────────────────────────────────────────
-- 1 row:
-- SELECT column_name FROM information_schema.columns
--  WHERE table_schema = current_schema()
--    AND table_name = 'supplier_invoice_line' AND column_name = 'vat_amount';
-- ============================================================================

ALTER TABLE supplier_invoice_line ADD COLUMN IF NOT EXISTS vat_amount numeric(18,2);

COMMENT ON COLUMN supplier_invoice_line.vat_amount IS
  'The VAT printed on this line of the supplier''s bill (15781). NULL on a bill that only gives one VAT total.';
