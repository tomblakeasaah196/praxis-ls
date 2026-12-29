-- ============================================================================
-- TENANT DB: 16210 The Reference library, the company's own documents
-- ============================================================================
--
-- The Library's Reference tab shows official texts (kept once for every company
-- in the platform database, 0153) and, beside them, the documents this company
-- adds for its own people: a port's safety rules, a customs circular, a guide.
-- These are the same five tables as 0153, in the company's own database, so one
-- company can never read another's.
--
-- Everyone who can sign in reads them. Adding, replacing and removing one asks
-- for the right to upload to the Library (MOD-64 create).
--
-- removed_at          a removed document waits 30 days in the Library's Trash,
--                     like every other document, then goes for good.
-- moved_from_doc_id   the Library document it was made from (Move to Reference).
--                     When the reference document is published, that one goes to
--                     the Trash. A plain column: the vault row may go first.
--
-- The people columns are plain too: in TEST the row is in the sandbox schema and
-- the person in the live one.

CREATE TABLE IF NOT EXISTS reference_document (
  document_id    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title_en       text,
  title_fr       text,
  topic          text NOT NULL,
  region         text NOT NULL,
  removed_at     timestamptz,
  removed_by     uuid,
  removed_by_name text,
  moved_from_doc_id uuid,
  created_by     uuid,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT reference_document_named CHECK (COALESCE(NULLIF(title_en, ''), NULLIF(title_fr, '')) IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS reference_edition (
  edition_id     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id    uuid NOT NULL REFERENCES reference_document(document_id) ON DELETE CASCADE,
  label          text,
  text_date      date,
  state          text NOT NULL DEFAULT 'draft' CHECK (state IN ('draft', 'published', 'replaced')),
  published_by   uuid,
  published_at   timestamptz,
  replaced_at    timestamptz,
  created_by     uuid,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
-- One edition is the text, and at most one more is being prepared.
CREATE UNIQUE INDEX IF NOT EXISTS reference_edition_one_published ON reference_edition (document_id) WHERE state = 'published';
CREATE UNIQUE INDEX IF NOT EXISTS reference_edition_one_draft ON reference_edition (document_id) WHERE state = 'draft';
CREATE INDEX IF NOT EXISTS reference_edition_document_idx ON reference_edition (document_id);

CREATE TABLE IF NOT EXISTS reference_file (
  file_id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  edition_id      uuid NOT NULL REFERENCES reference_edition(edition_id) ON DELETE CASCADE,
  -- Read by people. A file added to a published edition waits for the next Publish.
  live            boolean NOT NULL DEFAULT false,
  file_name       text NOT NULL,
  storage_key     text NOT NULL,
  bytes           bigint NOT NULL CHECK (bytes > 0),
  pages           integer,
  language        text CHECK (language IN ('fr', 'en', 'both')),
  -- What the words themselves say; a person may have corrected `language`.
  language_found  text CHECK (language_found IN ('fr', 'en', 'both')),
  source_name     text,
  source_url      text,
  right_to_share  text CHECK (right_to_share IN ('official', 'permission')),
  permission_note text,
  -- [{"title": "...", "page": 46, "depth": 0}], the file's own table of contents.
  chapters        jsonb NOT NULL DEFAULT '[]'::jsonb,
  -- scan: the pages are pictures; locked: the PDF asks for a password.
  words_state     text NOT NULL DEFAULT 'reading' CHECK (words_state IN ('reading', 'ready', 'scan', 'locked', 'failed')),
  words_at        timestamptz,
  created_by      uuid,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT reference_file_live_says_source CHECK (NOT live OR (language IS NOT NULL AND NULLIF(source_name, '') IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS reference_file_one_live_per_language ON reference_file (edition_id, language) WHERE live;
CREATE INDEX IF NOT EXISTS reference_file_edition_idx ON reference_file (edition_id);

CREATE TABLE IF NOT EXISTS reference_page (
  file_id   uuid NOT NULL REFERENCES reference_file(file_id) ON DELETE CASCADE,
  page      integer NOT NULL CHECK (page > 0),
  language  text CHECK (language IN ('fr', 'en', 'both')),
  words     text NOT NULL DEFAULT '',
  PRIMARY KEY (file_id, page)
);

CREATE TABLE IF NOT EXISTS reference_upload (
  upload_id     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  edition_id    uuid NOT NULL REFERENCES reference_edition(edition_id) ON DELETE CASCADE,
  file_name     text NOT NULL,
  storage_key   text NOT NULL,
  multipart_id  text NOT NULL,
  total_bytes   bigint NOT NULL CHECK (total_bytes > 0),
  piece_bytes   integer NOT NULL CHECK (piece_bytes > 0),
  piece_count   integer NOT NULL CHECK (piece_count > 0),
  -- {"1": "<etag>"}: a piece sent twice keeps its last answer.
  pieces        jsonb NOT NULL DEFAULT '{}'::jsonb,
  started_by    uuid,
  started_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS reference_upload_started_idx ON reference_upload (started_at);
CREATE INDEX IF NOT EXISTS reference_document_removed_idx ON reference_document (removed_at) WHERE removed_at IS NOT NULL;

-- DOWN
-- The files stay in storage under tenant_<slug>/reference/; remove them by hand if wanted.
-- DROP TABLE IF EXISTS reference_upload;
-- DROP TABLE IF EXISTS reference_page;
-- DROP TABLE IF EXISTS reference_file;
-- DROP TABLE IF EXISTS reference_edition;
-- DROP TABLE IF EXISTS reference_document;
