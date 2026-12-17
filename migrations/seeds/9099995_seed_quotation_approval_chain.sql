-- ============================================================================
-- SEED (per tenant schema): a new company's Quotation approval chain, one step,
-- CEO / Executive (owner decision of 17/12/2026, end-to-end test row E2E-14).
--
-- Migration 15550 defines apply_quotation_chain_default() and runs it on every
-- existing tenant. A fresh provision runs the migrations before the seeds,
-- when there is no CEO role, so it is called again here, after 90992 has made
-- the other chains (this name sorts after it; the migrator applies seeds as
-- text, inside the /^90/ tenant-seed glob).
-- ============================================================================

DO $$
DECLARE
  v_wf uuid;
BEGIN
  IF current_schema() = 'sandbox' THEN
    SELECT w.workflow_id INTO v_wf
      FROM live.workflow w JOIN live.event_type et ON et.event_type_id = w.event_type_id
     WHERE et.key = 'quotation.submitted' AND w.is_active AND w.retired_at IS NULL
     ORDER BY w.created_at DESC LIMIT 1;
    IF v_wf IS NOT NULL THEN
      PERFORM live.copy_live_approval_chains(v_wf);
    END IF;
  ELSE
    PERFORM apply_quotation_chain_default();
  END IF;
END $$;

-- DOWN
-- Nothing to undo by hand: the chain is edited on Control, Approval Chains.
