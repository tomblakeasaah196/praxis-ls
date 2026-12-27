/**
 * The live copy's objects inside every database (doc/STANDBY.md).
 *
 * The same objects exist on BOTH servers, because either can be the one being
 * copied: the main server normally, the ops server while it stands in. Each
 * database gets one schema, `praxis_standby`, holding:
 *
 *   ddl_log           every schema change, recorded in the transaction that made
 *                     it, so it reaches the copy at exactly the right place in
 *                     the stream (logical replication carries rows, not schema)
 *   beat              one row the watching side updates every few seconds; how
 *                     old it is on the copy is the copy's lag, measured end to end
 *   capture_ddl()     the event trigger that writes ddl_log
 *   replay_ddl()      the trigger on ddl_log that re-runs the change on the copy.
 *                     It acts ONLY inside a replication apply worker
 *                     (session_replication_role = replica), so on the side being
 *                     copied it does nothing
 *   guard()           a row trigger on every table OF THE COPY. While a change is
 *                     being replayed it keeps that change's own row writes out:
 *                     those rows arrive from the other side anyway, with the
 *                     other side's exact values
 *
 * and one publication, `praxis_standby`, FOR ALL TABLES.
 *
 * Everything here runs with `praxis.no_capture = on`, so setting the objects up
 * is never itself recorded as a change to replay.
 *
 * WHY A CHANGE MAY BE REPLAYED UP TO THREE TIMES
 *
 *   The migrator sends one statement at a time (sql-split.js), so a plain
 *   statement's rows always reach the copy on their own, in order, and its
 *   replay never meets a row write. Only a statement that mixes the two, a DO
 *   block for instance, does. Each attempt runs in its own subtransaction:
 *
 *   strict   every row write of the replay is skipped. Right whenever the
 *            schema change does not depend on those rows, which is nearly
 *            always: the rows themselves follow in the stream.
 *   lenient  updates and deletes run, inserts are skipped. For "fill the new
 *            column, then make it NOT NULL" inside one block. No undo is
 *            needed: the other side's own updates follow with its values, and
 *            a delete of a row already gone is skipped.
 *   full     inserts run too, then every row the replay inserted is deleted
 *            again by primary key, because the other side's inserts follow.
 *            The copy's sequences are kept far ahead (standby agent), so these
 *            temporary rows never collide with real ones.
 *
 *   If all three fail, the error stops the stream for that database, and the
 *   standby agent reports it at once.
 */
"use strict";

const SCHEMA = "praxis_standby";
const PUBLICATION = "praxis_standby";
const REPLICATOR = "praxis_replicator";

