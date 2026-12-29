-- ============================================================================
-- TENANT DB: 16330 Where each person stopped reading
-- ============================================================================
--
-- The Library's reader opens a document at the page its reader left, on any of
-- their devices (doc/DOCUMENT_LIBRARY.md §12). Private: one row per person and
-- file, read and written by that person only.
--
-- shelf    included: a text every company reads (platform database, 0153)
--          own:      a text this company added (16210)
--          vault:    any other PDF of the Library
-- item_id  the file, or the Library document. A plain column: an included text
--          is in another database. The person is plain too: in TEST the row is
--          in the sandbox schema and the person in the live one.

CREATE TABLE IF NOT EXISTS reading_place (
  user_id     uuid NOT NULL,
  shelf       text NOT NULL CHECK (shelf IN ('included', 'own', 'vault')),
  item_id     uuid NOT NULL,
  page        integer NOT NULL CHECK (page > 0),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, shelf, item_id)
);

-- Where the pages of a file are, so one page of a long text is fetched and not
-- the whole of it. As in the platform database (0154), for this company's own.
ALTER TABLE reference_file ADD COLUMN IF NOT EXISTS page_map bytea;

-- DOWN
-- ALTER TABLE reference_file DROP COLUMN IF EXISTS page_map;
-- DROP TABLE IF EXISTS reading_place;
