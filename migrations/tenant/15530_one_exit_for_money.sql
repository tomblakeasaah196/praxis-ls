-- ============================================================================
-- TENANT: 15530 the one exit for money. A payment request is the only way
-- money leaves a tenant (doc/TRANSACT_RESTRUCTURE_ENGINEERING_GUIDE.md §2,
-- §4, §5; TRX-01, 02, 03, 10, 30 to 37, 40 to 43).
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 0220   journal_entry, journal_line, chart_of_accounts (class)
-- 0342   cash_request, cash_request_line
-- 9094   setting finance.regie.accounts, 658
-- 10717  regie_retirement
-- 13960  581 and 571 made non-postable groupings
--
-- ── WHAT IT ADDS ─────────────────────────────────────────────────────────────
--   1. cash_request.source_kind / source_id: what asked for the money (TRX-30).
--   2. cash_request.is_cash_advance: 581 and a Cash Advance, or straight to the
--      settled account (TRX-31).
--   3. cash_request.treasury_account_id, paid_after_the_fact, paid_on,
--      statement_line_id: the account chosen ahead of payment, and a charge the
--      bank already took, recorded after the fact (TRX-32, TRX-35).
--   4. cash_request_line.settle_account: the account a direct payment debits
--      for that line (4011, 422, 162, 671, 44x, 631, a 6xx...).
--   5. regie_retirement.treasury_account_id: the cash box returned cash went
--      back into (TRX-41).
--   6. A postable 5811 leaf under 581. Since 13960, 581 is a grouping and the
--      ledger refused every advance posted to it; finance.regie now points at
--      the leaf.
--   7. One approvable event per source kind on each leg of the chain
--      (disbursal.requested.<kind>, disbursal.validated.<kind>), so payroll
--      can have a different approver than office supplies (TRX-36).
--   8. THE ONE-EXIT TRIGGER (§2.1, layer 1): a validated entry that credits a
--      class-5 account is refused unless a payment request wrote it.
--
-- ── THE 13791 RULE ───────────────────────────────────────────────────────────
-- cash_request, cash_request_line and regie_retirement already exist, so they
-- gain PLAIN columns only (tests/unit/migration-constraint-ordering.test.js).
-- What would have been a CHECK is held by the service:
--   cash_request.source_kind   one of cash_request.rules SOURCE_KINDS
--   cash_request.source_id     the record of that kind; the source registry
--                              (cash_request.sources.js) reads it
--   cash_request.treasury_account_id, regie_retirement.treasury_account_id
--                              a treasury_account; the services resolve it
--                              and refuse an unknown id
-- The trigger is a constraint TRIGGER (contype 't'), which 13791 never copies.
-- ============================================================================

-- ── 1 to 4. The request knows what asked for it, and how it is settled ──────
ALTER TABLE cash_request ADD COLUMN IF NOT EXISTS source_kind text NOT NULL DEFAULT 'MANUAL_OPS';
ALTER TABLE cash_request ADD COLUMN IF NOT EXISTS source_id uuid;
ALTER TABLE cash_request ADD COLUMN IF NOT EXISTS is_cash_advance boolean NOT NULL DEFAULT true;
ALTER TABLE cash_request ADD COLUMN IF NOT EXISTS treasury_account_id uuid;
ALTER TABLE cash_request ADD COLUMN IF NOT EXISTS paid_after_the_fact boolean NOT NULL DEFAULT false;
ALTER TABLE cash_request ADD COLUMN IF NOT EXISTS paid_on date;
ALTER TABLE cash_request ADD COLUMN IF NOT EXISTS statement_line_id uuid;
ALTER TABLE cash_request_line ADD COLUMN IF NOT EXISTS settle_account text;
ALTER TABLE regie_retirement ADD COLUMN IF NOT EXISTS treasury_account_id uuid;
-- The PAID status of tax_declaration (0342) had no writer; the request that
-- pays it now writes it, and the day it was paid.
ALTER TABLE tax_declaration ADD COLUMN IF NOT EXISTS paid_on date;

-- Today's overhead requests are MANUAL_ADMIN (TRX-30). Every request before
-- this PR was disbursed as a régie advance, so is_cash_advance stays true for
-- all of them (the default above). Rerunnable: only rows still on the default.
UPDATE cash_request SET source_kind = 'MANUAL_ADMIN'
 WHERE category = 'OVH' AND source_kind = 'MANUAL_OPS';

-- "The source record shows the request and its state" reads by this pair.
CREATE INDEX IF NOT EXISTS ix_cash_request_source
  ON cash_request (source_kind, source_id) WHERE source_id IS NOT NULL;