/** Objects every database carries, on both servers. Idempotent. */
const COMMON_SQL = String.raw`
SET LOCAL praxis.no_capture = 'on';
CREATE SCHEMA IF NOT EXISTS praxis_standby;
COMMENT ON SCHEMA praxis_standby IS 'Praxis LS live copy: schema changes and heartbeat (doc/STANDBY.md). Managed by code; do not edit.';

CREATE TABLE IF NOT EXISTS praxis_standby.ddl_log (
  id          bigserial   PRIMARY KEY,
  logged_at   timestamptz NOT NULL DEFAULT clock_timestamp(),
  txid        bigint      NOT NULL DEFAULT txid_current(),
  stmt_at     timestamptz NOT NULL DEFAULT statement_timestamp(),
  search_path text        NOT NULL,
  run_as      text        NOT NULL,
  command_tag text        NOT NULL,
  query       text        NOT NULL,
  query_md5   text        NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS ddl_log_once ON praxis_standby.ddl_log (txid, stmt_at, query_md5);
CREATE INDEX IF NOT EXISTS ddl_log_logged_at ON praxis_standby.ddl_log (logged_at);

CREATE TABLE IF NOT EXISTS praxis_standby.beat (
  id      smallint    PRIMARY KEY,
  beat_at timestamptz NOT NULL,
  origin  text        NOT NULL
);

-- Records one change. SECURITY DEFINER so a change made by any role (a
-- tenant's own role included) is recorded; the role is passed in and kept.
CREATE OR REPLACE FUNCTION praxis_standby.log_ddl(p_search_path text, p_run_as text, p_tag text, p_query text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
  INSERT INTO praxis_standby.ddl_log (search_path, run_as, command_tag, query, query_md5)
  VALUES (p_search_path, p_run_as, p_tag, p_query, md5(p_query))
  ON CONFLICT (txid, stmt_at, query_md5) DO NOTHING;
$fn$;
REVOKE ALL ON FUNCTION praxis_standby.log_ddl(text, text, text, text) FROM PUBLIC;

-- sql_drop fires before ddl_command_end for the same DROP. It notes whether
-- anything other than a temporary object went, which ddl_command_end cannot
-- see for itself.
CREATE OR REPLACE FUNCTION praxis_standby.capture_drop() RETURNS event_trigger
LANGUAGE plpgsql AS $fn$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_event_trigger_dropped_objects() o
              WHERE NOT o.is_temporary
                AND coalesce(o.schema_name, '') NOT LIKE 'pg\_temp%'
                AND coalesce(o.schema_name, '') NOT LIKE 'pg\_toast\_temp%') THEN
    PERFORM set_config('praxis.drop_real', 'on', true);
  END IF;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'praxis_standby: could not inspect a DROP for the live copy: % (%)', SQLERRM, SQLSTATE;
END
$fn$;

-- A publication for all tables refuses UPDATE and DELETE on a table with no
-- primary key (Postgres cannot say which row changed). Every table today has
-- one, but a migration may briefly make a table without one and fill it
-- (10771 does), and a sandbox reset replays every migration on a published
-- database. So any table left without a key is given REPLICA IDENTITY FULL
-- (the whole row identifies it), on both sides, at the end of each change.
-- Never set back: FULL on a table that later gains a key only costs a little
-- more in the stream.
CREATE OR REPLACE FUNCTION praxis_standby.fix_identities() RETURNS integer
LANGUAGE plpgsql AS $fn$
DECLARE
  r record;
  n integer := 0;
  saved text := coalesce(current_setting('praxis.no_capture', true), '');
BEGIN
  FOR r IN
    SELECT c.oid::regclass AS rel
      FROM pg_class c JOIN pg_namespace ns ON ns.oid = c.relnamespace
     WHERE c.relkind = 'r' AND c.relpersistence = 'p' AND c.relreplident = 'd'
       AND ns.nspname NOT IN ('pg_catalog', 'information_schema') AND ns.nspname NOT LIKE 'pg\_%'
       AND NOT EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = c.oid AND i.indisprimary)
  LOOP
    -- Not itself a change to record; restored at once, so the statements
    -- after this one in the same transaction are still recorded.
    PERFORM set_config('praxis.no_capture', 'on', true);
    EXECUTE format('ALTER TABLE %s REPLICA IDENTITY FULL', r.rel);
    PERFORM set_config('praxis.no_capture', saved, true);
    n := n + 1;
  END LOOP;
  RETURN n;
END
$fn$;

-- Never lets a schema change fail because of the live copy: any problem is a
-- WARNING, the change goes ahead, and the copy then stops on a missing column,
-- which the standby agent reports.
CREATE OR REPLACE FUNCTION praxis_standby.capture_ddl() RETURNS event_trigger
LANGUAGE plpgsql AS $fn$
DECLARE
  real_change boolean;
  me text := current_user;
BEGIN
  IF tg_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO', 'ALTER TABLE')
     AND coalesce(current_setting('praxis.no_capture', true), '') <> 'on' THEN
    BEGIN
      PERFORM praxis_standby.fix_identities();
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'praxis_standby: could not give a table without a primary key its replica identity: % (%)', SQLERRM, SQLSTATE;
    END;
  END IF;
  -- Not recorded: a change being replayed, setup's own changes, and anything
  -- done while this database is itself the copy (it has a running
  -- subscription). The copy's ddl_log holds only the other side's rows; a
  -- local one would collide with them.
  IF current_setting('session_replication_role') = 'replica'
     OR coalesce(current_setting('praxis.replaying', true), '') <> ''
     OR coalesce(current_setting('praxis.no_capture', true), '') = 'on'
     OR EXISTS (SELECT 1 FROM pg_subscription s JOIN pg_database d ON d.oid = s.subdbid
                 WHERE d.datname = current_database() AND s.subenabled) THEN
    PERFORM set_config('praxis.drop_real', '', true);
    RETURN;
  END IF;
  IF tg_tag LIKE 'DROP %' THEN
    real_change := coalesce(current_setting('praxis.drop_real', true), '') = 'on';
  ELSE
    SELECT EXISTS (SELECT 1 FROM pg_event_trigger_ddl_commands() c
                    WHERE c.schema_name IS NULL
                       OR (c.schema_name NOT LIKE 'pg\_temp%' AND c.schema_name NOT LIKE 'pg\_toast\_temp%'))
      INTO real_change;
  END IF;
  -- Reset for every command: sql_drop also fires for ALTER TABLE ... DROP
  -- COLUMN, and a note left over from that must not count for the next DROP.
  PERFORM set_config('praxis.drop_real', '', true);
  IF real_change THEN
    PERFORM praxis_standby.log_ddl(current_setting('search_path'), me, tg_tag, current_query());
  END IF;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'praxis_standby: a schema change was not recorded for the live copy: % (%)', SQLERRM, SQLSTATE;
END
$fn$;

-- Keeps a replayed change's own row writes out of the copy (see the header).
-- BEFORE: "strict" skips every write, "lenient" skips inserts. Both ALWAYS
-- triggers, so they act inside the apply worker too.
CREATE OR REPLACE FUNCTION praxis_standby.guard() RETURNS trigger
LANGUAGE plpgsql AS $fn$
DECLARE
  mode text := coalesce(current_setting('praxis.replaying', true), '');
BEGIN
  IF mode = 'strict' OR (mode = 'lenient' AND TG_OP = 'INSERT') THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END
$fn$;

-- AFTER INSERT: in "full" the inserted row is noted, so the replay can take it
-- out again once the schema change has run (the other side's insert follows).
CREATE OR REPLACE FUNCTION praxis_standby.guard_after() RETURNS trigger
LANGUAGE plpgsql AS $fn$
BEGIN
  IF coalesce(current_setting('praxis.replaying', true), '') = 'full' THEN
    INSERT INTO pg_temp.praxis_replay_inserts VALUES (TG_RELID, to_jsonb(NEW));
  END IF;
  RETURN NULL;
END
$fn$;

-- Deletes the rows a "full" replay inserted into one table, matched by its
-- primary key (every replicated table has one; the publisher refuses updates
-- on a table without).
CREATE OR REPLACE FUNCTION praxis_standby.undo_inserts(p_rel oid) RETURNS void
LANGUAGE plpgsql AS $fn$
DECLARE
  cols text;
BEGIN
  SELECT string_agg(format('%I', a.attname), ', ' ORDER BY k.ord)
    INTO cols
    FROM pg_index i
    CROSS JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord)
    JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
   WHERE i.indrelid = p_rel AND i.indisprimary;
  IF cols IS NULL THEN
    RAISE EXCEPTION 'praxis_standby: % has no primary key, so a replayed insert cannot be taken back', p_rel::regclass;
  END IF;
  EXECUTE format(
    'DELETE FROM %1$s WHERE (%2$s) IN (SELECT %2$s FROM (SELECT (jsonb_populate_record(NULL::%1$s, j)).* FROM pg_temp.praxis_replay_inserts WHERE rel = %3$s) s)',
    p_rel::regclass, cols, p_rel);
END
$fn$;

-- Runs one recorded change with the strict, lenient, full ladder (header).
-- Returns the attempt that worked; raises the last error if none did.
CREATE OR REPLACE FUNCTION praxis_standby.apply_change(p_query text, p_search_path text, p_run_as text)
RETURNS text LANGUAGE plpgsql AS $fn$
DECLARE
  saved_path text := current_setting('search_path');
  r record;
  how text;
BEGIN
  PERFORM set_config('search_path', p_search_path, true);
  IF p_run_as IS DISTINCT FROM current_user AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = p_run_as) THEN
    PERFORM set_config('role', p_run_as, true);
  END IF;
  BEGIN
    PERFORM set_config('praxis.replaying', 'strict', true);
    EXECUTE p_query;
    how := 'strict';
  EXCEPTION WHEN OTHERS THEN
    BEGIN
      PERFORM set_config('praxis.replaying', 'lenient', true);
      EXECUTE p_query;
      how := 'lenient';
    EXCEPTION WHEN OTHERS THEN
      CREATE TEMP TABLE IF NOT EXISTS praxis_replay_inserts (rel oid, j jsonb) ON COMMIT DROP;
      TRUNCATE pg_temp.praxis_replay_inserts;
      PERFORM set_config('praxis.replaying', 'full', true);
      EXECUTE p_query;
      PERFORM set_config('praxis.replaying', 'undo', true);
      FOR r IN SELECT DISTINCT rel FROM pg_temp.praxis_replay_inserts LOOP
        PERFORM praxis_standby.undo_inserts(r.rel);
      END LOOP;
      TRUNCATE pg_temp.praxis_replay_inserts;
      how := 'full';
    END;
  END;
  PERFORM set_config('praxis.replaying', '', true);
  PERFORM set_config('role', 'none', true);
  -- Event triggers do not fire inside a replication apply worker, so the copy
  -- gives its own key-less tables their identity here.
  PERFORM praxis_standby.fix_identities();
  PERFORM set_config('search_path', saved_path, true);
  RETURN how;
END
$fn$;

-- Changes that could not run yet on the copy. A change that adds a rule
-- (a foreign key, NOT NULL, CHECK, UNIQUE) can fail there only because rows
-- it checks are in a table the copy has not started receiving yet: a table
-- made earlier in the same migration, whose rows the copy picks up when the
-- standby agent adds it. Such a change waits here, the stream goes on (the
-- copy accepts the rows either way), and the agent applies it once those
-- rows are in. Any other failure stops the stream.
CREATE TABLE IF NOT EXISTS praxis_standby.deferred (
  id          bigserial   PRIMARY KEY,
  ddl_id      bigint      NOT NULL,
  search_path text        NOT NULL,
  run_as      text        NOT NULL,
  query       text        NOT NULL,
  error       text        NOT NULL,
  deferred_at timestamptz NOT NULL DEFAULT now(),
  attempts    integer     NOT NULL DEFAULT 0,
  last_error  text,
  done_at     timestamptz
);

-- Re-runs a recorded change, on the copy only.
-- A copy is started from a schema dump plus its first copy of every table,
-- ddl_log included. Changes already in that dump must not run again when
-- their ddl_log rows arrive: the agent sets praxis.replay_after on the copy's
-- database to the last change the dump holds (taken in the dump's own
-- snapshot), and only later ones are replayed.
CREATE OR REPLACE FUNCTION praxis_standby.replay_ddl() RETURNS trigger
LANGUAGE plpgsql AS $fn$
BEGIN
  IF current_setting('session_replication_role') <> 'replica' THEN
    RETURN NULL;
  END IF;
  IF NEW.id <= coalesce(nullif(current_setting('praxis.replay_after', true), '')::bigint, 0) THEN
    RETURN NULL;
  END IF;
  BEGIN
    PERFORM praxis_standby.apply_change(NEW.query, NEW.search_path, NEW.run_as);
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE LIKE '23%' THEN
      INSERT INTO praxis_standby.deferred (ddl_id, search_path, run_as, query, error)
      VALUES (NEW.id, NEW.search_path, NEW.run_as, NEW.query, SQLSTATE || ' ' || SQLERRM);
      RAISE WARNING 'praxis_standby: change % waits for rows the copy does not have yet (%)', NEW.id, SQLERRM;
    ELSE
      RAISE;
    END IF;
  END;
  RETURN NULL;
END
$fn$;

-- Looked at before it is touched: dropping and making the trigger again takes
-- ddl_log for itself, and this runs on every deploy. On 26/12/2026 it waited
-- there for a backup that was reading the table (lock-patience.js). tgtype 5
-- is AFTER INSERT, FOR EACH ROW. The function's body is replaced above on every
-- run; a trigger with another shape needs another name.
DO $do$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger
                  WHERE tgrelid = 'praxis_standby.ddl_log'::regclass AND tgname = 'replay'
                    AND tgfoid = 'praxis_standby.replay_ddl()'::regprocedure
                    AND tgtype = 5 AND tgenabled = 'A') THEN
    DROP TRIGGER IF EXISTS replay ON praxis_standby.ddl_log;
    CREATE TRIGGER replay AFTER INSERT ON praxis_standby.ddl_log
      FOR EACH ROW EXECUTE FUNCTION praxis_standby.replay_ddl();
    ALTER TABLE praxis_standby.ddl_log ENABLE ALWAYS TRIGGER replay;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_event_trigger WHERE evtname = 'praxis_standby_capture') THEN
    CREATE EVENT TRIGGER praxis_standby_capture ON ddl_command_end EXECUTE FUNCTION praxis_standby.capture_ddl();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_event_trigger WHERE evtname = 'praxis_standby_capture_drop') THEN
    CREATE EVENT TRIGGER praxis_standby_capture_drop ON sql_drop EXECUTE FUNCTION praxis_standby.capture_drop();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'praxis_standby') THEN
    CREATE PUBLICATION praxis_standby FOR ALL TABLES;
  END IF;
END
$do$;
`;

