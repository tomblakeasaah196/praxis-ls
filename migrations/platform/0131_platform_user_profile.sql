-- ============================================================================
-- PLATFORM DB — 0131 Staff profiles: photo, job title and contact details
-- ============================================================================
--
-- A platform user was an email, a name and a role code. The console's bottom
-- card read "Owner · Root Admin": the role standing in for what the person
-- does, and no way to reach them. The owner asked (3 Dec 2026) for a photo, a
-- job title shown under the name instead of the role, and contact details:
-- phone, WhatsApp, address and time zone.
--
-- job_title         what the person does, shown under their name. The role
--                   still decides access and stays on Users and Roles.
-- phone, whatsapp   a phone number's alphabet; checked by platform.validator.
-- address           where they work from.
-- time_zone         an IANA name ("Africa/Douala"), so colleagues can see
--                   their local time.
-- avatar_key        the storage key of the photo's master, written by the image
--                   pipeline (profile "avatar": square crop, enhanced).
-- avatar_mime       what the master was stored as, served back as-is.
-- avatar_updated_at changes with every new photo, so a cached copy is replaced.
--
-- Every column is nullable: a person with none of them is still a whole user.

ALTER TABLE platform.platform_user ADD COLUMN IF NOT EXISTS job_title text;
ALTER TABLE platform.platform_user ADD COLUMN IF NOT EXISTS phone text;
ALTER TABLE platform.platform_user ADD COLUMN IF NOT EXISTS whatsapp text;
ALTER TABLE platform.platform_user ADD COLUMN IF NOT EXISTS address text;
ALTER TABLE platform.platform_user ADD COLUMN IF NOT EXISTS time_zone text;
ALTER TABLE platform.platform_user ADD COLUMN IF NOT EXISTS avatar_key text;
ALTER TABLE platform.platform_user ADD COLUMN IF NOT EXISTS avatar_mime text;
ALTER TABLE platform.platform_user ADD COLUMN IF NOT EXISTS avatar_updated_at timestamptz;

-- The validator's bounds, so a write that skips the API cannot store what the
-- API would refuse. Dropped first so a replay of this file REPLACES the
-- definition; the guard keeps the add itself safe to run twice.
ALTER TABLE platform.platform_user DROP CONSTRAINT IF EXISTS platform_user_profile_lengths;
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint c
      JOIN pg_class t     ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE c.conname = 'platform_user_profile_lengths'
       AND t.relname = 'platform_user'
       -- The table lives in the platform schema whatever search_path says.
       AND n.nspname = 'platform'
  ) THEN
    ALTER TABLE platform.platform_user ADD CONSTRAINT platform_user_profile_lengths CHECK (
      (job_title IS NULL OR char_length(job_title) <= 80)
      AND (phone IS NULL OR char_length(phone) <= 32)
      AND (whatsapp IS NULL OR char_length(whatsapp) <= 32)
      AND (address IS NULL OR char_length(address) <= 300)
      AND (time_zone IS NULL OR char_length(time_zone) <= 64)
    );
  END IF;
END $$;

-- DOWN
-- Fully additive: eight nullable columns and one CHECK.
-- ALTER TABLE platform.platform_user DROP CONSTRAINT IF EXISTS platform_user_profile_lengths;
-- ALTER TABLE platform.platform_user DROP COLUMN IF EXISTS avatar_updated_at;
-- ALTER TABLE platform.platform_user DROP COLUMN IF EXISTS avatar_mime;
-- ALTER TABLE platform.platform_user DROP COLUMN IF EXISTS avatar_key;
-- ALTER TABLE platform.platform_user DROP COLUMN IF EXISTS time_zone;
-- ALTER TABLE platform.platform_user DROP COLUMN IF EXISTS address;
-- ALTER TABLE platform.platform_user DROP COLUMN IF EXISTS whatsapp;
-- ALTER TABLE platform.platform_user DROP COLUMN IF EXISTS phone;
-- ALTER TABLE platform.platform_user DROP COLUMN IF EXISTS job_title;
