-- The Library Trash (Configure review 09/12/2026, tracker rows DOC-14, DOC-15).
-- Adds three columns and an index. Deletes nothing and changes no file.
--
-- Removing a client's or a supplier's document sends its file to the Trash for
-- 30 days instead of losing it: the document record goes, the stored file and
-- its vault row stay, marked with when and by whom. Restore puts the record
-- back from the snapshot kept here; Delete for good (or the daily purge, after
-- 30 days) removes the row and the file.
--
-- PLAIN columns, no CHECK and no foreign key: an existing table may not gain a
-- constraint above 13791 (tests/unit/migration-constraint-ordering.test.js),
-- so document_vault.status keeps its four values and the Trash is a column of
-- its own. The service (document_vault.trash.js) is the only writer.
--
-- trashed_by is the remover's user id, not a foreign key: under TEST the vault
-- row is in the sandbox schema and the user in live (the same reason
-- soft_delete drops an unresolvable deleted_by).

ALTER TABLE document_vault
  ADD COLUMN IF NOT EXISTS trashed_at timestamptz,
  ADD COLUMN IF NOT EXISTS trashed_by uuid,
  ADD COLUMN IF NOT EXISTS trash_payload jsonb;

COMMENT ON COLUMN document_vault.trashed_at IS
  'When the file went to the Library Trash (15180). Null for every file not in the Trash; purged 30 days later.';
COMMENT ON COLUMN document_vault.trash_payload IS
  'What Restore needs: {kind, table, party_id, row} with the removed client_document / supplier_document row (15180).';

CREATE INDEX IF NOT EXISTS ix_vault_trashed
  ON document_vault (trashed_at) WHERE trashed_at IS NOT NULL;

-- DOWN
-- DROP INDEX IF EXISTS ix_vault_trashed;
-- ALTER TABLE document_vault DROP COLUMN IF EXISTS trash_payload;
-- ALTER TABLE document_vault DROP COLUMN IF EXISTS trashed_by;
-- ALTER TABLE document_vault DROP COLUMN IF EXISTS trashed_at;
