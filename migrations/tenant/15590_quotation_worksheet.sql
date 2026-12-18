-- ============================================================================
-- TENANT DB — 15590 The quotation is a worksheet (end-to-end test 17/12/2026,
-- rows E2E-11 to E2E-14; owner decisions of the same day).
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
--   E2E-11  No more Full Proposal: the quotation is its lines, its totals and
--           the commercial terms. The terms are ONE text in the quotation's
--           language (`quotation.terms`), started from Quotation Settings and
--           editable on each quotation; the validity date and the payment days
--           (`quotation.payment_terms_days`) are the quotation's own.
--   E2E-12  A notes box (`quotation.notes`) whose bullets and numbering print
--           exactly as typed.
--   E2E-13  A margin view: each line keeps what it costs us
--           (`quotation_line.unit_cost`), taken from the costing, so the
--           worksheet and the Margin tab show cost, price and margin as Sales
--           types. Never printed.
--           Billing per family (`quotation.family_billing`): each family
--           prints its lines, one total, or one price typed for the family.
--           `{ "<family key>": "LINES" | "TOTAL" | "PRICE" }`; a family it does
--           not name prints one total, as every quotation printed before.
--   E2E-14  Send for Approval through an approval chain: `approval_state` on a
--           DRAFT is NULL (not asked), PENDING, APPROVED or REJECTED (with the
--           approver's reason in `approval_note`). Only an approved draft is
--           sent; any change after approval clears it. The chain is the
--           event `quotation.submitted` (MOD-27), one step, CEO / Executive,
--           by ROLE, editable in Control > Approval Chains.
--
-- ── THE 13791 RULE ───────────────────────────────────────────────────────────
-- `quotation` and `quotation_line` exist, so they gain PLAIN columns only. The
-- vocabularies (approval_state, the family modes) are held by the service
-- (quotation.rules APPROVAL_STATES, FAMILY_MODES) and said here.
--
-- ── DATA ─────────────────────────────────────────────────────────────────────
--   1. `terms` is filled from the old Terms section, in the quotation's own
--      language (the other language when that one is empty), so a quotation
--      prints the terms it printed before. The section rows are kept, unread.
--   2. LIVE: the Quotation chain is created when the tenant has a CEO role
--      and no chain on the event yet. A NEW tenant has no roles when the
--      migrations run, so seed 9099993 calls the same function after the
--      roles exist. TEST takes LIVE's chain (WF-07).
--
-- Rerunnable: every DDL is guarded; every data step checks before it writes.
-- ============================================================================

ALTER TABLE quotation_line ADD COLUMN IF NOT EXISTS unit_cost numeric(18,2);
ALTER TABLE quotation ADD COLUMN IF NOT EXISTS notes text;
ALTER TABLE quotation ADD COLUMN IF NOT EXISTS terms text;
ALTER TABLE quotation ADD COLUMN IF NOT EXISTS payment_terms_days integer;
ALTER TABLE quotation ADD COLUMN IF NOT EXISTS family_billing jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE quotation ADD COLUMN IF NOT EXISTS approval_state text;
ALTER TABLE quotation ADD COLUMN IF NOT EXISTS approval_note text;
ALTER TABLE quotation ADD COLUMN IF NOT EXISTS approval_requested_at timestamptz;
ALTER TABLE quotation ADD COLUMN IF NOT EXISTS approval_decided_at timestamptz;

COMMENT ON COLUMN quotation_line.unit_cost IS
  'What one unit of this line costs us (15590), from the costing it was priced from or typed by Sales. Never printed. NULL = not known.';
COMMENT ON COLUMN quotation.family_billing IS
  'How each family prints (15590): {"<family key>": "LINES" | "TOTAL" | "PRICE"}. Missing key = TOTAL. Held by quotation.rules FAMILY_MODES (13791).';
COMMENT ON COLUMN quotation.approval_state IS
  'Send for Approval (15590): NULL (not asked), PENDING, APPROVED, REJECTED. Only an APPROVED draft is sent. Held by quotation.rules APPROVAL_STATES (13791).';

-- 1. The terms, from the Terms section, in the quotation's language.
UPDATE quotation q
   SET terms = COALESCE(
         NULLIF(btrim(CASE WHEN COALESCE(q.language, 'EN') = 'FR' THEN s.body_fr ELSE s.body_en END), ''),
         NULLIF(btrim(CASE WHEN COALESCE(q.language, 'EN') = 'FR' THEN s.body_en ELSE s.body_fr END), ''))
  FROM quotation_section s
 WHERE s.quotation_id = q.quotation_id AND s.section_key = 'terms' AND s.enabled IS DISTINCT FROM false
   AND q.terms IS NULL;

-- The approvable event, in both schemas (the TEST copy maps chains by key).
INSERT INTO event_type (key, module_key, name, description, is_security_critical, is_approvable)
VALUES ('quotation.submitted', 'MOD-27', 'Quotation sent for approval',
        'Sales sent a quotation for approval before it goes to the client. Its chain decides whether it may be sent.', false, true)
ON CONFLICT (key) DO NOTHING;

-- 2. The Quotation chain: one step, CEO / Executive, by role.
CREATE OR REPLACE FUNCTION apply_quotation_chain_default()
RETURNS uuid
LANGUAGE plpgsql
AS $fn$
DECLARE
  v_ceo   uuid;
  v_event uuid;
  v_wf    uuid;
BEGIN
  IF current_schema() = 'sandbox' THEN
    RETURN NULL;
  END IF;
  SELECT role_id INTO v_ceo FROM role WHERE code = 'CEO' LIMIT 1;
  SELECT event_type_id INTO v_event FROM event_type WHERE key = 'quotation.submitted';
  IF v_ceo IS NULL OR v_event IS NULL THEN
    RAISE NOTICE '[15590] %: no CEO role or event yet; the quotation chain waits for the seeds.', current_schema();
    RETURN NULL;
  END IF;
  -- A chain already on the event (made here before, or by the owner) is left alone.
  SELECT workflow_id INTO v_wf FROM workflow WHERE event_type_id = v_event AND retired_at IS NULL
   ORDER BY created_at DESC LIMIT 1;
  IF v_wf IS NOT NULL THEN
    RETURN v_wf;
  END IF;
  INSERT INTO workflow (event_type_id, name, is_active)
  VALUES (v_event, 'Quotation', true)
  ON CONFLICT DO NOTHING
  RETURNING workflow_id INTO v_wf;
  IF v_wf IS NULL THEN
    RETURN NULL;
  END IF;
  INSERT INTO workflow_step (workflow_id, step_seq, step_kind, role_id, approver_kind)
  VALUES (v_wf, 1, 'APPROVE', v_ceo, 'ROLE')
  ON CONFLICT DO NOTHING;
  INSERT INTO workflow_version (workflow_id, version_no, snapshot, change_note, changed_by_name)
  VALUES (v_wf, 1,
          jsonb_build_object('name', 'Quotation', 'is_active', true,
            'steps', jsonb_build_array(jsonb_build_object(
              'step_seq', 1, 'step_kind', 'APPROVE', 'approver_kind', 'ROLE', 'role_id', v_ceo,
              'scope_id', NULL, 'capability_code', NULL, 'min_amount_xaf', NULL, 'max_amount_xaf', NULL))),
          'Every quotation is approved by the CEO before it is sent (owner decision, 17/12/2026).', 'Praxis')
  ON CONFLICT (workflow_id, version_no) DO NOTHING;
  -- The owner decided this event needs approval.
  UPDATE event_type SET approval_needed = true WHERE event_type_id = v_event;
  RETURN v_wf;
END
$fn$;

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
      PERFORM copy_live_approval_chains(v_wf);
    END IF;
  ELSE
    PERFORM apply_quotation_chain_default();
  END IF;
END $$;

-- DOWN
-- DELETE FROM workflow_version v USING workflow w, event_type et
--  WHERE v.workflow_id = w.workflow_id AND w.event_type_id = et.event_type_id AND et.key = 'quotation.submitted'
--    AND NOT EXISTS (SELECT 1 FROM approval_task t WHERE t.workflow_id = w.workflow_id);
-- DELETE FROM workflow_step s USING workflow w, event_type et
--  WHERE s.workflow_id = w.workflow_id AND w.event_type_id = et.event_type_id AND et.key = 'quotation.submitted'
--    AND NOT EXISTS (SELECT 1 FROM approval_task t WHERE t.workflow_id = w.workflow_id);
-- DELETE FROM workflow w USING event_type et
--  WHERE w.event_type_id = et.event_type_id AND et.key = 'quotation.submitted'
--    AND NOT EXISTS (SELECT 1 FROM approval_task t WHERE t.workflow_id = w.workflow_id);
-- DELETE FROM event_type et WHERE et.key = 'quotation.submitted'
--    AND NOT EXISTS (SELECT 1 FROM workflow w WHERE w.event_type_id = et.event_type_id);
-- DROP FUNCTION IF EXISTS apply_quotation_chain_default();
-- ALTER TABLE quotation DROP COLUMN IF EXISTS approval_decided_at;
-- ALTER TABLE quotation DROP COLUMN IF EXISTS approval_requested_at;
-- ALTER TABLE quotation DROP COLUMN IF EXISTS approval_note;
-- ALTER TABLE quotation DROP COLUMN IF EXISTS approval_state;
-- ALTER TABLE quotation DROP COLUMN IF EXISTS family_billing;
-- ALTER TABLE quotation DROP COLUMN IF EXISTS payment_terms_days;
-- ALTER TABLE quotation DROP COLUMN IF EXISTS terms;
-- ALTER TABLE quotation DROP COLUMN IF EXISTS notes;
-- ALTER TABLE quotation_line DROP COLUMN IF EXISTS unit_cost;
