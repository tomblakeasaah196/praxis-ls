-- ============================================================================
-- TENANT DB: 16100 Loans and bank credits (tracker row BIL-11).
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- A loan was a principal, a yearly rate and two dates. It did not say per month
-- or per year, simple or compound, what fees the bank keeps, what its own
-- repayment table asks, who must be reminded, nor which files used the money.
-- `debt_engagement` stays the loan, whichever way the money goes, and gains
-- what is missing. Everything it is made of has its own table.
--
-- ── WHAT IT ADDS ────────────────────────────────────────────────────────────
--   debt_party            who lends to us, or borrows from us
--   debt_party_account    their own account in the chart, one per heading
--   debt_fee              what a credit costs besides interest
--   debt_schedule_line    the repayment table that is followed: the bank's
--                         once entered, ours until then
--   debt_charge           interest, fees and penalties that entered the books;
--                         one interest charge per loan and day, whatever runs
--   debt_reminder         when to be reminded; debt_reminder_person who;
--                         debt_reminder_sent what went out already
--   debt_file_share       how much of the loan each operations file used
--   debt_rate_change      a rate that changed, and from which day
--
-- ── THE 13791 RULE ──────────────────────────────────────────────────────────
-- `debt_engagement` and `debt_repayment` exist, so they gain PLAIN columns and
-- lose the two CHECKs that named three kinds of lender and three statuses. The
-- vocabularies are held by @praxis/shared (rules/loan.js, schemas/financing.js),
-- which the service and the screen both read. The new tables carry their own
-- constraints.
--
-- ── DATA ────────────────────────────────────────────────────────────────────
-- None is written. The defaults say what a row already meant: borrowed, a
-- yearly rate, monthly instalments.
--
-- Rerunnable: IF NOT EXISTS, IF EXISTS, CREATE OR REPLACE. Not destructive.
-- ============================================================================

