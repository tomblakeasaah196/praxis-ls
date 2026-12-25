-- ============================================================================
-- TENANT DB: 15841 a supplier's bill keeps the day it was sent for approval with,
-- and its lines in the order they were entered.
--
-- ── DEPENDENCIES ───────────────────────────────────────────────────────────
-- 0342   supplier_invoice, supplier_invoice_line
-- 15805  supplier_invoice.invoice_date
--
-- ── WHY ────────────────────────────────────────────────────────────────────
-- A bill is posted by the last approval of its chain, on the date written on
-- it. One that arrives after its month is closed has to be posted on a day of an
-- open month, and only the person who sends it for approval knows which.
--
--   supplier_invoice.entry_on   the day chosen when it was sent for approval.
--                               Empty until then: the date on the bill counts.
--
-- Its lines were read in the order of their random ids, so a bill opened to be
-- corrected, and its paper, listed them in another order than the supplier's.
--
--   supplier_invoice_line.line_no   its place on the bill, from 1. Empty on a
--                                   line entered before this: they keep the
--                                   order they were shown in.
--
-- ── THE 13791 RULE ─────────────────────────────────────────────────────────
-- Existing tables gain PLAIN columns only.
--
-- ── DATA ───────────────────────────────────────────────────────────────────
-- None is touched.
--
-- DOWN
-- ALTER TABLE supplier_invoice_line DROP COLUMN IF EXISTS line_no;
-- ALTER TABLE supplier_invoice DROP COLUMN IF EXISTS entry_on;
--
-- ── VERIFY ─────────────────────────────────────────────────────────────────
-- 2 rows:
-- SELECT table_name, column_name FROM information_schema.columns
--  WHERE table_schema = current_schema()
--    AND (table_name, column_name) IN (('supplier_invoice', 'entry_on'), ('supplier_invoice_line', 'line_no'));
-- ============================================================================

ALTER TABLE supplier_invoice ADD COLUMN IF NOT EXISTS entry_on date;
ALTER TABLE supplier_invoice_line ADD COLUMN IF NOT EXISTS line_no integer;

COMMENT ON COLUMN supplier_invoice.entry_on IS
  'The day chosen for its entry when it was sent for approval (15841). Empty: the date on the bill.';
COMMENT ON COLUMN supplier_invoice_line.line_no IS
  'Its place on the bill, from 1 (15841). Empty on a line entered before.';
