-- ============================================================================
-- SEED (per tenant schema): a new company's Transit Order and Delivery Note
-- approval chains, one step each, CEO / Executive (owner decision, 23/12/2026).
--
-- Migration 15754 defines apply_file_paper_chain_defaults() and runs it on every
-- existing tenant. A fresh provision runs the migrations before the seeds, when
-- there is no CEO role, so it is called again here, after 90992 has made the
-- other chains (this name sorts after it; the migrator applies seeds as text,
-- inside the /^90/ tenant-seed glob).
-- ============================================================================

DO $$
DECLARE
  w RECORD;
BEGIN
  IF current_schema() = 'sandbox' THEN
    FOR w IN
      SELECT lw.workflow_id
        FROM live.workflow lw JOIN live.event_type et ON et.event_type_id = lw.event_type_id
       WHERE et.key IN ('transit_order.submitted', 'delivery_note.submitted') AND lw.is_active AND lw.retired_at IS NULL
    LOOP
      PERFORM live.copy_live_approval_chains(w.workflow_id);
    END LOOP;
  ELSE
    PERFORM apply_file_paper_chain_defaults();
  END IF;
END $$;

-- DOWN
-- Nothing to undo by hand: the chains are edited on Control, Approval Chains.
