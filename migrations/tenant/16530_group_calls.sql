-- ============================================================================
-- TENANT DB: 16530 A call of up to eight people
-- (doc/SMART_COMMS_GROUP_CALLS_ENGINEERING_GUIDE.md, G2, §3.4)
--
-- Depends on: 14000 (comms_call), 16500 to 16521 (the company wall),
-- 16510 (the indexes of a held and a waiting call).
--
-- A group call is a comms_call of kind GROUP with nobody in callee_id: its
-- people are the rows of comms_call_participant. Every row before this is
-- DIRECT and keeps every rule it had.
--
-- comms_call
--   kind            DIRECT: caller_id and callee_id. GROUP: the participants.
--   media           DIRECT: the sound goes from device to device. ROOM: through
--                   the call server (docker/sfu).
--   host_id         who may remove, mute, lock and end for everyone. Not the
--                   recording: that stays with caller_id.
--   next_host_id    whom the host named to take over when they leave.
--   presenter_id    who shows their screen (G5).
--   mics_locked     only the host talks.
--   from_call_id    the one-to-one call this one grew from.
--   people_rev      goes up with every change of people or rights: a page that
--                   gets an older state ignores it.
--
-- comms_call_participant, one row per person and call
--   seat            their number in this call, never given twice: the side their
--                   recording is filed under (p1, p2 ...) in chapter G4.
--   state           WAITING  their one-to-one call became this one, not in yet
--                   RINGING, BUSY, DND  asked, and what they were doing
--                   JOINED, LEFT, REMOVED, DECLINED, MISSED
--   state_at        since when they are in this state.
--   joined_at       their FIRST arrival, never overwritten. Who was never on
--                   the call never reads its record.
--   app             how new their open page is (16520's caller_app).
--   turn_token      their own relay password, never another person's.
--
-- comms_call_stay, one row each time somebody comes in
--   A phone and a computer, or a page opened again, are two stays of one
--   person: the late goodbye of the first must not take the second out.
--
-- Plain columns on comms_call, no constraint
-- (tests/unit/migration-constraint-ordering.test.js): the services are the one
-- writer. The new tables carry theirs from birth.
-- ============================================================================

ALTER TABLE comms_call ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'DIRECT';
ALTER TABLE comms_call ADD COLUMN IF NOT EXISTS media text NOT NULL DEFAULT 'DIRECT';
ALTER TABLE comms_call ADD COLUMN IF NOT EXISTS host_id uuid;
ALTER TABLE comms_call ADD COLUMN IF NOT EXISTS next_host_id uuid;
ALTER TABLE comms_call ADD COLUMN IF NOT EXISTS presenter_id uuid;
ALTER TABLE comms_call ADD COLUMN IF NOT EXISTS mics_locked boolean NOT NULL DEFAULT false;
ALTER TABLE comms_call ADD COLUMN IF NOT EXISTS from_call_id uuid;
ALTER TABLE comms_call ADD COLUMN IF NOT EXISTS people_rev integer NOT NULL DEFAULT 0;
ALTER TABLE comms_call ALTER COLUMN callee_id DROP NOT NULL;

COMMENT ON COLUMN comms_call.kind IS 'DIRECT: caller_id and callee_id. GROUP: callee_id is empty and the people are in comms_call_participant.';
COMMENT ON COLUMN comms_call.from_call_id IS 'The one-to-one call this group grew from (Add Someone); plain uuid, no FK, like the other plain columns here.';

-- The starter of a group is its caller_id, and stays so after they left it:
-- this rule is about one-to-one calls. The new one first, then the old goes.
CREATE UNIQUE INDEX IF NOT EXISTS uq_comms_call_one_live_direct_caller ON comms_call (caller_id)
  WHERE kind = 'DIRECT' AND caller_away_since IS NULL AND callee_away_since IS NULL
    AND (status = 'RINGING' OR (status = 'IN_CALL' AND NOT waiting));
DROP INDEX IF EXISTS uq_comms_call_one_live_caller;

-- Add Someone pressed by both at once makes one group.
CREATE UNIQUE INDEX IF NOT EXISTS uq_comms_call_one_grown ON comms_call (from_call_id)
  WHERE from_call_id IS NOT NULL AND status IN ('RINGING', 'IN_CALL');

CREATE TABLE IF NOT EXISTS comms_call_participant (
  participant_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  call_id        uuid NOT NULL REFERENCES comms_call(call_id) ON DELETE CASCADE,
  user_id        uuid NOT NULL REFERENCES app_user(user_id),
  seat           integer NOT NULL CHECK (seat BETWEEN 1 AND 99),
  state          text NOT NULL CHECK (state IN ('WAITING', 'RINGING', 'BUSY', 'DND', 'JOINED', 'LEFT', 'DECLINED', 'MISSED', 'REMOVED')),
  state_at       timestamptz NOT NULL DEFAULT now(),
  invited_by     uuid REFERENCES app_user(user_id),
  invited_at     timestamptz NOT NULL DEFAULT now(),
  joined_at      timestamptz,
  app            integer NOT NULL DEFAULT 0,
  ring_alerts    integer,
  turn_token     text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (call_id, user_id),
  UNIQUE (call_id, seat)
);
-- Nobody is on two group calls, whoever writes.
CREATE UNIQUE INDEX IF NOT EXISTS uq_comms_call_participant_one_live
  ON comms_call_participant (user_id) WHERE state = 'JOINED';
CREATE INDEX IF NOT EXISTS ix_comms_call_participant_user
  ON comms_call_participant (user_id, invited_at DESC);
COMMENT ON COLUMN comms_call_participant.turn_token IS
  'Random opaque value this person''s relay password for this call is derived from. Never sent to anybody else.';

CREATE TABLE IF NOT EXISTS comms_call_stay (
  call_id        uuid NOT NULL REFERENCES comms_call(call_id) ON DELETE CASCADE,
  user_id        uuid NOT NULL REFERENCES app_user(user_id),
  stay           integer NOT NULL CHECK (stay BETWEEN 1 AND 99),
  in_room_at     timestamptz,
  left_at        timestamptz,
  parts_declared integer,
  completed_at   timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (call_id, user_id, stay)
);

CREATE OR REPLACE TRIGGER trg_commscallpart_updated
  BEFORE UPDATE ON comms_call_participant
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE OR REPLACE TRIGGER trg_commscallstay_updated
  BEFORE UPDATE ON comms_call_stay
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ------------------------------------------------------------ the company wall --
-- A group has no callee. It is shown to a reader who may see everybody on it,
-- like a one-to-one call: with one hidden person in it, the whole call is.
-- Asleep with the wall off, like every rule of 16500.

DO $do$
DECLARE
  s     text := current_schema();
  path  text := format('SET search_path = %I, public, pg_temp', current_schema());
  open_ text := '(SELECT live.company_wall_open())';
  users text := '((SELECT live.company_wall_users())::uuid[])';
  r     record;
BEGIN
  -- As its owner: a rule on calls that read the participants as the reader
  -- would ask their rule, which asks this one.
  EXECUTE format($f$
  CREATE OR REPLACE FUNCTION %I.company_wall_call_shown(p_call uuid, p_users uuid[]) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER PARALLEL SAFE %s AS $b$
    SELECT NOT EXISTS (SELECT 1 FROM comms_call_participant p WHERE p.call_id = p_call AND NOT p.user_id = ANY (p_users))
  $b$ $f$, s, path);

  -- As in 16521, word for word but for the call: a group is as hidden as the
  -- person on it the reader may not see.
  EXECUTE format($f$
  CREATE OR REPLACE FUNCTION %I.company_wall_about_ok(p_ref text, p_staff uuid[], p_users uuid[], p_company uuid,
      p_groups uuid[], p_mailboxes uuid[], p_trainings uuid[], p_scopes uuid[]) RETURNS boolean
  LANGUAGE plpgsql STABLE SECURITY DEFINER PARALLEL SAFE %s AS $b$
  DECLARE
    kind text := split_part(p_ref, ':', 1);
    raw  text := substring(p_ref from '[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}');
    id   uuid;
    who  uuid;
    ent  uuid;
    dept uuid;
  BEGIN
    IF p_ref IS NULL OR kind NOT IN (
      'employee','employee_document','employee_papers','employee_earning','employee_allowance','app_user','user',
      'user_capability','user_signature_profile','session','user_session','hr_contract','employment_contract',
      'attendance','attendance_log','attendance_day','attendance_bonus','leave_allowance','leave_request','leave',
      'salary_advance','salary_advance_request','salary_advance_agreement','hr_query','hr_sanction','hr_device',
      'kpi_target','appraisal','appraisal_review','payslip','payslip_arrears','payroll_run','payroll',
      'payroll_run_item','onboarding','onboarding_checklist','succession_plan','training',
      'applicant','job_applicant','vacancy','scope','comms_group','comms_call','comms_message','comms_certificate',
      'email_certified_copy','document_vault',
      'email_connection','email_thread','email_message','email_draft','email_send_queue','email_attachment','email_thread_note') THEN
      RETURN true;
    END IF;
    IF raw IS NULL THEN RETURN false; END IF;
    id := raw::uuid;

    -- Not given: worked out here, for this one answer.
    IF p_groups IS NULL AND kind IN ('comms_group','comms_message','comms_certificate') THEN p_groups := company_wall_hidden_groups(); END IF;
    IF p_mailboxes IS NULL AND kind LIKE 'email\_%%' THEN p_mailboxes := company_wall_hidden_mailboxes(); END IF;
    IF p_trainings IS NULL AND kind = 'training' THEN p_trainings := company_wall_hidden_trainings(); END IF;
    IF p_scopes IS NULL AND kind IN ('scope','vacancy') THEN p_scopes := company_wall_hidden_scopes(); END IF;

    IF kind IN ('employee','employee_papers') THEN RETURN id = ANY (p_staff); END IF;
    IF kind IN ('app_user','user','user_capability','user_signature_profile') THEN RETURN id = ANY (p_users); END IF;
    IF kind IN ('session','user_session') THEN
      SELECT x.user_id INTO who FROM user_session x WHERE x.session_id = id;
      RETURN COALESCE(who = ANY (p_users), false);
    END IF;
    IF kind = 'comms_group' THEN RETURN NOT id = ANY (p_groups); END IF;
    IF kind = 'comms_call' THEN
      RETURN EXISTS (SELECT 1 FROM comms_call x WHERE x.call_id = id AND x.caller_id = ANY (p_users)
                        AND CASE WHEN x.kind = 'GROUP' THEN company_wall_call_shown(x.call_id, p_users) ELSE x.callee_id = ANY (p_users) END);
    END IF;
    IF kind IN ('payroll_run','payroll','payslip_arrears','attendance_bonus') THEN
      SELECT x.entity_id INTO ent FROM payroll_run x WHERE x.payroll_run_id = id;
      IF ent IS NOT NULL THEN RETURN ent = p_company; END IF;
    END IF;
    IF kind = 'training' THEN RETURN NOT id = ANY (p_trainings); END IF;
    IF kind = 'vacancy' THEN
      SELECT x.entity_id, x.scope_id INTO ent, dept FROM vacancy x WHERE x.vacancy_id = id;
      RETURN COALESCE(ent = p_company, dept IS NULL OR NOT dept = ANY (p_scopes));
    END IF;
    IF kind = 'comms_message' THEN
      RETURN EXISTS (SELECT 1 FROM comms_message x WHERE x.message_id = id AND NOT x.group_id = ANY (p_groups)
                        AND (x.sender_user_id IS NULL OR x.sender_user_id = ANY (p_users)));
    END IF;
    -- A line about an email, or a mailbox, follows the mailbox.
    IF kind = 'email_connection' THEN RETURN NOT id = ANY (p_mailboxes); END IF;
    IF kind LIKE 'email\_%%' AND kind <> 'email_certified_copy' THEN
      IF kind = 'email_message' THEN SELECT COALESCE(x.email_connection_id, x.email_message_id) INTO ent FROM email_message x WHERE x.email_message_id = id;
      ELSIF kind = 'email_thread' THEN SELECT COALESCE(x.email_connection_id, x.email_thread_id) INTO ent FROM email_thread x WHERE x.email_thread_id = id;
      ELSIF kind = 'email_draft' THEN SELECT COALESCE(x.email_connection_id, x.email_draft_id) INTO ent FROM email_draft x WHERE x.email_draft_id = id;
      ELSIF kind = 'email_send_queue' THEN SELECT COALESCE(x.email_connection_id, x.email_send_queue_id) INTO ent FROM email_send_queue x WHERE x.email_send_queue_id = id;
      ELSIF kind = 'email_attachment' THEN
        SELECT COALESCE(m.email_connection_id, d.email_connection_id, x.email_attachment_id) INTO ent FROM email_attachment x
          LEFT JOIN email_message m ON m.email_message_id = x.email_message_id LEFT JOIN email_draft d ON d.email_draft_id = x.email_draft_id WHERE x.email_attachment_id = id;
      ELSE SELECT COALESCE(t.email_connection_id, t.email_thread_id) INTO ent FROM email_thread_note x JOIN email_thread t ON t.email_thread_id = x.email_thread_id WHERE x.email_thread_note_id = id;
      END IF;
      RETURN ent IS NOT NULL AND NOT ent = ANY (p_mailboxes);
    END IF;
    -- A line about a stored paper follows what the paper is of. One that is gone cannot be traced.
    IF kind = 'document_vault' THEN
      SELECT x.entity_ref::text INTO raw FROM document_vault x WHERE x.doc_id = id;
      IF NOT FOUND THEN RETURN false; END IF;
      RETURN COALESCE(raw LIKE 'document_vault:%%', true) OR company_wall_about_ok(raw, p_staff, p_users, p_company, p_groups, p_mailboxes, p_trainings, p_scopes);
    END IF;
    -- A certified copy of a talk, or of emails, is as hidden as what it copies.
    IF kind = 'comms_certificate' THEN
      RETURN EXISTS (SELECT 1 FROM comms_certificate x WHERE x.certificate_id = id AND x.requested_by = ANY (p_users)
                        AND (x.surface <> 'CHAT' OR NOT x.conversation_key = ANY (p_groups::text[])));
    END IF;
    IF kind = 'email_certified_copy' THEN
      RETURN EXISTS (SELECT 1 FROM email_certified_copy x LEFT JOIN email_thread t ON t.email_thread_id = x.email_thread_id
                      WHERE x.email_certified_copy_id = id
                        AND (t.email_connection_id IS NULL OR NOT t.email_connection_id = ANY (p_mailboxes)));
    END IF;
    IF kind = 'scope' THEN
      -- A department that is gone cannot be traced to a company any more.
      RETURN EXISTS (SELECT 1 FROM scope x WHERE x.scope_id = id) AND NOT id = ANY (p_scopes);
    END IF;
    IF kind IN ('applicant','job_applicant') THEN
      SELECT v.entity_id, x.employee_id INTO ent, who
        FROM job_applicant x LEFT JOIN vacancy v ON v.vacancy_id = x.vacancy_id WHERE x.applicant_id = id;
      RETURN (ent IS NULL OR ent = p_company) AND (who IS NULL OR who = ANY (p_staff));
    END IF;

    IF kind = 'employee_document' THEN SELECT x.employee_id INTO who FROM employee_document x WHERE x.document_id = id;
    ELSIF kind = 'employee_earning' THEN SELECT x.employee_id INTO who FROM employee_earning x WHERE x.employee_earning_id = id;
    ELSIF kind = 'employee_allowance' THEN SELECT x.employee_id INTO who FROM employee_allowance x WHERE x.employee_allowance_id = id;
    ELSIF kind IN ('hr_contract','employment_contract') THEN SELECT x.employee_id INTO who FROM hr_contract x WHERE x.hr_contract_id = id;
    ELSIF kind IN ('attendance','attendance_log') THEN who := COALESCE(
        (SELECT x.employee_id FROM attendance_log x WHERE x.attendance_id = id),
        (SELECT x.employee_id FROM attendance_day x WHERE x.attendance_day_id = id));
    ELSIF kind = 'attendance_day' THEN SELECT x.employee_id INTO who FROM attendance_day x WHERE x.attendance_day_id = id;
    ELSIF kind IN ('leave_allowance','leave_request','leave') THEN SELECT x.employee_id INTO who FROM leave_request x WHERE x.leave_request_id = id;
    ELSIF kind = 'salary_advance' THEN SELECT x.employee_id INTO who FROM salary_advance x WHERE x.salary_advance_id = id;
    ELSIF kind IN ('salary_advance_request','salary_advance_agreement') THEN who := COALESCE(
        (SELECT x.employee_id FROM salary_advance_request x WHERE x.salary_advance_request_id = id),
        (SELECT x.employee_id FROM salary_advance x WHERE x.salary_advance_id = id));
    ELSIF kind = 'hr_query' THEN SELECT x.employee_id INTO who FROM hr_query x WHERE x.hr_query_id = id;
    ELSIF kind = 'hr_sanction' THEN SELECT x.employee_id INTO who FROM hr_sanction x WHERE x.hr_sanction_id = id;
    ELSIF kind = 'hr_device' THEN SELECT x.employee_id INTO who FROM hr_device x WHERE x.hr_device_id = id;
    ELSIF kind = 'kpi_target' THEN SELECT x.employee_id INTO who FROM kpi_target x WHERE x.kpi_target_id = id;
    ELSIF kind = 'appraisal' THEN SELECT x.employee_id INTO who FROM appraisal x WHERE x.appraisal_id = id;
    ELSIF kind = 'appraisal_review' THEN SELECT x.employee_id INTO who FROM appraisal_review x WHERE x.appraisal_review_id = id;
    ELSIF kind IN ('payslip','payroll_run_item','payslip_arrears') THEN SELECT x.employee_id INTO who FROM payroll_run_item x WHERE x.payroll_run_item_id = id;
    ELSIF kind IN ('onboarding','onboarding_checklist') THEN SELECT x.employee_id INTO who FROM onboarding_checklist x WHERE x.onboarding_checklist_id = id;
    ELSIF kind = 'succession_plan' THEN SELECT COALESCE(x.incumbent_id, x.successor_id) INTO who FROM succession_plan x WHERE x.succession_plan_id = id;
    END IF;
    RETURN COALESCE(who = ANY (p_staff), false);
  END $b$ $f$, s, path);

  FOR r IN SELECT * FROM (VALUES
    ('comms_call', format('caller_id = ANY %1$s AND CASE WHEN kind = ''GROUP'' THEN %2$I.company_wall_call_shown(call_id, %1$s) ELSE callee_id = ANY %1$s END', users, s)),
    ('comms_call_participant', format('user_id = ANY %1$s AND EXISTS (SELECT 1 FROM %2$I.comms_call p WHERE p.call_id = comms_call_participant.call_id)', users, s)),
    ('comms_call_stay', format('user_id = ANY %1$s AND EXISTS (SELECT 1 FROM %2$I.comms_call p WHERE p.call_id = comms_call_stay.call_id)', users, s))) v(tbl, seen)
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS company_wall ON %I.%I', s, r.tbl);
    EXECUTE format('CREATE POLICY company_wall ON %1$I.%2$I USING (%3$s OR (%4$s)) WITH CHECK (%3$s OR (%4$s))', s, r.tbl, open_, r.seen);
  END LOOP;
END
$do$;

-- ------------------------------------------------------------------ the switch --
-- Off everywhere until the screens exist (G3). feature_state is what the gate
-- reads; the platform half is migrations/seeds/91994.
INSERT INTO ai_feature_flag (feature_key, display_name, description, is_enabled)
VALUES ('group_calls', 'Group calls',
        'Calls of up to 8 colleagues, from a group conversation or by adding someone to a one-to-one call.',
        true)
ON CONFLICT (feature_key) DO NOTHING;
INSERT INTO feature_state (feature_key, state, source)
VALUES ('group_calls', 'off', 'default')
ON CONFLICT (feature_key) DO NOTHING;

-- ============================================================================
-- VERIFY
--   SELECT column_name FROM information_schema.columns
--    WHERE table_schema = current_schema() AND table_name = 'comms_call'
--      AND column_name IN ('kind','media','host_id','next_host_id','presenter_id','mics_locked','from_call_id','people_rev');
--   -- eight rows
--   SELECT indexname FROM pg_indexes WHERE schemaname = current_schema() AND tablename = 'comms_call' AND indexname LIKE 'uq%' ORDER BY 1;
--   -- uq_comms_call_one_grown and uq_comms_call_one_live_direct_caller are there, uq_comms_call_one_live_caller is not
--   SELECT tablename FROM pg_policies WHERE schemaname = current_schema() AND policyname = 'company_wall' AND tablename LIKE 'comms_call%' ORDER BY 1;
--   -- comms_call, _diagnostic_run, _live_log, _participant, _recording, _stay, _summary, _transcript
--
-- DOWN (group calls go with it: callee_id cannot be empty in the old shape)
--   DELETE FROM feature_state WHERE feature_key = 'group_calls';
--   DELETE FROM ai_feature_flag WHERE feature_key = 'group_calls';
--   Run 16500 again for the rule of comms_call, and 16501, 16502, 16503 and 16521 after it.
--   DROP FUNCTION IF EXISTS company_wall_call_shown(uuid, uuid[]);
--   DROP TABLE IF EXISTS comms_call_stay;
--   DROP TABLE IF EXISTS comms_call_participant;
--   DELETE FROM comms_call WHERE kind = 'GROUP';
--   CREATE UNIQUE INDEX IF NOT EXISTS uq_comms_call_one_live_caller ON comms_call (caller_id)
--     WHERE caller_away_since IS NULL AND callee_away_since IS NULL
--       AND (status = 'RINGING' OR (status = 'IN_CALL' AND NOT waiting));
--   DROP INDEX IF EXISTS uq_comms_call_one_live_direct_caller;
--   DROP INDEX IF EXISTS uq_comms_call_one_grown;
--   ALTER TABLE comms_call ALTER COLUMN callee_id SET NOT NULL;
--   ALTER TABLE comms_call DROP COLUMN IF EXISTS people_rev;
--   ALTER TABLE comms_call DROP COLUMN IF EXISTS from_call_id;
--   ALTER TABLE comms_call DROP COLUMN IF EXISTS mics_locked;
--   ALTER TABLE comms_call DROP COLUMN IF EXISTS presenter_id;
--   ALTER TABLE comms_call DROP COLUMN IF EXISTS next_host_id;
--   ALTER TABLE comms_call DROP COLUMN IF EXISTS host_id;
--   ALTER TABLE comms_call DROP COLUMN IF EXISTS media;
--   ALTER TABLE comms_call DROP COLUMN IF EXISTS kind;
-- ============================================================================
