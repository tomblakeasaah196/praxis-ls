-- ============================================================================
-- TENANT DB: 16380 The chapters of a text whose PDF lists none
-- ============================================================================
--
-- The same as platform 0159, for the documents a company adds
-- (doc/DOCUMENT_LIBRARY.md §12, "Chapters").
--
-- headings     the headings printed in the text: [{ title, page, depth, at }], or []
--              when the PDF's own list (`chapters`) serves, or none can be trusted
-- headings_v   the rules they were found by (reference.headings.js); 0: not looked at
--              yet, so the worker looks. Nothing is uploaded again.

ALTER TABLE reference_file ADD COLUMN IF NOT EXISTS headings jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE reference_file ADD COLUMN IF NOT EXISTS headings_v smallint NOT NULL DEFAULT 0;

-- DOWN
-- ALTER TABLE reference_file DROP COLUMN IF EXISTS headings_v;
-- ALTER TABLE reference_file DROP COLUMN IF EXISTS headings;
