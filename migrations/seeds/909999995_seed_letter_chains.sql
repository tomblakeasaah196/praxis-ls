-- ============================================================================
-- SEED (per tenant schema): a new company's chains for the letters it writes to
-- a bank or a client, one step each, CEO / Executive (SIG-08, owner decision,
-- 29/12/2026).
--
-- Migration 16115 makes them on every existing tenant. A fresh provision runs
-- the migrations before the seeds, when there is no CEO role, so they are made
-- again here (this name sorts after 909999994, inside the /^90/ tenant-seed glob).
-- ============================================================================

DO $$
DECLARE
  w RECORD;
BEGIN
  IF current_schema() = 'sandbox' THEN
    FOR w IN
      SELECT lw.workflow_id
        FROM live.workflow lw JOIN live.event_type et ON et.event_type_id = lw.event_type_id
       WHERE et.key IN ('bank_authorisation.submitted', 'dunning_letter.submitted') AND lw.is_active AND lw.retired_at IS NULL
    LOOP
      PERFORM live.copy_live_approval_chains(w.workflow_id);
    END LOOP;
  ELSE
    PERFORM add_ceo_chain(t.key, t.name, 'A letter has no effect until it is approved, by the CEO to begin with (owner decision, 29/12/2026).')
      FROM (VALUES ('bank_authorisation.submitted', 'Bank Letters'), ('dunning_letter.submitted', 'Payment Reminders')) AS t(key, name);
  END IF;
END $$;

-- DOWN
-- Nothing to undo by hand: the chains are edited on Control, Approval Chains.
