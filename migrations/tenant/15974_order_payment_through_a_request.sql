-- ============================================================================
-- TENANT DB: 15974 A purchase order is paid by a payment request (BIL-08).
--
-- Depends on: 10721 (supplier_invoice_payment), 10722 (purchase_order_payment).
--
-- WHY. Record Payment on a purchase order wrote that it was paid with no payment
-- request and no entry in the books. An order is now paid like a supplier's
-- bill, by an approved request, which books the money as an advance to that
-- supplier (4091). The bill that follows takes the advance off what it owes.
--
--   purchase_order_payment.entry_id          the entry of the request that paid
--                                            it. NULL: recorded before this, and
--                                            in no entry.
--   supplier_invoice_payment.po_payment_id   the payment of the order this part
--                                            of the bill was paid with. NULL: the
--                                            bill's own payment.
--
-- Plain columns, no foreign key on a table older than 13791, which would stop a
-- new company's sandbox from being built. Both are written by the services, in
-- the transaction that writes the row they name.
--
-- DATA. None is touched: the payments recorded the old way keep both NULL, and
-- still count on their order.
-- ============================================================================

ALTER TABLE purchase_order_payment
  ADD COLUMN IF NOT EXISTS entry_id uuid;
ALTER TABLE supplier_invoice_payment
  ADD COLUMN IF NOT EXISTS po_payment_id uuid;

CREATE INDEX IF NOT EXISTS ix_po_payment_entry
  ON purchase_order_payment (entry_id) WHERE entry_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_si_payment_po_payment
  ON supplier_invoice_payment (po_payment_id) WHERE po_payment_id IS NOT NULL;

COMMENT ON COLUMN purchase_order_payment.entry_id IS
  'The entry of the payment request that paid it (15974). NULL on one recorded before, which is in no entry.';
COMMENT ON COLUMN supplier_invoice_payment.po_payment_id IS
  'The payment of its purchase order this part was paid with (15974). NULL on the bill''s own payments.';

-- DOWN
-- DROP INDEX IF EXISTS ix_si_payment_po_payment;
-- DROP INDEX IF EXISTS ix_po_payment_entry;
-- ALTER TABLE supplier_invoice_payment DROP COLUMN IF EXISTS po_payment_id;
-- ALTER TABLE purchase_order_payment DROP COLUMN IF EXISTS entry_id;
