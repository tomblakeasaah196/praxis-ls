-- ============================================================================
-- TENANT: 15795 an alert is kept in French beside its English (WSP-03).
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 0410  notification (13793 link_url)
-- 15270 party_change_request.summary
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- The bell, the Notifications list, Today and the pop-up read a title and a line
-- stored in English, so a colleague who works in French read English there while
-- the email about the same alert came in French. The words exist in both
-- languages already (src/shared/notifications/mail/words.js): the French is now
-- written with the row, and each reader sees the language of their screen.
--
-- ── WHY TWO COLUMNS, NOT A LANGUAGE ──────────────────────────────────────────
-- `title` and `body` stay the English they always were: grouping, search and
-- "already told" read them. A person who presses EN/FR sees the whole list
-- change, so the row holds both rather than the language it was written in.
--
-- ── AN APPROVAL'S OWN LINE ───────────────────────────────────────────────────
-- A master-data change names itself on the Approvals list, on Today and in the
-- alert ("Client · Probe SARL · Credit limit: 50,000,000 to 75,000,000"). The
-- sentence is made when the change is asked for, so its French is too.
--
-- ── THE 13791 RULE ─────────────────────────────────────────────────────────
-- Existing tables gain PLAIN columns only.
--
-- ── DATA ───────────────────────────────────────────────────────────────────
-- None is rewritten. A row from before this, and an alert nobody wrote French
-- words for, keeps both NULL, and every reader falls back to the English.
--
-- DOWN
-- ALTER TABLE party_change_request DROP COLUMN IF EXISTS summary_fr;
-- ALTER TABLE notification DROP COLUMN IF EXISTS body_fr;
-- ALTER TABLE notification DROP COLUMN IF EXISTS title_fr;
--
-- ── VERIFY ─────────────────────────────────────────────────────────────────
-- 2 rows: SELECT column_name FROM information_schema.columns
--          WHERE table_schema = current_schema() AND table_name = 'notification'
--            AND column_name IN ('title_fr', 'body_fr');
-- ============================================================================

ALTER TABLE notification ADD COLUMN IF NOT EXISTS title_fr text;
ALTER TABLE notification ADD COLUMN IF NOT EXISTS body_fr text;

ALTER TABLE party_change_request ADD COLUMN IF NOT EXISTS summary_fr text;

COMMENT ON COLUMN notification.title_fr IS
  'The title in French (15795), written with the row. NULL on a row from before 15795 and on an alert with no French words: read title.';
COMMENT ON COLUMN notification.body_fr IS
  'The line under the title in French (15795). Read it only when title_fr is set; NULL then means there is no line.';
COMMENT ON COLUMN party_change_request.summary_fr IS
  'summary in French (15795). NULL on a change asked for before 15795: read summary.';
