-- ============================================================================
-- TENANT DB: 15830 My Notes: links, a reminder, and Tidy Up with a way back.
--
-- Depends on: 15820 (user_note).
--
-- WHAT IT IS FOR. The second half of the notebook (owner decisions,
-- 25/12/2026): a note can say which meeting or which record it is about, ring
-- its writer at a time, and be corrected and put in order by Praxis AI.
--
-- ── links ───────────────────────────────────────────────────────────────────
-- [{ "ref": "dossier:<uuid>", "label": "SLAS-2026-0142" }], at most ten. `ref`
-- is the app's own "type:id" (packages/shared rules/entity-route.js) and is
-- not a foreign key: a note outlives the file it was about. `label` is what
-- the writer saw when they linked it, so a chip never has to look anything up.
--
-- ── remind_at / reminded_at ─────────────────────────────────────────────────
-- One reminder a note. The table is the queue, as workspace_reminder is: the
-- minute sweep takes the rows whose time has come and stamps them first.
--
-- ── tidy_* ──────────────────────────────────────────────────────────────────
-- Tidy Up replaces the words at once, and tidy_original holds the title and
-- the page as the person typed them, for 30 days, so "Put Mine Back" is always
-- there. tidy_rev is the version Tidy Up wrote: when the note has moved on
-- since, putting the original back keeps what was written after as a second
-- note. tidy_kept is the answer to "Keep", which only takes the question away.
--
-- Additive: every column is nullable or has a default, so the release before
-- this one reads and writes the table as it did.
-- ============================================================================

ALTER TABLE user_note ADD COLUMN IF NOT EXISTS links         jsonb       NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE user_note ADD COLUMN IF NOT EXISTS remind_at     timestamptz;
ALTER TABLE user_note ADD COLUMN IF NOT EXISTS reminded_at   timestamptz;
ALTER TABLE user_note ADD COLUMN IF NOT EXISTS tidy_original jsonb;
ALTER TABLE user_note ADD COLUMN IF NOT EXISTS tidied_at     timestamptz;
ALTER TABLE user_note ADD COLUMN IF NOT EXISTS tidy_rev      integer;
ALTER TABLE user_note ADD COLUMN IF NOT EXISTS tidy_kept     boolean     NOT NULL DEFAULT false;

COMMENT ON COLUMN user_note.links IS
  'What the note is about (15830): [{ref, label}], ref as "type:id". Not foreign keys: a note outlives the record.';
COMMENT ON COLUMN user_note.tidy_original IS
  'The title and the page as typed, before Tidy Up (15830). Emptied by the nightly job 30 days after tidied_at.';

-- The minute sweep reads only the reminders still waiting.
CREATE INDEX IF NOT EXISTS ix_user_note_reminder ON user_note (remind_at)
  WHERE remind_at IS NOT NULL AND reminded_at IS NULL AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_user_note_tidied ON user_note (tidied_at) WHERE tidy_original IS NOT NULL;

-- DOWN
-- DROP INDEX IF EXISTS ix_user_note_tidied;
-- DROP INDEX IF EXISTS ix_user_note_reminder;
-- ALTER TABLE user_note DROP COLUMN IF EXISTS tidy_kept;
-- ALTER TABLE user_note DROP COLUMN IF EXISTS tidy_rev;
-- ALTER TABLE user_note DROP COLUMN IF EXISTS tidied_at;
-- ALTER TABLE user_note DROP COLUMN IF EXISTS tidy_original;
-- ALTER TABLE user_note DROP COLUMN IF EXISTS reminded_at;
-- ALTER TABLE user_note DROP COLUMN IF EXISTS remind_at;
-- ALTER TABLE user_note DROP COLUMN IF EXISTS links;
