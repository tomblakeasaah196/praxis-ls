-- ============================================================================
-- TENANT DB: 16521 What Is Hidden Is Worked Out Once for a Question
-- ============================================================================
--
-- Speed only: every reader sees the same rows as before.
--
-- A row that is about something ("email_message:<id>") was asked of
-- company_wall_ref_ok, and that one worked out the mailboxes, conversations,
-- trainings or departments hidden from the reader again for each row. Counting one
-- person's unread alerts, thousands of them about emails, took 40 seconds.
--
-- company_wall_about_ok is the same function with those four lists given to it. The
-- rules give them as `(SELECT ...)`, which Postgres works out once for a statement,
-- for this reader, and forgets with it: nothing is kept from one reader to the next.
-- Each stands in a CASE, so a question about invoices works out none of them. A list
-- that is not given (null) is worked out inside, as before, so a kind missing from
-- a CASE is slow and never wrong.
--
-- Each kind is also looked up by its own small query. One CASE holding all of them was
-- prepared whole for every row, which took four times as long.
--
-- company_wall_ref_ok stays for a single answer (company_wall_tell). A rule or a
-- view must not call it: tests/integration/company-wall-speed.test.js.
--
-- Asleep with the wall off, like every rule.

DO $do$
DECLARE
  s     text := current_schema();
  path  text := format('SET search_path = %I, public, pg_temp', current_schema());
  users text := '((SELECT live.company_wall_users())::uuid[])';
  staff text := format('((SELECT %I.company_wall_staff())::uuid[])', current_schema());
  about text;
  r     record;
