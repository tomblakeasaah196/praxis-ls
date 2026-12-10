-- Purge console: test clients, suppliers and leads, several at once (PRG-07).
--
-- Two changes, both narrow.
--
-- 1. purge_log keeps ONE LINE PER ITEM of a request. A request can now carry
--    several clients, suppliers and leads under one CEO approval and one run,
--    and each item is logged on its own line. `item` numbers them from 0, so a
--    single-record purge is item 0 exactly as before. The table stays insert
--    only (trg_purge_log_ro): ADD COLUMN with a constant default rewrites no row
--    and fires no row trigger.
--
-- 2. A purge may DETACH a sealed message from the mail archive. Every message
--    is appended to email_archive's hash chain on ingest and on send (10760),
--    and 11746 kept the archive's foreign key to email_message as NO ACTION so
--    that a sealed message can never be deleted by the application. That stays.
--    What changes: when the CEO has approved deleting a test client's emails,
--    the purge clears email_archive.email_message_id before it deletes the
--    message. The archive row itself stays, with its hashes, so the chain still
--    verifies end to end; it simply no longer points at a message. Only the
--    purge can do this: the trigger below lets the column change only through
--    purge_door_open() (15110), which needs `praxis.purge = on` AND the table
--    owner or a superuser. The application role is neither, so it cannot
--    detach a row whatever it sets, and nothing else about a row may change.

ALTER TABLE purge_log ADD COLUMN IF NOT EXISTS item smallint NOT NULL DEFAULT 0;
ALTER TABLE purge_log DROP CONSTRAINT IF EXISTS purge_log_purge_id_key;
CREATE UNIQUE INDEX IF NOT EXISTS ux_purge_log_purge_item ON purge_log (purge_id, item);
CREATE INDEX IF NOT EXISTS ix_purge_log_purge ON purge_log (purge_id);

ALTER TABLE email_archive ALTER COLUMN email_message_id DROP NOT NULL;
ALTER TABLE email_archive ADD COLUMN IF NOT EXISTS detached_at timestamptz;
ALTER TABLE email_archive ADD COLUMN IF NOT EXISTS detached_by_purge text;

CREATE OR REPLACE FUNCTION protect_email_archive() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'the mail archive is append only: a sealed row is never deleted';
  END IF;
  IF NEW.email_archive_id IS DISTINCT FROM OLD.email_archive_id
     OR NEW.seq IS DISTINCT FROM OLD.seq
     OR NEW.content_hash IS DISTINCT FROM OLD.content_hash
     OR NEW.prev_hash IS DISTINCT FROM OLD.prev_hash
     OR NEW.chain_hash IS DISTINCT FROM OLD.chain_hash
     OR NEW.attachment_hashes IS DISTINCT FROM OLD.attachment_hashes
     OR NEW.archived_at IS DISTINCT FROM OLD.archived_at THEN
    RAISE EXCEPTION 'the mail archive is append only: a sealed row never changes';
  END IF;
  IF NEW.email_message_id IS DISTINCT FROM OLD.email_message_id
     OR NEW.detached_at IS DISTINCT FROM OLD.detached_at
     OR NEW.detached_by_purge IS DISTINCT FROM OLD.detached_by_purge THEN
    -- Only a purge, and only to detach: the message link goes to NULL, never elsewhere.
    IF NEW.email_message_id IS NOT NULL OR NOT purge_door_open(TG_RELID) THEN
      RAISE EXCEPTION 'only an approved purge may detach a sealed message from the mail archive';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE TRIGGER trg_email_archive_protect BEFORE UPDATE OR DELETE ON email_archive
  FOR EACH ROW EXECUTE FUNCTION protect_email_archive();

-- DOWN
-- DROP TRIGGER IF EXISTS trg_email_archive_protect ON email_archive;
-- DROP FUNCTION IF EXISTS protect_email_archive();
-- ALTER TABLE email_archive DROP COLUMN IF EXISTS detached_by_purge;
-- ALTER TABLE email_archive DROP COLUMN IF EXISTS detached_at;
-- ALTER TABLE email_archive ALTER COLUMN email_message_id SET NOT NULL;  -- fails while a detached row exists, by design
-- DROP INDEX IF EXISTS ix_purge_log_purge;
-- DROP INDEX IF EXISTS ux_purge_log_purge_item;
-- ALTER TABLE purge_log ADD CONSTRAINT purge_log_purge_id_key UNIQUE (purge_id);  -- only while every purge has one line
-- ALTER TABLE purge_log DROP COLUMN IF EXISTS item;
