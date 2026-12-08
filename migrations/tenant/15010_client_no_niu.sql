-- ============================================================================
-- TENANT — 15010 A client can be entered with "No NIU".
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 0300  client_master
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- Live QA of 08/12/2026: a client with no taxpayer number (NIU) could not be
-- entered. The NIU box takes 8 to 20 letters and digits, so "NIL" was refused,
-- and a tenant that makes NIU required refused a blank. The owner's decision:
-- a "No NIU" tick. Ticking it records this flag, which answers the tenant's
-- NIU requirement at creation and at activation, and the client's page reads
-- "No NIU" so it is a choice on the record, not a forgotten field.
--
-- Existing clients keep false: nobody declared anything for them.

ALTER TABLE client_master ADD COLUMN IF NOT EXISTS no_niu boolean NOT NULL DEFAULT false;

-- DOWN
-- ALTER TABLE client_master DROP COLUMN IF EXISTS no_niu;
