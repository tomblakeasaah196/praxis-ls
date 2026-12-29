-- ============================================================================
-- TENANT DB: 16340 The pages of a company's own scans are read
-- ============================================================================
--
-- The same columns as the platform database's 0155, which explains them, on
-- this company's own Learning documents.

ALTER TABLE reference_page ADD COLUMN IF NOT EXISTS origin text NOT NULL DEFAULT 'file';
ALTER TABLE reference_page ADD COLUMN IF NOT EXISTS places bytea;
ALTER TABLE reference_page ADD COLUMN IF NOT EXISTS unsure text;
ALTER TABLE reference_page DROP CONSTRAINT IF EXISTS reference_page_origin_known;
ALTER TABLE reference_page ADD CONSTRAINT reference_page_origin_known CHECK (origin IN ('file', 'picture', 'scan', 'ai'));
ALTER TABLE reference_page DROP CONSTRAINT IF EXISTS reference_page_unsure_known;
ALTER TABLE reference_page ADD CONSTRAINT reference_page_unsure_known CHECK (unsure IN ('words', 'figures'));
CREATE INDEX IF NOT EXISTS reference_page_picture_idx ON reference_page (file_id, page) WHERE origin = 'picture';

ALTER TABLE reference_file ADD COLUMN IF NOT EXISTS scan_state text;
ALTER TABLE reference_file ADD COLUMN IF NOT EXISTS scan_total integer NOT NULL DEFAULT 0;
ALTER TABLE reference_file ADD COLUMN IF NOT EXISTS scan_done integer NOT NULL DEFAULT 0;
ALTER TABLE reference_file ADD COLUMN IF NOT EXISTS scan_hard integer NOT NULL DEFAULT 0;
ALTER TABLE reference_file ADD COLUMN IF NOT EXISTS scan_ms integer;
ALTER TABLE reference_file ADD COLUMN IF NOT EXISTS scan_page_at timestamptz;
-- Who is told when it is done: whoever added the file, or asked for it again.
ALTER TABLE reference_file ADD COLUMN IF NOT EXISTS scan_for uuid;
ALTER TABLE reference_file DROP CONSTRAINT IF EXISTS reference_file_scan_state_known;
ALTER TABLE reference_file ADD CONSTRAINT reference_file_scan_state_known CHECK (scan_state IN ('none', 'reading', 'ready', 'skipped', 'failed'));

-- DOWN
-- ALTER TABLE reference_file DROP CONSTRAINT IF EXISTS reference_file_scan_state_known;
-- ALTER TABLE reference_file DROP COLUMN IF EXISTS scan_for, DROP COLUMN IF EXISTS scan_page_at, DROP COLUMN IF EXISTS scan_ms,
--   DROP COLUMN IF EXISTS scan_hard, DROP COLUMN IF EXISTS scan_done, DROP COLUMN IF EXISTS scan_total, DROP COLUMN IF EXISTS scan_state;
-- DROP INDEX IF EXISTS reference_page_picture_idx;
-- ALTER TABLE reference_page DROP COLUMN IF EXISTS unsure, DROP COLUMN IF EXISTS places, DROP COLUMN IF EXISTS origin;
