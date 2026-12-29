-- ============================================================================
-- TENANT DB: 16300 A deposit moves after the invoice that took it off
-- (INV-29, INV-30, INV-31).
--
-- Depends on: 0230 (invoice, advance), 15770 (invoice.advance_applied),
--             15977 (invoice_advance).
--
-- WHY. What an invoice took of a deposit was written once, when it was posted.
-- A deposit the bank sent back stayed deducted, one whose invoice was credited
-- in full was lost to the invoice made again, and one received after the
-- invoice was used on nothing.
--
--   invoice_advance_move   what happened to a deposit on an invoice since: used
--                          on it later (amount above zero), or taken off it
--                          again (below zero), with why, the day and the entry.
--   invoice.advance_since  the sum of those moves. What an invoice was paid is
--                          its receipts, advance_applied and this
--                          (src/shared/finance/invoice-owed.sql.js).
--   invoice_advance.service_amount
--                          the part of what was taken that paid for services,
--                          so the VAT in it goes back with it.
--   advance.service_refunded
--                          the part given back to the client that paid for
--                          services, their VAT included.
--
-- advance_applied and invoice_advance do not change: they are what the paper
-- the client holds says.
--
-- DATA. None is touched. An invoice posted before has no move and owes what it
-- did.
-- ============================================================================

CREATE TABLE IF NOT EXISTS invoice_advance_move (
  invoice_advance_move_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id     uuid NOT NULL REFERENCES invoice(invoice_id) ON DELETE CASCADE,
  advance_id     uuid NOT NULL REFERENCES advance(advance_id),
  why            text NOT NULL CHECK (why IN ('RECEIVED_LATER', 'DEPOSIT_REVERSED', 'INVOICE_CREDITED')),
  amount         numeric(18,2) NOT NULL CHECK (amount <> 0),
  service_amount numeric(18,2) NOT NULL DEFAULT 0,
  vat_amount     numeric(18,2) NOT NULL DEFAULT 0,
  moved_on       date NOT NULL,
  entry_id       uuid REFERENCES journal_entry(entry_id),
  credit_note_id uuid REFERENCES invoice(invoice_id) ON DELETE CASCADE,
  created_by     uuid REFERENCES app_user(user_id),
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_invoice_advance_move_invoice ON invoice_advance_move (invoice_id);
CREATE INDEX IF NOT EXISTS ix_invoice_advance_move_advance ON invoice_advance_move (advance_id);
CREATE INDEX IF NOT EXISTS ix_invoice_advance_move_entry ON invoice_advance_move (entry_id);
CREATE INDEX IF NOT EXISTS ix_invoice_advance_move_credit_note ON invoice_advance_move (credit_note_id) WHERE credit_note_id IS NOT NULL;

ALTER TABLE invoice ADD COLUMN IF NOT EXISTS advance_since numeric(18,2) NOT NULL DEFAULT 0;
ALTER TABLE invoice_advance ADD COLUMN IF NOT EXISTS service_amount numeric(18,2) NOT NULL DEFAULT 0;
ALTER TABLE advance ADD COLUMN IF NOT EXISTS service_refunded numeric(18,2) NOT NULL DEFAULT 0;

COMMENT ON TABLE invoice_advance_move IS
  'What happened to a deposit on an invoice after it was posted (16300): used on it later, or taken off it because the deposit was reversed or the invoice credited.';
COMMENT ON COLUMN invoice.advance_since IS
  'The deposits used on the invoice after it was posted, less those taken off it since (16300). Counted with advance_applied in what it still owes: src/shared/finance/invoice-owed.sql.js.';
COMMENT ON COLUMN invoice_advance.service_amount IS
  'The part of what the invoice took that paid for services, their VAT included (16300). 0 when the company does not count VAT on its deposits.';
COMMENT ON COLUMN advance.service_refunded IS
  'How much of service_amount was given back to the client, its VAT included (16300).';

-- DOWN
-- ALTER TABLE advance DROP COLUMN IF EXISTS service_refunded;
-- ALTER TABLE invoice_advance DROP COLUMN IF EXISTS service_amount;
-- ALTER TABLE invoice DROP COLUMN IF EXISTS advance_since;
-- DROP TABLE IF EXISTS invoice_advance_move;
