-- ============================================================================
-- TENANT: 15570 the holder declares, Finance confirms.
--
-- PR 5 of the Transact restructure (#937) let the person holding a cash
-- advance account for it themselves, from My Requests, and every one of those
-- doors POSTED: justifying an overhead request retired the advance, a receipt
-- debited the expense, and returned cash raised a cash box's balance, each on
-- the holder's word, with the receipt optional and the date theirs to pick.
-- An advance becomes spending when receipts justify it (guide §2.2, D6), and
-- that has to be someone other than the person who spent it saying so.
--
-- So the holder now only DECLARES, and Finance confirms. Only the confirmation
-- posts, and the person confirming can be neither the holder nor the person
-- who declared.
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 0342   cash_request
-- 10717  regie_advance, regie_retirement
-- 0230   treasury_account
--
-- ── WHAT IT ADDS ─────────────────────────────────────────────────────────────
--   1. cash_request.justification_submitted_at / _by and
--      justification_returned_at / justification_return_reason: a request's
--      justification waiting for Finance, or sent back with a reason. PLAIN
--      columns (the 13791 rule, tests/unit/migration-constraint-ordering): the
--      request stays DISBURSED or CLOSED_SHORT while it waits, so no status is
--      added, and "waiting" is `justification_submitted_at IS NOT NULL`.
--   2. regie_claim: a receipt or returned cash the holder declares against
--      their advance, PENDING until Finance CONFIRMS it (which writes the
--      regie_retirement and its entry) or RETURNS it with a reason. A NEW
--      table, so its constraints are inline and 13791 never looks at it.
-- ============================================================================

-- ── 1. A request's justification, waiting for Finance ──────────────────────
ALTER TABLE cash_request ADD COLUMN IF NOT EXISTS justification_submitted_at timestamptz;
ALTER TABLE cash_request ADD COLUMN IF NOT EXISTS justification_submitted_by uuid;
ALTER TABLE cash_request ADD COLUMN IF NOT EXISTS justification_returned_at timestamptz;
ALTER TABLE cash_request ADD COLUMN IF NOT EXISTS justification_return_reason text;

COMMENT ON COLUMN cash_request.justification_submitted_at IS
  'The requester submitted what they spent, with receipts, for Finance to check (15570). Nothing is posted until Finance confirms; NULL again once Finance sends it back.';
COMMENT ON COLUMN cash_request.justification_submitted_by IS
  'Who submitted the justification. Held by the service, not a foreign key (13791): the confirmer may not be this person.';
COMMENT ON COLUMN cash_request.justification_return_reason IS
  'Why Finance sent the justification back, shown to the requester until they submit again.';

-- "Justifications to check" is a Finance queue tab, read on every visit.
CREATE INDEX IF NOT EXISTS ix_cash_request_justification_waiting
  ON cash_request (justification_submitted_at)
  WHERE justification_submitted_at IS NOT NULL;

-- ── 2. What a holder declares against their advance ────────────────────────
CREATE TABLE IF NOT EXISTS regie_claim (
  regie_claim_id      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  regie_advance_id    uuid NOT NULL REFERENCES regie_advance(regie_advance_id) ON DELETE CASCADE,
  kind                text NOT NULL CHECK (kind IN ('RECEIPT', 'CASH_RETURN')),
  amount              numeric(18,2) NOT NULL CHECK (amount > 0),
  dossier_id          uuid REFERENCES dossier(dossier_id),
  proof_vault_id      uuid REFERENCES document_vault(doc_id),
  treasury_account_id uuid REFERENCES treasury_account(treasury_account_id),
  memo                text,
  status              text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'CONFIRMED', 'RETURNED')),
  submitted_by        uuid NOT NULL REFERENCES app_user(user_id),
  submitted_at        timestamptz NOT NULL DEFAULT now(),
  decided_by          uuid REFERENCES app_user(user_id),
  decided_at          timestamptz,
  decision_reason     text,
  regie_retirement_id uuid REFERENCES regie_retirement(regie_retirement_id),
  -- A receipt names its file and its document; returned cash names its box.
  CHECK (kind <> 'RECEIPT' OR (dossier_id IS NOT NULL AND proof_vault_id IS NOT NULL)),
  CHECK (kind <> 'CASH_RETURN' OR treasury_account_id IS NOT NULL),
  -- Confirmed means posted, and the retirement is the proof of it.
  CHECK (status <> 'CONFIRMED' OR regie_retirement_id IS NOT NULL),
  CHECK (status <> 'RETURNED' OR decision_reason IS NOT NULL)
);

COMMENT ON TABLE regie_claim IS
  'A receipt or returned cash the holder declared against their own cash advance from My Requests (15570). PENDING posts nothing; Finance CONFIRMS it (writing the regie_retirement and its journal entry) or RETURNS it with a reason. The confirmer is never the holder nor the person who declared.';

CREATE INDEX IF NOT EXISTS ix_regie_claim_advance ON regie_claim (regie_advance_id);
CREATE INDEX IF NOT EXISTS ix_regie_claim_pending ON regie_claim (submitted_at) WHERE status = 'PENDING';

-- DOWN
-- Reversible while nothing depends on a claim. Confirmed claims are already
-- regie_retirement rows with their own entries, so dropping the table loses
-- only the record of who declared them; take a copy first if it matters.
--
-- DROP TABLE IF EXISTS regie_claim;
-- DROP INDEX IF EXISTS ix_cash_request_justification_waiting;
-- ALTER TABLE cash_request DROP COLUMN IF EXISTS justification_return_reason;
-- ALTER TABLE cash_request DROP COLUMN IF EXISTS justification_returned_at;
-- ALTER TABLE cash_request DROP COLUMN IF EXISTS justification_submitted_by;
-- ALTER TABLE cash_request DROP COLUMN IF EXISTS justification_submitted_at;
