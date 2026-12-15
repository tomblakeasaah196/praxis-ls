-- ============================================================================
-- TENANT DB: 15295 one website: drop the TEST copies of the website's rows.
-- Owner decision D9, Settings & Admin audit 15/12/2026, finding WP-01.
--
-- The public site reads only LIVE, but every website editor saved to the
-- environment the person was in, so an edit made in TEST went into a copy no
-- visitor ever sees. The API now reads and writes the website in the live
-- schema from TEST and LIVE alike (src/modules/site/one-website.js), so the
-- sandbox copies of these tables are no longer read by any editor. The owner
-- chose to remove them ("The TEST copies are removed"), not to carry them over.
--
-- Only the SANDBOX schema is touched. Tenant migrations run once per schema
-- (live, then sandbox, with search_path set to it), so every statement sits
-- behind `current_schema() = 'sandbox'`, and on the live pass this file does
-- nothing at all. The tables stay (the same migration files build both
-- schemas, and a later migration may alter them); only their rows go.
--
-- Not touched, because they are business records with a TEST copy of their
-- own: an entity's Public Story (corporate_entity), a role's careers
-- photograph (vacancy) and the service types' web profiles. The preview
-- routes (site_public /preview/*) read those from TEST on purpose.
--
-- Safe to run twice: a second run finds empty tables.
-- ============================================================================

DO $$
BEGIN
  IF current_schema() IS DISTINCT FROM 'sandbox' THEN
    RETURN;
  END IF;

  -- Blocks go with their page (site_block.page_id ON DELETE CASCADE).
  -- DESTRUCTIVE: TEST-only website copy, unread since D9 (owner decision 15/12/2026).
  DELETE FROM site_page;
  -- DESTRUCTIVE: TEST-only website copy, unread since D9 (owner decision 15/12/2026).
  DELETE FROM site_block;
  -- DESTRUCTIVE: TEST-only website copy, unread since D9 (owner decision 15/12/2026).
  DELETE FROM site_about;
  -- DESTRUCTIVE: TEST-only website copy, unread since D9 (owner decision 15/12/2026).
  DELETE FROM site_ai_profile;
  -- DESTRUCTIVE: TEST-only website copy, unread since D9 (owner decision 15/12/2026).
  DELETE FROM site_careers;
  -- DESTRUCTIVE: TEST-only website copy, unread since D9 (owner decision 15/12/2026).
  DELETE FROM site_credential;
  -- DESTRUCTIVE: TEST-only website copy, unread since D9 (owner decision 15/12/2026).
  DELETE FROM site_document;
  -- DESTRUCTIVE: TEST-only website copy, unread since D9 (owner decision 15/12/2026).
  DELETE FROM site_image;
  -- DESTRUCTIVE: TEST-only website copy, unread since D9 (owner decision 15/12/2026).
  DELETE FROM site_leader;
  -- DESTRUCTIVE: TEST-only website copy, unread since D9 (owner decision 15/12/2026).
  DELETE FROM site_partner;
  -- DESTRUCTIVE: TEST-only website copy, unread since D9 (owner decision 15/12/2026).
  DELETE FROM site_social_link;
  -- DESTRUCTIVE: TEST-only website copy, unread since D9 (owner decision 15/12/2026).
  DELETE FROM site_switches;
  -- DESTRUCTIVE: TEST-only website copy, unread since D9 (owner decision 15/12/2026).
  DELETE FROM site_theme;
  -- DESTRUCTIVE: TEST-only website articles, unread since D9 (owner decision 15/12/2026).
  DELETE FROM insight_article;

  -- The five one-row tables get their empty row back, as their own migrations
  -- create it (13780, 13785, 13792, 14600, 14700), so nothing that still opens
  -- the sandbox meets a missing singleton.
  INSERT INTO site_theme (singleton) VALUES (true) ON CONFLICT (singleton) DO NOTHING;
  INSERT INTO site_about (singleton) VALUES (true) ON CONFLICT (singleton) DO NOTHING;
  INSERT INTO site_careers (singleton) VALUES (true) ON CONFLICT (singleton) DO NOTHING;
  INSERT INTO site_switches (singleton) VALUES (true) ON CONFLICT (singleton) DO NOTHING;
  INSERT INTO site_ai_profile (singleton) VALUES (true) ON CONFLICT (singleton) DO NOTHING;
END
$$;

-- IRREVERSIBLE: the rows deleted above are the TEST copy of the website, which
-- the owner chose to drop. There is no down: the answer is the pre-deploy dump
-- (scripts/deploy.sh takes one before every migrate), restored into the
-- sandbox schema only. Nothing in the live schema is changed by this file.
