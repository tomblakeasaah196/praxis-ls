-- Purge console (PRG-01 to PRG-04, doc/CONFIGURE_REVIEW_ENGINEERING_GUIDE.md §3.5).
--
-- Praxis removes a tenant's LIVE records from the platform console: the
-- record, everything it holds, and its journal entries while their period is
-- open. Two things change in the tenant schema for that.
--
-- 1. purge_log. One row per purge, written in the same transaction as the
--    deletes: who ran it, who approved it and how, the reason, every row it
--    removed (snapshot), the numbers it freed and the gaps it left. Insert
--    only: the same forbid_mutation() trigger as immutable_ledger, so not even
--    the purge can remove its own trace. A copy goes to platform.purge_log so a
--    tenant restore cannot take it away either (0142 in migrations/platform).
--
-- 2. A narrow door through the journal's immutability. protect_validated_entry
--    and protect_validated_lines refuse to delete a validated entry, and that
--    stays the rule for the application. They now let a DELETE through when,
--    and only when, ALL of these hold:
--      - the session set `praxis.purge = on` (SET LOCAL, so one transaction);
--      - the session user owns the table or is a superuser: the platform's
--        purge connects as the tenant superuser, the application role is
--        neither, so the application cannot open the door by setting the flag;
--      - the entry's accounting period is OPEN. A closed or frozen period
--        refuses here as well as in the console (Q21: reopen it, or reverse).
--    UPDATE is never let through: a purge removes an entry, it never edits one.

CREATE TABLE IF NOT EXISTS purge_log (
  purge_log_id     bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  purge_id         uuid NOT NULL UNIQUE,              -- platform.purge_request.purge_id
  ref              text NOT NULL,                     -- the reference the console and the emails show
  kind             text NOT NULL CHECK (kind IN ('record', 'person')),
  root_type        text NOT NULL,
  root_id          uuid NOT NULL,
  root_label       text NOT NULL,
  reason           text NOT NULL,
  actor_name       text NOT NULL,                     -- the Praxis admin, by name: not a tenant user
  actor_email      text NOT NULL,
  actor_ip         inet,
  approval         jsonb NOT NULL,                    -- who said yes, how (link or document) and when
  counts           jsonb NOT NULL DEFAULT '{}'::jsonb, -- rows removed per table
  numbers          jsonb NOT NULL DEFAULT '[]'::jsonb, -- freed numbers and recorded gaps
  journal          jsonb NOT NULL DEFAULT '[]'::jsonb, -- journal entries removed with the documents
  files            jsonb NOT NULL DEFAULT '[]'::jsonb, -- files moved to quarantine
  unlinked         jsonb NOT NULL DEFAULT '[]'::jsonb, -- links cleared on records that stay
  snapshot         jsonb NOT NULL,                    -- every removed row, as it was
  snapshot_sha256  text NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_purge_log_created ON purge_log (created_at DESC);
CREATE INDEX IF NOT EXISTS ix_purge_log_root ON purge_log (root_type, root_id);

CREATE OR REPLACE TRIGGER trg_purge_log_ro BEFORE UPDATE OR DELETE ON purge_log
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

-- May this session delete a protected row of `rel`? See the header, point 2.
CREATE OR REPLACE FUNCTION purge_door_open(rel regclass) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT COALESCE(current_setting('praxis.purge', true), '') = 'on'
     AND (
       EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND rolsuper)
       OR pg_has_role(current_user, (SELECT relowner FROM pg_class WHERE oid = rel), 'MEMBER')
     )
$$;

-- The period of an entry is open (missing period reads as not open).
CREATE OR REPLACE FUNCTION purge_entry_period_open(p_period uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT COALESCE((SELECT status = 'OPEN' FROM accounting_period WHERE period_id = p_period), false)
$$;

CREATE OR REPLACE FUNCTION protect_validated_entry() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'validated' THEN
      IF purge_door_open(TG_RELID) AND purge_entry_period_open(OLD.period_id) THEN
        RETURN OLD;
      END IF;
      RAISE EXCEPTION 'validated entry % cannot be deleted — reverse it (KB §23.8/§23.16)', OLD.entry_id;
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status = 'validated' THEN
    IF NEW.journal_id      IS DISTINCT FROM OLD.journal_id
       OR NEW.entry_date   IS DISTINCT FROM OLD.entry_date
       OR NEW.entry_no     IS DISTINCT FROM OLD.entry_no
       OR NEW.description   IS DISTINCT FROM OLD.description
       OR NEW.source_doc_ref IS DISTINCT FROM OLD.source_doc_ref
       OR NEW.status       IS DISTINCT FROM OLD.status THEN
      RAISE EXCEPTION 'validated entry % is immutable — only review/attestation may change (KB §23.16)', OLD.entry_id;
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION protect_validated_lines() RETURNS trigger AS $$
DECLARE st text; per uuid;
BEGIN
  SELECT status, period_id INTO st, per FROM journal_entry
    WHERE entry_id = COALESCE(NEW.entry_id, OLD.entry_id);
  IF st = 'validated' THEN
    IF TG_OP = 'DELETE' AND purge_door_open(TG_RELID) AND purge_entry_period_open(per) THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'lines of a validated entry are immutable — reverse instead (KB §23.16)';
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;

-- DOWN
-- The two protect_* functions go back to their 0220 bodies (no purge door).
-- DROP FUNCTION IF EXISTS purge_entry_period_open(uuid);
-- DROP FUNCTION IF EXISTS purge_door_open(regclass);
-- DROP TABLE IF EXISTS purge_log;  -- append-only: drop the trigger first
