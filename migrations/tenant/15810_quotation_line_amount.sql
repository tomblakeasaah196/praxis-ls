-- ============================================================================
-- TENANT DB: 15810 a quotation line keeps the amount it is billed at.
--
-- ── DEPENDENCIES ───────────────────────────────────────────────────────────
-- 0230   quotation, quotation_line
-- 15775  quotation_line.supplier_vat_amount
--
-- ── WHY ────────────────────────────────────────────────────────────────────
-- A franc has no cents (owner, 24/12/2026, E2E-83): an amount is rounded once,
-- where it is worked out, and everything after only adds. The quotation kept
-- its quantities and prices and worked every line out again each time it was
-- read, so a price of 12.50 a kilo came back as a fraction of a franc and the
-- rows, the total and the invoice could each round it their own way.
--
--   quotation_line.line_ht   the line's amount before our VAT, whole in the
--                            quotation's currency, the supplier's VAT on a
--                            charge passed on included. What the total adds,
--                            the client accepts and the invoice bills.
--
-- `invoice_line.line_ht` (0230) has always been that figure on an invoice.
--
-- ── THE 13791 RULE ─────────────────────────────────────────────────────────
-- An existing table gains a PLAIN column only.
--
-- ── DATA ───────────────────────────────────────────────────────────────────
-- None is touched. A line saved before this has no amount of its own: a
-- quotation already sent keeps the very figures the client received, and a
-- draft gets its amounts when it is saved or sent for approval.
--
-- DOWN
-- ALTER TABLE quotation_line DROP COLUMN IF EXISTS line_ht;
--
-- ── VERIFY ─────────────────────────────────────────────────────────────────
-- 1 row:
-- SELECT column_name FROM information_schema.columns
--  WHERE table_schema = current_schema()
--    AND table_name = 'quotation_line' AND column_name = 'line_ht';
-- ============================================================================

ALTER TABLE quotation_line ADD COLUMN IF NOT EXISTS line_ht numeric(18,2);

COMMENT ON COLUMN quotation_line.line_ht IS
  'The line''s amount before our VAT, whole in the quotation''s currency, the supplier''s VAT on a charge passed on included (15810). NULL on a line saved before.';
