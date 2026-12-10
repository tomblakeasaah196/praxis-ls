-- Purge console: one log line per item of a request (PRG-07).
--
-- A request can now carry several clients, suppliers and leads under one CEO
-- approval and one run. The tenant's purge_log keeps one line per item (tenant
-- migration 15170) and this copy does the same. `item` numbers them from 0, so
-- a single-record purge is item 0 exactly as before. Insert only, as before:
-- ADD COLUMN with a constant default rewrites no row and fires no row trigger.

ALTER TABLE platform.purge_log ADD COLUMN IF NOT EXISTS item smallint NOT NULL DEFAULT 0;
ALTER TABLE platform.purge_log DROP CONSTRAINT IF EXISTS purge_log_purge_id_key;
CREATE UNIQUE INDEX IF NOT EXISTS purge_log_purge_item_uidx ON platform.purge_log (purge_id, item);
CREATE INDEX IF NOT EXISTS purge_log_purge_idx ON platform.purge_log (purge_id);

-- DOWN
-- DROP INDEX IF EXISTS platform.purge_log_purge_idx;
-- DROP INDEX IF EXISTS platform.purge_log_purge_item_uidx;
-- ALTER TABLE platform.purge_log ADD CONSTRAINT purge_log_purge_id_key UNIQUE (purge_id);  -- only while every purge has one line
-- ALTER TABLE platform.purge_log DROP COLUMN IF EXISTS item;
