-- ============================================================================
-- TENANT DB 16113: the papers of what has already happened are approved, and
-- their approver signs them (SIG-08, owner decisions, 29/12/2026: "Build an
-- approval chain for all of them so they get submitted and are approved too",
-- one step each to begin with, for the CEO).
--
-- Money received, an advance, goods received, a warehouse receipt, a stock
-- count, a trip, a repair. The record counts at once; only its paper waits
-- (vault/document_signature/fact-papers.js).
--
--   event_type      the event each chain hangs on, so Approval Chains lists it.
--   workflow        one step, CEO. A company that has a chain on the event keeps
--                   it, and any of these can be changed or switched off there.
--   setting         each paper's menu of signatures, as 16111 gave the books
--                   theirs: a stamp, or the person's own drawn signature.
--
-- Nothing is asked for a record already there: it prints as it did.
-- Structure and defaults only. Rerunnable.
-- ============================================================================

INSERT INTO event_type (key, module_key, name, description, is_security_critical, is_approvable) VALUES
 ('payment_receipt.submitted', 'MOD-52', 'Payment receipt sent for approval',
  'Money was received and is in the books. Its chain decides whether the receipt may go to the client.', false, true),
 ('proforma_advance.submitted', 'MOD-50', 'Advance receipt sent for approval',
  'An advance was received and is in the books. Its chain decides whether the receipt may go to the client.', false, true),
 ('goods_received.submitted', 'MOD-61', 'Goods received note sent for approval',
  'Goods were received against a purchase order. Its chain approves the note.', false, true),
 ('grn.submitted', 'MOD-33', 'Warehouse receipt sent for approval',
  'Goods were received in the warehouse and checked. Its chain approves the receipt.', false, true),
 ('cycle_count_sheet.submitted', 'MOD-38', 'Stock count sent for approval',
  'Somebody counted the stock of a location. Its chain approves the count sheet.', false, true),
 ('trip_sheet.submitted', 'MOD-42', 'Trip sheet sent for approval',
  'A vehicle came back from a trip. Its chain approves the trip sheet.', false, true),
 ('work_order.submitted', 'MOD-41', 'Work order sent for approval',
  'A repair or a service is done. Its chain approves the work order.', false, true)
ON CONFLICT (key) DO NOTHING;

INSERT INTO setting (section, key, value)
SELECT 'signature_policy', t.doc_type,
       jsonb_build_object('allowed', jsonb_build_array('STAMP', 'DRAWN'), 'default', 'STAMP')
  FROM (VALUES ('PAYMENT_RECEIPT'), ('GOODS_RECEIVED'), ('GRN'), ('CYCLE_COUNT_SHEET'), ('TRIP_SHEET'), ('WORK_ORDER')) AS t(doc_type)
ON CONFLICT (section, key) DO NOTHING;

-- One step, for the CEO, on an event that has no chain of its own. Answers whether it was made.
CREATE OR REPLACE FUNCTION add_ceo_chain(p_event text, p_name text, p_note text)
RETURNS boolean
LANGUAGE plpgsql
AS $fn$
DECLARE
  v_ceo   uuid;
  v_event uuid;
  v_wf    uuid;
BEGIN
  IF current_schema() = 'sandbox' THEN
    RETURN false;
  END IF;
  SELECT role_id INTO v_ceo FROM role WHERE code = 'CEO' LIMIT 1;
  IF v_ceo IS NULL THEN
    RAISE NOTICE '[16113] %: no CEO role yet; the chain on % waits for the seeds.', current_schema(), p_event;
    RETURN false;
  END IF;
  SELECT et.event_type_id INTO v_event
    FROM event_type et
   WHERE et.key = p_event AND NOT EXISTS (SELECT 1 FROM workflow w WHERE w.event_type_id = et.event_type_id);
  IF v_event IS NULL THEN
    RETURN false;
  END IF;
  INSERT INTO workflow (event_type_id, name, is_active)
  VALUES (v_event, p_name, true)
  ON CONFLICT DO NOTHING
  RETURNING workflow_id INTO v_wf;
  IF v_wf IS NULL THEN
    RETURN false;
  END IF;
  INSERT INTO workflow_step (workflow_id, step_seq, step_kind, role_id, approver_kind)
  VALUES (v_wf, 1, 'APPROVE', v_ceo, 'ROLE')
  ON CONFLICT DO NOTHING;
  INSERT INTO workflow_version (workflow_id, version_no, snapshot, change_note, changed_by_name)
  VALUES (v_wf, 1,
          jsonb_build_object('name', p_name, 'is_active', true,
            'steps', jsonb_build_array(jsonb_build_object(
              'step_seq', 1, 'step_kind', 'APPROVE', 'approver_kind', 'ROLE', 'role_id', v_ceo,
              'scope_id', NULL, 'capability_code', NULL, 'min_amount_xaf', NULL, 'max_amount_xaf', NULL))),
          p_note, 'Praxis')
  ON CONFLICT (workflow_id, version_no) DO NOTHING;
  UPDATE event_type SET approval_needed = true WHERE event_type_id = v_event;
  RETURN true;