-- ── 1. Who lends, or borrows ─────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS debt_party (
  debt_party_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind          text NOT NULL CHECK (kind IN ('BANK', 'DIRECTOR', 'RELATED', 'TONTINE', 'OTHER')),
  name          text NOT NULL CHECK (btrim(name) <> ''),
  contact_name  text,
  phone         text,
  email         text,
  notes         text,
  is_active     boolean NOT NULL DEFAULT true,
  created_by    uuid REFERENCES app_user(user_id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_debt_party_name ON debt_party (kind, lower(btrim(name)));
CREATE INDEX IF NOT EXISTS ix_debt_party_created_by ON debt_party (created_by);
CREATE OR REPLACE TRIGGER trg_debt_party_updated
  BEFORE UPDATE ON debt_party FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- `role` is the ('finance','accounts') role whose account it was opened under.
CREATE TABLE IF NOT EXISTS debt_party_account (
  debt_party_id uuid NOT NULL REFERENCES debt_party(debt_party_id) ON DELETE RESTRICT,
  role          text NOT NULL,
  coa_code      text NOT NULL REFERENCES chart_of_accounts(code),
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (debt_party_id, role)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_debt_party_account_code ON debt_party_account (coa_code);

-- ── 2. The loan ──────────────────────────────────────────────────────────────
ALTER TABLE debt_engagement DROP CONSTRAINT IF EXISTS debt_engagement_lender_kind_check;
ALTER TABLE debt_engagement DROP CONSTRAINT IF EXISTS debt_engagement_status_check;

ALTER TABLE debt_engagement ADD COLUMN IF NOT EXISTS doc_number          text;
ALTER TABLE debt_engagement ADD COLUMN IF NOT EXISTS direction           text NOT NULL DEFAULT 'BORROWED';
ALTER TABLE debt_engagement ADD COLUMN IF NOT EXISTS facility            text NOT NULL DEFAULT 'TERM_LOAN';
ALTER TABLE debt_engagement ADD COLUMN IF NOT EXISTS party_id            uuid;
ALTER TABLE debt_engagement ADD COLUMN IF NOT EXISTS line_id             uuid;
ALTER TABLE debt_engagement ADD COLUMN IF NOT EXISTS origin              text NOT NULL DEFAULT 'NEW';
ALTER TABLE debt_engagement ADD COLUMN IF NOT EXISTS treasury_account_id uuid;
ALTER TABLE debt_engagement ADD COLUMN IF NOT EXISTS counterpart_account text;
-- Interest.
ALTER TABLE debt_engagement ADD COLUMN IF NOT EXISTS rate_period         text NOT NULL DEFAULT 'YEAR';
ALTER TABLE debt_engagement ADD COLUMN IF NOT EXISTS interest_method     text NOT NULL DEFAULT 'SIMPLE';
ALTER TABLE debt_engagement ADD COLUMN IF NOT EXISTS day_basis           text NOT NULL DEFAULT 'MONTH';
ALTER TABLE debt_engagement ADD COLUMN IF NOT EXISTS interest_on         text NOT NULL DEFAULT 'BALANCE';
ALTER TABLE debt_engagement ADD COLUMN IF NOT EXISTS penalty_rate        numeric(9,4);
ALTER TABLE debt_engagement ADD COLUMN IF NOT EXISTS early_fee_percent   numeric(9,4);
-- Repayment.
ALTER TABLE debt_engagement ADD COLUMN IF NOT EXISTS plan                text NOT NULL DEFAULT 'EQUAL';
ALTER TABLE debt_engagement ADD COLUMN IF NOT EXISTS payment_every       text NOT NULL DEFAULT 'MONTH';
ALTER TABLE debt_engagement ADD COLUMN IF NOT EXISTS grace_months        integer NOT NULL DEFAULT 0;
ALTER TABLE debt_engagement ADD COLUMN IF NOT EXISTS first_payment_on    date;
ALTER TABLE debt_engagement ADD COLUMN IF NOT EXISTS down_payment        numeric(18,2) NOT NULL DEFAULT 0;
ALTER TABLE debt_engagement ADD COLUMN IF NOT EXISTS residual_amount     numeric(18,2) NOT NULL DEFAULT 0;
ALTER TABLE debt_engagement ADD COLUMN IF NOT EXISTS instalment_fee      numeric(18,2) NOT NULL DEFAULT 0;
ALTER TABLE debt_engagement ADD COLUMN IF NOT EXISTS schedule_source     text NOT NULL DEFAULT 'OURS';
ALTER TABLE debt_engagement ADD COLUMN IF NOT EXISTS bank_debits         boolean NOT NULL DEFAULT false;
-- What it is for.
ALTER TABLE debt_engagement ADD COLUMN IF NOT EXISTS purpose             text;
ALTER TABLE debt_engagement ADD COLUMN IF NOT EXISTS bank_reference      text;
ALTER TABLE debt_engagement ADD COLUMN IF NOT EXISTS invoice_id          uuid;
ALTER TABLE debt_engagement ADD COLUMN IF NOT EXISTS guarantee_kind      text;
ALTER TABLE debt_engagement ADD COLUMN IF NOT EXISTS beneficiary         text;
ALTER TABLE debt_engagement ADD COLUMN IF NOT EXISTS securities          text;
ALTER TABLE debt_engagement ADD COLUMN IF NOT EXISTS notes               text;
-- Its life. `drawdown_entry_id` is the entry that brought the money in, or out.
ALTER TABLE debt_engagement ADD COLUMN IF NOT EXISTS received_on         date;
ALTER TABLE debt_engagement ADD COLUMN IF NOT EXISTS created_by          uuid;
ALTER TABLE debt_engagement ADD COLUMN IF NOT EXISTS submitted_at        timestamptz;
ALTER TABLE debt_engagement ADD COLUMN IF NOT EXISTS decided_by          uuid;
ALTER TABLE debt_engagement ADD COLUMN IF NOT EXISTS decided_at          timestamptz;
ALTER TABLE debt_engagement ADD COLUMN IF NOT EXISTS decision_note       text;
ALTER TABLE debt_engagement ADD COLUMN IF NOT EXISTS closed_on           date;
ALTER TABLE debt_engagement ADD COLUMN IF NOT EXISTS updated_at          timestamptz NOT NULL DEFAULT now();

CREATE UNIQUE INDEX IF NOT EXISTS uq_debt_engagement_doc_number ON debt_engagement (doc_number) WHERE doc_number IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_debt_engagement_status ON debt_engagement (status, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_debt_engagement_party ON debt_engagement (party_id);
CREATE INDEX IF NOT EXISTS ix_debt_engagement_line ON debt_engagement (line_id) WHERE line_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_debt_engagement_treasury ON debt_engagement (treasury_account_id) WHERE treasury_account_id IS NOT NULL;
CREATE OR REPLACE TRIGGER trg_debt_engagement_updated
  BEFORE UPDATE ON debt_engagement FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMENT ON TABLE debt_engagement IS
  'A loan or a bank credit (MOD-53): borrowed or lent. Vocabularies in @praxis/shared rules/loan.js and schemas/loan.js (16100, 13791). Balances are never stored: they are its principal, less debt_repayment, plus debt_charge.';
COMMENT ON COLUMN debt_engagement.status IS
  'PENDING (waits for approval), APPROVED (the money has not moved yet), ACTIVE, SETTLED, REJECTED, CANCELLED (16100). Held by schemas/loan.js.';
COMMENT ON COLUMN debt_engagement.interest_on IS
  'TABLE: each month takes its part of what the repayment table asks, as a bank counts. BALANCE: the rate on what is still owed that day (16100).';
COMMENT ON COLUMN debt_engagement.schedule_source IS
  'OURS until the bank''s own repayment table is entered, then BANK, which is the one followed (16100).';
COMMENT ON COLUMN debt_engagement.line_id IS
  'The credit line this loan draws on. What is left on the line is its ceiling less the principal its drawings still owe (16100).';
COMMENT ON COLUMN debt_engagement.counterpart_account IS
  'What the loan''s entry debits when no money comes in: the asset of a lease, or the account an opening balance sits on (16100).';

-- ── 3. Fees ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS debt_fee (
  debt_fee_id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  debt_engagement_id uuid NOT NULL REFERENCES debt_engagement(debt_engagement_id) ON DELETE CASCADE,
  kind               text NOT NULL CHECK (kind IN ('ARRANGEMENT', 'COMMITMENT', 'INSURANCE', 'GUARANTEE', 'APPRAISAL', 'RENEWAL', 'OTHER')),
  label              text,
  basis              text NOT NULL DEFAULT 'AMOUNT' CHECK (basis IN ('AMOUNT', 'LOAN', 'LIMIT', 'UNUSED')),
  percent            numeric(9,4) CHECK (percent IS NULL OR percent >= 0),
  minimum            numeric(18,2) NOT NULL DEFAULT 0 CHECK (minimum >= 0),
  amount             numeric(18,2) NOT NULL DEFAULT 0 CHECK (amount >= 0),
  -- WITHHELD: the bank keeps it back from the money. APART: it is paid on its own.
  taken              text NOT NULL DEFAULT 'WITHHELD' CHECK (taken IN ('WITHHELD', 'APART')),
  every              text NOT NULL DEFAULT 'ONCE' CHECK (every IN ('ONCE', 'MONTH', 'QUARTER', 'HALF_YEAR', 'YEAR')),
  first_due_on       date,
  created_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_debt_fee_withheld_once CHECK (taken = 'APART' OR every = 'ONCE')
);
CREATE INDEX IF NOT EXISTS ix_debt_fee_loan ON debt_fee (debt_engagement_id);

-- ── 4. The repayment table that is followed ──────────────────────────────────
CREATE TABLE IF NOT EXISTS debt_schedule_line (
  debt_schedule_line_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  debt_engagement_id    uuid NOT NULL REFERENCES debt_engagement(debt_engagement_id) ON DELETE CASCADE,
  line_no               integer NOT NULL CHECK (line_no > 0),
  due_on                date NOT NULL,
  principal             numeric(18,2) NOT NULL DEFAULT 0 CHECK (principal >= 0),
  interest              numeric(18,2) NOT NULL DEFAULT 0 CHECK (interest >= 0),
  fees                  numeric(18,2) NOT NULL DEFAULT 0 CHECK (fees >= 0),
  -- What our own arithmetic gives for the same line, to show a difference.
  our_principal         numeric(18,2),
  our_interest          numeric(18,2),
  -- The payment request prepared for it.
  cash_request_id       uuid REFERENCES cash_request(cash_request_id),
  created_at            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_debt_schedule_line UNIQUE (debt_engagement_id, line_no) DEFERRABLE INITIALLY IMMEDIATE
);
CREATE INDEX IF NOT EXISTS ix_debt_schedule_line_due ON debt_schedule_line (due_on);
CREATE INDEX IF NOT EXISTS ix_debt_schedule_line_request ON debt_schedule_line (cash_request_id) WHERE cash_request_id IS NOT NULL;

-- ── 5. What entered the books besides the money itself ───────────────────────
CREATE TABLE IF NOT EXISTS debt_charge (
  debt_charge_id     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  debt_engagement_id uuid NOT NULL REFERENCES debt_engagement(debt_engagement_id) ON DELETE RESTRICT,
  -- INTEREST is one month's, dated the day it falls due. CORRECTION puts it
  -- right after a repayment recorded late, up or down.
  kind               text NOT NULL CHECK (kind IN ('INTEREST', 'CORRECTION', 'PENALTY', 'FEE')),
  charged_on         date NOT NULL,
  amount             numeric(18,2) NOT NULL CHECK (amount <> 0),
  -- Added to what is owed (interest, a penalty), or paid on its own (a fee).
  owed               boolean NOT NULL DEFAULT true,
  debt_fee_id        uuid REFERENCES debt_fee(debt_fee_id) ON DELETE SET NULL,
  -- NULL while the payment request that pays it is not paid.
  entry_id           uuid REFERENCES journal_entry(entry_id),
  cash_request_id    uuid REFERENCES cash_request(cash_request_id),
  -- The day it is dated in the books, when its own month was closed already.
  booked_on          date,
  note               text,
  created_by         uuid REFERENCES app_user(user_id),
  created_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_debt_charge_sign CHECK (amount > 0 OR kind = 'CORRECTION')
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_debt_charge_interest_day ON debt_charge (debt_engagement_id, charged_on) WHERE kind = 'INTEREST';
CREATE UNIQUE INDEX IF NOT EXISTS uq_debt_charge_fee ON debt_charge (debt_fee_id, charged_on) WHERE debt_fee_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_debt_charge_loan ON debt_charge (debt_engagement_id, charged_on);
CREATE INDEX IF NOT EXISTS ix_debt_charge_entry ON debt_charge (entry_id);
CREATE INDEX IF NOT EXISTS ix_debt_charge_request ON debt_charge (cash_request_id) WHERE cash_request_id IS NOT NULL;

-- ── 6. Repayments ────────────────────────────────────────────────────────────
ALTER TABLE debt_repayment ADD COLUMN IF NOT EXISTS fee_part              numeric(18,2) NOT NULL DEFAULT 0;
ALTER TABLE debt_repayment ADD COLUMN IF NOT EXISTS status                text NOT NULL DEFAULT 'POSTED';
ALTER TABLE debt_repayment ADD COLUMN IF NOT EXISTS amount                numeric(18,2);
ALTER TABLE debt_repayment ADD COLUMN IF NOT EXISTS debt_schedule_line_id uuid;
ALTER TABLE debt_repayment ADD COLUMN IF NOT EXISTS cash_request_id       uuid;
ALTER TABLE debt_repayment ADD COLUMN IF NOT EXISTS treasury_account_id   uuid;
ALTER TABLE debt_repayment ADD COLUMN IF NOT EXISTS note                  text;
ALTER TABLE debt_repayment ADD COLUMN IF NOT EXISTS created_by            uuid;
ALTER TABLE debt_repayment ADD COLUMN IF NOT EXISTS decided_by            uuid;
ALTER TABLE debt_repayment ADD COLUMN IF NOT EXISTS decided_at            timestamptz;
ALTER TABLE debt_repayment ADD COLUMN IF NOT EXISTS decision_note         text;
ALTER TABLE debt_repayment ADD COLUMN IF NOT EXISTS created_at            timestamptz NOT NULL DEFAULT now();
CREATE INDEX IF NOT EXISTS ix_debt_repayment_line ON debt_repayment (debt_schedule_line_id) WHERE debt_schedule_line_id IS NOT NULL;
COMMENT ON COLUMN debt_repayment.status IS
  'POSTED, or for money a borrower pays back to us: PENDING until approved, REJECTED. Only POSTED counts (16100).';
COMMENT ON COLUMN debt_repayment.amount IS
  'What a borrower paid back, before approval splits it into interest and principal. NULL when a payment request paid it (16100).';

-- ── 7. Reminders ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS debt_reminder (
  debt_reminder_id   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  debt_engagement_id uuid NOT NULL REFERENCES debt_engagement(debt_engagement_id) ON DELETE CASCADE,
  -- BEFORE each payment, ON the day, LATE every day until it is paid, or on a DATE of its own.
  timing             text NOT NULL CHECK (timing IN ('BEFORE', 'ON', 'LATE', 'DATE')),
  days_before        integer CHECK (days_before IS NULL OR days_before BETWEEN 1 AND 365),
  remind_on          date,
  note               text,
  -- Only these people. NULL is everyone picked for the loan.
  user_ids           uuid[],
  created_by         uuid REFERENCES app_user(user_id),
  created_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_debt_reminder_before CHECK ((timing = 'BEFORE') = (days_before IS NOT NULL)),
  CONSTRAINT chk_debt_reminder_date CHECK ((timing = 'DATE') = (remind_on IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS ix_debt_reminder_loan ON debt_reminder (debt_engagement_id);
CREATE INDEX IF NOT EXISTS ix_debt_reminder_date ON debt_reminder (remind_on) WHERE remind_on IS NOT NULL;

CREATE TABLE IF NOT EXISTS debt_reminder_person (
  debt_engagement_id uuid NOT NULL REFERENCES debt_engagement(debt_engagement_id) ON DELETE CASCADE,
  user_id            uuid NOT NULL REFERENCES app_user(user_id) ON DELETE CASCADE,
  added_at           timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (debt_engagement_id, user_id)
);
CREATE INDEX IF NOT EXISTS ix_debt_reminder_person_user ON debt_reminder_person (user_id);

-- `reminder_key` names what was reminded and when, so a job that runs twice sends once.
CREATE TABLE IF NOT EXISTS debt_reminder_sent (
  debt_engagement_id uuid NOT NULL REFERENCES debt_engagement(debt_engagement_id) ON DELETE CASCADE,
  reminder_key       text NOT NULL,
  sent_to            integer NOT NULL DEFAULT 0,
  sent_at            timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (debt_engagement_id, reminder_key)
);

-- ── 8. The files that used the money ─────────────────────────────────────────
CREATE TABLE IF NOT EXISTS debt_file_share (
  debt_engagement_id uuid NOT NULL REFERENCES debt_engagement(debt_engagement_id) ON DELETE CASCADE,
  dossier_id         uuid NOT NULL REFERENCES dossier(dossier_id),
  amount_used        numeric(18,2) NOT NULL CHECK (amount_used > 0),
  created_by         uuid REFERENCES app_user(user_id),
  created_at         timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (debt_engagement_id, dossier_id)
);
CREATE INDEX IF NOT EXISTS ix_debt_file_share_dossier ON debt_file_share (dossier_id);

-- ── 9. A rate that changes ───────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS debt_rate_change (
  debt_rate_change_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  debt_engagement_id  uuid NOT NULL REFERENCES debt_engagement(debt_engagement_id) ON DELETE CASCADE,
  from_on             date NOT NULL,
  rate                numeric(9,4) NOT NULL CHECK (rate >= 0),
  note                text,
  created_by          uuid REFERENCES app_user(user_id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_debt_rate_change UNIQUE (debt_engagement_id, from_on)
);

-- DOWN
-- DROP TABLE IF EXISTS debt_rate_change, debt_file_share, debt_reminder_sent, debt_reminder_person,
--   debt_reminder, debt_charge, debt_schedule_line, debt_fee;
-- ALTER TABLE debt_repayment
--   DROP COLUMN IF EXISTS created_at, DROP COLUMN IF EXISTS decision_note, DROP COLUMN IF EXISTS decided_at,
--   DROP COLUMN IF EXISTS decided_by, DROP COLUMN IF EXISTS created_by, DROP COLUMN IF EXISTS note,
--   DROP COLUMN IF EXISTS treasury_account_id, DROP COLUMN IF EXISTS cash_request_id,
--   DROP COLUMN IF EXISTS debt_schedule_line_id, DROP COLUMN IF EXISTS amount, DROP COLUMN IF EXISTS status,
--   DROP COLUMN IF EXISTS fee_part;
-- DROP TRIGGER IF EXISTS trg_debt_engagement_updated ON debt_engagement;
-- ALTER TABLE debt_engagement
--   DROP COLUMN IF EXISTS updated_at, DROP COLUMN IF EXISTS closed_on, DROP COLUMN IF EXISTS decision_note,
--   DROP COLUMN IF EXISTS decided_at, DROP COLUMN IF EXISTS decided_by, DROP COLUMN IF EXISTS submitted_at,
--   DROP COLUMN IF EXISTS created_by, DROP COLUMN IF EXISTS received_on, DROP COLUMN IF EXISTS notes,
--   DROP COLUMN IF EXISTS securities, DROP COLUMN IF EXISTS beneficiary, DROP COLUMN IF EXISTS guarantee_kind,
--   DROP COLUMN IF EXISTS invoice_id, DROP COLUMN IF EXISTS bank_reference, DROP COLUMN IF EXISTS purpose,
--   DROP COLUMN IF EXISTS bank_debits, DROP COLUMN IF EXISTS schedule_source, DROP COLUMN IF EXISTS instalment_fee,
--   DROP COLUMN IF EXISTS residual_amount, DROP COLUMN IF EXISTS down_payment, DROP COLUMN IF EXISTS first_payment_on,
--   DROP COLUMN IF EXISTS grace_months, DROP COLUMN IF EXISTS payment_every, DROP COLUMN IF EXISTS plan,
--   DROP COLUMN IF EXISTS early_fee_percent, DROP COLUMN IF EXISTS penalty_rate, DROP COLUMN IF EXISTS interest_on,
--   DROP COLUMN IF EXISTS day_basis, DROP COLUMN IF EXISTS interest_method, DROP COLUMN IF EXISTS rate_period,
--   DROP COLUMN IF EXISTS counterpart_account, DROP COLUMN IF EXISTS treasury_account_id, DROP COLUMN IF EXISTS origin,
--   DROP COLUMN IF EXISTS line_id, DROP COLUMN IF EXISTS party_id, DROP COLUMN IF EXISTS facility,
--   DROP COLUMN IF EXISTS direction, DROP COLUMN IF EXISTS doc_number;
-- DROP TABLE IF EXISTS debt_party_account, debt_party;
-- ALTER TABLE debt_engagement ADD CONSTRAINT debt_engagement_status_check CHECK (status IN ('ACTIVE', 'SETTLED', 'DEFAULTED'));
-- ALTER TABLE debt_engagement ADD CONSTRAINT debt_engagement_lender_kind_check CHECK (lender_kind IN ('BANK', 'THIRD_PARTY', 'DIRECTOR'));
