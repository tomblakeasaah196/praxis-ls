-- ============================================================================
-- TENANT: 15722 the versions of one procedure know each other.
--
-- ── DEPENDENCIES ───────────────────────────────────────────────────────────
-- 0360  sop_document (version_no, is_active)
--
-- ── WHY ────────────────────────────────────────────────────────────────────
-- A procedure had a version number and no way to reach a second one from the
-- screen: people changed the text in place and the version staff had read was
-- gone (Empower QA HIR-35). A new version is its own row now, so each one keeps
-- its text and its filed PDF. `version_of` says which procedure a row is a
-- version of: the id of the first version, NULL on the first version itself.
--
-- PLAIN, with no foreign key: an existing table may only gain plain columns
-- above 13791 (tests/unit/migration-constraint-ordering.test.js). The service
-- is its only writer.
--
-- ── VERIFY ─────────────────────────────────────────────────────────────────
-- One version in force at most for each procedure, 0 rows:
-- SELECT coalesce(version_of, sop_document_id) FROM sop_document
--  WHERE is_active GROUP BY 1 HAVING count(*) > 1;
-- ============================================================================

ALTER TABLE sop_document ADD COLUMN IF NOT EXISTS version_of uuid;

CREATE INDEX IF NOT EXISTS ix_sop_document_version_of ON sop_document (version_of) WHERE version_of IS NOT NULL;

COMMENT ON COLUMN sop_document.version_of IS
  'The first version of this procedure (15722). NULL on the first version itself.';

-- DOWN:
-- DROP INDEX IF EXISTS ix_sop_document_version_of;
-- ALTER TABLE sop_document DROP COLUMN IF EXISTS version_of;
