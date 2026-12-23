-- ============================================================================
-- TENANT DB 15754: a transit order and a delivery note are approved before they
-- go out, and are sent to the client from their own page (owner decision,
-- 23/12/2026), the way a quotation is since 15590.
--
-- ── WHAT CHANGES ────────────────────────────────────────────────────────────
--   1. Send for Approval. `approval_state` on a DRAFT is NULL (not asked),
--      PENDING, APPROVED or REJECTED (with the approver's reason in
--      `approval_note`). Only an approved draft is numbered and issued; any
--      change after approval clears it. The chains are the events
--      `transit_order.submitted` (MOD-30) and `delivery_note.submitted`
--      (MOD-32), one step each, CEO / Executive, by ROLE, edited like any other
--      in Control, Approval Chains.
--      10693 left the transit order without approval because nobody had asked
--      for it. Now somebody has.
--   2. Send to Client. `sent_*` keeps where it last went, when and by whom, on
--      the send points `transit_order.sent` and `delivery_note.sent`: a tenant
--      who routes its operations papers from its own address is obeyed.
--   3. A transit order the client signs online is signed. `signature_request_id`
--      names the chain that signed it, which is the evidence a scan is for an
--      order signed by hand; the declaration may be recorded on either.
--
-- ── THE 13791 RULE ──────────────────────────────────────────────────────────
-- Both tables exist, so they gain PLAIN columns only. The vocabulary of
-- `approval_state` is held by operations/_shared/paper-approval.js.
--
-- ── DATA ────────────────────────────────────────────────────────────────────
-- LIVE: a chain is created for each event when the tenant has a CEO role and no
-- chain on the event yet. A NEW tenant has no roles while the migrations run, so
-- seed 90999992 calls the same function after the roles exist. TEST takes LIVE's
-- chains (WF-07). Papers already issued are left as they are.
--
-- Rerunnable: every DDL is guarded, every data step checks before it writes.
-- ============================================================================

ALTER TABLE transit_order ADD COLUMN IF NOT EXISTS approval_state text;
ALTER TABLE transit_order ADD COLUMN IF NOT EXISTS approval_note text;
ALTER TABLE transit_order ADD COLUMN IF NOT EXISTS approval_requested_at timestamptz;
ALTER TABLE transit_order ADD COLUMN IF NOT EXISTS approval_decided_at timestamptz;
ALTER TABLE transit_order ADD COLUMN IF NOT EXISTS sent_to text;
ALTER TABLE transit_order ADD COLUMN IF NOT EXISTS sent_cc text[];
ALTER TABLE transit_order ADD COLUMN IF NOT EXISTS sent_subject text;
ALTER TABLE transit_order ADD COLUMN IF NOT EXISTS sent_at timestamptz;
ALTER TABLE transit_order ADD COLUMN IF NOT EXISTS sent_by uuid;
ALTER TABLE transit_order ADD COLUMN IF NOT EXISTS signature_request_id uuid;

ALTER TABLE delivery_note ADD COLUMN IF NOT EXISTS approval_state text;
ALTER TABLE delivery_note ADD COLUMN IF NOT EXISTS approval_note text;
ALTER TABLE delivery_note ADD COLUMN IF NOT EXISTS approval_requested_at timestamptz;
ALTER TABLE delivery_note ADD COLUMN IF NOT EXISTS approval_decided_at timestamptz;
ALTER TABLE delivery_note ADD COLUMN IF NOT EXISTS sent_to text;
ALTER TABLE delivery_note ADD COLUMN IF NOT EXISTS sent_cc text[];
ALTER TABLE delivery_note ADD COLUMN IF NOT EXISTS sent_subject text;
ALTER TABLE delivery_note ADD COLUMN IF NOT EXISTS sent_at timestamptz;
ALTER TABLE delivery_note ADD COLUMN IF NOT EXISTS sent_by uuid;

COMMENT ON COLUMN transit_order.approval_state IS
  'Send for Approval (15754): NULL (not asked), PENDING, APPROVED, REJECTED. Only an APPROVED draft is issued. Held by operations/_shared/paper-approval.js (13791).';
COMMENT ON COLUMN delivery_note.approval_state IS
  'Send for Approval (15754): NULL (not asked), PENDING, APPROVED, REJECTED. Only an APPROVED draft is issued. Held by operations/_shared/paper-approval.js (13791).';
