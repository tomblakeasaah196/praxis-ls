-- ============================================================================
-- TENANT DB: 16690 an emailed document request may ask for a paper that has no
--                  type, and by a date.
--
-- ── DEPENDENCIES ───────────────────────────────────────────────────────────
-- 15100  compliance_doc_request
--
-- ── WHY ────────────────────────────────────────────────────────────────────
-- "Request from Client" on a client's Documents tab only wrote rows in the
-- client portal. A client nobody had signed in for was told nothing, and the
-- screen said the request was sent (31/12/2026). It now opens the window of the
-- compliance request, which sends an email, and that window has to carry what
-- the portal one could ask:
--
--   other_documents   "Other: describe it", one entry per paper, in the words
--                     of whoever asked. Empty on every request made before.
--   due_on            the day they are wanted by. NULL: no date was given.
--
-- ── THE 13791 RULE ─────────────────────────────────────────────────────────
-- An existing table gains PLAIN columns only.

ALTER TABLE compliance_doc_request ADD COLUMN IF NOT EXISTS other_documents text[] NOT NULL DEFAULT '{}';
ALTER TABLE compliance_doc_request ADD COLUMN IF NOT EXISTS due_on date;

COMMENT ON COLUMN compliance_doc_request.other_documents IS
  'Papers asked for that have no document type, described by whoever asked (16690).';
COMMENT ON COLUMN compliance_doc_request.due_on IS
  'The day the documents are wanted by, written in the email (16690). NULL when no date was given.';

-- DOWN
-- ALTER TABLE compliance_doc_request DROP COLUMN IF EXISTS due_on;
-- ALTER TABLE compliance_doc_request DROP COLUMN IF EXISTS other_documents;
