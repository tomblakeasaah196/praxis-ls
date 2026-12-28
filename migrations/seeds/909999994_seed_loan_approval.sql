-- ============================================================================
-- SEED (per tenant schema): 909999994 a loan's approval (BIL-11).
--
--   1. The event is named for what it is on Approval Chains ("Starts when:").
--      Only the seeded name changes: a company's own wording is left alone.
--   2. A new company's Loan chain, one step, CEO / Executive. Migration 16101
--      defines apply_loan_chain_default() and runs it on every existing
--      company; a fresh provision runs the migrations before the seeds, when
--      there is no CEO role yet, so it is called again here.
--
-- IDEMPOTENT: it looks for the seeded name, and a chain is made only where
-- there is none.
-- ============================================================================

UPDATE event_type
   SET name = 'Loan or bank credit sent for approval',
       description = 'A loan we take or grant, a credit line, a lease or a bank guarantee was recorded. Its chain decides whether it goes ahead; no money moves before.'
 WHERE key = 'debt.engaged'
   AND name = 'Project financing engaged';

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
      PERFORM live.copy_live_approval_chains(v_wf);
    END IF;
  ELSE
    PERFORM apply_loan_chain_default();
  END IF;
END $$;

-- ============================================================================
-- DOWN
--   -- UPDATE event_type SET name = 'Project financing engaged', description = NULL
--   --  WHERE key = 'debt.engaged' AND name = 'Loan or bank credit sent for approval';
--   -- The chain is edited on Control, Approval Chains; 16101's DOWN removes it.
-- ============================================================================