COMMENT ON COLUMN transit_order.signature_request_id IS
  'The signing chain the client signed this order through (15754): the evidence of an online signature, as signature_vault_id is of a scan.';

-- The two approvable events, in both schemas (the TEST copy maps chains by key),
-- and the two that say a paper left by email.
INSERT INTO event_type (key, module_key, name, description, is_security_critical, is_approvable) VALUES
 ('transit_order.submitted', 'MOD-30', 'Transit order sent for approval',
  'Operations sent a transit order for approval before it goes to the client. Its chain decides whether it may be issued.', false, true),
 ('delivery_note.submitted', 'MOD-32', 'Delivery note sent for approval',
  'Operations sent a delivery note for approval before it goes to the client. Its chain decides whether it may be issued.', false, true),
 ('transit_order.sent', 'MOD-30', 'Transit order emailed to the client', NULL, false, false),
 ('delivery_note.sent', 'MOD-32', 'Delivery note emailed to the client', NULL, false, false)
ON CONFLICT (key) DO NOTHING;

-- The send points. `delivery_note.sent` has been in the registry since 10726,
-- declared and never sent from.
INSERT INTO mail_send_point
  (send_point_key, module_key, group_key, label_en, label_fr, description_en, description_fr,
   legacy_purpose, default_catalogue_key, is_wired, is_system, sort_order)
SELECT 'transit_order.sent', 'MOD-30', d.group_key, 'Transit order sent', 'Ordre de transit envoyé',
       'A transit order sent to the client to sign.', 'Un ordre de transit envoyé au client pour signature.',
       d.legacy_purpose, d.default_catalogue_key, true, true, d.sort_order
  FROM mail_send_point d WHERE d.send_point_key = 'delivery_note.sent'
ON CONFLICT (send_point_key) DO NOTHING;
UPDATE mail_send_point SET is_wired = true WHERE send_point_key = 'delivery_note.sent' AND NOT is_wired;

-- One chain per paper: one step, CEO / Executive, by role.
CREATE OR REPLACE FUNCTION apply_file_paper_chain_defaults()
RETURNS integer
LANGUAGE plpgsql
AS $fn$
DECLARE
  p       RECORD;
  v_ceo   uuid;
  v_event uuid;
  v_wf    uuid;
  v_made  integer := 0;
BEGIN
  IF current_schema() = 'sandbox' THEN
    RETURN 0;
  END IF;
  SELECT role_id INTO v_ceo FROM role WHERE code = 'CEO' LIMIT 1;
  IF v_ceo IS NULL THEN
    RAISE NOTICE '[15754] %: no CEO role yet; the transit order and delivery note chains wait for the seeds.', current_schema();
    RETURN 0;
  END IF;
  FOR p IN
    SELECT * FROM (VALUES
      ('transit_order.submitted', 'Transit Order', 'Every transit order is approved by the CEO before it goes to the client (owner decision, 23/12/2026).'),
      ('delivery_note.submitted', 'Delivery Note', 'Every delivery note is approved by the CEO before it goes to the client (owner decision, 23/12/2026).')
    ) AS t(event_key, chain_name, why)
  LOOP
    SELECT event_type_id INTO v_event FROM event_type WHERE key = p.event_key;
    IF v_event IS NULL THEN CONTINUE; END IF;
    -- A chain already on the event (made here before, or by the owner) is left alone.
    IF EXISTS (SELECT 1 FROM workflow WHERE event_type_id = v_event AND retired_at IS NULL) THEN CONTINUE; END IF;
    v_wf := NULL;
    INSERT INTO workflow (event_type_id, name, is_active)
    VALUES (v_event, p.chain_name, true)
    ON CONFLICT DO NOTHING
    RETURNING workflow_id INTO v_wf;
    IF v_wf IS NULL THEN CONTINUE; END IF;
    INSERT INTO workflow_step (workflow_id, step_seq, step_kind, role_id, approver_kind)
    VALUES (v_wf, 1, 'APPROVE', v_ceo, 'ROLE')
    ON CONFLICT DO NOTHING;
    INSERT INTO workflow_version (workflow_id, version_no, snapshot, change_note, changed_by_name)
    VALUES (v_wf, 1,
            jsonb_build_object('name', p.chain_name, 'is_active', true,
              'steps', jsonb_build_array(jsonb_build_object(
                'step_seq', 1, 'step_kind', 'APPROVE', 'approver_kind', 'ROLE', 'role_id', v_ceo,
                'scope_id', NULL, 'capability_code', NULL, 'min_amount_xaf', NULL, 'max_amount_xaf', NULL))),
            p.why, 'Praxis')
    ON CONFLICT (workflow_id, version_no) DO NOTHING;
    -- The owner decided this event needs approval.
    UPDATE event_type SET approval_needed = true WHERE event_type_id = v_event;
    v_made := v_made + 1;
  END LOOP;
  RETURN v_made;
