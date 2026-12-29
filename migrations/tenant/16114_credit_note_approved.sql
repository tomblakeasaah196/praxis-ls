-- ============================================================================
-- TENANT DB 16114: a credit note is approved before it takes anything off what
-- a client owes, and its approver signs it (SIG-08, owner decisions,
-- 29/12/2026: "a credit note, bank letter or reminder has no effect until it is
-- approved", one step to begin with, for the CEO).
--
--   event_type   the event its chain hangs on, so Approval Chains lists it.
--   workflow     one step, CEO, unless the company has a chain on it already.
--   setting      its menu of signatures, as 16113 gave the receipts theirs.
--
-- A draft already there is submitted like any other. One already posted keeps
-- what it says. Structure and defaults only. Rerunnable.
-- ============================================================================

INSERT INTO event_type (key, module_key, name, description, is_security_critical, is_approvable) VALUES
 ('credit_note.submitted', 'MOD-51', 'Credit note sent for approval',
  'A credit note takes money off what a client owes. Its chain decides before it is numbered and posted.', false, true)
ON CONFLICT (key) DO NOTHING;

INSERT INTO setting (section, key, value)
VALUES ('signature_policy', 'CREDIT_NOTE', jsonb_build_object('allowed', jsonb_build_array('STAMP', 'DRAWN'), 'default', 'STAMP'))
ON CONFLICT (section, key) DO NOTHING;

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
      PERFORM copy_live_approval_chains(w.workflow_id);
    END LOOP;
  ELSE
    PERFORM add_ceo_chain('credit_note.submitted', 'Credit Notes',
      'A credit note has no effect until it is approved, by the CEO to begin with (owner decision, 29/12/2026).');
  END IF;
END $$;

-- VERIFY
--   SELECT w.name, w.is_active, count(s.*) AS steps
--     FROM event_type et JOIN workflow w ON w.event_type_id = et.event_type_id
--     LEFT JOIN workflow_step s ON s.workflow_id = w.workflow_id AND s.retired_at IS NULL
--    WHERE et.key = 'credit_note.submitted' GROUP BY 1, 2;
--
-- DOWN
-- DELETE FROM workflow_version v USING workflow w, event_type et
--  WHERE v.workflow_id = w.workflow_id AND w.event_type_id = et.event_type_id AND et.key = 'credit_note.submitted'
--    AND NOT EXISTS (SELECT 1 FROM approval_task t WHERE t.workflow_id = w.workflow_id);
-- DELETE FROM workflow_step s USING workflow w, event_type et
--  WHERE s.workflow_id = w.workflow_id AND w.event_type_id = et.event_type_id AND et.key = 'credit_note.submitted'
--    AND NOT EXISTS (SELECT 1 FROM approval_task t WHERE t.workflow_id = w.workflow_id);
-- DELETE FROM workflow w USING event_type et
--  WHERE w.event_type_id = et.event_type_id AND et.key = 'credit_note.submitted'
--    AND NOT EXISTS (SELECT 1 FROM approval_task t WHERE t.workflow_id = w.workflow_id);
-- DELETE FROM event_type et WHERE et.key = 'credit_note.submitted'
--    AND NOT EXISTS (SELECT 1 FROM workflow w WHERE w.event_type_id = et.event_type_id);
-- DELETE FROM setting WHERE section = 'signature_policy' AND key = 'CREDIT_NOTE';