/**
 * The replication role's rights in one database: read everything (the first
 * copy of each table), update the heartbeat. Run after COMMON_SQL.
 */
const GRANTS_SQL = String.raw`
SET LOCAL praxis.no_capture = 'on';
GRANT USAGE ON SCHEMA praxis_standby TO praxis_replicator;
GRANT SELECT, INSERT, UPDATE ON praxis_standby.beat TO praxis_replicator;
`;

/** The tenant registry's role for a database: the role its backup dumps as. */
const DUMP_ROLES_SQL = `
SELECT DISTINCT app_role FROM platform.tenant_database
 WHERE db_name = $1 AND app_role IS NOT NULL ORDER BY 1`;

/**
 * Read access on the bookkeeping for the role the backup dumps a tenant
 * database as (the tenant's own role, platform.tenant_database.app_role). The
 * backup's pg_dump reads every schema: without this, both tenant dumps failed
 * with "permission denied for schema praxis_standby" (4 Dec 2026, 07:00 set).
 *
 * Named roles only, not PUBLIC: `ddl_log.query` is the whole statement a
 * client sent (`current_query()`), so a client that sends a schema change and a
 * data change in one string leaves the data change's values there too. The
 * tenant's own role already reads all of the tenant's data; no other role is
 * let in. A role this server does not have is skipped, and callers run it with
 * capture off, so it is never replayed onto a copy that lacks the role.
 */
