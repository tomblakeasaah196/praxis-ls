-- ============================================================================
-- TENANT DB: 15770 an invoice keeps the day it was issued and the advance
-- deducted from it (retest of 22/12/2026, rows E2E-77 and E2E-78).
--
-- ── DEPENDENCIES ───────────────────────────────────────────────────────────
-- 0230   invoice (payment_due_on, total_ttc), advance, payment_allocation
-- 0442   invoice.reverses_invoice_id, the invoice a credit note is against
--
-- ── WHY ────────────────────────────────────────────────────────────────────
-- Nothing recorded the day an invoice was issued: a real one printed with no
-- date, and the lists and the portal showed the day its draft was first saved.
--
--   issued_on        the day it was posted, which is its journal date. Written
--                    by the posting itself, on an invoice and a credit note.
--
-- An advance the client paid beforehand is deducted when the invoice is posted.
-- The client's account said so and the invoice did not, so it stayed owed in
-- full on the ageing, the reminders and the portal, for good.
--
--   advance_applied  what was deducted at that moment, in the currency of the
--                    books. What an invoice still owes is its total, less this,
--                    less the money received against it, less the credit notes
--                    posted against it: src/shared/finance/invoice-owed.sql.js.
--
-- ── THE 13791 RULE ─────────────────────────────────────────────────────────
-- An existing table gains PLAIN columns only. The posting is their one writer.
--
-- ── DATA ───────────────────────────────────────────────────────────────────
-- None is rewritten. An invoice posted before this keeps issued_on NULL, and
-- every reader falls back to the date of its journal entry.
--
-- DOWN
-- ALTER TABLE invoice DROP COLUMN IF EXISTS advance_applied;
-- ALTER TABLE invoice DROP COLUMN IF EXISTS issued_on;
--
-- ── VERIFY ─────────────────────────────────────────────────────────────────
-- 2 rows: SELECT column_name FROM information_schema.columns
--          WHERE table_schema = current_schema() AND table_name = 'invoice'
--            AND column_name IN ('issued_on', 'advance_applied');
-- ============================================================================

ALTER TABLE invoice ADD COLUMN IF NOT EXISTS issued_on date;
ALTER TABLE invoice ADD COLUMN IF NOT EXISTS advance_applied numeric(18,2) NOT NULL DEFAULT 0;

COMMENT ON COLUMN invoice.issued_on IS
  'The day the invoice or credit note was posted (15770), which is its journal date. NULL on a draft, and on one posted before 15770: read the date of its journal entry then.';
COMMENT ON COLUMN invoice.advance_applied IS
  'The client''s advance deducted when the invoice was posted (15770), in the currency of the books. Counted with receipts and credit notes in what the invoice still owes: src/shared/finance/invoice-owed.sql.js.';
