-- ============================================================================
-- PLATFORM DB: 0155 The pages of a scan are read, a page at a time
-- ============================================================================
--
-- A page that is a picture has no words of its own. The worker reads it (free,
-- on our own server, src/services/scan-page.js) and keeps the words here, so
-- the text is searched like any other (doc/DOCUMENT_LIBRARY.md §12).
--
-- reference_page.origin   file:    the PDF's own words, always the better ones
--                         picture: a page with none, waiting to be read
--                         scan:    read by us
--                         ai:      too bad for us, read by Praxis AI
-- reference_page.places   zipped: each word read, with its place on the page, to
--                         select it and to light it up when it is found
-- reference_page.unsure   words:   some could not be read, search may miss them
--                         figures: every word is there, a figure is doubtful
--
-- reference_file.scan_state  null: not looked at yet; none: no page is a picture;
--                            reading, ready, skipped by a person, or failed.
-- scan_ms                    what a page takes at the moment, waits included:
--                            the time left is worked out from it, never fixed.
-- Each page is saved as it is read, so a restart goes on from the next one.

ALTER TABLE platform.reference_page ADD COLUMN IF NOT EXISTS origin text NOT NULL DEFAULT 'file';
ALTER TABLE platform.reference_page ADD COLUMN IF NOT EXISTS places bytea;
ALTER TABLE platform.reference_page ADD COLUMN IF NOT EXISTS unsure text;
ALTER TABLE platform.reference_page DROP CONSTRAINT IF EXISTS reference_page_origin_known;
ALTER TABLE platform.reference_page ADD CONSTRAINT reference_page_origin_known CHECK (origin IN ('file', 'picture', 'scan', 'ai'));
ALTER TABLE platform.reference_page DROP CONSTRAINT IF EXISTS reference_page_unsure_known;
ALTER TABLE platform.reference_page ADD CONSTRAINT reference_page_unsure_known CHECK (unsure IN ('words', 'figures'));
CREATE INDEX IF NOT EXISTS reference_page_picture_idx ON platform.reference_page (file_id, page) WHERE origin = 'picture';

ALTER TABLE platform.reference_file ADD COLUMN IF NOT EXISTS scan_state text;
ALTER TABLE platform.reference_file ADD COLUMN IF NOT EXISTS scan_total integer NOT NULL DEFAULT 0;
ALTER TABLE platform.reference_file ADD COLUMN IF NOT EXISTS scan_done integer NOT NULL DEFAULT 0;
ALTER TABLE platform.reference_file ADD COLUMN IF NOT EXISTS scan_hard integer NOT NULL DEFAULT 0;
ALTER TABLE platform.reference_file ADD COLUMN IF NOT EXISTS scan_ms integer;
ALTER TABLE platform.reference_file ADD COLUMN IF NOT EXISTS scan_page_at timestamptz;
-- Who is told when it is done: whoever added the file, or asked for it again.
ALTER TABLE platform.reference_file ADD COLUMN IF NOT EXISTS scan_for uuid;
ALTER TABLE platform.reference_file DROP CONSTRAINT IF EXISTS reference_file_scan_state_known;
ALTER TABLE platform.reference_file ADD CONSTRAINT reference_file_scan_state_known CHECK (scan_state IN ('none', 'reading', 'ready', 'skipped', 'failed'));

-- DOWN
-- ALTER TABLE platform.reference_file DROP CONSTRAINT IF EXISTS reference_file_scan_state_known;
-- ALTER TABLE platform.reference_file DROP COLUMN IF EXISTS scan_for, DROP COLUMN IF EXISTS scan_page_at, DROP COLUMN IF EXISTS scan_ms,
--   DROP COLUMN IF EXISTS scan_hard, DROP COLUMN IF EXISTS scan_done, DROP COLUMN IF EXISTS scan_total, DROP COLUMN IF EXISTS scan_state;
-- DROP INDEX IF EXISTS platform.reference_page_picture_idx;
-- ALTER TABLE platform.reference_page DROP COLUMN IF EXISTS unsure, DROP COLUMN IF EXISTS places, DROP COLUMN IF EXISTS origin;
