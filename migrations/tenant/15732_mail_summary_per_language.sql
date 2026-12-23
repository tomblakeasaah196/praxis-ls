-- ============================================================================
-- TENANT DB: 15732 a conversation keeps its summary in each language it was
-- read in.
--
-- ── DEPENDENCIES ───────────────────────────────────────────────────────────
-- 10750  email_thread_summary
--
-- ── WHY ────────────────────────────────────────────────────────────────────
-- A long conversation now opens with its summary, in the reader's language
-- (MAI-11, 22/12/2026). The table keeps one per conversation, so a French and
-- an English reader of the same mailbox would each have replaced the other's,
-- and paid for a new one, every time they opened it.
--
--   by_language   { "fr": { "summary", "messages", "model", "at" }, "en": … }
--                 `messages` is how many the conversation held when it was
--                 written: one more, and it is written again.
--
-- `language`, `summary` and `message_count_at_generation` (10750) go on holding
-- the newest one, so a row written before this is still read.
--
-- ── THE 13791 RULE ─────────────────────────────────────────────────────────
-- An existing table gains a PLAIN column only. Its one writer is
-- assist.service `summary`.
--
-- ── DATA ───────────────────────────────────────────────────────────────────
-- None: a summary is written again when it is next needed.
--
-- DOWN
-- ALTER TABLE email_thread_summary DROP COLUMN IF EXISTS by_language;
--
-- ── VERIFY ─────────────────────────────────────────────────────────────────
-- 1 row:
-- SELECT column_name FROM information_schema.columns
--  WHERE table_schema = current_schema() AND table_name = 'email_thread_summary'
--    AND column_name = 'by_language';
-- ============================================================================

ALTER TABLE email_thread_summary ADD COLUMN IF NOT EXISTS by_language jsonb NOT NULL DEFAULT '{}'::jsonb;

COMMENT ON COLUMN email_thread_summary.by_language IS
  'The summary in each language it was read in (15732): {"fr": {summary, messages, model, at}}. Written by assist.service summary.';