BEGIN
  -- As in 16502, with the four lists given and one query for each kind.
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
      RETURN EXISTS (SELECT 1 FROM comms_call x WHERE x.call_id = id
                        AND x.caller_id = ANY (p_users) AND x.callee_id = ANY (p_users));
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

  EXECUTE format($f$
  CREATE OR REPLACE FUNCTION %I.company_wall_ref_ok(p_ref text, p_staff uuid[], p_users uuid[], p_company uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER PARALLEL SAFE %s AS $b$
    SELECT company_wall_about_ok(p_ref, p_staff, p_users, p_company, NULL, NULL, NULL, NULL)
  $b$ $f$, s, path);

  -- %1$s below is what the row is about. A stored paper can be about any of them.
  about := format($q$%1$I.company_wall_about_ok(%%1$s, %2$s, %3$s, (SELECT live.company_wall_company()),
      CASE WHEN split_part(%%1$s, ':', 1) IN ('comms_group','comms_message','comms_certificate','document_vault') THEN (SELECT %1$I.company_wall_hidden_groups())::uuid[] END,
      CASE WHEN %%1$s LIKE 'email\_%%%%' OR %%1$s LIKE 'document\_vault:%%%%' THEN (SELECT %1$I.company_wall_hidden_mailboxes())::uuid[] END,
      CASE WHEN split_part(%%1$s, ':', 1) IN ('training','document_vault') THEN (SELECT %1$I.company_wall_hidden_trainings())::uuid[] END,
      CASE WHEN split_part(%%1$s, ':', 1) IN ('scope','vacancy','document_vault') THEN (SELECT %1$I.company_wall_hidden_scopes())::uuid[] END)$q$, s, staff, users);

  -- Each rule as it was (16500, 16503), with the new function in it.
  FOR r IN SELECT * FROM (VALUES
    ('immutable_ledger', format('(actor_user_id IS NULL OR actor_user_id = ANY %s) AND ', users) || format(about, 'entity_ref')
       || format(' AND %1$I.company_wall_facts_ok(after_json, %2$s, %3$s) AND %1$I.company_wall_facts_ok(before_json, %2$s, %3$s)', s, staff, users), false),
    ('event_log', format('(actor_user_id IS NULL OR actor_user_id = ANY %s) AND ', users) || format(about, 'entity_ref::text')
       || format(' AND %1$I.company_wall_facts_ok(payload, %2$s, %3$s)', s, staff, users), false),
    ('notification', format('(user_id IS NULL OR user_id = ANY %s) AND ', users) || format(about, 'entity_ref::text'), false),
    ('approval_task', format(about, 'entity_ref::text'), true),
    ('reminder', format('(user_id IS NULL OR user_id = ANY %s) AND ', users) || format(about, 'entity_ref::text'), true),
    ('soft_delete', format(about, 'entity_ref::text'), false),
    ('compliance_flag', format(about, 'entity_ref::text'), true),
    ('document_vault', format(about, 'entity_ref::text'), true),
    ('document_signature', format(about, 'entity_ref::text'), true),
    ('signature_request', format(about, 'entity_ref::text'), true),
    ('paper_version', format(about, 'entity_ref::text'), true),
    ('purge_log', format(about, '(root_type || '':'' || root_id)'), false),
    ('secure_link', format(about, 'entity_ref::text') || ' AND ' || format(about, 'target_ref::text'), true),
    ('email_send_log', format(about, 'entity_ref::text') || ' AND lower(to_address::text) <> ALL ((SELECT live.company_wall_hidden_addresses())::text[])', false),
    ('signature_print_job', format(about, 'entity_ref::text'), false)) v(tbl, seen, writes)
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS company_wall ON %I.%I', s, r.tbl);
    EXECUTE format('CREATE POLICY company_wall ON %1$I.%2$I USING ((SELECT live.company_wall_open()) OR (%3$s)) WITH CHECK ((SELECT live.company_wall_open()) OR (%4$s))',
                   s, r.tbl, r.seen, CASE WHEN r.writes THEN r.seen ELSE 'true' END);
  END LOOP;

  -- The history (16501), the same way.
  EXECUTE format($v$
  CREATE OR REPLACE VIEW %1$I.ledger_seen AS
  SELECT l.ledger_id, l.action, l.module_key, l.entity_ref,
         CASE WHEN w.seen THEN l.actor_user_id END AS actor_user_id,
         CASE WHEN w.seen THEN l.actor_name_snapshot
              ELSE (SELECT p.full_name FROM %1$I.person_seen p WHERE p.user_id = l.actor_user_id) END AS actor_name_snapshot,
         l.before_json, l.after_json, l.created_at, l.request_id, l.is_sensitive,
         NOT w.seen AS behind_wall
    FROM %1$I.immutable_ledger l
    CROSS JOIN LATERAL (SELECT ((SELECT live.company_wall_open()) OR l.actor_user_id IS NULL
                           OR l.actor_user_id = ANY ((SELECT live.company_wall_users())::uuid[])) AS seen) w
   WHERE (SELECT live.company_wall_open())
      OR (%2$s
          AND %1$I.company_wall_facts_ok(l.after_json, ((SELECT %1$I.company_wall_staff())::uuid[]), ((SELECT live.company_wall_users())::uuid[]))
          AND %1$I.company_wall_facts_ok(l.before_json, ((SELECT %1$I.company_wall_staff())::uuid[]), ((SELECT live.company_wall_users())::uuid[])))
  $v$, s, format(about, 'l.entity_ref'));
  EXECUTE format($v$
  CREATE OR REPLACE VIEW %1$I.event_seen AS
  SELECT l.event_id, l.event_type_key, l.module_key, l.entity_ref,
         CASE WHEN w.seen THEN l.actor_user_id END AS actor_user_id,
         l.payload, l.created_at,
         NOT w.seen AS behind_wall
    FROM %1$I.event_log l
    CROSS JOIN LATERAL (SELECT ((SELECT live.company_wall_open()) OR l.actor_user_id IS NULL
                           OR l.actor_user_id = ANY ((SELECT live.company_wall_users())::uuid[])) AS seen) w
   WHERE (SELECT live.company_wall_open())
      OR (%2$s
          AND %1$I.company_wall_facts_ok(l.payload, ((SELECT %1$I.company_wall_staff())::uuid[]), ((SELECT live.company_wall_users())::uuid[])))
  $v$, s, format(about, 'l.entity_ref::text'));
END
$do$;

-- DOWN
-- Run 16501, 16502 and 16503 again, and part 6 of the rules of 16500 (they call company_wall_ref_ok), then:
-- DROP FUNCTION IF EXISTS company_wall_about_ok(text, uuid[], uuid[], uuid, uuid[], uuid[], uuid[], uuid[]);
