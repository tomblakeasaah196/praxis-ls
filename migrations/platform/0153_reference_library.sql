-- ============================================================================
-- PLATFORM DB: 0153 The Reference library, ours (doc/DOCUMENT_LIBRARY.md §12)
-- ============================================================================
--
-- Official texts (customs codes, OHADA acts, tax and labour codes) that every
-- company's people read in their Library's Reference tab. They are the same for
-- everyone, so they are kept once, here, and never in a company's database. A
-- company's own reference documents are the same five tables in ITS database
-- (tenant migration 16210): one engine writes both.
--
-- reference_document  what the text is: its name in English and French, its
--                     topic and its region.
-- reference_edition   one version of it. Publishing a new edition replaces the
--                     one before it for every company, in one transaction; the
--                     old one is kept, marked replaced.
-- reference_file      a PDF of an edition, in French, in English, or both in
--                     one file. It says where it comes from: a live file with no
--                     source is refused by the table itself.
-- reference_page      the words of each page and their language, for search,
--                     for reading aloud and for Praxis AI.
-- reference_upload    a file on its way up in 5 MB pieces, removed after a day.
--
-- Capabilities: reference.read (the list and every file) and reference.write
-- (add, publish, replace, remove), granted to Root Admin and Support, as for the
-- help videos (0135).

CREATE TABLE IF NOT EXISTS platform.reference_document (
  document_id    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title_en       text,
  title_fr       text,
  topic          text NOT NULL,
  region         text NOT NULL,
  created_by     uuid,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT reference_document_named CHECK (COALESCE(NULLIF(title_en, ''), NULLIF(title_fr, '')) IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS platform.reference_edition (
  edition_id     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id    uuid NOT NULL REFERENCES platform.reference_document(document_id) ON DELETE CASCADE,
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
CREATE UNIQUE INDEX IF NOT EXISTS reference_edition_one_published ON platform.reference_edition (document_id) WHERE state = 'published';
CREATE UNIQUE INDEX IF NOT EXISTS reference_edition_one_draft ON platform.reference_edition (document_id) WHERE state = 'draft';
CREATE INDEX IF NOT EXISTS reference_edition_document_idx ON platform.reference_edition (document_id);

CREATE TABLE IF NOT EXISTS platform.reference_file (
  file_id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  edition_id      uuid NOT NULL REFERENCES platform.reference_edition(edition_id) ON DELETE CASCADE,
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
CREATE UNIQUE INDEX IF NOT EXISTS reference_file_one_live_per_language ON platform.reference_file (edition_id, language) WHERE live;
CREATE INDEX IF NOT EXISTS reference_file_edition_idx ON platform.reference_file (edition_id);

CREATE TABLE IF NOT EXISTS platform.reference_page (
  file_id   uuid NOT NULL REFERENCES platform.reference_file(file_id) ON DELETE CASCADE,
  page      integer NOT NULL CHECK (page > 0),
  language  text CHECK (language IN ('fr', 'en', 'both')),
  words     text NOT NULL DEFAULT '',
  PRIMARY KEY (file_id, page)
);

CREATE TABLE IF NOT EXISTS platform.reference_upload (
  upload_id     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  edition_id    uuid NOT NULL REFERENCES platform.reference_edition(edition_id) ON DELETE CASCADE,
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
CREATE INDEX IF NOT EXISTS reference_upload_started_idx ON platform.reference_upload (started_at);

INSERT INTO platform.platform_role_permission (role_id, capability)
SELECT r.role_id, c.capability
FROM platform.platform_role r
CROSS JOIN (VALUES ('reference.read'), ('reference.write')) AS c(capability)
WHERE r.code IN ('PLATFORM_ROOT_ADMIN', 'PLATFORM_SUPPORT')
ON CONFLICT DO NOTHING;

-- DOWN
-- The files stay in storage under reference-library/; remove that prefix by hand if wanted.
-- DELETE FROM platform.platform_role_permission WHERE capability IN ('reference.read', 'reference.write');
-- DROP TABLE IF EXISTS platform.reference_upload;
-- DROP TABLE IF EXISTS platform.reference_page;
-- DROP TABLE IF EXISTS platform.reference_file;
-- DROP TABLE IF EXISTS platform.reference_edition;
-- DROP TABLE IF EXISTS platform.reference_document;
