-- ============================================================================
-- TENANT DB: 15350 a leave request goes to the line manager, then the CEO
-- (owner decision D5 of 15/12/2026, doc/CONTROL_AUDIT_2026-12-15.md, A-01).
--
-- ── THE GAP ────────────────────────────────────────────────────────────────
--
-- 0467 made the Leave request chain with ONE step: Management, with the
-- APPROVER capability (a Signing Authority). Nobody holds that capability on a
-- new company, and Management has no `approve` on leave (MOD-15), so the step
-- notified the manager "awaiting your approval" and then refused them. Only
-- the CEO, who passes every check, could decide a leave.
--
-- The owner's rule is the cash request's shape: the requester's line manager
-- (employee.reports_to; skipped when there is none, executor.js), then the CEO.
-- A company changes it on Control, Approval Chains.
--
-- ── WHAT IS CHANGED, AND WHAT IS LEFT ALONE ────────────────────────────────
--
-- Only a chain still as 0467 and 15130 left it: one active Role step, any of
-- the roles 0506 could have picked or none, with no amount band, on an active
-- chain. A company that has edited its leave chain keeps its own. The old step
-- is retired when an approval used it (History keeps it), else removed.
--
-- A fresh provision runs the migrations before the seeds, when there are no
-- roles and the chain's step has no role yet, so this does nothing there and
-- seed 909997 calls the same function after 90992 has finished the chains.
--
-- TEST takes LIVE's Leave request chain (copy_live_approval_chains, 15130).
-- ============================================================================

CREATE OR REPLACE FUNCTION apply_leave_chain_default()
RETURNS uuid
LANGUAGE plpgsql
AS $fn$
DECLARE
  v_ceo   uuid;
  v_wf    uuid;
  v_count integer;
  v_step  RECORD;
BEGIN
  IF current_schema() = 'sandbox' THEN
    RETURN NULL;
  END IF;
  SELECT role_id INTO v_ceo FROM role WHERE code = 'CEO' LIMIT 1;
  IF v_ceo IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT w.workflow_id INTO v_wf
    FROM workflow w JOIN event_type et ON et.event_type_id = w.event_type_id
   WHERE et.key = 'leave_allowance.created' AND w.is_active AND w.retired_at IS NULL
   ORDER BY w.created_at DESC LIMIT 1;
  IF v_wf IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT count(*) INTO v_count FROM workflow_step WHERE workflow_id = v_wf AND retired_at IS NULL;
  IF v_count <> 1 THEN
    RETURN NULL;
  END IF;
  SELECT s.*, r.code AS role_code INTO v_step
    FROM workflow_step s LEFT JOIN role r ON r.role_id = s.role_id
   WHERE s.workflow_id = v_wf AND s.retired_at IS NULL;
  IF v_step.approver_kind IS DISTINCT FROM 'ROLE'
     OR v_step.min_amount_xaf IS NOT NULL OR v_step.max_amount_xaf IS NOT NULL
     OR v_step.scope_id IS NOT NULL
     OR NOT (v_step.role_id IS NULL OR v_step.role_code IN ('HR_MANAGER', 'MANAGEMENT')) THEN
    RETURN NULL;  -- the company's own chain
  END IF;

  IF EXISTS (SELECT 1 FROM approval_task t WHERE t.workflow_step_id = v_step.workflow_step_id) THEN
    UPDATE workflow_step SET retired_at = now() WHERE workflow_step_id = v_step.workflow_step_id;
  ELSE
    -- DESTRUCTIVE: the default step no approval ever used; replaced below (owner, D5 of 15/12/2026).
    DELETE FROM workflow_step WHERE workflow_step_id = v_step.workflow_step_id;
  END IF;

  INSERT INTO workflow_step (workflow_id, step_seq, step_kind, role_id, approver_kind)
  VALUES (v_wf, 1, 'APPROVE', NULL, 'LINE_MANAGER'),
         (v_wf, 2, 'APPROVE', v_ceo, 'ROLE')
  ON CONFLICT DO NOTHING;

  -- Approvals still waiting on the old step reached nobody but the CEO; they
  -- are the CEO's now, by name as well as in fact.
  UPDATE approval_task SET assigned_role_id = v_ceo
   WHERE workflow_step_id = v_step.workflow_step_id AND status = 'PENDING';

  INSERT INTO workflow_version (workflow_id, version_no, snapshot, change_note, changed_by_name)
  SELECT v_wf, COALESCE(MAX(v.version_no), 0) + 1,
         jsonb_build_object('name', (SELECT name FROM workflow WHERE workflow_id = v_wf), 'is_active', true,
           'steps', jsonb_build_array(
             jsonb_build_object('step_seq', 1, 'step_kind', 'APPROVE', 'approver_kind', 'LINE_MANAGER', 'role_id', NULL,
               'scope_id', NULL, 'capability_code', NULL, 'min_amount_xaf', NULL, 'max_amount_xaf', NULL),
             jsonb_build_object('step_seq', 2, 'step_kind', 'APPROVE', 'approver_kind', 'ROLE', 'role_id', v_ceo,
               'scope_id', NULL, 'capability_code', NULL, 'min_amount_xaf', NULL, 'max_amount_xaf', NULL))),
         'Line manager first, then the CEO (owner decision D5, 15/12/2026).', 'Praxis'
    FROM workflow_version v WHERE v.workflow_id = v_wf
  ON CONFLICT (workflow_id, version_no) DO NOTHING;

  RAISE NOTICE '[15350] %: Leave request chain is now Line manager, then CEO.', current_schema();
  RETURN v_wf;
END
$fn$;

SELECT apply_leave_chain_default();

-- ── SANDBOX pass: TEST takes LIVE's Leave request chain ────────────────────
DO $$
DECLARE
  v_wf uuid;
BEGIN
  IF current_schema() IS DISTINCT FROM 'sandbox' OR to_regclass('live.workflow') IS NULL THEN
    RETURN;
  END IF;
  SELECT w.workflow_id INTO v_wf
    FROM live.workflow w JOIN live.event_type et ON et.event_type_id = w.event_type_id
   WHERE et.key = 'leave_allowance.created' AND w.is_active AND w.retired_at IS NULL
   ORDER BY w.created_at DESC LIMIT 1;
  IF v_wf IS NOT NULL THEN
    PERFORM live.copy_live_approval_chains(v_wf);
  END IF;
END $$;

-- DOWN
-- The chain is edited on Control, Approval Chains like any other; History holds
-- the version before this one. To undo by hand:
-- DROP FUNCTION IF EXISTS apply_leave_chain_default();
