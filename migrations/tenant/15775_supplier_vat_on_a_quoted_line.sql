-- ============================================================================
-- TENANT DB: 15775 a quotation and its invoice carry the supplier's VAT, and a
-- quotation names what it leaves out (retest of 22/12/2026, rows E2E-43 and
-- E2E-75; meeting of 22/12/2026, rows QUO-04 and QUO-05).
--
-- ── DEPENDENCIES ───────────────────────────────────────────────────────────
-- 0230   invoice_line
-- 0345   quotation, quotation_line
-- 12766  costing_line.upstream_vat_amount, where the supplier's VAT is known
-- 14380  quotation.own_cost_total
-- 15590  quotation_line.unit_cost
--
-- ── WHY ────────────────────────────────────────────────────────────────────
-- A charge we pay for a client is billed at what we really pay. The costing
-- counted the supplier's VAT on it and the quotation had nowhere to put it, so
-- a costing of 8,341,538 with 1,336,913 of supplier VAT was offered to the
-- client at 7,004,625.
--
--   supplier_vat_amount   on a line of a quotation or an invoice: the
--                         supplier's VAT for the whole line, on a charge passed
--                         on. The line bills quantity x price + this.
--   quotation.own_costs   what the costing counted and the client is not
--                         billed: [{label, label_en, label_fr, qty, unit_cost,
--                         amount}]. `own_cost_total` (14380) is their sum.
--
-- ── THE 13791 RULE ─────────────────────────────────────────────────────────
-- Existing tables gain PLAIN columns only. The shapes and the bounds are held
-- by @praxis/shared (rules/line-money.js) and the two services.
--
-- ── DATA ───────────────────────────────────────────────────────────────────
-- None is touched. A line written before this has no supplier VAT recorded and
-- bills what it billed, so no signed paper moves.
--
-- DOWN
-- ALTER TABLE quotation DROP COLUMN IF EXISTS own_costs;
-- ALTER TABLE invoice_line DROP COLUMN IF EXISTS supplier_vat_amount;
-- ALTER TABLE quotation_line DROP COLUMN IF EXISTS supplier_vat_amount;
--
-- ── VERIFY ─────────────────────────────────────────────────────────────────
-- 3 rows:
-- SELECT table_name, column_name FROM information_schema.columns
--  WHERE table_schema = current_schema()
--    AND (table_name, column_name) IN (
--      ('quotation_line','supplier_vat_amount'),
--      ('invoice_line','supplier_vat_amount'),
--      ('quotation','own_costs'));
-- ============================================================================

ALTER TABLE quotation_line ADD COLUMN IF NOT EXISTS supplier_vat_amount numeric(18,2);
ALTER TABLE invoice_line ADD COLUMN IF NOT EXISTS supplier_vat_amount numeric(18,2);
ALTER TABLE quotation ADD COLUMN IF NOT EXISTS own_costs jsonb;

COMMENT ON COLUMN quotation_line.supplier_vat_amount IS
  'The supplier''s VAT for the whole line, on a charge passed on (15775). The line bills quantity x unit price + this. NULL on a service and on a line written before 15775.';
COMMENT ON COLUMN invoice_line.supplier_vat_amount IS
  'The supplier''s VAT for the whole line, on a charge passed on (15775). Included in line_ht. NULL on a service and on a line written before 15775.';
COMMENT ON COLUMN quotation.own_costs IS
  'What the costing counted and the client is not billed (15775): [{label, label_en, label_fr, qty, unit_cost, amount}]. own_cost_total is their sum.';