END
$fn$;

-- The seven of them. Answers how many were made.
CREATE OR REPLACE FUNCTION apply_paper_chain_defaults()
RETURNS integer
LANGUAGE sql
AS $fn$
  SELECT count(*) FILTER (WHERE add_ceo_chain(t.key, t.name,
           'The record counts at once. Its paper is approved, and signed, by the CEO to begin with (owner decision, 29/12/2026).'))::integer
    FROM (VALUES
      ('payment_receipt.submitted', 'Payment Receipts'),
      ('proforma_advance.submitted', 'Advance Receipts'),
      ('goods_received.submitted', 'Goods Received Notes'),
      ('grn.submitted', 'Warehouse Receipts'),
      ('cycle_count_sheet.submitted', 'Stock Counts'),
      ('trip_sheet.submitted', 'Trip Sheets'),
      ('work_order.submitted', 'Work Orders')) AS t(key, name)
$fn$;

DO $$
DECLARE
  w RECORD;
BEGIN
  IF current_schema() = 'sandbox' THEN
    FOR w IN
      SELECT lw.workflow_id
        FROM live.workflow lw JOIN live.event_type et ON et.event_type_id = lw.event_type_id
       WHERE et.key IN ('payment_receipt.submitted', 'proforma_advance.submitted', 'goods_received.submitted', 'grn.submitted',
                        'cycle_count_sheet.submitted', 'trip_sheet.submitted', 'work_order.submitted')
         AND lw.is_active AND lw.retired_at IS NULL
    LOOP
      PERFORM copy_live_approval_chains(w.workflow_id);
    END LOOP;
  ELSE
    PERFORM apply_paper_chain_defaults();
  END IF;
END $$;

-- VERIFY
--   SELECT et.key, w.name, w.is_active, count(s.*) AS steps
--     FROM event_type et JOIN workflow w ON w.event_type_id = et.event_type_id
--     LEFT JOIN workflow_step s ON s.workflow_id = w.workflow_id AND s.retired_at IS NULL
--    WHERE et.key IN ('payment_receipt.submitted', 'proforma_advance.submitted', 'goods_received.submitted', 'grn.submitted',
--                     'cycle_count_sheet.submitted', 'trip_sheet.submitted', 'work_order.submitted')
--    GROUP BY 1, 2, 3;
--
-- DOWN
-- DELETE FROM workflow_version v USING workflow w, event_type et
--  WHERE v.workflow_id = w.workflow_id AND w.event_type_id = et.event_type_id
--    AND et.key IN ('payment_receipt.submitted', 'proforma_advance.submitted', 'goods_received.submitted', 'grn.submitted', 'cycle_count_sheet.submitted', 'trip_sheet.submitted', 'work_order.submitted')
--    AND NOT EXISTS (SELECT 1 FROM approval_task t WHERE t.workflow_id = w.workflow_id);
-- DELETE FROM workflow_step s USING workflow w, event_type et
--  WHERE s.workflow_id = w.workflow_id AND w.event_type_id = et.event_type_id
--    AND et.key IN ('payment_receipt.submitted', 'proforma_advance.submitted', 'goods_received.submitted', 'grn.submitted', 'cycle_count_sheet.submitted', 'trip_sheet.submitted', 'work_order.submitted')
--    AND NOT EXISTS (SELECT 1 FROM approval_task t WHERE t.workflow_id = w.workflow_id);
-- DELETE FROM workflow w USING event_type et
--  WHERE w.event_type_id = et.event_type_id
--    AND et.key IN ('payment_receipt.submitted', 'proforma_advance.submitted', 'goods_received.submitted', 'grn.submitted', 'cycle_count_sheet.submitted', 'trip_sheet.submitted', 'work_order.submitted')
--    AND NOT EXISTS (SELECT 1 FROM approval_task t WHERE t.workflow_id = w.workflow_id);
-- DELETE FROM event_type et
--  WHERE et.key IN ('payment_receipt.submitted', 'proforma_advance.submitted', 'goods_received.submitted', 'grn.submitted', 'cycle_count_sheet.submitted', 'trip_sheet.submitted', 'work_order.submitted')
--    AND NOT EXISTS (SELECT 1 FROM workflow w WHERE w.event_type_id = et.event_type_id);
-- DROP FUNCTION IF EXISTS apply_paper_chain_defaults();
-- DROP FUNCTION IF EXISTS add_ceo_chain(text, text, text);
-- DELETE FROM setting WHERE section = 'signature_policy'
--  AND key IN ('PAYMENT_RECEIPT', 'GOODS_RECEIVED', 'GRN', 'CYCLE_COUNT_SHEET', 'TRIP_SHEET', 'WORK_ORDER');
