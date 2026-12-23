-- ============================================================================
-- TENANT DB: 15731 an email draft remembers the record it was started from.
--
-- ── DEPENDENCIES ───────────────────────────────────────────────────────────
-- 10738  email_draft
--
-- ── WHY ────────────────────────────────────────────────────────────────────
-- An email written from a lead is linked to that lead when it is sent (LED-01).
-- Saved as a draft and sent later from the Drafts folder, it has lost the
-- screen it was started on, so the draft carries the record itself:
--
--   entity_ref   'lead:<uuid>', the convention email_thread.entity_ref uses.
--                NULL for a message started from the mailbox.
--
-- ── THE 13791 RULE ─────────────────────────────────────────────────────────
-- An existing table gains a PLAIN column only. Its one writer is
-- outbox.repo `upsertDraft`.
--
-- ── DATA ───────────────────────────────────────────────────────────────────
-- None. A draft written before this names no record, which is what it knows.
--
-- DOWN
-- ALTER TABLE email_draft DROP COLUMN IF EXISTS entity_ref;
--
-- ── VERIFY ─────────────────────────────────────────────────────────────────
-- 1 row:
-- SELECT column_name FROM information_schema.columns
--  WHERE table_schema = current_schema() AND table_name = 'email_draft'
--    AND column_name = 'entity_ref';
-- ============================================================================

ALTER TABLE email_draft ADD COLUMN IF NOT EXISTS entity_ref text;

COMMENT ON COLUMN email_draft.entity_ref IS
  'The record the message was started from, such as lead:<uuid> (15731). Linked to the conversation when it is sent.';
