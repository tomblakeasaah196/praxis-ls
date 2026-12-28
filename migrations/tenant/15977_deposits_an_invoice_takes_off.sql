-- ============================================================================
-- TENANT DB: 15977 Which deposits an invoice takes off (BIL-02).
--
-- Depends on: 0230 (invoice, advance), 15770 (invoice.advance_applied),
--             15975 (the VAT in a deposit).
--
-- WHY. An invoice took its client's deposits off in one figure. Nothing kept
-- which ones, so the paper could not quote their numbers and the client could
-- not tell which payments were counted.
--
--   invoice_advance   one row for each deposit an invoice took off, written when
--                     the invoice is posted: what it took of it, and the VAT in
--                     that part already declared when the money arrived. The
--                     rows of an invoice add up to invoice.advance_applied, and
--                     their VAT to invoice.advance_vat. A deposit larger than
--                     its invoice is shared by several.
--
-- DATA. None is touched. An invoice posted before has no row and keeps its one
-- line, Advance Received.
-- ============================================================================

CREATE TABLE IF NOT EXISTS invoice_advance (
  invoice_id uuid NOT NULL REFERENCES invoice(invoice_id) ON DELETE CASCADE,
  advance_id uuid NOT NULL REFERENCES advance(advance_id),
  amount     numeric(18,2) NOT NULL CHECK (amount > 0),
  vat_amount numeric(18,2) NOT NULL DEFAULT 0 CHECK (vat_amount >= 0 AND vat_amount <= amount),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (invoice_id, advance_id)
);
CREATE INDEX IF NOT EXISTS ix_invoice_advance_advance ON invoice_advance (advance_id);

COMMENT ON TABLE invoice_advance IS
  'Each deposit an invoice took off when it was posted, with the part it took and the VAT in it already declared (15977).';

-- DOWN
-- DROP TABLE IF EXISTS invoice_advance;
