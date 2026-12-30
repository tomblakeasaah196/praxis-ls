-- ============================================================================
-- TENANT DB: 16502 A Department's Name Behind the Company Wall
-- ============================================================================
--
-- The chart adds a department with no company on it, and 16500 shows such a one
-- to everybody: "South Operations" told the staff of North that South has one.
-- A department without a company now counts as the company of the people in it
-- and under it. Shared by both, it stays on both charts. Empty, it follows the
-- one it hangs from. Where a CEO sits says nothing: both sides see the CEO.
--
-- The certified copies of chats and emails join the records that can be about
-- somebody: the vault listed one by the name of the conversation it copies.
--
-- A vacancy without a company follows its department, and the audit lines about a
-- department follow the department. Asleep with the wall off, like every rule.

DO $do$
DECLARE
  s    text := current_schema();
  path text := format('SET search_path = %I, public, pg_temp', current_schema());
BEGIN
  EXECUTE format($f$
  CREATE OR REPLACE FUNCTION %I.company_wall_hidden_scopes() RETURNS uuid[]
  LANGUAGE plpgsql STABLE SECURITY DEFINER PARALLEL SAFE %s AS $b$
  DECLARE
    mine uuid := live.company_wall_company();
    ceos uuid[] := company_wall_ceo_staff();
  BEGIN
    IF live.company_wall_open() THEN RETURN '{}'; END IF;
    RETURN ARRAY(
      WITH RECURSIVE up(scope_id, above, depth) AS (
        SELECT x.scope_id, x.scope_id, 0 FROM scope x
        UNION
        SELECT up.scope_id, x.parent_scope_id, up.depth + 1
          FROM up JOIN scope x ON x.scope_id = up.above
         WHERE x.parent_scope_id IS NOT NULL AND up.depth < 32
      ), named AS (
        SELECT x.scope_id, x.entity_id FROM scope x WHERE x.entity_id IS NOT NULL
        UNION
        SELECT x.scope_id, e.entity_id FROM scope x JOIN employee e ON e.scope_id = x.scope_id
         WHERE x.entity_id IS NULL AND e.entity_id IS NOT NULL AND NOT e.employee_id = ANY (ceos)
      ), sides AS (
        SELECT up.above AS scope_id, COALESCE(bool_or(n.entity_id = mine), false) AS ours
          FROM up JOIN named n ON n.scope_id = up.scope_id GROUP BY up.above
      ), away AS (
        SELECT x.scope_id FROM scope x LEFT JOIN sides d ON d.scope_id = x.scope_id
         WHERE CASE WHEN x.entity_id IS NOT NULL THEN x.entity_id IS DISTINCT FROM mine ELSE NOT d.ours END
      )
      SELECT a.scope_id FROM away a
      UNION
      SELECT x.scope_id FROM scope x JOIN up ON up.scope_id = x.scope_id JOIN away a ON a.scope_id = up.above
       WHERE x.entity_id IS NULL AND NOT EXISTS (SELECT 1 FROM sides d WHERE d.scope_id = x.scope_id));
  END $b$ $f$, s, path);

  -- As in 16500, with the department added.
  EXECUTE format($f$
  CREATE OR REPLACE FUNCTION %I.company_wall_ref_ok(p_ref text, p_staff uuid[], p_users uuid[], p_company uuid) RETURNS boolean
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

    IF kind IN ('employee','employee_papers') THEN RETURN id = ANY (p_staff); END IF;
    IF kind IN ('app_user','user','user_capability','user_signature_profile') THEN RETURN id = ANY (p_users); END IF;
    IF kind IN ('session','user_session') THEN
      SELECT x.user_id INTO who FROM user_session x WHERE x.session_id = id;
      RETURN COALESCE(who = ANY (p_users), false);
    END IF;
    IF kind = 'comms_group' THEN RETURN NOT id = ANY (company_wall_hidden_groups()); END IF;
    IF kind = 'comms_call' THEN
      RETURN EXISTS (SELECT 1 FROM comms_call x WHERE x.call_id = id
                        AND x.caller_id = ANY (p_users) AND x.callee_id = ANY (p_users));
    END IF;
    IF kind IN ('payroll_run','payroll','payslip_arrears','attendance_bonus') THEN
      SELECT x.entity_id INTO ent FROM payroll_run x WHERE x.payroll_run_id = id;
      IF ent IS NOT NULL THEN RETURN ent = p_company; END IF;
    END IF;
    IF kind = 'training' THEN RETURN NOT id = ANY (company_wall_hidden_trainings()); END IF;
    IF kind = 'vacancy' THEN
      SELECT x.entity_id, x.scope_id INTO ent, dept FROM vacancy x WHERE x.vacancy_id = id;
      RETURN COALESCE(ent = p_company, dept IS NULL OR NOT dept = ANY (company_wall_hidden_scopes()));
    END IF;
    IF kind = 'comms_message' THEN
      RETURN EXISTS (SELECT 1 FROM comms_message x WHERE x.message_id = id AND NOT x.group_id = ANY (company_wall_hidden_groups())
                        AND (x.sender_user_id IS NULL OR x.sender_user_id = ANY (p_users)));
    END IF;
    -- A line about an email, or a mailbox, follows the mailbox.
    IF kind = 'email_connection' THEN RETURN NOT id = ANY (company_wall_hidden_mailboxes()); END IF;
    IF kind LIKE 'email\_%%' AND kind <> 'email_certified_copy' THEN
      ent := CASE kind
        WHEN 'email_thread' THEN (SELECT COALESCE(x.email_connection_id, x.email_thread_id) FROM email_thread x WHERE x.email_thread_id = id)
        WHEN 'email_message' THEN (SELECT COALESCE(x.email_connection_id, x.email_message_id) FROM email_message x WHERE x.email_message_id = id)
        WHEN 'email_draft' THEN (SELECT COALESCE(x.email_connection_id, x.email_draft_id) FROM email_draft x WHERE x.email_draft_id = id)
        WHEN 'email_send_queue' THEN (SELECT COALESCE(x.email_connection_id, x.email_send_queue_id) FROM email_send_queue x WHERE x.email_send_queue_id = id)
        WHEN 'email_attachment' THEN (SELECT COALESCE(m.email_connection_id, d.email_connection_id, x.email_attachment_id) FROM email_attachment x
                                   LEFT JOIN email_message m ON m.email_message_id = x.email_message_id LEFT JOIN email_draft d ON d.email_draft_id = x.email_draft_id WHERE x.email_attachment_id = id)
        ELSE (SELECT COALESCE(t.email_connection_id, t.email_thread_id) FROM email_thread_note x JOIN email_thread t ON t.email_thread_id = x.email_thread_id WHERE x.email_thread_note_id = id)
      END;
      RETURN ent IS NOT NULL AND NOT ent = ANY (company_wall_hidden_mailboxes());
    END IF;
    -- A line about a stored paper follows what the paper is of. One that is gone cannot be traced.
    IF kind = 'document_vault' THEN
      SELECT x.entity_ref::text INTO raw FROM document_vault x WHERE x.doc_id = id;
      IF NOT FOUND THEN RETURN false; END IF;
      RETURN COALESCE(raw LIKE 'document_vault:%%', true) OR company_wall_ref_ok(raw, p_staff, p_users, p_company);
    END IF;
    -- A certified copy of a talk, or of emails, is as hidden as what it copies.
    IF kind = 'comms_certificate' THEN
      RETURN EXISTS (SELECT 1 FROM comms_certificate x WHERE x.certificate_id = id AND x.requested_by = ANY (p_users)
                        AND (x.surface <> 'CHAT' OR NOT x.conversation_key = ANY (company_wall_hidden_groups()::text[])));
    END IF;
    IF kind = 'email_certified_copy' THEN
      RETURN EXISTS (SELECT 1 FROM email_certified_copy x LEFT JOIN email_thread t ON t.email_thread_id = x.email_thread_id
                      WHERE x.email_certified_copy_id = id
                        AND (t.email_connection_id IS NULL OR NOT t.email_connection_id = ANY (company_wall_hidden_mailboxes())));
    END IF;
    IF kind = 'scope' THEN
      -- A department that is gone cannot be traced to a company any more.
      RETURN EXISTS (SELECT 1 FROM scope x WHERE x.scope_id = id) AND NOT id = ANY (company_wall_hidden_scopes());
    END IF;
    IF kind IN ('applicant','job_applicant') THEN
      SELECT v.entity_id, x.employee_id INTO ent, who
        FROM job_applicant x LEFT JOIN vacancy v ON v.vacancy_id = x.vacancy_id WHERE x.applicant_id = id;
      RETURN (ent IS NULL OR ent = p_company) AND (who IS NULL OR who = ANY (p_staff));
    END IF;

    who := CASE
      WHEN kind = 'employee_document' THEN (SELECT x.employee_id FROM employee_document x WHERE x.document_id = id)
      WHEN kind = 'employee_earning' THEN (SELECT x.employee_id FROM employee_earning x WHERE x.employee_earning_id = id)
      WHEN kind = 'employee_allowance' THEN (SELECT x.employee_id FROM employee_allowance x WHERE x.employee_allowance_id = id)
      WHEN kind IN ('hr_contract','employment_contract') THEN (SELECT x.employee_id FROM hr_contract x WHERE x.hr_contract_id = id)
      WHEN kind IN ('attendance','attendance_log') THEN COALESCE(
        (SELECT x.employee_id FROM attendance_log x WHERE x.attendance_id = id),
        (SELECT x.employee_id FROM attendance_day x WHERE x.attendance_day_id = id))
      WHEN kind = 'attendance_day' THEN (SELECT x.employee_id FROM attendance_day x WHERE x.attendance_day_id = id)
      WHEN kind IN ('leave_allowance','leave_request','leave') THEN (SELECT x.employee_id FROM leave_request x WHERE x.leave_request_id = id)
      WHEN kind = 'salary_advance' THEN (SELECT x.employee_id FROM salary_advance x WHERE x.salary_advance_id = id)
      WHEN kind IN ('salary_advance_request','salary_advance_agreement') THEN COALESCE(
        (SELECT x.employee_id FROM salary_advance_request x WHERE x.salary_advance_request_id = id),
        (SELECT x.employee_id FROM salary_advance x WHERE x.salary_advance_id = id))
      WHEN kind = 'hr_query' THEN (SELECT x.employee_id FROM hr_query x WHERE x.hr_query_id = id)
      WHEN kind = 'hr_sanction' THEN (SELECT x.employee_id FROM hr_sanction x WHERE x.hr_sanction_id = id)
      WHEN kind = 'hr_device' THEN (SELECT x.employee_id FROM hr_device x WHERE x.hr_device_id = id)
      WHEN kind = 'kpi_target' THEN (SELECT x.employee_id FROM kpi_target x WHERE x.kpi_target_id = id)
      WHEN kind = 'appraisal' THEN (SELECT x.employee_id FROM appraisal x WHERE x.appraisal_id = id)
      WHEN kind = 'appraisal_review' THEN (SELECT x.employee_id FROM appraisal_review x WHERE x.appraisal_review_id = id)
      WHEN kind IN ('payslip','payroll_run_item','payslip_arrears') THEN (SELECT x.employee_id FROM payroll_run_item x WHERE x.payroll_run_item_id = id)
      WHEN kind IN ('onboarding','onboarding_checklist') THEN (SELECT x.employee_id FROM onboarding_checklist x WHERE x.onboarding_checklist_id = id)
      WHEN kind = 'succession_plan' THEN (SELECT COALESCE(x.incumbent_id, x.successor_id) FROM succession_plan x WHERE x.succession_plan_id = id)
    END;
    RETURN COALESCE(who = ANY (p_staff), false);
  END $b$ $f$, s, path);

  EXECUTE format('DROP POLICY IF EXISTS company_wall ON %I.scope', s);
  EXECUTE format('CREATE POLICY company_wall ON %1$I.scope
      USING ((SELECT live.company_wall_open()) OR scope_id <> ALL ((SELECT %1$I.company_wall_hidden_scopes())::uuid[]))
      WITH CHECK ((SELECT live.company_wall_open()) OR entity_id IS NULL OR entity_id = (SELECT live.company_wall_company()))', s);
  EXECUTE format('DROP POLICY IF EXISTS company_wall ON %I.vacancy', s);
  EXECUTE format('CREATE POLICY company_wall ON %1$I.vacancy
      USING ((SELECT live.company_wall_open()) OR entity_id = (SELECT live.company_wall_company())
             OR (entity_id IS NULL AND (scope_id IS NULL OR scope_id <> ALL ((SELECT %1$I.company_wall_hidden_scopes())::uuid[]))))
      WITH CHECK ((SELECT live.company_wall_open()) OR entity_id IS NULL OR entity_id = (SELECT live.company_wall_company()))', s);
END
$do$;

-- DOWN
-- Run 16500 again for company_wall_ref_ok and the rules of scope and vacancy, then:
-- DROP FUNCTION IF EXISTS company_wall_hidden_scopes();
