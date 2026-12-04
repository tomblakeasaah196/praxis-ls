-- ============================================================================
-- TENANT — 14980 The Documents library: a filed upload says what it is.
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 0340  document_vault
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- Owner decisions of 4 Dec 2026 (doc/DOCUMENT_LIBRARY.md). A file uploaded on
-- Vault · Documents that belongs to no record (no client, supplier, corporate
-- entity, employee) is filed by the person who uploads it:
--
--   title            what it is, as they typed it ("Fire Insurance 2027")
--   area             which part of the business reads it: finance, sales,
--                    operations, procurement, hr or company. Its readers are
--                    that area's module grants, its uploader and the vault
--                    administrators (document_vault.library.js)
--   tags             words to find it by
--   expires_on       when it stops being valid; the reminders read it. A file
--                    that belongs to a record keeps its expiry on that record's
--                    register (entity_document, client_document…), not here
--   replaces_doc_id  the file this one is a new version of. The older file
--                    stays, readable from the newer one's history, and leaves
--                    the list
--
-- Old rows keep NULL and an empty tag list: nobody filed them this way, and
-- inventing a title or an area for them would be a guess in the record.

ALTER TABLE document_vault ADD COLUMN IF NOT EXISTS title text;
ALTER TABLE document_vault ADD COLUMN IF NOT EXISTS area text;
ALTER TABLE document_vault ADD COLUMN IF NOT EXISTS tags text[] NOT NULL DEFAULT '{}';
ALTER TABLE document_vault ADD COLUMN IF NOT EXISTS expires_on date;
-- No REFERENCES: a constraint on an existing table must not ride in a migration
-- above 13791 (migration-constraint-ordering). The service checks the file it
-- replaces exists and may be read by the person uploading.
ALTER TABLE document_vault ADD COLUMN IF NOT EXISTS replaces_doc_id uuid;

-- "Is this file replaced?" is asked of every row the library lists.
CREATE INDEX IF NOT EXISTS ix_vault_replaces ON document_vault (replaces_doc_id)
  WHERE replaces_doc_id IS NOT NULL;
-- The list is newest first.
CREATE INDEX IF NOT EXISTS ix_vault_created ON document_vault (created_at DESC);

-- DOWN
-- DROP INDEX IF EXISTS ix_vault_created;
-- DROP INDEX IF EXISTS ix_vault_replaces;
-- ALTER TABLE document_vault
--   DROP COLUMN IF EXISTS replaces_doc_id,
--   DROP COLUMN IF EXISTS expires_on,
--   DROP COLUMN IF EXISTS tags,
--   DROP COLUMN IF EXISTS area,
--   DROP COLUMN IF EXISTS title;
