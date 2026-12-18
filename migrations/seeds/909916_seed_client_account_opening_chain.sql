-- ============================================================================
-- SEED (per tenant schema): 909916 the approval chain for the Account Opening
-- Form B2B (owner, 18/12/2026; tables in migration 15620).
--
-- A company that signs the form becomes a client in PENDING_REVIEW, and this
-- event decides it: `client.account_opening` on Clients (MOD-03), so each
-- company chooses who approves a new client in Control · Approval Chains. It
-- ships with one APPROVE step for the CEO role (owner: "by default send to
-- CEO"), which the company edits.
--
-- The same shape as 90991 and for the same reasons: a seed, not a migration,
-- because a fresh tenant has no roles while the tenant migrations run; the
-- step's role is the LIVE role (identity is pinned to live, 0489); guarded and
-- idempotent, so a company's own chain is never overwritten.
-- ============================================================================

INSERT INTO event_type (key, module_key, name, description, is_security_critical, is_approvable) VALUES
 ('client.account_opening', 'MOD-03', 'Account opening',
  'A company signed the Account Opening Form. Approving it activates the client and invites its contact to the client portal.',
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
    RAISE WARNING '[909916] no CEO role yet: account opening chain not seeded';
    RETURN;
  END IF;

  SELECT event_type_id INTO v_event FROM event_type WHERE key = 'client.account_opening';
  IF v_event IS NULL OR EXISTS (SELECT 1 FROM workflow WHERE event_type_id = v_event) THEN
    RETURN; -- missing, or the company already has its own chain
  END IF;

  INSERT INTO workflow (event_type_id, name, is_active)
  VALUES (v_event, 'Account opening approval', true)
  RETURNING workflow_id INTO v_wf;

  INSERT INTO workflow_step (workflow_id, step_seq, step_kind, role_id)
  VALUES (v_wf, 1, 'APPROVE', v_role);
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING '[909916] could not seed the account opening chain: %', SQLERRM;
END $$;

-- ============================================================================
-- VERIFY
--   SELECT et.key, w.name, ws.step_seq, ws.step_kind, r.code
--     FROM event_type et
--     JOIN workflow w       ON w.event_type_id = et.event_type_id
--     JOIN workflow_step ws ON ws.workflow_id = w.workflow_id
--     LEFT JOIN live.role r ON r.role_id = ws.role_id
--    WHERE et.key = 'client.account_opening';
-- ============================================================================

-- DOWN
-- DELETE FROM workflow_step WHERE workflow_id IN (SELECT w.workflow_id FROM workflow w
--   JOIN event_type et ON et.event_type_id = w.event_type_id WHERE et.key = 'client.account_opening');
-- DELETE FROM workflow WHERE event_type_id IN (SELECT event_type_id FROM event_type WHERE key = 'client.account_opening');
-- DELETE FROM event_type WHERE key = 'client.account_opening';
-- Usually nothing to undo by hand: the chain is edited on Control, Approval Chains.