COMMENT ON COLUMN cash_request.source_kind IS
  'What asked for this payment (15530, TRX-30): MANUAL_OPS, MANUAL_ADMIN, SUPPLIER_INVOICE, PAYROLL, SALARY_ADVANCE, LOAN_REPAYMENT, TAX, CLIENT_REFUND, ASSET_PURCHASE, BANK_CHARGE. Held by cash_request.rules SOURCE_KINDS, not a CHECK (13791).';
COMMENT ON COLUMN cash_request.source_id IS
  'The record of source_kind that asked for payment (15530). NULL for a manual request. Disbursing pays that record (cash_request.sources.js).';
COMMENT ON COLUMN cash_request.is_cash_advance IS
  'Set: disbursement posts Dr 581x / Cr the paying account and opens a Cash Advance. Clear: it posts straight to each line''s settled account (15530, TRX-31). Changeable until approval, never after.';
COMMENT ON COLUMN cash_request.treasury_account_id IS
  'The account the money is to leave, when it is known before disbursement (an after-the-fact bank charge). Each payment row still names the account that actually paid.';
COMMENT ON COLUMN cash_request.paid_after_the_fact IS
  'The bank took this money before anyone asked (a charge, interest, a direct debit). Approving the request posts it, dated paid_on, from treasury_account_id (15530, TRX-35, D13).';
COMMENT ON COLUMN cash_request_line.settle_account IS
  'The account a direct payment debits for this line (4011, 422, 162, 671, 44x, 631, a 6xx). NULL on a manual line: the dictionary item decides at disbursement (15530).';
COMMENT ON COLUMN regie_retirement.treasury_account_id IS
  'For a CASH_RETURN: the cash box the unspent cash went back into (15530, TRX-41).';

-- ── 6. A postable leaf for cash advances ─────────────────────────────────────
-- 13960 made 581 a grouping so leaves can sit under it, and seeded none, so
-- Dr 581 has been refused by assert_line_valid ever since. 5811 is the leaf.
INSERT INTO chart_of_accounts (code, parent_code, label_fr, label_en, class, normal_balance, is_postable, requires_analytic)
SELECT '5811', '581', 'Régies d''avances, personnel', 'Cash advances to staff', 5, 'D', true, false
 WHERE EXISTS (SELECT 1 FROM chart_of_accounts WHERE code = '581')
ON CONFLICT (code) DO NOTHING;

-- Only a tenant still on the seeded '581' moves; one that chose its own keeps it.
UPDATE setting
   SET value = jsonb_set(value, '{accounts,regie}', '"5811"'), version = version + 1, updated_at = now()
 WHERE section = 'finance' AND key = 'regie' AND value #>> '{accounts,regie}' = '581';

-- ── 7. A chain per source kind (TRX-36) ──────────────────────────────────────
-- Optional: nothing is bound by default, so each falls back to the generic
-- disbursal.requested / disbursal.validated chain (cash_request.service).
INSERT INTO event_type (key, module_key, name, description, is_security_critical, is_approvable)
SELECT 'disbursal.' || leg.k || '.' || lower(kind.k), 'MOD-49',
       leg.n || ': ' || kind.n,
       'Bind a workflow here to give ' || kind.n || ' payment requests their own ' || lower(leg.n) || ' chain. With none bound, the general ' || 'disbursal.' || leg.k || ' chain applies.',
       false, true
  FROM (VALUES ('requested', 'Payment request validation'), ('validated', 'Payment request approval')) AS leg(k, n)
 CROSS JOIN (VALUES
   ('MANUAL_OPS', 'operations'), ('MANUAL_ADMIN', 'administrative'),
   ('SUPPLIER_INVOICE', 'supplier invoice'), ('PAYROLL', 'payroll'),
   ('SALARY_ADVANCE', 'salary advance'), ('LOAN_REPAYMENT', 'loan repayment'),
   ('TAX', 'tax'), ('CLIENT_REFUND', 'client refund'),
   ('ASSET_PURCHASE', 'asset purchase'), ('BANK_CHARGE', 'bank charge')
 ) AS kind(k, n)
ON CONFLICT (key) DO NOTHING;

