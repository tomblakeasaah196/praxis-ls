-- ============================================================================
-- TENANT DB: 16040 A heavy PDF is stored lighter, its original kept 30 days.
--
-- Depends on: 0340 (document_vault).
--
-- WHY. Scanned bills are the heaviest files a company stores, and an invoice's
-- package sends several of them to the client in one email. A scan is made
-- lighter as it is uploaded, and the file as it was sent stays beside it for 30
-- days, in case small print turns out hard to read (owner decision, 28/12/2026).
-- `document_vault.originals.js` holds the rule and the daily deletion.
--
-- Nothing already stored changes: no original is made up for a file uploaded
-- before this.
--
-- Rerunnable: both columns and the index are guarded.
-- ============================================================================

ALTER TABLE document_vault ADD COLUMN IF NOT EXISTS original_bytes bigint;
ALTER TABLE document_vault ADD COLUMN IF NOT EXISTS original_until timestamptz;

COMMENT ON COLUMN document_vault.original_bytes IS
  'What the file weighed as it was sent, when a lighter copy is the one stored (16040). Empty once the original is deleted.';
COMMENT ON COLUMN document_vault.original_until IS
  'The original is kept beside its lighter copy until then (16040). Empty: there is no original.';

CREATE INDEX IF NOT EXISTS ix_document_vault_original_until
  ON document_vault (original_until) WHERE original_until IS NOT NULL;

-- DOWN
-- DROP INDEX IF EXISTS ix_document_vault_original_until;
-- ALTER TABLE document_vault DROP COLUMN IF EXISTS original_until;
-- ALTER TABLE document_vault DROP COLUMN IF EXISTS original_bytes;