function readGrantSql(roles) {
  const names = [...new Set((roles || []).filter((r) => /^[A-Za-z_][A-Za-z0-9_$-]{0,62}$/.test(String(r))))];
  if (!names.length) return "";
  return String.raw`
DO $read$
DECLARE r text;
BEGIN
  IF to_regnamespace('praxis_standby') IS NULL THEN RETURN; END IF;
  FOR r IN SELECT rolname FROM pg_roles WHERE rolname IN (${names.map((n) => `'${n}'`).join(", ")}) LOOP
    EXECUTE format('GRANT USAGE ON SCHEMA praxis_standby TO %I', r);
    EXECUTE format('GRANT SELECT ON ALL TABLES IN SCHEMA praxis_standby TO %I', r);
    EXECUTE format('GRANT SELECT ON ALL SEQUENCES IN SCHEMA praxis_standby TO %I', r);
  END LOOP;
END
$read$;
`;
}

/**
 * Tables of the copy that have no guard yet, and the statements that add one.
 * Only the copy needs guards; adding them to a database that is being copied
 * is harmless (they act only during a replay).
 */
const UNGUARDED_TABLES_SQL = `
SELECT c.oid::regclass::text AS rel
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE c.relkind = 'r'
   AND n.nspname NOT IN ('pg_catalog', 'information_schema', 'praxis_standby')
   AND n.nspname NOT LIKE 'pg\\_%'
   AND NOT EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = c.oid AND t.tgname = 'praxis_standby_guard')
 ORDER BY 1`;

