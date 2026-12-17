-- ============================================================================
-- TENANT: 15540 Outflows. The Office Expenses page becomes Payments › Outflows,
-- a read-only report of the money that left the company for good
-- (doc/TRANSACT_RESTRUCTURE_ENGINEERING_GUIDE.md §6, TRX-50 to TRX-56).
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 0342   cash_request, cash_request_line, cash_request_payment
-- 13910  office_expense
-- 15530  cash_request.source_kind, is_cash_advance, paid_on;
--        cash_request_line.settle_account
--
-- ── WHAT IT ADDS ─────────────────────────────────────────────────────────────
--   1. outflow_override: Finance moves one outflow line to another family or
--      sub-family, with a reason (§6.2). A reporting label only: nothing here
--      ever touches the ledger. Every change is also in the audit log.
--   2. cash_request.origin: where a request came from when it was not raised
--      on a screen. LEGACY_OFFICE_EXPENSE for the rows of step 4.
--   3. office_expense.cash_request_id: the payment request each office
--      expense became, so the backfill is rerunnable and reversible.
--   4. THE BACKFILL (§6.3). Each POSTED office expense becomes a MANUAL_ADMIN
--      request already JUSTIFIED, paid directly (not a cash advance), whose one
--      payment row points at the office expense's EXISTING journal entry.
--      NO NEW POSTING: the entry is the one 13910's post wrote; the payment row
--      only says which request it belongs to, which is all the Outflows report
--      reads. Each DRAFT office expense becomes a DRAFT payment request with its
--      expense account as the line's settled account, so paying it later
--      posts Dr that account / Cr the paying account.
--   5. The event a reclassification is audited under.
--
-- ── THE 13791 RULE ───────────────────────────────────────────────────────────
-- cash_request and office_expense already exist, so they gain PLAIN columns
-- only (tests/unit/migration-constraint-ordering.test.js). What would have been
-- a CHECK or a foreign key is held by the code:
--   cash_request.origin             NULL, or LEGACY_OFFICE_EXPENSE (outflow.rules)
--   office_expense.cash_request_id  a cash_request; written only here
-- outflow_override is NEW, so it carries its own constraints.
-- ============================================================================

