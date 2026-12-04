-- ============================================================================
-- TENANT — 14990 The Documents library: who opened what, and what expires.
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 0340   document_vault
-- 14980  document_vault.expires_on
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- Owner decisions of 4 Dec 2026 (doc/DOCUMENT_LIBRARY.md §9 and §10, PR 3).
--
-- document_activity is one line per thing a person did to a file: opened it
-- (its preview), downloaded it, uploaded it, filed a new version of it,
-- archived it. The vault administrators read it on the Activity view, the
-- file's own panel reads its lines, and Recent is a person's own lines, newest
-- first. An open is written once per person and file in ten minutes, so
-- paging through a list is not a hundred lines.
--
-- No REFERENCES: a constraint on an existing table must not ride in a
-- migration above 13791 (migration-constraint-ordering). A file is archived,
-- never deleted, so its lines keep their file.
--
-- The reminder job reads library files by expiry date (ix_vault_expires).

CREATE TABLE IF NOT EXISTS document_activity (
  activity_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doc_id      uuid NOT NULL,
  user_id     uuid,
  action      text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

DO $$ BEGIN
  ALTER TABLE document_activity ADD CONSTRAINT ck_document_activity_action
    CHECK (action IN ('OPENED', 'DOWNLOADED', 'UPLOADED', 'NEW_VERSION', 'ARCHIVED'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- A file's own lines, newest first.
CREATE INDEX IF NOT EXISTS ix_document_activity_doc ON document_activity (doc_id, created_at DESC);
-- A person's own lines (Recent), newest first.
CREATE INDEX IF NOT EXISTS ix_document_activity_user ON document_activity (user_id, created_at DESC);
-- The Activity view, newest first.
CREATE INDEX IF NOT EXISTS ix_document_activity_at ON document_activity (created_at DESC);

CREATE INDEX IF NOT EXISTS ix_vault_expires ON document_vault (expires_on)
  WHERE expires_on IS NOT NULL;

-- DOWN
-- DROP INDEX IF EXISTS ix_vault_expires;
-- DROP TABLE IF EXISTS document_activity;
--
-- DESTRUCTIVE: dropping document_activity discards who opened and downloaded
-- each file since this migration. Export it first if that history matters.