END
$fn$;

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
      PERFORM copy_live_approval_chains(w.workflow_id);
    END LOOP;
  ELSE
    PERFORM apply_file_paper_chain_defaults();
  END IF;
END $$;

-- DOWN
-- DELETE FROM workflow_version v USING workflow w, event_type et
--  WHERE v.workflow_id = w.workflow_id AND w.event_type_id = et.event_type_id
--    AND et.key IN ('transit_order.submitted', 'delivery_note.submitted')
--    AND NOT EXISTS (SELECT 1 FROM approval_task t WHERE t.workflow_id = w.workflow_id);
-- DELETE FROM workflow_step s USING workflow w, event_type et
--  WHERE s.workflow_id = w.workflow_id AND w.event_type_id = et.event_type_id
--    AND et.key IN ('transit_order.submitted', 'delivery_note.submitted')
--    AND NOT EXISTS (SELECT 1 FROM approval_task t WHERE t.workflow_id = w.workflow_id);
-- DELETE FROM workflow w USING event_type et
--  WHERE w.event_type_id = et.event_type_id
--    AND et.key IN ('transit_order.submitted', 'delivery_note.submitted')
--    AND NOT EXISTS (SELECT 1 FROM approval_task t WHERE t.workflow_id = w.workflow_id);
-- DELETE FROM event_type et WHERE et.key IN ('transit_order.submitted', 'delivery_note.submitted', 'transit_order.sent', 'delivery_note.sent')
--    AND NOT EXISTS (SELECT 1 FROM workflow w WHERE w.event_type_id = et.event_type_id);
-- DROP FUNCTION IF EXISTS apply_file_paper_chain_defaults();
-- DELETE FROM mail_send_point WHERE send_point_key = 'transit_order.sent';
-- UPDATE mail_send_point SET is_wired = false WHERE send_point_key = 'delivery_note.sent';
-- ALTER TABLE transit_order DROP COLUMN IF EXISTS signature_request_id;
-- ALTER TABLE transit_order DROP COLUMN IF EXISTS sent_by;
-- ALTER TABLE transit_order DROP COLUMN IF EXISTS sent_at;
-- ALTER TABLE transit_order DROP COLUMN IF EXISTS sent_subject;
-- ALTER TABLE transit_order DROP COLUMN IF EXISTS sent_cc;
-- ALTER TABLE transit_order DROP COLUMN IF EXISTS sent_to;
-- ALTER TABLE transit_order DROP COLUMN IF EXISTS approval_decided_at;
-- ALTER TABLE transit_order DROP COLUMN IF EXISTS approval_requested_at;
-- ALTER TABLE transit_order DROP COLUMN IF EXISTS approval_note;
-- ALTER TABLE transit_order DROP COLUMN IF EXISTS approval_state;
-- ALTER TABLE delivery_note DROP COLUMN IF EXISTS sent_by;
-- ALTER TABLE delivery_note DROP COLUMN IF EXISTS sent_at;
-- ALTER TABLE delivery_note DROP COLUMN IF EXISTS sent_subject;
-- ALTER TABLE delivery_note DROP COLUMN IF EXISTS sent_cc;
-- ALTER TABLE delivery_note DROP COLUMN IF EXISTS sent_to;
-- ALTER TABLE delivery_note DROP COLUMN IF EXISTS approval_decided_at;
-- ALTER TABLE delivery_note DROP COLUMN IF EXISTS approval_requested_at;
-- ALTER TABLE delivery_note DROP COLUMN IF EXISTS approval_note;
-- ALTER TABLE delivery_note DROP COLUMN IF EXISTS approval_state;
