-- ============================================================================
-- TENANT DB: 16101 A loan is approved before anything moves (tracker row BIL-11).
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- A loan went straight to "active" with nobody's yes, and its money was posted
-- by the same person. It now waits on `debt.engaged`, an event that has been in
-- the catalogue since 9030 with no chain on it.
--
-- ── WHAT IT DOES ────────────────────────────────────────────────────────────
--   1. The Loan chain: one step, CEO / Executive, by role, as the quotation's
--      (15590). A chain a company already built on the event is left alone.
--      A NEW company has no roles when the migrations run, so seed 909999994
--      calls the same function after them. TEST takes LIVE's chain (WF-07).
--   2. Two more things that ask for money: a loan we grant (LOAN_ADVANCE) and a
--      fee paid apart from the loan (LOAN_FEE). Their approval events, so a
--      company may give either its own chain; without one the general chain of
--      payment requests applies, as for every other.
--   3. assert_one_exit() learns that a lender's own account may sit in class 5.
--      A short bank credit is owed on 56: crediting it is a debt growing, not
--      money leaving. The rest of the function is 15550's, unchanged.
--
-- ── DATA ────────────────────────────────────────────────────────────────────
-- No company's record is touched: the chain is a default, made only where there
-- is none.
--
-- Rerunnable: ON CONFLICT, CREATE OR REPLACE, and the chain only where missing.
-- ============================================================================

-- ── 1. The Loan chain ────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION apply_loan_chain_default()
RETURNS uuid
LANGUAGE plpgsql
AS $fn$
DECLARE
  v_ceo   uuid;
  v_event uuid;
  v_wf    uuid;
BEGIN
  IF current_schema() = 'sandbox' THEN
    RETURN NULL;
  END IF;
  SELECT role_id INTO v_ceo FROM role WHERE code = 'CEO' LIMIT 1;
  SELECT event_type_id INTO v_event FROM event_type WHERE key = 'debt.engaged';
  IF v_ceo IS NULL OR v_event IS NULL THEN
    RAISE NOTICE '[16101] %: no CEO role or event yet; the loan chain waits for the seeds.', current_schema();
    RETURN NULL;
  END IF;
  -- A chain already on the event (made here before, or by the owner) is left alone.
  SELECT workflow_id INTO v_wf FROM workflow WHERE event_type_id = v_event AND retired_at IS NULL
   ORDER BY created_at DESC LIMIT 1;
  IF v_wf IS NOT NULL THEN
    RETURN v_wf;
  END IF;
  INSERT INTO workflow (event_type_id, name, is_active)
  VALUES (v_event, 'Loan', true)
  ON CONFLICT DO NOTHING
  RETURNING workflow_id INTO v_wf;
  IF v_wf IS NULL THEN
    RETURN NULL;
  END IF;
  INSERT INTO workflow_step (workflow_id, step_seq, step_kind, role_id, approver_kind)
  VALUES (v_wf, 1, 'APPROVE', v_ceo, 'ROLE')
  ON CONFLICT DO NOTHING;
  INSERT INTO workflow_version (workflow_id, version_no, snapshot, change_note, changed_by_name)
  VALUES (v_wf, 1,
          jsonb_build_object('name', 'Loan', 'is_active', true,
            'steps', jsonb_build_array(jsonb_build_object(
              'step_seq', 1, 'step_kind', 'APPROVE', 'approver_kind', 'ROLE', 'role_id', v_ceo,
              'scope_id', NULL, 'capability_code', NULL, 'min_amount_xaf', NULL, 'max_amount_xaf', NULL))),
          'Every loan is approved by the CEO before any money moves (BIL-11).', 'Praxis')
  ON CONFLICT (workflow_id, version_no) DO NOTHING;
  UPDATE event_type SET approval_needed = true WHERE event_type_id = v_event;
  RETURN v_wf;
END
$fn$;

DO $$
DECLARE
  v_wf uuid;
