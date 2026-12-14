-- ============================================================================
-- SEED (per tenant schema): 909995 the approval chains for master-data changes
-- (owner decision D1 of 14/12/2026, doc/MASTER_DATA_PARTIES_AUDIT_2026-12-14.md).
--
-- One approvable event per register, so each company decides who approves a
-- sensitive change to it in Control · Approval Chains:
--
--   client.change_requested            Clients            MOD-03
--   supplier.change_requested          Suppliers          MOD-04
--   corporate_entity.change_requested  Corporate Entities MOD-01
--
-- Each gets a default chain of one APPROVE step for the CEO role, which the
-- company edits (a Head of Operations, Finance, several steps). The step's
-- role is the LIVE role: identity is pinned to live (0489), and the executor
-- compares the step's role with the session's role ids, which are live ids. So
-- `live.role` by name, on the sandbox pass too.
--
-- A seed, not a migration: a fresh tenant has no roles while the tenant
-- migrations run (roles are seeded by 9020), and seeds also run on every
-- existing tenant. Guarded and idempotent: ON CONFLICT on the event key, and a
-- chain is created only for an event that has none, so a company's own chain
-- is never overwritten.
-- ============================================================================

INSERT INTO event_type (key, module_key, name, description, is_security_critical, is_approvable) VALUES
 ('client.change_requested', 'MOD-03', 'Client change',
  'A sensitive change to a client in LIVE: status, legal name, credit limit, bank account, tax ID, Verify, Block, Unblock or Merge.',
  false, true),
 ('supplier.change_requested', 'MOD-04', 'Supplier change',
  'A sensitive change to a supplier in LIVE: status, legal name, bank account, tax ID, Verify, Block, Unblock or Merge.',
  false, true),
 ('corporate_entity.change_requested', 'MOD-01', 'Corporate entity change',
  'A change of status of one of your own companies in LIVE.',
  false, true)
ON CONFLICT (key) DO NOTHING;

DO $$
DECLARE
  v_role  uuid;
  v_event uuid;
  v_wf    uuid;
  r       RECORD;
BEGIN
  SELECT role_id INTO v_role FROM live.role WHERE code = 'CEO' LIMIT 1;
  IF v_role IS NULL THEN
    RAISE WARNING '[909995] no CEO role yet: master-data chains not seeded';
    RETURN;
  END IF;

  FOR r IN
    SELECT * FROM (VALUES
      ('client.change_requested',           'Client change approval'),
      ('supplier.change_requested',         'Supplier change approval'),
      ('corporate_entity.change_requested', 'Corporate entity change approval')
    ) AS t(event_key, wf_name)
  LOOP
    SELECT event_type_id INTO v_event FROM event_type WHERE key = r.event_key;
    IF v_event IS NULL OR EXISTS (SELECT 1 FROM workflow WHERE event_type_id = v_event) THEN
      CONTINUE; -- missing, or the company already has its own chain
    END IF;

    INSERT INTO workflow (event_type_id, name, is_active)
    VALUES (v_event, r.wf_name, true)
    RETURNING workflow_id INTO v_wf;

    INSERT INTO workflow_step (workflow_id, step_seq, step_kind, role_id)
    VALUES (v_wf, 1, 'APPROVE', v_role);
  END LOOP;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING '[909995] could not seed the master-data chains: %', SQLERRM;
END $$;

-- ============================================================================
-- VERIFY
--   SELECT et.key, w.name, ws.step_seq, ws.step_kind, r.code
--     FROM event_type et
--     JOIN workflow w       ON w.event_type_id = et.event_type_id
--     JOIN workflow_step ws ON ws.workflow_id = w.workflow_id
--     LEFT JOIN live.role r ON r.role_id = ws.role_id
--    WHERE et.key LIKE '%.change_requested' ORDER BY 1;
--
-- DOWN
--   Removes the seeded chains only while nothing has used them, then the events.
--   DELETE FROM workflow w USING event_type et
--    WHERE w.event_type_id = et.event_type_id
--      AND et.key IN ('client.change_requested', 'supplier.change_requested', 'corporate_entity.change_requested')
--      AND NOT EXISTS (SELECT 1 FROM approval_task t WHERE t.workflow_id = w.workflow_id);
--   DELETE FROM event_type et
--    WHERE et.key IN ('client.change_requested', 'supplier.change_requested', 'corporate_entity.change_requested')
--      AND NOT EXISTS (SELECT 1 FROM workflow w WHERE w.event_type_id = et.event_type_id);
-- ============================================================================
