-- ============================================================================
-- TENANT DB: 16320 The money of a receipt follows its invoice (INV-54).
--
-- Depends on: 0230 (payment_allocation).
--
-- WHY. A receipt was set on the invoice it paid once, for good. Its invoice
-- credited in full and made again, the money stayed on the credited one: the
-- new invoice asked for what the client had paid already, while their account
-- said the truth.
--
--   payment_allocation.amount    is what the receipt pays on the invoice today,
--                                as it always was. A credit note lowers it by
--                                what the invoice no longer needs.
--   payment_allocation.released  what credit notes took off it since, so
--                                `amount + released` is what was put on it. The
--                                same file's invoices use that money first.
--   payment_allocation.on_issue  the part that was there the day the invoice was
--                                issued: what its paper takes off, whatever
--                                happens to the receipt later.
--
-- DATA. None is touched: nothing was released before, and no paper said it.
-- ============================================================================

ALTER TABLE payment_allocation ADD COLUMN IF NOT EXISTS released numeric(18,2) NOT NULL DEFAULT 0;
ALTER TABLE payment_allocation ADD COLUMN IF NOT EXISTS on_issue numeric(18,2) NOT NULL DEFAULT 0;

COMMENT ON COLUMN payment_allocation.released IS
  'What credit notes took off this allocation since (16320): it is on the receipt again, for the same file''s invoices first.';
COMMENT ON COLUMN payment_allocation.on_issue IS
  'What of it was on the invoice the day it was issued (16320): the invoice''s paper takes it off, like a deposit.';

-- DOWN
-- ALTER TABLE payment_allocation DROP COLUMN IF EXISTS on_issue;
-- ALTER TABLE payment_allocation DROP COLUMN IF EXISTS released;