BEGIN
  IF current_schema() = 'sandbox' THEN
    SELECT w.workflow_id INTO v_wf
      FROM live.workflow w JOIN live.event_type et ON et.event_type_id = w.event_type_id
     WHERE et.key = 'debt.engaged' AND w.is_active AND w.retired_at IS NULL
     ORDER BY w.created_at DESC LIMIT 1;
    IF v_wf IS NOT NULL THEN
      PERFORM copy_live_approval_chains(v_wf);
    END IF;
  ELSE
    PERFORM apply_loan_chain_default();
  END IF;
END $$;

-- ── 2. What asks for money, two more ─────────────────────────────────────────
INSERT INTO event_type (key, module_key, name, description, is_security_critical, is_approvable, approval_needed)
SELECT 'disbursal.' || leg.k || '.' || kind.k, 'MOD-49',
       leg.n || ': ' || kind.n,
       'Bind a workflow here to give ' || kind.n || ' payment requests their own ' || lower(leg.n) || ' chain. With none bound, the general ' || 'disbursal.' || leg.k || ' chain applies.',
       false, true, false
  FROM (VALUES ('requested', 'Payment request validation'), ('validated', 'Payment request approval')) AS leg(k, n)
 CROSS JOIN (VALUES ('loan_advance', 'loan we grant'), ('loan_fee', 'loan fee')) AS kind(k, n)
ON CONFLICT (key) DO NOTHING;

-- ── 3. The one exit, and a lender's account in class 5 ───────────────────────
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
  off_lender  integer;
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

  -- A short bank credit is owed on an account of class 5 (56). Money borrowed,
  -- and the interest on it, are credited there: that is a debt growing, not
  -- money leaving. Only when every class-5 credit is a lender's own account
  -- (16100), and never one of our own bank, cash or mobile money accounts.
  IF kind IN ('debt_engagement', 'debt_charge') THEN
    SELECT count(*) INTO off_lender
      FROM journal_line jl
      JOIN chart_of_accounts coa ON coa.code = jl.account_code
     WHERE jl.entry_id = NEW.entry_id AND jl.credit > 0 AND coa.class = 5
       AND (NOT EXISTS (SELECT 1 FROM debt_party_account a WHERE a.coa_code = jl.account_code)
            OR EXISTS (SELECT 1 FROM treasury_account t WHERE t.coa_code = jl.account_code));
    IF off_lender = 0 THEN RETURN NULL; END IF;
  END IF;

  RAISE EXCEPTION 'ONE_EXIT: entry % credits a treasury account (class 5) from "%". Money leaves only through an approved payment request (BUILD_CONVENTIONS §1.1).',
    NEW.entry_id, CASE WHEN ref = '' THEN 'no source' ELSE ref END
    USING ERRCODE = 'P0001', HINT = 'Raise a payment request for this payment and disburse it.';
END;
$$ LANGUAGE plpgsql;

-- DOWN
-- -- The function as 15550 left it: re-run 15550's CREATE OR REPLACE.
-- DELETE FROM event_type WHERE key IN ('disbursal.requested.loan_advance', 'disbursal.validated.loan_advance',
--   'disbursal.requested.loan_fee', 'disbursal.validated.loan_fee');
-- DELETE FROM workflow_version v USING workflow w, event_type et
--  WHERE v.workflow_id = w.workflow_id AND w.event_type_id = et.event_type_id AND et.key = 'debt.engaged'
--    AND NOT EXISTS (SELECT 1 FROM approval_task t WHERE t.workflow_id = w.workflow_id);
-- DELETE FROM workflow_step s USING workflow w, event_type et
--  WHERE s.workflow_id = w.workflow_id AND w.event_type_id = et.event_type_id AND et.key = 'debt.engaged'
--    AND NOT EXISTS (SELECT 1 FROM approval_task t WHERE t.workflow_id = w.workflow_id);
-- DELETE FROM workflow w USING event_type et
--  WHERE w.event_type_id = et.event_type_id AND et.key = 'debt.engaged'
--    AND NOT EXISTS (SELECT 1 FROM approval_task t WHERE t.workflow_id = w.workflow_id);
-- UPDATE event_type SET approval_needed = false WHERE key = 'debt.engaged'
--    AND NOT EXISTS (SELECT 1 FROM workflow w WHERE w.event_type_id = event_type.event_type_id);
-- DROP FUNCTION IF EXISTS apply_loan_chain_default();
