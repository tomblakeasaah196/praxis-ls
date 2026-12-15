-- ============================================================================
-- SEED (per tenant schema): 909995 the approval chain for treasury account
-- changes (owner decision D2 of 15/12/2026,
-- doc/MASTER_DATA_MONEY_AUDIT_2026-12-15.md).
--
-- Group 1's D1 (seed 90991) put sensitive changes to clients, suppliers and
-- corporate entities through Approval Chains. D2 does the same for a treasury
-- account: in LIVE, Verify, a change to the bank identity (bank name, account
-- number, IBAN, SWIFT / BIC, Mobile Money number and network), Set Primary and
-- Deactivate are written as a PENDING party_change_request (party_kind
-- 'treasury_account') and applied when this chain approves them. TEST applies
-- them at once.
--
--   treasury_account.change_requested   Treasury   MOD-09
--
-- Default chain: one APPROVE step for the CEO role, which the company edits in
-- Control · Approval Chains. The step's role is the LIVE role (identity is
-- pinned to live, 0489), so `live.role` by name, on the sandbox pass too.
--
-- A seed, not a migration: a fresh tenant has no roles while the tenant
-- migrations run (roles are seeded by 9020). Guarded and idempotent: ON
-- CONFLICT on the event key, and a chain is created only for an event that has
-- none, so a company's own chain is never overwritten.
-- ============================================================================

INSERT INTO event_type (key, module_key, name, description, is_security_critical, is_approvable) VALUES
 ('treasury_account.change_requested', 'MOD-09', 'Treasury account change',
  'A sensitive change to a treasury account in LIVE: Verify, bank or Mobile Money details, Set Primary or Deactivate.',
  false, true)
ON CONFLICT (key) DO NOTHING;

DO $$
DECLARE
  v_role  uuid;
  v_event uuid;
  v_wf    uuid;
BEGIN
  SELECT role_id INTO v_role FROM live.role WHERE code = 'CEO' LIMIT 1;
  IF v_role IS NULL THEN
    RAISE WARNING '[909995] no CEO role yet: treasury chain not seeded';
    RETURN;
  END IF;

  SELECT event_type_id INTO v_event FROM event_type WHERE key = 'treasury_account.change_requested';
  IF v_event IS NULL OR EXISTS (SELECT 1 FROM workflow WHERE event_type_id = v_event) THEN
    RETURN; -- missing, or the company already has its own chain
  END IF;

  INSERT INTO workflow (event_type_id, name, is_active)
  VALUES (v_event, 'Treasury account change approval', true)
  RETURNING workflow_id INTO v_wf;

  INSERT INTO workflow_step (workflow_id, step_seq, step_kind, role_id)
  VALUES (v_wf, 1, 'APPROVE', v_role);
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING '[909995] could not seed the treasury chain: %', SQLERRM;
END $$;

-- ============================================================================
-- VERIFY
--   SELECT et.key, w.name, ws.step_seq, ws.step_kind, r.code
--     FROM event_type et
--     JOIN workflow w       ON w.event_type_id = et.event_type_id
--     JOIN workflow_step ws ON ws.workflow_id = w.workflow_id
--     LEFT JOIN live.role r ON r.role_id = ws.role_id
--    WHERE et.key = 'treasury_account.change_requested';
--
-- DOWN
--   Removes the seeded chain only while nothing has used it, then the event.
--   DELETE FROM workflow w USING event_type et
--    WHERE w.event_type_id = et.event_type_id
--      AND et.key = 'treasury_account.change_requested'
--      AND NOT EXISTS (SELECT 1 FROM approval_task t WHERE t.workflow_id = w.workflow_id);
--   DELETE FROM event_type et
--    WHERE et.key = 'treasury_account.change_requested'
--      AND NOT EXISTS (SELECT 1 FROM workflow w WHERE w.event_type_id = et.event_type_id);
-- ============================================================================
