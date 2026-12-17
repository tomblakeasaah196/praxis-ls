-- ============================================================================
-- TENANT: 15550 Treasury transfers, and the losses a treasury finds, through
-- the one exit (doc/TRANSACT_RESTRUCTURE_ENGINEERING_GUIDE.md §2.2, §7.2,
-- §7.3; PR 4 of §9).
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 0230   treasury_account          10709  cash_count
-- 0220   journal_entry, chart_of_accounts (585, 631, 658, 676, 776 seeded)
-- 0342   cash_request              15530  assert_one_exit(), the trigger
-- platform 0148  MOD-82 (Treasury: Transfers), MOD-83 (Treasury: Reconciliation)
--
-- ── WHAT IT ADDS ─────────────────────────────────────────────────────────────
--   1. treasury_transfer: moving the company's own money between its accounts
--      (§7.2). DRAFT → SUBMITTED → APPROVED → IN_TRANSIT → RECEIVED; REJECTED
--      reopens to DRAFT; CANCELLED from DRAFT, SUBMITTED or APPROVED. Sending
--      posts Dr 585 / Cr source, receiving Dr target / Cr 585, both under
--      source_doc_ref 'treasury_transfer:<id>'.
--   2. cash_count.shortfall_request_id: a count that comes up short is paid
--      out of the box through a payment request recorded after the fact
--      (source CASH_COUNT), not a draft entry nobody can validate.
--   3. The approvable events: treasury_transfer.submitted (the maker-checker
--      chain, §7.2), and the per-kind payment request chains for the two new
--      source kinds, TREASURY_TRANSFER (the bank's fee on a transfer, a
--      shortfall counted on receipt) and CASH_COUNT (a box found short).
--   4. assert_one_exit(): a transfer received at a loss on the exchange rate
--      (Dr target + Dr 676 / Cr 585) is still a move inside class 5. The
--      trigger admitted 'treasury_transfer:' entries only when nothing left
--      class 5; it now admits the one non-class-5 debit an exchange difference
--      needs, 676, and only on an entry whose class-5 credits are all on 585.
--      Everything else a transfer loses (the fee, a shortfall) goes through a
--      payment request, as BUILD_CONVENTIONS §1.1 says.
--
-- ── THE 13791 RULE ───────────────────────────────────────────────────────────
-- cash_count already exists, so it gains a PLAIN column. What would have been
-- a foreign key is held by the reconciliation service, its only writer:
--   cash_count.shortfall_request_id   the cash_request raised for the shortfall
-- treasury_transfer is NEW, so it carries its own constraints.
--
-- Rerunnable: IF NOT EXISTS, ON CONFLICT DO NOTHING, CREATE OR REPLACE.
-- Not destructive.
-- ============================================================================

