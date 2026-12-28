-- ============================================================================
-- TENANT DB: 16102 A loan is repaid (tracker rows BIL-11 and BIL-09).
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- A repayment was only ever money: a payment request paid it, or a borrower's
-- money came in. A debt also ends without money moving. A discounted bill is
-- paid to the bank by the client who owed it; a borrower's debt is taken off
-- what we owe him; a lender gives up what is left. The other side of that entry
-- is an account a person names.
--
-- ── WHAT IT DOES ────────────────────────────────────────────────────────────
--   1. debt_repayment.counterpart_account: that account. NULL when money moved.
--   2. debt_repayment.account_amount: what reached an account kept in another
--      currency than the loan, as its bank gave it.
--
-- Adds two empty columns. No row is read or changed.
-- Rerunnable: ADD COLUMN IF NOT EXISTS.
-- ============================================================================

ALTER TABLE debt_repayment ADD COLUMN IF NOT EXISTS counterpart_account text;
COMMENT ON COLUMN debt_repayment.counterpart_account IS
  'What a debt was settled against when no money moved: a client''s account for a discounted bill, a current account. NULL when money was paid or received (16102).';
ALTER TABLE debt_repayment ADD COLUMN IF NOT EXISTS account_amount numeric(18,2);
COMMENT ON COLUMN debt_repayment.account_amount IS
  'What reached our account, in the account''s own currency, when it is not the loan''s. NULL: the rate of that day (16102).';
COMMENT ON COLUMN debt_repayment.amount IS
  'Principal and interest together. Known before its two parts while it waits for approval, which splits it (16102).';

-- DOWN
-- ALTER TABLE debt_repayment DROP COLUMN IF EXISTS account_amount;
-- ALTER TABLE debt_repayment DROP COLUMN IF EXISTS counterpart_account;
