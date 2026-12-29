-- ============================================================================
-- TENANT DB: 16310 A loan paid out in parts, its penalties, and what two people
-- decide on it (tracker rows INV-37, INV-38 and INV-39).
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- A loan we grant may leave our account in several parts. It is a loan of what
-- has really left, so what was approved is kept beside it.
--
-- A penalty for paying late is paid with the payment it belongs to. It pays
-- none of the repayment table, so each payment says how much of its interest
-- was penalties.
--
-- A penalty and a new rate change what is owed. One person records them and
-- another approves them; until then they wait here and nothing is owed.
--
-- ── WHAT IT DOES ────────────────────────────────────────────────────────────
--   1. debt_engagement.agreed_principal: the amount approved, for a loan whose
--      money leaves in several parts. NULL when it left, or came in, at once.
--   2. debt_repayment.penalty_part: the penalties in its interest_part. 0 on
--      every payment already recorded.
--   3. debt_change: a penalty or a new rate, and who decided it. Empty.
--
-- No row is read or changed.
-- Rerunnable: ADD COLUMN IF NOT EXISTS, CREATE TABLE and INDEX IF NOT EXISTS.
-- ============================================================================

ALTER TABLE debt_engagement ADD COLUMN IF NOT EXISTS agreed_principal numeric(18,2);
COMMENT ON COLUMN debt_engagement.agreed_principal IS
  'The amount approved, for a loan we grant whose money leaves in several parts: principal is then what has left so far. NULL when it moved at once (16310).';

ALTER TABLE debt_repayment ADD COLUMN IF NOT EXISTS penalty_part numeric(18,2) NOT NULL DEFAULT 0;
COMMENT ON COLUMN debt_repayment.penalty_part IS
  'Of interest_part, what paid penalties. It pays no line of the repayment table (16310).';

CREATE TABLE IF NOT EXISTS debt_change (
  debt_change_id     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  debt_engagement_id uuid NOT NULL REFERENCES debt_engagement(debt_engagement_id) ON DELETE CASCADE,
  kind               text NOT NULL CHECK (kind IN ('PENALTY', 'RATE')),
  -- The day a penalty is charged, or the day a new rate starts.
  on_day             date NOT NULL,
  amount             numeric(18,2) CHECK (amount IS NULL OR amount > 0),
  rate               numeric(9,4) CHECK (rate IS NULL OR rate >= 0),
  note               text,
  status             text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
  created_by         uuid REFERENCES app_user(user_id),
  created_at         timestamptz NOT NULL DEFAULT now(),
  decided_by         uuid REFERENCES app_user(user_id),
  decided_at         timestamptz,
  decision_note      text,
  CONSTRAINT chk_debt_change_says_what CHECK ((kind = 'PENALTY') = (amount IS NOT NULL) AND (kind = 'RATE') = (rate IS NOT NULL))
);
COMMENT ON TABLE debt_change IS
  'A penalty added to a loan, or its new rate: recorded by one person, approved by another, and only then owed (16310).';
CREATE INDEX IF NOT EXISTS ix_debt_change_loan ON debt_change (debt_engagement_id);
CREATE INDEX IF NOT EXISTS ix_debt_change_created_by ON debt_change (created_by);
CREATE INDEX IF NOT EXISTS ix_debt_change_decided_by ON debt_change (decided_by);

-- DOWN
-- DROP TABLE IF EXISTS debt_change;
-- ALTER TABLE debt_repayment DROP COLUMN IF EXISTS penalty_part;
-- ALTER TABLE debt_engagement DROP COLUMN IF EXISTS agreed_principal;
