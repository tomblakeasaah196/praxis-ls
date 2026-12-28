-- ============================================================================
-- TENANT DB: 15976 The deposit a pro forma asks for (BIL-01).
--
-- Depends on: 0345 (quotation).
--
-- WHY. An accepted quotation prints as a pro forma: the same lines under the
-- same number, the account to pay into, and the deposit asked for. The deposit
-- is agreed after the client's yes, so it is kept beside the quotation and not
-- among what the client accepted, and no signature covers it.
--
--   quotation.deposit_basis      PERCENT, AMOUNT, DISBURSEMENTS, TOTAL or
--                                TO_DISCUSS (packages/shared
--                                rules/deposit-asked.js). Empty until somebody
--                                chooses.
--   quotation.deposit_value      the percentage or the amount typed, in the
--                                quotation's own currency. Empty for the others:
--                                what they come to is read from the lines.
--   quotation.deposit_asked_at   when it was last changed: the date of the paper.
--
-- Plain columns, no check on a table older than 13791, which would stop a new
-- company's sandbox from being built.
--
-- DATA. None is touched. An accepted quotation from before has no deposit
-- chosen, and its pro forma says it is to be discussed.
-- ============================================================================

ALTER TABLE quotation
  ADD COLUMN IF NOT EXISTS deposit_basis text,
  ADD COLUMN IF NOT EXISTS deposit_value numeric(18,2),
  ADD COLUMN IF NOT EXISTS deposit_asked_at timestamptz;

COMMENT ON COLUMN quotation.deposit_basis IS
  'What the pro forma asks for: PERCENT, AMOUNT, DISBURSEMENTS, TOTAL or TO_DISCUSS (packages/shared rules/deposit-asked.js). Null until chosen.';

-- DOWN
-- ALTER TABLE quotation
--   DROP COLUMN IF EXISTS deposit_asked_at,
--   DROP COLUMN IF EXISTS deposit_value,
--   DROP COLUMN IF EXISTS deposit_basis;