-- ── 1. The transfer ──────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS treasury_transfer (
  treasury_transfer_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doc_number         text,
  entity_id          uuid NOT NULL REFERENCES corporate_entity(entity_id),
  source_account_id  uuid NOT NULL REFERENCES treasury_account(treasury_account_id),
  target_account_id  uuid NOT NULL REFERENCES treasury_account(treasury_account_id),
  -- What leaves the source, in the source's currency.
  amount             numeric(18,2) NOT NULL CHECK (amount > 0),
  currency           char(3) NOT NULL DEFAULT 'XAF',
  -- What reaches the target, in the target's currency. Equal to amount when
  -- both accounts hold the same currency.
  target_amount      numeric(18,2) NOT NULL CHECK (target_amount > 0),
  target_currency    char(3) NOT NULL DEFAULT 'XAF',
  -- Target units per source unit, agreed with the bank (§7.2 Currency).
  exchange_rate      numeric(18,8) NOT NULL DEFAULT 1 CHECK (exchange_rate > 0),
  -- The bank's fee on the transfer, in the source's currency. Paid through a
  -- payment request recorded after the fact when the transfer is sent.
  fee_amount         numeric(18,2) NOT NULL DEFAULT 0 CHECK (fee_amount >= 0),
  purpose            text CHECK (purpose IS NULL OR length(purpose) <= 500),
  planned_on         date,
  status             text NOT NULL DEFAULT 'DRAFT'
                       CHECK (status IN ('DRAFT', 'SUBMITTED', 'APPROVED', 'IN_TRANSIT', 'RECEIVED', 'REJECTED', 'CANCELLED')),
  -- The bank slip or deposit slip, in the document vault.
  slip_vault_ids     uuid[] NOT NULL DEFAULT '{}'::uuid[],
  -- The ledger, each leg in its own entry.
  sent_on            date,
  send_entry_id      uuid REFERENCES journal_entry(entry_id),
  -- The rates to the base currency the two legs were booked at.
  sent_rate_to_xaf   numeric(18,8),
  received_on        date,
  receive_entry_id   uuid REFERENCES journal_entry(entry_id),
  received_rate_to_xaf numeric(18,8),
  fee_request_id     uuid REFERENCES cash_request(cash_request_id),
  -- A cash box confirms a receipt with a count, by its custodian (§7.2).
  counted_amount     numeric(18,2) CHECK (counted_amount IS NULL OR counted_amount >= 0),
  count_note         text CHECK (count_note IS NULL OR length(count_note) <= 500),
  shortfall_request_id uuid REFERENCES cash_request(cash_request_id),
  -- Who did what. Maker and checker differ, the CEO included (§7.2).
  created_by         uuid REFERENCES app_user(user_id),
  submitted_by       uuid REFERENCES app_user(user_id),
  submitted_at       timestamptz,
  approved_by        uuid REFERENCES app_user(user_id),
  approved_at        timestamptz,
  rejected_by        uuid REFERENCES app_user(user_id),
  rejected_at        timestamptz,
  rejection_reason   text,
  sent_by            uuid REFERENCES app_user(user_id),
  received_by        uuid REFERENCES app_user(user_id),
  cancelled_by       uuid REFERENCES app_user(user_id),
  cancelled_at       timestamptz,
  cancel_reason      text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_treasury_transfer_two_accounts CHECK (source_account_id <> target_account_id),
  CONSTRAINT chk_treasury_transfer_sent CHECK (status NOT IN ('IN_TRANSIT', 'RECEIVED') OR (send_entry_id IS NOT NULL AND sent_on IS NOT NULL)),
  CONSTRAINT chk_treasury_transfer_received CHECK (status <> 'RECEIVED' OR (receive_entry_id IS NOT NULL AND received_on IS NOT NULL)),
  CONSTRAINT chk_treasury_transfer_rejected CHECK (status <> 'REJECTED' OR (rejection_reason IS NOT NULL AND btrim(rejection_reason) <> ''))
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_treasury_transfer_doc_number
  ON treasury_transfer (doc_number) WHERE doc_number IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_treasury_transfer_status ON treasury_transfer (status, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_treasury_transfer_source ON treasury_transfer (source_account_id);
CREATE INDEX IF NOT EXISTS ix_treasury_transfer_target ON treasury_transfer (target_account_id);

DROP TRIGGER IF EXISTS trg_treasury_transfer_updated ON treasury_transfer;
CREATE TRIGGER trg_treasury_transfer_updated
  BEFORE UPDATE ON treasury_transfer
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMENT ON TABLE treasury_transfer IS
  'Moving the company''s own money between its accounts (15550, §7.2, MOD-82). Sent: Dr 585 / Cr source. Received: Dr target / Cr 585, with an exchange difference on 676 or 776. The fee and a counted shortfall leave through payment requests recorded after the fact (source TREASURY_TRANSFER).';

-- ── 2. A short cash count leaves through a payment request ───────────────────
ALTER TABLE cash_count ADD COLUMN IF NOT EXISTS shortfall_request_id uuid;

COMMENT ON COLUMN cash_count.shortfall_request_id IS
  'The payment request recorded after the fact for a count that came up short (15550): Dr 658 / Cr the box once Finance approves it. No FK (13791): the reconciliation service is the only writer.';

-- ── 3. The chains ────────────────────────────────────────────────────────────
INSERT INTO event_type (key, module_key, name, description, is_security_critical, is_approvable) VALUES
  ('treasury_transfer.submitted', 'MOD-82', 'Treasury transfer approval',
   'A transfer between two of the company''s own accounts waits on approval. The person who raised it never approves it, the CEO included. With no chain bound, a Transfers approver decides it on the Transfers screen.',
   false, true)
ON CONFLICT (key) DO NOTHING;

INSERT INTO event_type (key, module_key, name, description, is_security_critical, is_approvable)
SELECT 'disbursal.' || leg.k || '.' || lower(kind.k), 'MOD-49',
       leg.n || ': ' || kind.n,
       'Bind a workflow here to give ' || kind.n || ' payment requests their own ' || lower(leg.n) || ' chain. With none bound, the general ' || 'disbursal.' || leg.k || ' chain applies.',
       false, true
  FROM (VALUES ('requested', 'Payment request validation'), ('validated', 'Payment request approval')) AS leg(k, n)
 CROSS JOIN (VALUES ('TREASURY_TRANSFER', 'treasury transfer'), ('CASH_COUNT', 'cash count')) AS kind(k, n)
ON CONFLICT (key) DO NOTHING;

-- ── 4. The one-exit trigger admits an exchange loss on a transfer ───────────
-- Unchanged from 15530 but for the treasury_transfer branch.
CREATE OR REPLACE FUNCTION assert_one_exit() RETURNS trigger AS $$
DECLARE
  ref       text := coalesce(NEW.source_doc_ref, '');
  kind      text := split_part(coalesce(NEW.source_doc_ref, ''), ':', 1);
  ref_id    text := split_part(coalesce(NEW.source_doc_ref, ''), ':', 2);
  credits5  integer;
  off_advance integer;
  off_transit integer;
  debits_out  integer;
  debits_out_not_fx integer;
  req_status  text;
BEGIN
  IF NEW.corrects_entry_id IS NOT NULL THEN RETURN NULL; END IF;

  SELECT count(*) FILTER (WHERE jl.credit > 0 AND coa.class = 5),
         count(*) FILTER (WHERE jl.credit > 0 AND coa.class = 5 AND jl.account_code NOT LIKE '581%'),
         count(*) FILTER (WHERE jl.credit > 0 AND coa.class = 5 AND jl.account_code NOT LIKE '585%'),
         count(*) FILTER (WHERE jl.debit > 0 AND coa.class <> 5),
         count(*) FILTER (WHERE jl.debit > 0 AND coa.class <> 5 AND jl.account_code NOT LIKE '676%')
    INTO credits5, off_advance, off_transit, debits_out, debits_out_not_fx
    FROM journal_line jl
    JOIN chart_of_accounts coa ON coa.code = jl.account_code
   WHERE jl.entry_id = NEW.entry_id;

  IF credits5 = 0 THEN RETURN NULL; END IF;

  IF kind = 'cash_request'
     AND ref_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    SELECT status INTO req_status FROM cash_request WHERE cash_request_id = ref_id::uuid;
    IF req_status IN ('APPROVED', 'PARTIALLY_DISBURSED', 'DISBURSED', 'CLOSED_SHORT', 'JUSTIFIED') THEN
      RETURN NULL;
    END IF;
  END IF;

  IF off_advance = 0 AND kind IN ('regie_advance', 'dossier_reconciliation') THEN
    RETURN NULL;
  END IF;

  -- A transfer moves money inside class 5 (Dr 585 / Cr source, then
  -- Dr target / Cr 585). Receiving at a loss on the rate adds Dr 676, and only
  -- when every class-5 credit is the transit account 585.
  IF kind = 'treasury_transfer'
     AND (debits_out = 0 OR (debits_out_not_fx = 0 AND off_transit = 0)) THEN
    RETURN NULL;
  END IF;

  RAISE EXCEPTION 'ONE_EXIT: entry % credits a treasury account (class 5) from "%". Money leaves only through an approved payment request (BUILD_CONVENTIONS §1.1).',
    NEW.entry_id, CASE WHEN ref = '' THEN 'no source' ELSE ref END
    USING ERRCODE = 'P0001', HINT = 'Raise a payment request for this payment and disburse it.';
END;
$$ LANGUAGE plpgsql;

-- ── Who raises and sends a transfer ─────────────────────────────────────────
-- 15520 gave MOD-82 read and approve to the people who approve payment
-- requests (the checkers). The makers are the people who keep treasury today,
-- MOD-09 edit: they raise, change and send a transfer, and confirm its receipt
-- (create, update, disburse), and do not approve it. A role that is both keeps
-- the row 15520 gave it: ON CONFLICT DO NOTHING never widens a row a tenant
-- may already have set, and a checker who cannot also raise keeps the two
-- apart. Fresh tenants get the same from seed 9099996.
INSERT INTO permission (role_id, module_key, can_create, can_read, can_update, can_delete, can_approve, can_disburse)
SELECT p.role_id, 'MOD-82', true, true, true, false, false, true
  FROM permission p
 WHERE p.module_key = 'MOD-09'
   AND p.can_update
ON CONFLICT (role_id, module_key) DO NOTHING;

-- DOWN
-- -- The function as 15530 left it: re-run 15530 §8's CREATE OR REPLACE.
-- DELETE FROM event_type WHERE key IN ('treasury_transfer.submitted',
--   'disbursal.requested.treasury_transfer', 'disbursal.validated.treasury_transfer',
--   'disbursal.requested.cash_count', 'disbursal.validated.cash_count');
-- ALTER TABLE cash_count DROP COLUMN IF EXISTS shortfall_request_id;
-- -- A transfer that has posted keeps its entries; the table goes with its rows.
-- DROP TABLE IF EXISTS treasury_transfer;
-- -- The makers' grant (with seed 9099996): roles 15520 did not reach.
-- DELETE FROM permission WHERE module_key = 'MOD-82' AND NOT can_approve;
