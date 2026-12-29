-- ============================================================================
-- TENANT DB: 16500 The company wall: people of one company are not seen by the
--                  people of another company in the same workspace (ACC-09)
-- ============================================================================
--
-- One switch per tenant, `company_wall`, set from the platform console and off
-- for everybody. This file only writes the rules down. They stay ASLEEP: a row
-- policy does nothing until row security is enabled on its table, and that is
-- done when the switch is turned on (services/tenant/company-wall.service.js),
-- so with the switch off every query plans and runs exactly as before.
--
-- WHO SEES WHOM, with the switch on. A company is a corporate_entity; a
-- person's company is that of their staff record in LIVE, in TEST too, because
-- people and their roles are always LIVE.
--   * themselves, everybody of their own company, and every CEO;
--   * somebody holding the CEO role sees everybody;
--   * a CEO is seen by all (name, photo, post, chat), but the staff record and
--     the pay of a CEO stay with the company they belong to;
--   * nobody named on the connection: nothing. A forgotten case shows an empty
--     page, never a colleague's salary.
--
-- WHO IS READING is the connection setting `praxis.viewer`: a user id, or
-- `system` for background work. It is set by registry.acquire at every checkout.
--
-- WHY THE FUNCTIONS RUN WITH THEIR OWNER'S RIGHTS. A rule on app_user that read
-- app_user as the reader would ask itself. They return ids, answers and a
-- company's name, never a person, and each pins its search_path.
--
-- A superuser session (migrations, backups, the console) is never behind the
-- wall: Postgres does not apply row rules to it, and `company_wall_open` agrees.
--
-- See doc/COMPANY_WALL.md for the list of what is covered and what is not.

-- ---------------------------------------------------------------- the reader --
-- Created once, in LIVE: the same people read both schemas.

DO $do$
BEGIN
  IF current_schema() <> 'live' THEN RETURN; END IF;

  EXECUTE $f$
  CREATE OR REPLACE FUNCTION live.company_wall_on() RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER PARALLEL SAFE SET search_path = pg_catalog, pg_temp AS $b$
    SELECT EXISTS (SELECT 1 FROM live.feature_state f
                    WHERE f.feature_key::text = 'company_wall' AND f.state = 'on')
  $b$ $f$;

  -- The user id on the connection, or null for nobody, `system` or nonsense.
  EXECUTE $f$
  CREATE OR REPLACE FUNCTION live.company_wall_viewer() RETURNS uuid
  LANGUAGE sql STABLE PARALLEL SAFE SET search_path = pg_catalog, pg_temp AS $b$
    SELECT CASE WHEN v ~ '^[0-9a-fA-F]{8}-([0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}$' THEN v::uuid END
      FROM (SELECT current_setting('praxis.viewer', true) AS v) s
  $b$ $f$;

  -- Every login holding the CEO role. The code is reserved and locked.
  EXECUTE $f$
  CREATE OR REPLACE FUNCTION live.company_wall_ceos() RETURNS uuid[]
  LANGUAGE sql STABLE SECURITY DEFINER PARALLEL SAFE SET search_path = pg_catalog, pg_temp AS $b$
    SELECT COALESCE(array_agg(DISTINCT ur.user_id), '{}')
      FROM live.user_role ur JOIN live.role r ON r.role_id = ur.role_id
     WHERE r.code::text = 'CEO'
  $b$ $f$;

  -- Does this session read everything? Background work, a workspace without
  -- the wall, a superuser session, or a CEO.
  EXECUTE $f$
  CREATE OR REPLACE FUNCTION live.company_wall_open() RETURNS boolean
  LANGUAGE plpgsql STABLE SECURITY DEFINER PARALLEL SAFE SET search_path = pg_catalog, pg_temp AS $b$
  BEGIN
    IF current_setting('praxis.viewer', true) = 'system' THEN RETURN true; END IF;
    IF NOT live.company_wall_on() THEN RETURN true; END IF;
    IF EXISTS (SELECT 1 FROM pg_roles r WHERE r.rolname = session_user AND (r.rolsuper OR r.rolbypassrls)) THEN
      RETURN true;
    END IF;
    RETURN COALESCE(live.company_wall_viewer() = ANY (live.company_wall_ceos()), false);
  END $b$ $f$;

  -- The reader's own company, or null.
  EXECUTE $f$
  CREATE OR REPLACE FUNCTION live.company_wall_company() RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER PARALLEL SAFE SET search_path = pg_catalog, pg_temp AS $b$
    SELECT e.entity_id
      FROM live.app_user u JOIN live.employee e ON e.employee_id = u.employee_id
     WHERE u.user_id = live.company_wall_viewer()
  $b$ $f$;

  -- The logins the reader may see.
  EXECUTE $f$
  CREATE OR REPLACE FUNCTION live.company_wall_users() RETURNS uuid[]
  LANGUAGE plpgsql STABLE SECURITY DEFINER PARALLEL SAFE SET search_path = pg_catalog, pg_temp AS $b$
  DECLARE
    me   uuid := live.company_wall_viewer();
    mine uuid := live.company_wall_company();
  BEGIN
    IF live.company_wall_open() THEN
      RETURN ARRAY(SELECT u.user_id FROM live.app_user u);
    END IF;
    IF me IS NULL THEN RETURN '{}'; END IF;
    RETURN ARRAY(
      SELECT u.user_id FROM live.app_user u
       WHERE u.user_id = me OR u.user_id = ANY (live.company_wall_ceos())
          OR (mine IS NOT NULL AND EXISTS (
                SELECT 1 FROM live.employee e WHERE e.employee_id = u.employee_id AND e.entity_id = mine)));
  END $b$ $f$;

  -- What stands where a hidden person's name would: their company, and nothing
  -- else. Never null, so a record is never shown as written by nobody.
  EXECUTE $f$
  CREATE OR REPLACE FUNCTION live.company_wall_name(p_entity uuid) RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER PARALLEL SAFE SET search_path = pg_catalog, pg_temp AS $b$
    SELECT COALESCE((SELECT COALESCE(NULLIF(btrim(c.trading_name), ''), NULLIF(btrim(c.legal_name), ''), c.code::text)
                       FROM live.corporate_entity c WHERE c.entity_id = p_entity), '…')
  $b$ $f$;
