-- ============================================================================
-- TENANT DB: 15961 The languages a company's website and client portal may be
-- in (LAN-03; owner decision D7, doc/YEAR_END_REVIEW_ENGINEERING_GUIDE.md
-- section 9).
--
-- WHAT WAS MISSING. `site_switches.languages` (14600) is the company's own
-- choice, English always and French if it wants. Nothing let us say "this
-- company's website is in French only", or keep a company to English.
--
-- ── A LIMIT, NOT A SECOND SETTING ───────────────────────────────────────────
-- `allowed_languages` is set by us in the admin console, and no route of the
-- company's own app writes it. With one language here, the website and the
-- portal are in it. With both, `languages` decides, exactly as before.
--
-- `languages` is never rewritten: allow both again, and the company finds its
-- own choice as it left it.
--
-- BOTH IS THE DEFAULT, so no website changes until somebody chooses for it.
--
-- ── NO CHECK, ON PURPOSE ────────────────────────────────────────────────────
-- A constraint added to a table that already exists stops a new company from
-- being created (13794 says why). The rule is kept by the console's validator
-- and by `allowedLanguages` (packages/shared/rules/site-languages.js), which
-- also reads anything else here as both.
-- ============================================================================

ALTER TABLE site_switches
  ADD COLUMN IF NOT EXISTS allowed_languages text[] NOT NULL DEFAULT ARRAY['en', 'fr']::text[];

COMMENT ON COLUMN site_switches.allowed_languages IS
  'Languages the website and the client portal may be in, set in the admin console only. One: they are in it. Both: site_switches.languages decides.';

-- DOWN
-- ALTER TABLE site_switches DROP COLUMN IF EXISTS allowed_languages;
