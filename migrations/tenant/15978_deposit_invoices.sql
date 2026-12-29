-- ============================================================================
-- TENANT DB: 15978 Deposit invoices (BIL-01).
--
-- Depends on: 0230 (invoice, advance), 0220 (quotation), 15865 (the shipment on
--             a client's papers), 15975 (the VAT in a deposit),
--             14150 (payment_proof).
--
-- WHY. A client was asked for a deposit by mail or by phone: no paper said how
-- much, for which file, or what it pays for. The money was a receipt once it
-- had arrived, and the final invoice had no deposit invoice to quote.
--
--   deposit_invoice   the paper that asks a client for a deposit on one file, in
--                     its own series (DI). It is issued before the money, and
--                     books nothing: recording the money does. What it covers is
--                     kept as it was worked out that day (disbursements first,
--                     then services with their VAT; null when the file has no
--                     accepted quotation to read it on), and so are the shipment
--                     and the account it asks to be paid into.
--   advance.deposit_invoice_id      the deposit invoice the money was paid on
--   payment_proof.advance_id        the deposit recorded from a proof the client
--                                   sent on their portal
--
-- Both are plain columns, as every column added to an older table since 13791.
--
-- DATA. None is touched. A deposit recorded before has no deposit invoice and
-- keeps its own number.
-- ============================================================================

CREATE TABLE IF NOT EXISTS deposit_invoice (
  deposit_invoice_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doc_number text NOT NULL,
  entity_id uuid NOT NULL REFERENCES corporate_entity(entity_id),
  client_id uuid NOT NULL REFERENCES client_master(client_id),
  dossier_id uuid NOT NULL REFERENCES dossier(dossier_id),
  quotation_id uuid REFERENCES quotation(quotation_id),
  amount numeric(18,2) NOT NULL CHECK (amount > 0),
  disbursement_amount numeric(18,2) CHECK (disbursement_amount >= 0),
  service_amount numeric(18,2) CHECK (service_amount >= 0),
  vat_counted boolean NOT NULL DEFAULT false,
  issued_on date NOT NULL,
  pay_to_account jsonb,
  shipment_details_snapshot jsonb,
  created_by uuid REFERENCES app_user(user_id),
  created_at timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  cancelled_by uuid REFERENCES app_user(user_id),
  cancel_reason text
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_deposit_invoice_doc_number ON deposit_invoice (entity_id, doc_number);
CREATE INDEX IF NOT EXISTS ix_deposit_invoice_dossier ON deposit_invoice (dossier_id);
CREATE INDEX IF NOT EXISTS ix_deposit_invoice_client ON deposit_invoice (client_id);
CREATE INDEX IF NOT EXISTS ix_deposit_invoice_quotation ON deposit_invoice (quotation_id);

ALTER TABLE advance ADD COLUMN IF NOT EXISTS deposit_invoice_id uuid;
CREATE INDEX IF NOT EXISTS ix_advance_deposit_invoice ON advance (deposit_invoice_id);
ALTER TABLE payment_proof ADD COLUMN IF NOT EXISTS advance_id uuid;

COMMENT ON TABLE deposit_invoice IS
  'The paper that asks a client for a deposit on one operations file (15978). It books nothing; the money recorded on it is in advance.';
COMMENT ON COLUMN deposit_invoice.service_amount IS
  'The part that pays for our services, their VAT in it, as worked out the day it was issued.';
COMMENT ON COLUMN deposit_invoice.vat_counted IS
  'Whether the company counted VAT on its deposits that day: the paper says when the VAT on the services is declared.';
COMMENT ON COLUMN deposit_invoice.pay_to_account IS
  'The account it asks to be paid into, as it stood the day it was issued: {account}, null inside when there was none.';
COMMENT ON COLUMN advance.deposit_invoice_id IS
  'The deposit invoice this money was paid on (15978). Null on a deposit recorded before there were any.';
COMMENT ON COLUMN payment_proof.advance_id IS
  'The deposit recorded from this proof (15978), when it was not for an invoice.';

-- DOWN
-- ALTER TABLE payment_proof DROP COLUMN IF EXISTS advance_id;
-- DROP INDEX IF EXISTS ix_advance_deposit_invoice;
-- ALTER TABLE advance DROP COLUMN IF EXISTS deposit_invoice_id;
-- DROP TABLE IF EXISTS deposit_invoice;
