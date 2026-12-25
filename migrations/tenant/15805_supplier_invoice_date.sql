-- ============================================================================
-- TENANT DB: 15805 a supplier's invoice keeps its own date, and an invoice has
-- its date from the moment it is submitted (launch review, rows E2E-88, INV-01).
--
-- ── DEPENDENCIES ───────────────────────────────────────────────────────────
-- 0342   supplier_invoice (due_on, entry_id)
-- 15770  invoice.issued_on
--
-- ── WHY ────────────────────────────────────────────────────────────────────
-- Somebody chose the date of an invoice when submitting it, then the approval
-- posted it on the day it was approved. Dated for a year whose books are open
-- and approved in the days before, it was refused: the books had no month for
-- the day of the approval. A supplier's invoice had no date of its own at all,
-- so its approval posted it on the day too.
--
--   supplier_invoice.invoice_date   the date on the supplier's invoice. An
--                    approval posts it on that day; somebody who posts it by
--                    hand is offered that day and may choose another.
--
-- invoice.issued_on needs no new column: it is now written when the invoice is
-- submitted, so it is there for the approver to read, and its posting uses it.
-- Its comment says so.
--
-- ── THE 13791 RULE ─────────────────────────────────────────────────────────
-- An existing table gains a PLAIN column only.
--
-- ── DATA ───────────────────────────────────────────────────────────────────
-- None is rewritten. A supplier's invoice entered before this keeps
-- invoice_date NULL: it prints the day it was entered, as it did, and an
-- approval posts it on the company's day.
--
-- DOWN
-- ALTER TABLE supplier_invoice DROP COLUMN IF EXISTS invoice_date;
--
-- ── VERIFY ─────────────────────────────────────────────────────────────────
-- 1 row: SELECT column_name FROM information_schema.columns
--         WHERE table_schema = current_schema() AND table_name = 'supplier_invoice'
--           AND column_name = 'invoice_date';
-- ============================================================================

ALTER TABLE supplier_invoice ADD COLUMN IF NOT EXISTS invoice_date date;

COMMENT ON COLUMN supplier_invoice.invoice_date IS
  'The date on the supplier''s invoice (15805), and the day of its entry when an approval posts it. NULL on one entered before 15805.';
COMMENT ON COLUMN invoice.issued_on IS
  'The date of the invoice or credit note: chosen when an invoice is submitted (15805), kept while it waits for its approval and offered again when it is refused, and the day of its journal entry once posted (15770). NULL on a draft never submitted, and on one posted before 15770: read the date of its journal entry then. Its status says whether it is posted, never this.';
