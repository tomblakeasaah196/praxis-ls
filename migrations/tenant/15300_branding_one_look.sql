-- Appearance and Login Screen are one look for TEST and LIVE: drop the TEST copies.
--
-- Owner decision D2, 15/12/2026 (Settings & Admin audit X-02, X-03, X-09).
-- Appearance and the Login Screen now read and write the LIVE schema from
-- either environment, as App & PWA already did: branding.repo.js qualifies the
-- table as `live.setting`. The sandbox rows of these two sections are no longer
-- read by anything, and while they existed they were the reason a name, colour
-- or logo changed in LIVE never showed in TEST.
--
-- Only the SANDBOX schema is touched. Tenant migrations run once per schema
-- (live, then sandbox, with search_path set to it), so the statements sit
-- behind `current_schema() = 'sandbox'`, and on the live pass this file does
-- nothing at all. The `pwa` section has always been live only and is left as is
-- (a sandbox row there was never read either, but it is not this decision).
--
-- Safe to run twice: a second run finds nothing to delete.

DO $$
BEGIN
  IF current_schema() IS DISTINCT FROM 'sandbox' THEN
    RETURN;
  END IF;

  -- DESTRUCTIVE: TEST-only copies of the company look, unread by the API since D2 (15/12/2026).
  DELETE FROM setting WHERE section IN ('appearance', 'login');
END
$$;

-- IRREVERSIBLE: the rows deleted above were TEST overrides of the company look, which the owner
-- chose to drop (D2). There is no down: the answer is the pre-deploy dump (scripts/deploy.sh takes
-- one before every migrate), restored into the sandbox schema only. Nothing in the live schema is
-- changed by this file.
