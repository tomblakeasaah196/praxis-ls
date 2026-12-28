-- ============================================================================
-- TENANT DB: 15975 The VAT on a client's deposit (BIL-03).
--
-- Depends on: 0230 (advance, invoice), 0110 (corporate_entity).
--
-- WHY. A deposit was booked whole on the client's advance account, with no VAT,
-- even when it paid for our own services. The VAT on a service is due when the
-- money for it arrives. A deposit pays the disbursements of its file first,
-- which carry no VAT, then the services with theirs.
--
--   corporate_entity.deposit_vat   whether this company counts VAT on the
--                                  deposits it receives. Off until somebody
--                                  turns it on: nothing changes before that.
--   advance.disbursement_amount    the part that pays for disbursements.
--   advance.service_amount         the part that pays for services, their VAT
--                                  included.
--   advance.vat_amount             the VAT in that part, declared the day the
--                                  money arrived.
--   advance.service_applied        how much of the services part the invoices
--                                  have taken off, so its VAT comes off with it.
--   invoice.advance_vat            the VAT in the advance this invoice took off,
--                                  already declared. Kept, because it prints.
--
-- Plain columns, no check on a table older than 13791, which would stop a new
-- company's sandbox from being built.
--
-- DATA. None is touched: the deposits recorded before carry no VAT, as booked.
-- ============================================================================

ALTER TABLE corporate_entity
  ADD COLUMN IF NOT EXISTS deposit_vat boolean NOT NULL DEFAULT false;
ALTER TABLE advance
  ADD COLUMN IF NOT EXISTS disbursement_amount numeric(18,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS service_amount numeric(18,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS vat_amount numeric(18,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS service_applied numeric(18,2) NOT NULL DEFAULT 0;
ALTER TABLE invoice
  ADD COLUMN IF NOT EXISTS advance_vat numeric(18,2) NOT NULL DEFAULT 0;

COMMENT ON COLUMN corporate_entity.deposit_vat IS
  'Whether this company counts VAT on the deposits it receives (15975): disbursements first, then services with their VAT.';
COMMENT ON COLUMN advance.disbursement_amount IS
  'The part of the deposit that pays for disbursements (15975). 0 when it was recorded with no VAT counted.';
COMMENT ON COLUMN advance.service_amount IS
  'The part of the deposit that pays for services, their VAT included (15975). 0 when it covers disbursements only, or was recorded with no VAT.';
COMMENT ON COLUMN advance.vat_amount IS
  'The VAT in service_amount, declared when the money arrived (15975).';
COMMENT ON COLUMN advance.service_applied IS
  'How much of service_amount the invoices have taken off (15975).';
COMMENT ON COLUMN invoice.advance_vat IS
  'The VAT already declared on the deposits this invoice took off (15975).';

-- DOWN
-- ALTER TABLE invoice DROP COLUMN IF EXISTS advance_vat;
-- ALTER TABLE advance DROP COLUMN IF EXISTS service_applied;
-- ALTER TABLE advance DROP COLUMN IF EXISTS vat_amount;
-- ALTER TABLE advance DROP COLUMN IF EXISTS service_amount;
-- ALTER TABLE advance DROP COLUMN IF EXISTS disbursement_amount;
-- ALTER TABLE corporate_entity DROP COLUMN IF EXISTS deposit_vat;
