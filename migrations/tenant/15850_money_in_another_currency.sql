-- ============================================================================
-- TENANT DB: 15850 money moved in another currency keeps both its amounts.
--
-- ── DEPENDENCIES ───────────────────────────────────────────────────────────
-- 0230   payment_receipt, advance, regie_advance
-- 0498   cash_request_payment
-- 0220   debt_engagement, journal_entry
--
-- ── WHY ────────────────────────────────────────────────────────────────────
-- The books are in francs (E2E-95). A payment of 5,000 euros was posted as
-- 5,000 francs, because nothing kept what the amount was worth, nor what had
-- really left an account held in another currency. Each movement of money now
-- keeps:
--
--   cash_request_payment.account_amount   what left the paying account, in
--                                         that account's own currency
--   cash_request_payment.amount_xaf       the francs it was worth that day
--   payment_receipt.account_amount        what the client's transfer brought
--   advance.account_amount                in, in the account's own currency
--   debt_engagement.drawdown_entry_id     the entry that brought a loan in:
--                                         its repayments leave the books at
--                                         the francs it was booked at
--
-- ── THE 13791 RULE ─────────────────────────────────────────────────────────
-- Existing tables gain PLAIN columns only.
--
-- ── DATA ───────────────────────────────────────────────────────────────────
-- None is touched. NULL on an older row means what it always did: the money
-- moved in francs, so the row's own amount says it all.
--
-- DOWN
-- ALTER TABLE debt_engagement DROP COLUMN IF EXISTS drawdown_entry_id;
-- ALTER TABLE advance DROP COLUMN IF EXISTS account_amount;
-- ALTER TABLE payment_receipt DROP COLUMN IF EXISTS account_amount;
-- ALTER TABLE cash_request_payment DROP COLUMN IF EXISTS amount_xaf;
-- ALTER TABLE cash_request_payment DROP COLUMN IF EXISTS account_amount;
--
-- ── VERIFY ─────────────────────────────────────────────────────────────────
-- 5 rows:
-- SELECT table_name, column_name FROM information_schema.columns
--  WHERE table_schema = current_schema()
--    AND (table_name, column_name) IN (('cash_request_payment', 'account_amount'),
--        ('cash_request_payment', 'amount_xaf'), ('payment_receipt', 'account_amount'),
--        ('advance', 'account_amount'), ('debt_engagement', 'drawdown_entry_id'));
-- ============================================================================

ALTER TABLE cash_request_payment ADD COLUMN IF NOT EXISTS account_amount numeric(18,2);
ALTER TABLE cash_request_payment ADD COLUMN IF NOT EXISTS amount_xaf numeric(18,2);
ALTER TABLE payment_receipt ADD COLUMN IF NOT EXISTS account_amount numeric(18,2);
ALTER TABLE advance ADD COLUMN IF NOT EXISTS account_amount numeric(18,2);
ALTER TABLE debt_engagement ADD COLUMN IF NOT EXISTS drawdown_entry_id uuid;

COMMENT ON COLUMN cash_request_payment.account_amount IS
  'What left the paying account, in that account''s own currency (15850). NULL on a payment recorded before: the amount itself.';
COMMENT ON COLUMN cash_request_payment.amount_xaf IS
  'What the payment was worth in francs the day the money left (15850). NULL on a payment recorded before.';
COMMENT ON COLUMN payment_receipt.account_amount IS
  'What reached the account, in that account''s own currency; `amount` is what it settles, in francs (15850). NULL when the two are one figure.';
COMMENT ON COLUMN advance.account_amount IS
  'What reached the account, in that account''s own currency; `amount` is the client''s advance, in francs (15850). NULL when the two are one figure.';
COMMENT ON COLUMN debt_engagement.drawdown_entry_id IS
  'The entry that brought the loan into the books (15850). NULL for a loan whose money came in before, or outside the app.';