END
$do$;

-- ----------------------------------------------------- per schema: the staff --
-- One in LIVE and one in TEST, because TEST holds staff who exist only there.

DO $do$
DECLARE
  s text := current_schema();
  path text := format('SET search_path = %I, public, pg_temp', current_schema());
BEGIN
  -- The staff records the reader may see: their company's, and their own.
  -- A CEO of the other company is NOT among them: their pay stays at home.
  EXECUTE format($f$
  CREATE OR REPLACE FUNCTION %I.company_wall_staff() RETURNS uuid[]
  LANGUAGE plpgsql STABLE SECURITY DEFINER PARALLEL SAFE %s AS $b$
  DECLARE
    mine uuid := live.company_wall_company();
    own  uuid := (SELECT u.employee_id FROM live.app_user u WHERE u.user_id = live.company_wall_viewer());
  BEGIN
    IF live.company_wall_open() THEN
      RETURN ARRAY(SELECT e.employee_id FROM employee e);
    END IF;
    RETURN ARRAY(SELECT e.employee_id FROM employee e WHERE e.entity_id = mine OR e.employee_id = own);
  END $b$ $f$, s, path);

  -- The staff records of the CEOs, whose card (not their record) all may see.
  EXECUTE format($f$
  CREATE OR REPLACE FUNCTION %I.company_wall_ceo_staff() RETURNS uuid[]
  LANGUAGE sql STABLE SECURITY DEFINER PARALLEL SAFE SET search_path = pg_catalog, pg_temp AS $b$
    SELECT ARRAY(SELECT u.employee_id FROM live.app_user u
                  WHERE u.employee_id IS NOT NULL AND u.user_id = ANY (live.company_wall_ceos()))
  $b$ $f$, s);

  -- Conversations behind the wall: a one to one chat with somebody hidden, and
  -- a group none of whose members the reader may see.
  EXECUTE format($f$
  CREATE OR REPLACE FUNCTION %I.company_wall_hidden_groups() RETURNS uuid[]
  LANGUAGE plpgsql STABLE SECURITY DEFINER PARALLEL SAFE %s AS $b$
  DECLARE seen uuid[] := live.company_wall_users();
  BEGIN
    IF live.company_wall_open() THEN RETURN '{}'; END IF;
    RETURN ARRAY(
      SELECT m.group_id FROM comms_member m JOIN comms_group g ON g.group_id = m.group_id
       GROUP BY m.group_id, g.kind
      HAVING bool_and(NOT m.user_id = ANY (seen))
          OR (g.kind::text = 'DIRECT' AND bool_or(NOT m.user_id = ANY (seen))));
  END $b$ $f$, s, path);

  -- Mailboxes behind the wall: somebody hidden's own, and a shared one that
  -- only hidden people work in.
  EXECUTE format($f$
  CREATE OR REPLACE FUNCTION %I.company_wall_hidden_mailboxes() RETURNS uuid[]
  LANGUAGE plpgsql STABLE SECURITY DEFINER PARALLEL SAFE %s AS $b$
  DECLARE seen uuid[] := live.company_wall_users();
  BEGIN
    IF live.company_wall_open() THEN RETURN '{}'; END IF;
    RETURN ARRAY(
      SELECT c.email_connection_id FROM email_connection c
       WHERE (c.kind = 'PERSONAL' AND c.owner_user_id IS NOT NULL AND NOT c.owner_user_id = ANY (seen))
          OR (NOT (c.owner_user_id IS NOT NULL AND c.owner_user_id = ANY (seen))
              AND (SELECT bool_and(NOT m.user_id = ANY (seen)) FROM email_connection_member m
                    WHERE m.email_connection_id = c.email_connection_id AND m.revoked_at IS NULL)));
  END $b$ $f$, s, path);

  -- Training sessions behind the wall: given by somebody hidden, or attended by
  -- hidden people only.
  EXECUTE format($f$
  CREATE OR REPLACE FUNCTION %I.company_wall_hidden_trainings() RETURNS uuid[]
  LANGUAGE plpgsql STABLE SECURITY DEFINER PARALLEL SAFE %s AS $b$
  DECLARE staff uuid[] := company_wall_staff();
  BEGIN
    IF live.company_wall_open() THEN RETURN '{}'; END IF;
    RETURN ARRAY(
      SELECT t.training_id FROM training t
       WHERE (t.facilitator_employee_id IS NOT NULL AND NOT t.facilitator_employee_id = ANY (staff))
          OR (SELECT bool_and(NOT a.employee_id = ANY (staff)) FROM training_attendance a
               WHERE a.training_id = t.training_id AND a.employee_id IS NOT NULL));
  END $b$ $f$, s, path);

  -- Events the reader was invited to, whoever made them.
  EXECUTE format($f$
  CREATE OR REPLACE FUNCTION %I.company_wall_my_events() RETURNS uuid[]
  LANGUAGE sql STABLE SECURITY DEFINER PARALLEL SAFE %s AS $b$
    SELECT ARRAY(SELECT p.calendar_event_id FROM calendar_participant p
                  WHERE p.user_id = live.company_wall_viewer())
  $b$ $f$, s, path);

  -- May the reader see what this reference points at ("employee:<id>",
  -- "payslip:<id>")? Anything that is not about a person is a business record
  -- and answers yes. Something about a person that cannot be traced to one the
  -- reader may see answers no.
  EXECUTE format($f$
  CREATE OR REPLACE FUNCTION %I.company_wall_ref_ok(p_ref text, p_staff uuid[], p_users uuid[], p_company uuid) RETURNS boolean
  LANGUAGE plpgsql STABLE SECURITY DEFINER PARALLEL SAFE %s AS $b$
  DECLARE
    kind text := split_part(p_ref, ':', 1);
    raw  text := substring(p_ref from '[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}');
    id   uuid;
    who  uuid;
    ent  uuid;
  BEGIN
    IF p_ref IS NULL OR kind NOT IN (
      'employee','employee_document','employee_papers','employee_earning','employee_allowance','app_user','user',
      'user_capability','user_signature_profile','session','user_session','hr_contract','employment_contract',
      'attendance','attendance_log','attendance_day','attendance_bonus','leave_allowance','leave_request','leave',
      'salary_advance','salary_advance_request','salary_advance_agreement','hr_query','hr_sanction','hr_device',
      'kpi_target','appraisal','appraisal_review','payslip','payslip_arrears','payroll_run','payroll',
      'payroll_run_item','onboarding','onboarding_checklist','succession_plan','training',
      'applicant','job_applicant','vacancy','comms_group','comms_call') THEN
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
      SELECT x.entity_id INTO ent FROM vacancy x WHERE x.vacancy_id = id;
      RETURN ent IS NULL OR ent = p_company;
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

  -- A ledger or event row also names people inside what it recorded.
  EXECUTE format($f$
  CREATE OR REPLACE FUNCTION %I.company_wall_facts_ok(p_facts jsonb, p_staff uuid[], p_users uuid[]) RETURNS boolean
  LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog, pg_temp AS $b$
  DECLARE uid text := '^[0-9a-fA-F]{8}-([0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}$';
  BEGIN
    IF p_facts IS NULL OR jsonb_typeof(p_facts) <> 'object' THEN RETURN true; END IF;
    IF p_facts ->> 'employee_id' ~ uid AND NOT (p_facts ->> 'employee_id')::uuid = ANY (p_staff) THEN RETURN false; END IF;
    IF p_facts ->> 'user_id' ~ uid AND NOT (p_facts ->> 'user_id')::uuid = ANY (p_users) THEN RETURN false; END IF;
    RETURN true;
  END $b$ $f$, s);
END
$do$;

-- ------------------------------------------------------------- the row rules --

DO $do$
DECLARE
  s     text := current_schema();
  open_ text := '(SELECT live.company_wall_open())';
  users text := '((SELECT live.company_wall_users())::uuid[])';
  staff text := format('((SELECT %I.company_wall_staff())::uuid[])', current_schema());
  mine  text := '(SELECT live.company_wall_company())';
  me    text := '(SELECT live.company_wall_viewer())';
  grps  text := format('((SELECT %I.company_wall_hidden_groups())::uuid[])', current_schema());
  refok text;
  rules jsonb := '{}';
  r     record;
BEGIN
  refok := format('%I.company_wall_ref_ok(%%s, %s, %s, %s)', s, staff, users, mine);

  -- 1. The staff record, and everything hanging from one person. ------------
  rules := rules || (SELECT jsonb_object_agg(v.a, jsonb_build_array(v.b, v.c)) FROM (VALUES
    ('employee', format('entity_id = %s OR employee_id = ANY %s', mine, staff),
     -- Moving somebody, yourself included, to another company is a CEO's.
     format('entity_id = %s', mine))) v(a, b, c));
  rules := rules || (SELECT jsonb_object_agg(v.a, jsonb_build_array(v.b, NULL)) FROM (
  SELECT x, format('employee_id = ANY %s', staff)
    FROM unnest(ARRAY['leave_request','attendance_log','appraisal','training_attendance','driver_license',
      'employee_earning','hr_query','hr_sanction','hr_device','leave_ledger','attendance_day','salary_advance',
      'appraisal_review','employee_document','employee_allowance','salary_advance_request','attendance_reminder',
      'employee_document_link','employee_document_request','leave_entitlement_override','employee_suspension']) x) v(a, b));
  rules := rules || (SELECT jsonb_object_agg(v.a, jsonb_build_array(v.b, NULL)) FROM (VALUES
    ('kpi_target', format('employee_id IS NULL OR employee_id = ANY %s', staff)),
    ('succession_plan', format('(incumbent_id IS NULL OR incumbent_id = ANY %1$s) AND (successor_id IS NULL OR successor_id = ANY %1$s)', staff)),
    ('training', format('training_id <> ALL ((SELECT %I.company_wall_hidden_trainings())::uuid[])', s))) v(a, b));

  -- 2. By company. ----------------------------------------------------------
  rules := rules || (SELECT jsonb_object_agg(v.a, jsonb_build_array(v.b, NULL)) FROM (VALUES
    ('payroll_run', format('entity_id = %s', mine)),
    -- The company's own list of directors and managers names some of its staff.
    ('entity_person', format('employee_id IS NULL OR employee_id = ANY %s OR employee_id = ANY ((SELECT %I.company_wall_ceo_staff())::uuid[])', staff, s)),
    ('payroll_run_item', format('employee_id = ANY %s OR (employee_id IS NULL AND EXISTS (SELECT 1 FROM %I.payroll_run p WHERE p.payroll_run_id = payroll_run_item.payroll_run_id))', staff, s)),
    ('hr_contract', format('employee_id = ANY %s OR (employee_id IS NULL AND entity_id = %s)', staff, mine)),
    ('scope', format('entity_id IS NULL OR entity_id = %s', mine)),
    ('vacancy', format('entity_id IS NULL OR entity_id = %s', mine)),
    ('job_applicant', format('(vacancy_id IS NULL OR EXISTS (SELECT 1 FROM %I.vacancy v WHERE v.vacancy_id = job_applicant.vacancy_id)) AND (employee_id IS NULL OR employee_id = ANY %s)', s, staff)),
    ('onboarding_checklist', format('employee_id = ANY %s OR (employee_id IS NULL AND EXISTS (SELECT 1 FROM %I.job_applicant a WHERE a.applicant_id = onboarding_checklist.applicant_id))', staff, s)),
    ('cash_request', format('source_kind IS NULL OR source_kind NOT IN (''PAYROLL'',''SALARY_ADVANCE'') OR CASE source_kind WHEN ''PAYROLL'' THEN EXISTS (SELECT 1 FROM %1$I.payroll_run p WHERE p.payroll_run_id = cash_request.source_id) ELSE EXISTS (SELECT 1 FROM %1$I.salary_advance a WHERE a.salary_advance_id = cash_request.source_id) END', s))) v(a, b));

  -- 3. A login, and everything that belongs to one login. ---------------------
  rules := rules || (SELECT jsonb_object_agg(v.a, jsonb_build_array(v.b, v.c)) FROM (VALUES
    ('app_user', format('user_id = ANY %s OR employee_id = ANY %s', users, staff),
     -- A login belongs to a staff record of the reader's own company. Changing
     -- a CEO's, or pointing one at the other company, is a CEO's.
     format('employee_id = ANY %s OR (user_id = %s AND employee_id IS NULL)', staff, me)),
    ('role', format('personal_user_id IS NULL OR personal_user_id = ANY %s', users), NULL)) v(a, b, c));
  rules := rules || (SELECT jsonb_object_agg(v.a, jsonb_build_array(v.b, NULL)) FROM (
  SELECT split_part(x, '.', 1), format('%1$I IS NULL OR %1$I = ANY %2$s', split_part(x, '.', 2), users)
    FROM unnest(ARRAY['user_role.user_id','user_scope.user_id','user_capability.user_id','user_session.user_id',
      'user_device.user_id','user_known_device.user_id','user_mfa_recovery_code.user_id','user_note.user_id',
      'user_note_closure.user_id','user_preference.user_id','user_quick_pin.user_id','user_signature_profile.user_id',
      'webauthn_credential.user_id','push_subscription.user_id','push_device_lapse.user_id','password_reset.user_id',
      'access_review_entry.user_id','ai_access_grant.user_id','ai_action_run.user_id','ai_answer_feedback.user_id',
      'ai_conversation.user_id','ai_usage_ledger.user_id','ai_user_preference.user_id','ai_health_event.user_id',
      'dashboard_tile.user_id','email_connection_member.user_id','email_draft.user_id','email_followup.user_id',
      'email_image_trust.user_id','email_label.owner_user_id','email_message_state.user_id','email_signature.user_id',
      'help_video_view.user_id','notification_preference.user_id','notification_interrupt_preference.user_id',
      'saved_report.owner_user_id','reading_place.user_id','reading_highlight.user_id','reading_request_person.user_id',
      'task_watcher.user_id','comms_quick_reply.owner_user_id','comms_call_diagnostic_run.user_id',
      'calendar_participant.user_id','mention.mentioned_user_id']) x) v(a, b));
  rules := rules || (SELECT jsonb_object_agg(v.a, jsonb_build_array(v.b, NULL)) FROM (VALUES
    ('email_connection', format('email_connection_id <> ALL ((SELECT %I.company_wall_hidden_mailboxes())::uuid[])', s)),
    ('email_access_audit', format('subject_user_id IS NULL OR subject_user_id = ANY %s', users))) v(a, b));

  -- 4. Chat and calls. --------------------------------------------------------
  rules := rules || (SELECT jsonb_object_agg(v.a, jsonb_build_array(v.b, NULL)) FROM (VALUES
    ('comms_group', format('group_id <> ALL %s', grps)),
    ('comms_message', format('group_id <> ALL %s AND (sender_user_id IS NULL OR sender_user_id = ANY %s)', grps, users)),
    ('comms_call', format('caller_id = ANY %1$s AND callee_id = ANY %1$s', users)),
    ('comms_group_event', format('group_id <> ALL %1$s AND (actor_user_id IS NULL OR actor_user_id = ANY %2$s) AND (subject_user_id IS NULL OR subject_user_id = ANY %2$s)', grps, users)),
    ('comms_media', format('(group_id IS NULL OR group_id <> ALL %s) AND (uploaded_by IS NULL OR uploaded_by = ANY %s)', grps, users)),
    ('comms_history', format('surface <> ''CHAT'' OR (conversation_key <> ALL (%s::text[]) AND (detail ->> ''sender'' IS NULL OR detail ->> ''sender'' = ANY (%s::text[])))', grps, users)),
    ('comms_auditor_thread', format('staff_user_id = ANY %s', users))) v(a, b));
  rules := rules || (SELECT jsonb_object_agg(v.a, jsonb_build_array(v.b, NULL)) FROM (
  SELECT split_part(x, '.', 1), format('%1$I = ANY %2$s', split_part(x, '.', 2), users)
    FROM unnest(ARRAY['comms_member.user_id','comms_draft.user_id','comms_message_mention.user_id',
      'comms_reaction.user_id','comms_receipt_mark.user_id','comms_scheduled_message.sender_user_id',
      'comms_star.user_id','comms_user_presence.user_id']) x) v(a, b));

  -- 5. Work, by who is on it. ----------------------------------------------------
  rules := rules || (SELECT jsonb_object_agg(v.a, jsonb_build_array(v.b, NULL)) FROM (VALUES
    ('task', format('created_by = %1$s OR assigned_to = %1$s OR (created_by = ANY %2$s AND (assigned_to IS NULL OR assigned_to = ANY %2$s))', me, users)),
    ('calendar_event', format('created_by IS NULL OR created_by = ANY %s OR calendar_event_id = ANY ((SELECT %I.company_wall_my_events())::uuid[])', users, s))) v(a, b));

  -- 6. By what the row is about. The words of a log must always be written, --
  --    whoever they are about: `writes` is open, only the reading is not.
  rules := rules || (SELECT jsonb_object_agg(v.a, jsonb_build_array(v.b, v.c)) FROM (VALUES
    ('immutable_ledger', format('(actor_user_id IS NULL OR actor_user_id = ANY %s) AND ', users) || format(refok, 'entity_ref')
       || format(' AND %1$I.company_wall_facts_ok(after_json, %2$s, %3$s) AND %1$I.company_wall_facts_ok(before_json, %2$s, %3$s)', s, staff, users), 'true'),
    ('event_log', format('(actor_user_id IS NULL OR actor_user_id = ANY %s) AND ', users) || format(refok, 'entity_ref::text')
       || format(' AND %1$I.company_wall_facts_ok(payload, %2$s, %3$s)', s, staff, users), 'true'),
    ('notification', format('(user_id IS NULL OR user_id = ANY %s) AND ', users) || format(refok, 'entity_ref::text'), 'true'),
    ('approval_task', format(refok, 'entity_ref::text'), NULL),
    ('reminder', format('(user_id IS NULL OR user_id = ANY %s) AND ', users) || format(refok, 'entity_ref::text'), NULL),
    ('soft_delete', format(refok, 'entity_ref::text'), 'true'),
    ('compliance_flag', format(refok, 'entity_ref::text'), NULL),
    ('document_vault', format(refok, 'entity_ref::text'), NULL),
    ('document_signature', format(refok, 'entity_ref::text'), NULL),
    ('signature_request', format(refok, 'entity_ref::text'), NULL),
    ('paper_version', format(refok, 'entity_ref::text'), NULL),
    ('purge_log', format(refok, '(root_type || '':'' || root_id)'), 'true')) v(a, b, c));

  -- 7. Children follow their parent, which asks its own rule. -------------------
  FOR r IN SELECT split_part(x, ' ', 1) c, split_part(x, ' ', 2) k, split_part(x, ' ', 3) p FROM unnest(ARRAY[
      'candidate_activity applicant_id job_applicant','candidate_document applicant_id job_applicant',
      'candidate_document_request applicant_id job_applicant','candidate_interview applicant_id job_applicant',
      'candidate_interview_feedback applicant_id job_applicant','candidate_note applicant_id job_applicant',
      'candidate_view_grant applicant_id job_applicant','applicant_answer applicant_id job_applicant',
      'onboarding_item onboarding_checklist_id onboarding_checklist',
      'salary_advance_repayment salary_advance_id salary_advance',
      'ai_message conversation_id ai_conversation',
      'training_note training_id training',
      'comms_attachment message_id comms_message',
      'comms_call_recording call_id comms_call','comms_call_summary call_id comms_call',
      'comms_call_transcript call_id comms_call','comms_call_live_log call_id comms_call',
      'task_note task_id task','task_subtask task_id task','task_blockage task_id task',
      'task_milestone task_id task','task_notice task_id task','task_offer task_id task']) x
  LOOP
    rules := rules || jsonb_build_object(r.c, jsonb_build_array(
      format('%3$I IS NULL OR EXISTS (SELECT 1 FROM %1$I.%2$I p WHERE p.%3$I = %4$I.%3$I)', s, r.p, r.k, r.c), NULL));
  END LOOP;
  rules := rules || jsonb_build_object('talent_pool', jsonb_build_array(
    format('applicant_id IS NULL OR EXISTS (SELECT 1 FROM %I.job_applicant a WHERE a.applicant_id = talent_pool.applicant_id)', s), NULL));

  FOR r IN SELECT k AS tbl, v ->> 0 AS seen, v ->> 1 AS writes FROM jsonb_each(rules) AS x(k, v) LOOP
    IF to_regclass(format('%I.%I', s, r.tbl)) IS NULL THEN
      RAISE EXCEPTION 'company wall: no table %.%', s, r.tbl;
    END IF;
    EXECUTE format('DROP POLICY IF EXISTS company_wall ON %I.%I', s, r.tbl);
    EXECUTE format('CREATE POLICY company_wall ON %I.%I USING (%s OR (%s)) WITH CHECK (%s OR (%s))',
                   s, r.tbl, open_, r.seen, open_, COALESCE(r.writes, r.seen));
  END LOOP;
END
$do$;

-- -------------------------------------------------------- names for the traces --
-- A record the reader may open can have been written by somebody they may not
-- see. A query that JOINS a person to put a name on such a record reads these
-- instead of the tables: the person when they may be seen, otherwise the name
-- of their company and nothing else. The record keeps its line either way.
-- Never list from them: a list of people reads the table, where a hidden
-- person has no row (tests/unit/company-wall-joins.test.js).

DO $do$
DECLARE s text := current_schema();
BEGIN
  EXECUTE format($v$
  CREATE OR REPLACE VIEW %1$I.person_seen AS
  SELECT u.user_id,
         CASE WHEN w.seen THEN u.full_name ELSE live.company_wall_name(
           (SELECT e.entity_id FROM %1$I.employee e WHERE e.employee_id = u.employee_id)) END AS full_name,
         CASE WHEN w.seen THEN u.email END AS email,
         CASE WHEN w.seen THEN u.username END AS username,
         CASE WHEN w.seen THEN u.employee_id END AS employee_id,
         CASE WHEN w.seen THEN u.avatar_ref END AS avatar_ref,
         CASE WHEN w.seen THEN u.whatsapp_number END AS whatsapp_number,
         CASE WHEN w.seen THEN u.status END AS status,
         NOT w.seen AS behind_wall
    FROM %1$I.app_user u
    CROSS JOIN LATERAL (SELECT ((SELECT live.company_wall_open())
                           OR u.user_id = ANY ((SELECT live.company_wall_users())::uuid[])) AS seen) w
  $v$, s);
  EXECUTE format($v$
  CREATE OR REPLACE VIEW %1$I.staff_seen AS
  SELECT e.employee_id,
         e.entity_id,
         CASE WHEN w.card THEN e.full_name ELSE live.company_wall_name(e.entity_id) END AS full_name,
         CASE WHEN w.card THEN e.job_title END AS job_title,
         CASE WHEN w.card THEN e.avatar_ref END AS avatar_ref,
         CASE WHEN w.card THEN e.email END AS email,
         CASE WHEN w.card THEN e.status END AS status,
         CASE WHEN w.card THEN e.is_active END AS is_active,
         CASE WHEN w.card THEN e.phone_mobile END AS phone_mobile,
         CASE WHEN w.card THEN e.phone_desk END AS phone_desk,
         CASE WHEN w.seen THEN e.department END AS department,
         CASE WHEN w.seen THEN e.scope_id END AS scope_id,
         CASE WHEN w.seen THEN e.staff_no END AS staff_no,
         CASE WHEN w.seen THEN e.reports_to END AS reports_to,
         CASE WHEN w.seen THEN e.signatory_name END AS signatory_name,
         CASE WHEN w.seen THEN e.is_driver END AS is_driver,
         NOT w.card AS behind_wall
    FROM %1$I.employee e
    CROSS JOIN LATERAL (SELECT ((SELECT live.company_wall_open())
                           OR e.employee_id = ANY ((SELECT %1$I.company_wall_staff())::uuid[])) AS seen) v
    CROSS JOIN LATERAL (SELECT v.seen, (v.seen
                           OR e.employee_id = ANY ((SELECT %1$I.company_wall_ceo_staff())::uuid[])) AS card) w
  $v$, s);
END
$do$;

-- The views run with their owner's rights, so nothing may be written through them.
CREATE OR REPLACE TRIGGER trg_person_seen_ro INSTEAD OF INSERT OR UPDATE OR DELETE ON person_seen
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE OR REPLACE TRIGGER trg_staff_seen_ro INSTEAD OF INSERT OR UPDATE OR DELETE ON staff_seen
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

-- ------------------------------------------------ what is written to a person --
-- Background work sees everybody and writes to one person. Before an alert, an
-- email or a push goes to them, it is asked here: may they be told about this
-- record at all (`ok`), and the same words with every name, address, number and
-- photo of somebody they may not see replaced by that somebody's company. Two
-- people of the same name on both sides are left alone: the name gives nothing
-- away that the reader does not already know.

DO $do$
DECLARE
  s text := current_schema();
  path text := format('SET search_path = %I, public, pg_temp', current_schema());
BEGIN
  EXECUTE format($f$
  CREATE OR REPLACE FUNCTION %I.company_wall_tell(p_user uuid, p_ref text, p_words text[], OUT walled boolean, OUT ok boolean, OUT words text[])
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER %s AS $b$
  DECLARE
    mine  uuid;
    own   uuid;
    seen  uuid[];
    staff uuid[];
    prev  text;
    whole text;
    r     record;
  BEGIN
    walled := false; ok := true; words := p_words;
    IF p_user IS NULL OR NOT live.company_wall_on() OR p_user = ANY (live.company_wall_ceos()) THEN RETURN; END IF;
    walled := true;
    SELECT e.entity_id, u.employee_id INTO mine, own
      FROM live.app_user u LEFT JOIN live.employee e ON e.employee_id = u.employee_id WHERE u.user_id = p_user;
    seen := ARRAY(SELECT u.user_id FROM live.app_user u LEFT JOIN live.employee e ON e.employee_id = u.employee_id
                   WHERE u.user_id = p_user OR u.user_id = ANY (live.company_wall_ceos()) OR e.entity_id = mine);
    staff := ARRAY(SELECT e.employee_id FROM employee e WHERE e.entity_id = mine OR e.employee_id = own);

    -- Some answers are the reader's own (which conversations they are in).
    prev := COALESCE(current_setting('praxis.viewer', true), '');
    PERFORM set_config('praxis.viewer', p_user::text, true);
    ok := COALESCE(company_wall_ref_ok(p_ref, staff, seen, mine), false);
    PERFORM set_config('praxis.viewer', prev, true);
    IF NOT ok THEN words := NULL; RETURN; END IF;

    whole := lower(array_to_string(p_words, chr(10)));
    IF whole IS NULL OR whole = '' THEN RETURN; END IF;
    FOR r IN
      WITH people AS (
        SELECT u.user_id, e.employee_id, e.entity_id, u.full_name AS name, u.email::text AS mail,
               ARRAY[u.whatsapp_number, e.phone_mobile, e.phone_desk] AS phones, ARRAY[u.avatar_ref, e.avatar_ref] AS photos
          FROM live.app_user u LEFT JOIN live.employee e ON e.employee_id = u.employee_id
        UNION ALL
        SELECT NULL, e.employee_id, e.entity_id, e.full_name, e.email::text, ARRAY[e.phone_mobile, e.phone_desk], ARRAY[e.avatar_ref]
          FROM employee e
      ), sided AS (
        SELECT p.*, (COALESCE(p.user_id = ANY (seen), false) OR COALESCE(p.employee_id = ANY (staff), false)
                     OR COALESCE(p.employee_id = ANY (company_wall_ceo_staff()), false)) AS shown FROM people p
      ), marks AS (
        SELECT x.mark, p.entity_id, x.say, p.shown
          FROM sided p CROSS JOIN LATERAL (
            SELECT p.name AS mark, true AS say UNION ALL SELECT p.mail, true
            UNION ALL SELECT unnest(p.phones), false UNION ALL SELECT unnest(p.photos), false) x
      )
      SELECT m.mark, min(m.entity_id::text)::uuid AS entity_id, bool_or(m.say) AS say
        FROM marks m
       WHERE length(btrim(m.mark)) >= 4 AND strpos(whole, lower(btrim(m.mark))) > 0
       GROUP BY m.mark HAVING NOT bool_or(m.shown)
       ORDER BY length(m.mark) DESC
    LOOP
      words := ARRAY(
        SELECT regexp_replace(w.t,
                 '(?<![[:alnum:]])' || regexp_replace(btrim(r.mark), '([][\\.^$*+?(){}|-])', '\\\1', 'g') || '(?![[:alnum:]])',
                 CASE WHEN r.say THEN replace(live.company_wall_name(r.entity_id), '\', '\\') ELSE '' END, 'gi')
          FROM unnest(words) WITH ORDINALITY AS w(t, i) ORDER BY w.i);
    END LOOP;
  END $b$ $f$, s, path);
END
$do$;

-- The bell. Whoever writes a row here (a job, a colleague's click, a query that
-- fans out to a role), what lands is what its reader may be told.
CREATE OR REPLACE FUNCTION notification_company_wall() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER AS $b$
DECLARE t record;
BEGIN
  IF NEW.user_id IS NULL OR NOT live.company_wall_on() THEN RETURN NEW; END IF;
  EXECUTE format('SELECT * FROM %I.company_wall_tell($1, $2, $3)', TG_TABLE_SCHEMA)
     INTO t USING NEW.user_id, NEW.entity_ref::text, ARRAY[NEW.title, NEW.body, NEW.title_fr, NEW.body_fr];
  IF NOT t.ok THEN RETURN NULL; END IF;
  IF t.walled THEN
    NEW.title := t.words[1]; NEW.body := t.words[2]; NEW.title_fr := t.words[3]; NEW.body_fr := t.words[4];
  END IF;
  RETURN NEW;
END $b$;
ALTER FUNCTION notification_company_wall() SET search_path = pg_catalog, pg_temp;
CREATE OR REPLACE TRIGGER trg_notification_company_wall BEFORE INSERT ON notification
  FOR EACH ROW EXECUTE FUNCTION notification_company_wall();

-- ------------------------------------------------------- nobody opens the gate --
-- With the switch on, only a CEO gives or takes the CEO role, or touches how a
-- CEO signs in: whoever holds either holds the way across. The same for the
-- switch itself, which only the platform console writes, as a superuser.

CREATE OR REPLACE FUNCTION company_wall_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $b$
DECLARE
  was jsonb := CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) END;
  now_ jsonb := CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) END;
  who uuid;
  touched boolean := false;
BEGIN
  IF TG_TABLE_NAME = 'feature_state' THEN
    IF COALESCE(now_ ->> 'feature_key', was ->> 'feature_key') = 'company_wall'
       AND NOT EXISTS (SELECT 1 FROM pg_roles r WHERE r.rolname = session_user AND r.rolsuper) THEN
      RAISE EXCEPTION 'the company wall is switched from the platform console only' USING ERRCODE = '42501', HINT = 'COMPANY_WALL';
    END IF;
  ELSIF NOT live.company_wall_open() THEN
    IF TG_TABLE_NAME = 'user_role' THEN
      touched := EXISTS (SELECT 1 FROM live.role r WHERE r.code::text = 'CEO'
                          AND r.role_id::text IN (now_ ->> 'role_id', was ->> 'role_id'));
    ELSIF TG_TABLE_NAME = 'role' THEN
      touched := 'CEO' IN (COALESCE(now_ ->> 'code', ''), COALESCE(was ->> 'code', ''));
    ELSE
      who := COALESCE(now_ ->> 'user_id', was ->> 'user_id')::uuid;
      touched := who = ANY (live.company_wall_ceos()) AND who IS DISTINCT FROM live.company_wall_viewer();
      IF touched AND TG_TABLE_NAME = 'app_user' AND TG_OP = 'UPDATE' THEN
        touched := (now_ - ARRAY['updated_at','last_login_at','failed_logins','last_failed_login_at'])
                   IS DISTINCT FROM (was - ARRAY['updated_at','last_login_at','failed_logins','last_failed_login_at']);
      END IF;
    END IF;
    IF touched THEN
      RAISE EXCEPTION 'only somebody holding the CEO role may do this while the company wall is on' USING ERRCODE = '42501', HINT = 'COMPANY_WALL';
    END IF;
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $b$;

DO $do$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['user_role','role','app_user','user_quick_pin','webauthn_credential','user_mfa_recovery_code','feature_state'] LOOP
    EXECUTE format('CREATE OR REPLACE TRIGGER trg_company_wall_guard BEFORE INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION company_wall_guard()', t);
  END LOOP;
END
$do$;

-- ------------------------------------------- chains that must read every row --
-- Each new line of the audit log and of a chat's history carries the seal of
-- the one before it. Read through the wall, "the one before" would be the last
-- one the writer may SEE, and the chain would fork.

DO $do$
DECLARE s text := current_schema();
BEGIN
  EXECUTE format('ALTER FUNCTION %I.ledger_chain_hash() SECURITY DEFINER SET search_path = %I, public, pg_temp', s, s);
  EXECUTE format('ALTER FUNCTION %I.comms_history_chain() SECURITY DEFINER SET search_path = %I, public, pg_temp', s, s);

  -- The copies TEST keeps of live people and departments, whose keeper must
  -- reach a copy the writer may not see; and two checks that must not take
  -- "hidden from me" for "not there".
  EXECUTE format('ALTER FUNCTION %I.sandbox_follow_live() SECURITY DEFINER SET search_path = %I, public, pg_temp', s, s);
  EXECUTE format('ALTER FUNCTION %I.sandbox_follow_live_scope() SECURITY DEFINER SET search_path = %I, public, pg_temp', s, s);
  EXECUTE format('ALTER FUNCTION %I.user_role_personal_owner() SECURITY DEFINER SET search_path = %I, public, pg_temp', s, s);
  EXECUTE format('ALTER FUNCTION %I.assert_one_exit() SECURITY DEFINER SET search_path = %I, public, pg_temp', s, s);
END
$do$;

-- DOWN
-- Row security first, on every table holding the rule:
--   SELECT format('ALTER TABLE %I.%I DISABLE ROW LEVEL SECURITY; DROP POLICY company_wall ON %I.%I;', schemaname, tablename, schemaname, tablename)
--     FROM pg_policies WHERE policyname = 'company_wall';
-- ALTER FUNCTION ledger_chain_hash() SECURITY INVOKER; the same for comms_history_chain, sandbox_follow_live,
-- sandbox_follow_live_scope, user_role_personal_owner and assert_one_exit.
-- DROP VIEW IF EXISTS person_seen; DROP VIEW IF EXISTS staff_seen;
-- DROP FUNCTION IF EXISTS company_wall_guard() CASCADE; DROP FUNCTION IF EXISTS notification_company_wall() CASCADE;
-- then the company_wall_* functions of each schema, `live` last.
