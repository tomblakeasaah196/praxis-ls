-- ============================================================================
-- SEED (per tenant schema): a new company's chain for credit notes, one step,
-- CEO / Executive (SIG-08, owner decision, 29/12/2026).
--
-- Migration 16114 makes it on every existing tenant. A fresh provision runs the
-- migrations before the seeds, when there is no CEO role, so it is made again
-- here (this name sorts after 909999993, inside the /^90/ tenant-seed glob).
-- ============================================================================

DO $$
DECLARE
  w RECORD;
BEGIN
  IF current_schema() = 'sandbox' THEN
    FOR w IN
      SELECT lw.workflow_id
        FROM live.workflow lw JOIN live.event_type et ON et.event_type_id = lw.event_type_id
       WHERE et.key = 'credit_note.submitted' AND lw.is_active AND lw.retired_at IS NULL
    LOOP
      PERFORM live.copy_live_approval_chains(w.workflow_id);
    END LOOP;
  ELSE
    PERFORM add_ceo_chain('credit_note.submitted', 'Credit Notes',
      'A credit note has no effect until it is approved, by the CEO to begin with (owner decision, 29/12/2026).');
  END IF;
END $$;

-- DOWN
-- Nothing to undo by hand: the chain is edited on Control, Approval Chains.