-- ── 1. The Finance override (§6.2) ───────────────────────────────────────────
-- One row per outflow line Finance has moved. The line is named by a key the
-- report builds (outflow.rules lineKey):
--   line:<cash_request_line_id>   a request line paid directly, every
--                                 instalment of it
--   jl:<journal_line_id>          one leg of a receipt that justified a cash
--                                 advance, or of a write-off
-- Removing the row puts the line back where its source puts it.
CREATE TABLE IF NOT EXISTS outflow_override (
  outflow_override_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  line_key     text NOT NULL UNIQUE,
  family       text NOT NULL CHECK (family IN ('OPERATING', 'ADMINISTRATIVE', 'INVESTING', 'FINANCING')),
  -- The sub-family vocabulary lives in outflow.rules (SUB_FAMILIES), so a new
  -- one is a code change, not a migration.
  sub_family   text NOT NULL,
  reason       text NOT NULL CHECK (length(btrim(reason)) > 0),
  set_by       uuid REFERENCES app_user(user_id),
  set_at       timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE outflow_override IS
  'Finance''s reclassification of one outflow line (15540, Transact restructure §6.2): family and sub-family for the Outflows report only. Never read by any posting; the reason is also kept in the audit log.';

-- ── 2, 3. Where a request came from; what an office expense became ───────────
ALTER TABLE cash_request ADD COLUMN IF NOT EXISTS origin text;
ALTER TABLE office_expense ADD COLUMN IF NOT EXISTS cash_request_id uuid;

COMMENT ON COLUMN cash_request.origin IS
  'Set when a request was not raised on a screen: LEGACY_OFFICE_EXPENSE for an office expense carried over by 15540 (Transact restructure §6.3). NULL otherwise. Held by outflow.rules ORIGINS, not a CHECK (13791).';
COMMENT ON COLUMN office_expense.cash_request_id IS
  'The payment request this office expense became (15540). A POSTED expense became a JUSTIFIED request whose payment row points at this row''s entry_id; a DRAFT became a DRAFT request. No foreign key (13791); written only by 15540.';

-- ── 4. The backfill (§6.3) ───────────────────────────────────────────────────
-- Rerunnable: only rows not carried over yet (cash_request_id IS NULL).
DO $$
DECLARE
  oe     record;
  req_id uuid;
  paid   date;
  box    uuid;
  words  text;
BEGIN
  FOR oe IN
    SELECT o.*, COALESCE(s.trading_name, s.name, s.legal_name) AS supplier_name
      FROM office_expense o
      LEFT JOIN supplier_master s ON s.supplier_id = o.supplier_id
     WHERE o.cash_request_id IS NULL
       AND (o.status = 'DRAFT' OR (o.status = 'POSTED' AND o.entry_id IS NOT NULL))
     ORDER BY o.created_at
  LOOP
    -- The office expense category, as the person typed it, is the cost centre.
    words := initcap(lower(replace(oe.category, '_', ' ')));

    INSERT INTO cash_request (
      requested_by, amount, status, disbursed_amount, beneficiary, category,
      cost_center, overhead_justification, remarks, currency, amount_xaf,
      source_kind, is_cash_advance, origin, created_at
    ) VALUES (
      oe.created_by, oe.amount,
      CASE WHEN oe.status = 'POSTED' THEN 'JUSTIFIED' ELSE 'DRAFT' END,
      CASE WHEN oe.status = 'POSTED' THEN oe.amount ELSE 0 END,
      COALESCE(oe.supplier_name, oe.label), 'OVH',
      words, oe.label, oe.notes, oe.currency,
      CASE WHEN oe.currency = 'XAF' THEN oe.amount ELSE 0 END,
      -- A direct payment: rent, a utility bill and a supplier's invoice are paid
      -- to whoever sent them, nobody comes back with receipts (TRX-31).
      'MANUAL_ADMIN', false, 'LEGACY_OFFICE_EXPENSE', oe.created_at
    ) RETURNING cash_request_id INTO req_id;

    INSERT INTO cash_request_line (
      cash_request_id, label, budget_amount, spent_amount, qty, unit_cost,
      line_no, source, settle_account
    ) VALUES (
      req_id, oe.label, oe.amount,
      CASE WHEN oe.status = 'POSTED' THEN oe.amount ELSE 0 END,
      1, oe.amount, 1, 'MANUAL', oe.expense_coa
    );

    IF oe.status = 'POSTED' THEN
      -- The day the entry says the money left, and the treasury account whose
      -- ledger account it credited, when one owns that account.
      SELECT je.entry_date INTO paid FROM journal_entry je WHERE je.entry_id = oe.entry_id;
      SELECT ta.treasury_account_id INTO box
        FROM journal_line jl
        JOIN treasury_account ta ON ta.coa_code = jl.account_code
       WHERE jl.entry_id = oe.entry_id AND jl.credit > 0
       ORDER BY ta.created_at
       LIMIT 1;

      INSERT INTO cash_request_payment (cash_request_id, treasury_account_id, amount, paid_on, entry_id, memo, created_by)
      VALUES (req_id, box, oe.amount, COALESCE(paid, oe.expense_date), oe.entry_id,
              'Office expense carried over (no new posting)', oe.created_by);

      UPDATE cash_request
         SET paid_on = COALESCE(paid, oe.expense_date), treasury_account_id = box
       WHERE cash_request_id = req_id;
    END IF;

    UPDATE office_expense SET cash_request_id = req_id WHERE office_expense_id = oe.office_expense_id;
  END LOOP;
END $$;

-- ── 5. The reclassification event ────────────────────────────────────────────
INSERT INTO event_type (key, module_key, name, description, is_security_critical, is_approvable) VALUES
 ('outflow.reclassified', 'MOD-77', 'Outflow reclassified',
  'Finance moved an outflow line to another family or sub-family on the Outflows report, with a reason. The ledger is unchanged.',
  false, false)
ON CONFLICT (key) DO NOTHING;

-- DOWN
-- -- Undo the backfill: only what 15540 made and nobody has moved on since.
-- -- A carried-over DRAFT that has been submitted since is a real request now
-- -- and stays.
-- DELETE FROM cash_request_payment p USING cash_request c, office_expense o
--  WHERE p.cash_request_id = c.cash_request_id AND o.cash_request_id = c.cash_request_id
--    AND c.origin = 'LEGACY_OFFICE_EXPENSE' AND c.status = 'JUSTIFIED' AND p.entry_id = o.entry_id;
-- UPDATE office_expense o SET cash_request_id = NULL FROM cash_request c
--  WHERE o.cash_request_id = c.cash_request_id AND c.origin = 'LEGACY_OFFICE_EXPENSE'
--    AND (c.status = 'DRAFT' OR NOT EXISTS (SELECT 1 FROM cash_request_payment p WHERE p.cash_request_id = c.cash_request_id));
-- DELETE FROM cash_request c
--  WHERE c.origin = 'LEGACY_OFFICE_EXPENSE'
--    AND NOT EXISTS (SELECT 1 FROM office_expense o WHERE o.cash_request_id = c.cash_request_id)
--    AND NOT EXISTS (SELECT 1 FROM cash_request_payment p WHERE p.cash_request_id = c.cash_request_id);
-- DELETE FROM event_type WHERE key = 'outflow.reclassified';
-- -- The two columns are dropped only once nothing above is left pointing at them.
-- ALTER TABLE office_expense DROP COLUMN IF EXISTS cash_request_id;
-- ALTER TABLE cash_request DROP COLUMN IF EXISTS origin;
-- DROP TABLE IF EXISTS outflow_override;
