-- ============================================================================
-- TENANT DB: 15490 the Company Profile's stored data is deleted (ENG-02,
-- Empower and Engage review; owner decision 17/12/2026: "Yes, delete it").
--
-- #922 retired the module and kept its tables so the retirement could be
-- undone. The owner has now asked for the data to go. Nothing reads these
-- tables since #922: no route, job, document or screen. The only foreign keys
-- into them come from each other, so Success Stories (MOD-26, its own
-- `success_story` table) and quotations are untouched.
--
--   company_profile             the singleton of derived figures (0691, 14594)
--   company_profile_version     the versions (14560)
--   company_profile_section     each version's nine sections (14560)
--   company_profile_logo        the client logo library (14560)
--   company_profile_share       the per-recipient links (14560)
--   company_profile_share_open  every open of a link (14560)
--   quotation.profile_version_id
--                               the version a sent quotation pinned for its
--                               About Us section (14540). No foreign key, and
--                               nothing has read it since #922.
--
-- STORED FILES. A cover image (`cover` section, structure.image_key, under
-- `site/`) and logos (company_profile_logo.storage_key, under `branding/`)
-- live in media storage, not here. This migration does not delete files: the
-- NOTICE below names every key it finds, so the migrate log says which files
-- nothing points at any more.
--
-- Runs in both schemas (live and sandbox), as every tenant migration does.
-- Rerunnable: every statement is IF EXISTS, and the NOTICE block does nothing
-- once the tables are gone.
-- ============================================================================

DO $$
DECLARE
  k text;
BEGIN
  IF to_regclass('company_profile_section') IS NOT NULL THEN
    FOR k IN
      SELECT structure->>'image_key' FROM company_profile_section
       WHERE section_key = 'cover' AND COALESCE(structure->>'image_key', '') <> ''
    LOOP
      RAISE NOTICE '15490: company profile cover file no longer referenced: %', k;
    END LOOP;
  END IF;
  IF to_regclass('company_profile_logo') IS NOT NULL THEN
    FOR k IN SELECT storage_key FROM company_profile_logo WHERE COALESCE(storage_key, '') <> '' LOOP
      RAISE NOTICE '15490: company profile logo file no longer referenced: %', k;
    END LOOP;
  END IF;
END $$;

-- DESTRUCTIVE: link opens of retired profile shares (owner said delete, 17/12/2026)
DROP TABLE IF EXISTS company_profile_share_open;
-- DESTRUCTIVE: retired profile share links (owner said delete, 17/12/2026)
DROP TABLE IF EXISTS company_profile_share;
-- DESTRUCTIVE: retired profile sections; the version they belong to goes below
DROP TABLE IF EXISTS company_profile_section;
-- DESTRUCTIVE: retired profile versions (owner said delete, 17/12/2026)
DROP TABLE IF EXISTS company_profile_version;
-- DESTRUCTIVE: retired client logo library (owner said delete, 17/12/2026)
DROP TABLE IF EXISTS company_profile_logo;
-- DESTRUCTIVE: retired profile singleton of derived figures (owner said delete, 17/12/2026)
DROP TABLE IF EXISTS company_profile;
-- DESTRUCTIVE: a pin to a profile version that no longer exists; unread since #922
ALTER TABLE IF EXISTS quotation DROP COLUMN IF EXISTS profile_version_id;

-- The two trigger functions of 14560; their triggers went with the tables.
DROP FUNCTION IF EXISTS company_profile_section_frozen();
DROP FUNCTION IF EXISTS company_profile_version_forward();

-- DOWN
-- IRREVERSIBLE: the rows cannot come back from this file. They are in the
-- pre-deploy backup (doc/OPS_BACKUPS.md) for as long as backups are kept; restoring
-- them means restoring those six tables from that dump. To bring back only the
-- EMPTY shapes, re-run the CREATE statements of 0691 (company_profile, without
-- the columns 14594 dropped), 14560 (the five version tables, their indexes and
-- triggers, and its two functions) and 14540's `ALTER TABLE quotation ADD COLUMN IF NOT EXISTS
-- profile_version_id uuid`. No code reads any of them.
