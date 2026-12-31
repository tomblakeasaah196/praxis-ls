-- ============================================================================
-- TENANT DB: 16503 What a CEO Keeps to Their Own Company, and Two Gaps Closed
-- ============================================================================
--
-- 16500 lets everybody see both CEOs, so that they can be found, written to and
-- called. It let more through than that: the devices and addresses a CEO signs in
-- from, notes about their access, their talks with an auditor, their WhatsApp
-- number and their personal mailbox. Those now stay with the CEO's own company.
--
-- Gaps besides:
--   a shared mailbox held by somebody hidden, with nobody working in it, was shown,
--   and so was one that carries a hidden person's own address;
--   the people asked to sign a paper, a link that shares one, the certified copy of
--   a talk or of emails, the marking of a role's candidates and somebody's own
--   reminders were readable without the thing they belong to;
--   the log of the emails Praxis sent said the address and the subject ("Your
--   payslip"), and the pages printed to be signed by hand carried their words.
--
-- Asleep with the wall off, like every rule.

-- The logins whose private side the reader may see: their own company's.
DO $do$
BEGIN
  IF current_schema() <> 'live' THEN RETURN; END IF;
  EXECUTE $f$
  CREATE OR REPLACE FUNCTION live.company_wall_side() RETURNS uuid[]
  LANGUAGE plpgsql STABLE SECURITY DEFINER PARALLEL SAFE SET search_path = pg_catalog, pg_temp AS $b$
  DECLARE
    me   uuid := live.company_wall_viewer();
    mine uuid := live.company_wall_company();
  BEGIN
    IF live.company_wall_open() THEN RETURN ARRAY(SELECT u.user_id FROM live.app_user u); END IF;
    RETURN ARRAY(
      SELECT u.user_id FROM live.app_user u LEFT JOIN live.employee e ON e.employee_id = u.employee_id
       WHERE u.user_id = me OR e.entity_id = mine);
  END $b$ $f$;

  -- Where the people the reader may not see are written to, in lower case.
  EXECUTE $f$
  CREATE OR REPLACE FUNCTION live.company_wall_hidden_addresses() RETURNS text[]
  LANGUAGE plpgsql STABLE SECURITY DEFINER PARALLEL SAFE SET search_path = pg_catalog, pg_temp AS $b$
  DECLARE
    seen uuid[] := live.company_wall_users();
    side uuid := live.company_wall_company();
    ceos uuid[] := live.company_wall_ceos();
  BEGIN
    IF live.company_wall_open() THEN RETURN '{}'; END IF;
    RETURN ARRAY(
      SELECT lower(a) FROM (
        SELECT unnest(ARRAY[u.email::text, u.work_email_kept::text]) FROM live.app_user u WHERE NOT u.user_id = ANY (seen)
        UNION
        SELECT unnest(ARRAY[e.email::text, e.personal_email::text]) FROM live.employee e
         WHERE e.entity_id IS DISTINCT FROM side
           AND NOT EXISTS (SELECT 1 FROM live.app_user u WHERE u.employee_id = e.employee_id AND u.user_id = ANY (seen))
        EXCEPT
        SELECT u.email::text FROM live.app_user u WHERE u.user_id = ANY (seen)) x(a)
       WHERE a > '');
  END $b$ $f$;
END
$do$;

DO $do$
DECLARE
  s    text := current_schema();
  path text := format('SET search_path = %I, public, pg_temp', current_schema());
  refok text := format('%I.company_wall_ref_ok(%%s, ((SELECT %I.company_wall_staff())::uuid[]), ((SELECT live.company_wall_users())::uuid[]), (SELECT live.company_wall_company()))', current_schema(), current_schema());
  t    text;
  k    text;
BEGIN
  EXECUTE format($f$
  CREATE OR REPLACE FUNCTION %I.company_wall_hidden_mailboxes() RETURNS uuid[]
  LANGUAGE plpgsql STABLE SECURITY DEFINER PARALLEL SAFE %s AS $b$
  DECLARE
    seen uuid[] := live.company_wall_users();
    side uuid[] := live.company_wall_side();
    me   uuid := live.company_wall_viewer();
    ceos uuid[] := live.company_wall_ceos();
    away text[] := live.company_wall_hidden_addresses();
  BEGIN
    IF live.company_wall_open() THEN RETURN '{}'; END IF;
    RETURN ARRAY(
      SELECT c.email_connection_id
        FROM email_connection c
        LEFT JOIN LATERAL (
          SELECT count(*) AS n, COALESCE(bool_or(m.user_id = ANY (seen)), false) AS known, COALESCE(bool_or(m.user_id = me), false) AS mine,
                 COALESCE(bool_or(m.user_id = ANY (side) AND NOT m.user_id = ANY (ceos)), false) AS ours
            FROM email_connection_member m
           WHERE m.email_connection_id = c.email_connection_id AND m.revoked_at IS NULL) w ON true
       WHERE CASE
         WHEN w.mine THEN false
         -- Somebody's own: a CEO's is their company's to see.
         WHEN c.kind = 'PERSONAL' THEN c.owner_user_id IS NOT NULL AND NOT c.owner_user_id = ANY (side)
         -- A hidden person's own address says who they are, shared or handed over, a CEO in it or not.
         -- It is the reader's business once an ordinary colleague of theirs holds it or works in it.
         WHEN NOT w.ours AND NOT COALESCE(c.owner_user_id = ANY (side) AND NOT c.owner_user_id = ANY (ceos), false)
              AND (lower(c.email_address::text) = ANY (away) OR EXISTS (
                SELECT 1 FROM email_access_audit h WHERE h.email_connection_id = c.email_connection_id
                   AND h.action = 'MAILBOX_HANDOVER' AND NOT h.subject_user_id = ANY (seen))) THEN true
         -- Held by somebody known, or worked in by one: business, and shown.
         WHEN c.owner_user_id = ANY (seen) OR w.known THEN false
         -- Held or worked in by hidden people only. By nobody at all: shown.
         ELSE c.owner_user_id IS NOT NULL OR w.n > 0 END);
  END $b$ $f$, s, path);

  -- Read by the CEO's own company, written under the same rule as before.
  FOREACH t IN ARRAY ARRAY['user_session.user_id','user_device.user_id','user_known_device.user_id',
      'user_mfa_recovery_code.user_id','user_quick_pin.user_id','webauthn_credential.user_id','password_reset.user_id',
      'user_note.user_id','user_note_closure.user_id','access_review_entry.user_id',
      'ai_access_grant.user_id','ai_action_run.user_id','ai_answer_feedback.user_id','ai_conversation.user_id',
      'ai_usage_ledger.user_id','ai_user_preference.user_id','ai_health_event.user_id','dashboard_tile.user_id',
      'help_video_view.user_id','reading_place.user_id','reading_highlight.user_id',
      'comms_call_diagnostic_run.user_id','comms_auditor_thread.staff_user_id','email_access_audit.subject_user_id'] LOOP
    k := split_part(t, '.', 2); t := split_part(t, '.', 1);
    EXECUTE format('DROP POLICY IF EXISTS company_wall ON %I.%I', s, t);
    EXECUTE format('CREATE POLICY company_wall ON %1$I.%2$I
        USING ((SELECT live.company_wall_open()) OR %3$I IS NULL OR %3$I = ANY ((SELECT live.company_wall_side())::uuid[]))
        WITH CHECK ((SELECT live.company_wall_open()) OR %3$I IS NULL OR %3$I = ANY ((SELECT live.company_wall_users())::uuid[]))', s, t, k);
  END LOOP;

  -- What belongs to a paper, a talk, a role or a person follows it.
  FOREACH t IN ARRAY ARRAY[
      'signature_party|EXISTS (SELECT 1 FROM %1$I.signature_request p WHERE p.request_id = signature_party.request_id)',
      'vacancy_score_run|EXISTS (SELECT 1 FROM %1$I.vacancy p WHERE p.vacancy_id = vacancy_score_run.vacancy_id)',
      'workspace_reminder|created_by IS NULL OR created_by = ANY ((SELECT live.company_wall_users())::uuid[])',
      'secure_link|%2$s AND %3$s',
      'comms_certificate|requested_by = ANY ((SELECT live.company_wall_users())::uuid[]) AND (surface <> ''CHAT'' OR conversation_key <> ALL (((SELECT %1$I.company_wall_hidden_groups())::uuid[])::text[]))',
      'email_certified_copy|email_thread_id IS NULL OR NOT EXISTS (SELECT 1 FROM %1$I.email_thread p WHERE p.email_thread_id = email_certified_copy.email_thread_id AND p.email_connection_id = ANY ((SELECT %1$I.company_wall_hidden_mailboxes())::uuid[]))'] LOOP
    k := split_part(t, '|', 2); t := split_part(t, '|', 1);
    EXECUTE format('DROP POLICY IF EXISTS company_wall ON %I.%I', s, t);
    EXECUTE format('CREATE POLICY company_wall ON %I.%I USING ((SELECT live.company_wall_open()) OR (%s))', s, t,
      format(k, s, format(refok, 'entity_ref::text'), format(refok, 'target_ref::text')));
  END LOOP;

  -- What was sent and printed. Always written, whoever it is about: only the reading is ruled.
  FOREACH t IN ARRAY ARRAY[
      'email_send_log|%2$s AND lower(to_address::text) <> ALL ((SELECT live.company_wall_hidden_addresses())::text[])',
      'signature_print_job|%2$s',
      'signature_ingest|(print_job_id IS NULL OR EXISTS (SELECT 1 FROM %1$I.signature_print_job p WHERE p.print_job_id = signature_ingest.print_job_id)) AND (document_vault_id IS NULL OR EXISTS (SELECT 1 FROM %1$I.document_vault p WHERE p.doc_id = signature_ingest.document_vault_id))'] LOOP
    k := split_part(t, '|', 2); t := split_part(t, '|', 1);
    EXECUTE format('DROP POLICY IF EXISTS company_wall ON %I.%I', s, t);
    EXECUTE format('CREATE POLICY company_wall ON %I.%I USING ((SELECT live.company_wall_open()) OR (%s)) WITH CHECK (true)', s, t,
      format(k, s, format(refok, 'entity_ref::text')));
  END LOOP;

  EXECUTE format($v$
  CREATE OR REPLACE VIEW %1$I.person_seen AS
  SELECT u.user_id,
         CASE WHEN w.seen THEN u.full_name ELSE live.company_wall_name(
           (SELECT e.entity_id FROM %1$I.employee e WHERE e.employee_id = u.employee_id)) END AS full_name,
         CASE WHEN w.seen THEN u.email END AS email,
         CASE WHEN w.seen THEN u.username END AS username,
         CASE WHEN w.seen THEN u.employee_id END AS employee_id,
         CASE WHEN w.seen THEN u.avatar_ref END AS avatar_ref,
         CASE WHEN w.seen AND u.user_id = ANY ((SELECT live.company_wall_side())::uuid[]) THEN u.whatsapp_number END AS whatsapp_number,
         CASE WHEN w.seen THEN u.status END AS status,
         NOT w.seen AS behind_wall,
         CASE WHEN w.seen THEN u.archived_at END AS archived_at
    FROM %1$I.app_user u
    CROSS JOIN LATERAL (SELECT ((SELECT live.company_wall_open())
                           OR u.user_id = ANY ((SELECT live.company_wall_users())::uuid[])) AS seen) w
  $v$, s);
END
$do$;

-- DOWN
-- Run 16500 again for company_wall_hidden_mailboxes, person_seen and the rules of the tables above, then:
-- DROP POLICY IF EXISTS company_wall ON each table of the second list; DROP FUNCTION IF EXISTS live.company_wall_side(); DROP FUNCTION IF EXISTS live.company_wall_hidden_addresses();
