-- ============================================================================
-- SEED (per tenant schema): a new company's chains for the papers of what has
-- already happened, one step each, CEO / Executive (SIG-08, owner decision,
-- 29/12/2026).
--
-- Migration 16113 defines apply_paper_chain_defaults() and runs it on every
-- existing tenant. A fresh provision runs the migrations before the seeds, when
-- there is no CEO role, so it is called again here (this name sorts after
-- 909999992, inside the /^90/ tenant-seed glob).
-- ============================================================================

DO $$
DECLARE
  w RECORD;
BEGIN
  IF current_schema() = 'sandbox' THEN
    FOR w IN
      SELECT lw.workflow_id
        FROM live.workflow lw JOIN live.event_type et ON et.event_type_id = lw.event_type_id
       WHERE et.key IN ('payment_receipt.submitted', 'proforma_advance.submitted', 'goods_received.submitted', 'grn.submitted',
                        'cycle_count_sheet.submitted', 'trip_sheet.submitted', 'work_order.submitted')
         AND lw.is_active AND lw.retired_at IS NULL
    LOOP
      PERFORM live.copy_live_approval_chains(w.workflow_id);
    END LOOP;
  ELSE
    PERFORM apply_paper_chain_defaults();
  END IF;
END $$;

-- DOWN
-- Nothing to undo by hand: the chains are edited on Control, Approval Chains.
