-- ============================================================================
-- PLATFORM DB: 0154 Where the pages of a Learning file are
-- ============================================================================
--
-- The reader opens page 400 of a 50 MB text without fetching the 399 before it
-- (doc/DOCUMENT_LIBRARY.md §12). page_map is a copy of the file's own page
-- descriptions, made when its words are read (src/services/pdf-map.js), zipped:
-- a few kilobytes. Null: the file opens without one, with more to fetch.

ALTER TABLE platform.reference_file ADD COLUMN IF NOT EXISTS page_map bytea;

-- DOWN
-- ALTER TABLE platform.reference_file DROP COLUMN IF EXISTS page_map;
