-- ============================================================================
-- TENANT DB: 16501 The History of a Shared Record, and Live Chat, Beside the Company Wall
-- ============================================================================
--
-- The Audit Log hides a line written by somebody the reader may not see (16500).
-- The history ON a business record (a shipment, a lead, a loan) must not: the
-- step was taken, and a step that vanishes makes the record wrong. So a history
-- reads these two views. The line stays, and says the company instead of the
-- person. A line ABOUT a hidden person stays hidden, whoever wrote it.
--
-- They run with their owner's rights, so they repeat the rule themselves.
--   ledger_seen   the audit lines
--   event_seen    the events, for code that asks whether something happened

DO $do$
DECLARE
  s   text := current_schema();
  ref text;
BEGIN
  ref := format('%1$I.company_wall_ref_ok(%%s, ((SELECT %1$I.company_wall_staff())::uuid[]), ((SELECT live.company_wall_users())::uuid[]), (SELECT live.company_wall_company()))', s);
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
  $v$, s, format(ref, 'l.entity_ref'));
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
  $v$, s, format(ref, 'l.entity_ref::text'));
END
$do$;

CREATE OR REPLACE TRIGGER trg_ledger_seen_ro INSTEAD OF INSERT OR UPDATE OR DELETE ON ledger_seen
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE OR REPLACE TRIGGER trg_event_seen_ro INSTEAD OF INSERT OR UPDATE OR DELETE ON event_seen
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

-- ---------------------------------------------------------------- live chat --
-- The logins one person may NOT see, who are also the ones that may not see
-- them. Asked when an app opens a conversation (it is left out of whatever those
-- people send there) and when a message says who is told of it. Whoever asks does
-- not matter, a job included. Empty for a CEO, for nobody in particular (a
-- message the system wrote) and with the wall off. Never for a screen.
CREATE OR REPLACE FUNCTION live.company_wall_strangers(p_user uuid) RETURNS uuid[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $b$
DECLARE
  theirs uuid := (SELECT e.entity_id FROM live.app_user u JOIN live.employee e ON e.employee_id = u.employee_id
                   WHERE u.user_id = p_user);
BEGIN
  IF p_user IS NULL OR NOT live.company_wall_on() OR p_user = ANY (live.company_wall_ceos()) THEN RETURN '{}'; END IF;
  RETURN ARRAY(
    SELECT u.user_id FROM live.app_user u LEFT JOIN live.employee e ON e.employee_id = u.employee_id
     WHERE u.user_id <> p_user AND NOT u.user_id = ANY (live.company_wall_ceos())
       AND (theirs IS NULL OR e.entity_id IS DISTINCT FROM theirs));
END $b$;

-- DOWN
-- DROP FUNCTION IF EXISTS live.company_wall_strangers(uuid);
-- DROP VIEW IF EXISTS event_seen;
-- DROP VIEW IF EXISTS ledger_seen;