-- ── 8. The one-exit trigger (§2.1, layer 1) ─────────────────────────────────
--
-- Money leaves a tenant only through an approved payment request. In ledger
-- terms: a validated entry that CREDITS a class-5 account is refused unless
--
--   a. it is a reversal (corrects_entry_id): the contra of an entry that was
--      itself allowed, or that predates this rule;
--   b. a payment request wrote it: source_doc_ref 'cash_request:<id>' naming a
--      request that has been approved;
--   c. it only clears a cash advance: every class-5 credit is on 581x, written
--      by the advance itself or the file reconciliation that justifies it
--      (receipts Dr 6xx/4731, cash returned Dr 57x, write-off Dr 658, aging
--      Dr 4211, all Cr 581x);
--   d. it is a treasury transfer that stays inside class 5
--      ('treasury_transfer:<id>', PR 4).
--
-- The source is read from source_doc_ref, which every posting already stores
-- (0220: "link to MOD-64 vault"). Checked once, when the entry becomes
-- validated, so attesting an old entry (an UPDATE of review fields) never
-- re-judges it. Deferred like the balance check, so the lines exist by then;
-- journal_entry.postWithin makes it immediate so the refusal names its caller.
CREATE OR REPLACE FUNCTION assert_one_exit() RETURNS trigger AS $$
DECLARE
  ref       text := coalesce(NEW.source_doc_ref, '');
  kind      text := split_part(coalesce(NEW.source_doc_ref, ''), ':', 1);
  ref_id    text := split_part(coalesce(NEW.source_doc_ref, ''), ':', 2);
  credits5  integer;
  off_advance integer;
  debits_out  integer;
  req_status  text;
BEGIN
  IF NEW.corrects_entry_id IS NOT NULL THEN RETURN NULL; END IF;

  SELECT count(*) FILTER (WHERE jl.credit > 0 AND coa.class = 5),
         count(*) FILTER (WHERE jl.credit > 0 AND coa.class = 5 AND jl.account_code NOT LIKE '581%'),
         count(*) FILTER (WHERE jl.debit > 0 AND coa.class <> 5)
    INTO credits5, off_advance, debits_out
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

  IF debits_out = 0 AND kind = 'treasury_transfer' THEN
    RETURN NULL;
  END IF;

  RAISE EXCEPTION 'ONE_EXIT: entry % credits a treasury account (class 5) from "%". Money leaves only through an approved payment request (BUILD_CONVENTIONS §1.1).',
    NEW.entry_id, CASE WHEN ref = '' THEN 'no source' ELSE ref END
    USING ERRCODE = 'P0001', HINT = 'Raise a payment request for this payment and disburse it.';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_entry_one_exit ON journal_entry;
CREATE CONSTRAINT TRIGGER trg_entry_one_exit
  AFTER INSERT ON journal_entry
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (NEW.status = 'validated')
  EXECUTE FUNCTION assert_one_exit();

DROP TRIGGER IF EXISTS trg_entry_one_exit_on_validate ON journal_entry;
CREATE CONSTRAINT TRIGGER trg_entry_one_exit_on_validate
  AFTER UPDATE OF status ON journal_entry
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM 'validated' AND NEW.status = 'validated')
  EXECUTE FUNCTION assert_one_exit();

-- DOWN
-- DROP TRIGGER IF EXISTS trg_entry_one_exit_on_validate ON journal_entry;
-- DROP TRIGGER IF EXISTS trg_entry_one_exit ON journal_entry;
-- DROP FUNCTION IF EXISTS assert_one_exit();
-- DELETE FROM event_type WHERE key LIKE 'disbursal.requested.%' OR key LIKE 'disbursal.validated.%';
-- UPDATE setting SET value = jsonb_set(value, '{accounts,regie}', '"581"'), version = version + 1, updated_at = now()
--  WHERE section = 'finance' AND key = 'regie' AND value #>> '{accounts,regie}' = '5811';
-- -- 5811 stays if anything has posted to it (journal_line references it).
-- DELETE FROM chart_of_accounts c WHERE c.code = '5811'
--  AND NOT EXISTS (SELECT 1 FROM journal_line jl WHERE jl.account_code = c.code);
-- DROP INDEX IF EXISTS ix_cash_request_source;
-- ALTER TABLE tax_declaration DROP COLUMN IF EXISTS paid_on;
-- ALTER TABLE regie_retirement DROP COLUMN IF EXISTS treasury_account_id;
-- ALTER TABLE cash_request_line DROP COLUMN IF EXISTS settle_account;
-- ALTER TABLE cash_request DROP COLUMN IF EXISTS statement_line_id;
-- ALTER TABLE cash_request DROP COLUMN IF EXISTS paid_on;
-- ALTER TABLE cash_request DROP COLUMN IF EXISTS paid_after_the_fact;
-- ALTER TABLE cash_request DROP COLUMN IF EXISTS treasury_account_id;
-- ALTER TABLE cash_request DROP COLUMN IF EXISTS is_cash_advance;
-- ALTER TABLE cash_request DROP COLUMN IF EXISTS source_id;
-- ALTER TABLE cash_request DROP COLUMN IF EXISTS source_kind;