function guardSql(rel) {
  return [
    `CREATE TRIGGER praxis_standby_guard BEFORE INSERT OR UPDATE OR DELETE ON ${rel} FOR EACH ROW EXECUTE FUNCTION praxis_standby.guard()`,
    `CREATE TRIGGER praxis_standby_guard_after AFTER INSERT ON ${rel} FOR EACH ROW EXECUTE FUNCTION praxis_standby.guard_after()`,
    `ALTER TABLE ${rel} ENABLE ALWAYS TRIGGER praxis_standby_guard`,
    `ALTER TABLE ${rel} ENABLE ALWAYS TRIGGER praxis_standby_guard_after`,
  ];
}

/**
 * Guards for many tables in one round trip, each table in a transaction of
 * its own. The agent adds them while the stream may still be replaying
 * migrations onto the copy (its loop during a deploy), and two things then
 * happen between listing the unguarded tables and guarding them:
 *
 *   - the replay drops one (a later migration removes it). There is nothing
 *     left to guard, so that table's "does not exist" is skipped, and only
 *     that error, only for that table;
 *   - the replay's transaction locks tables in the migration's order. One
 *     transaction for every table held each lock it took while it waited for
 *     the next, and deadlocked with the replay. A transaction per table holds
 *     at most one table's lock while it waits: it can wait, never deadlock.
 *
 * Both stopped the standby-replication CI job at random (Dec 2026).
 */
function guardsSql(rels) {
  return rels
    .map((rel) => `BEGIN; SET LOCAL praxis.no_capture = 'on'; DO $guard$ BEGIN ${guardSql(rel).join("; ")}; EXCEPTION WHEN undefined_table THEN NULL; END $guard$; COMMIT;`)
    .join("\n");
}

module.exports = {
  SCHEMA,
  PUBLICATION,
  REPLICATOR,
  COMMON_SQL,
  GRANTS_SQL,
  DUMP_ROLES_SQL,
  readGrantSql,
  UNGUARDED_TABLES_SQL,
  guardSql,
  guardsSql,
};
