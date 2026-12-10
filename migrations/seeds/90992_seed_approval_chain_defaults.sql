-- ============================================================================
-- SEED (per tenant schema) — the approval chain defaults on a NEW tenant
-- (tracker WF-09, APR-02; owner decisions of 10/12/2026).
--
-- Migration 15130 applies these defaults to every existing tenant. A fresh
-- provision runs the migrations BEFORE the seeds, so at that point there is no
-- CEO role, no seeded event type and no sample chain, and 15130 leaves them to
-- this file. Seeds apply in filename order (migrator.js sorts them as text),
-- and this name sorts after every seed that brings an approvable event, so
-- every one of them is decided here (tests/unit/approval-chain-defaults-seed.test.js).
--
-- LIVE:  apply_approval_chain_defaults() (defined in 15130): the payroll chain
--        on payroll.submitted, one CEO step on every event whose module waits,
--        the Cash request chain as Line manager then CEO, every other
--        approvable event marked as needing no approval, first History versions.
-- TEST:  takes LIVE's chains (WF-07), replacing the sample chains 9060 seeded.
--
-- On an existing tenant it runs once in the deploy that ships 15130 and changes
-- nothing: 15130 has already decided every event, and each step checks the
-- state it changes before changing it.
-- ============================================================================

DO $$
BEGIN
  IF current_schema() = 'sandbox' THEN
    PERFORM live.copy_live_approval_chains(NULL);
  ELSE
    PERFORM apply_approval_chain_defaults();
  END IF;
END $$;

-- DOWN
-- Nothing to undo by hand: the chains it switched on are edited, or switched
-- off, on the Approval Chains screen like any other.
