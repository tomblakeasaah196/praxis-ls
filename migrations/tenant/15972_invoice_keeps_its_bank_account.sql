-- ============================================================================
-- TENANT DB: 15972 An invoice keeps the bank account it asks to be paid into.
--
-- Depends on: 0230 (invoice).
--
-- WHY. An invoice printed the company's main account whatever its currency, and
-- a closed one too. It now prints an open account, in its own currency first, as
-- the client portal does. A paper a client already holds must not change when an
-- account is opened or closed after it, so an invoice keeps the account the day
-- it is issued.
--
--   invoice.pay_to_account   { "account": {...} } as it was printed, with null
--                            inside when the company had no account to pay into.
--                            NULL on a draft, on a credit note, and on an invoice
--                            issued before this: that one reads as it always did.
--
-- DATA. None is touched.
-- ============================================================================

ALTER TABLE invoice ADD COLUMN IF NOT EXISTS pay_to_account jsonb;

COMMENT ON COLUMN invoice.pay_to_account IS
  'The bank account the invoice asks to be paid into, as it was the day it was issued (15972).';

-- DOWN
-- ALTER TABLE invoice DROP COLUMN IF EXISTS pay_to_account;
