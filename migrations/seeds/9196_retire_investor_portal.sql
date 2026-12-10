-- ============================================================================
-- SEED (PLATFORM DB) — 9196 The Investor portal leaves the platform.
--
-- Configure review, tracker SET-19 (10/12/2026): portal access is limited to
-- client and auditor, so the `portal.investor` switch (9100, 9110) goes. Left
-- in the catalogue it would still be offered in plans and in the company
-- dashboard's switches, granting access to nothing. The tenant half (any
-- investor grant and its feature_state row) is tenant migration 15230.
--
-- WHY A SEED AND NOT A PLATFORM MIGRATION. 9100 and 9110 insert the switch,
-- and on a fresh database every seed runs after every migration, so a
-- migration would delete a row that did not exist yet. A seed that sorts after
-- them runs last on a fresh database and once on an existing one. 9180 and
-- 9190 are the precedent. plan_feature first: it references the catalogue row.
-- ============================================================================

-- DESTRUCTIVE: the portal.investor switch is gone with the Investor portal (SET-19)
DELETE FROM platform.plan_feature WHERE feature_key = 'portal.investor';

-- DESTRUCTIVE: the portal.investor switch is gone with the Investor portal (SET-19)
DELETE FROM platform.feature_catalogue WHERE feature_key = 'portal.investor';

-- DOWN
-- IRREVERSIBLE: the Investor portal was removed by owner decision (SET-19). To
-- restore the switch, re-run 9110's portal.investor row.
