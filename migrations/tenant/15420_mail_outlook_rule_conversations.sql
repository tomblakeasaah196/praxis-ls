-- ============================================================================
-- TENANT: 15420 Mail conversations follow the Outlook rule (MBX-01, MBX-03).
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 10731  email_thread, email_message
-- 14430  email_connection.conversation_pass (the pattern copied here)
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- Owner decision, 16 Dec 2026: a reply whose subject was changed starts a new
-- conversation, as in Outlook and Gmail, and a conversation is found by looking
-- up the message a reply answers rather than by the root of its References
-- (which Outlook trims). See src/modules/mail/mail/threading.js.
--
-- email_message.thread_index / thread_index_guid
--   Outlook's Thread-Index header as it arrived or as Praxis wrote it, and the
--   GUID inside it that Outlook groups on. The value is kept whole because a
--   reply's Thread-Index is its parent's plus a child block.
--
-- The three indexes are what a newly arrived message is looked up by: the
-- message it answers (message_id_header has an index since 10731), a stored
-- reply to it (in_reply_to, references_header) and its Thread-Index GUID.
--
-- email_connection.rethread_pass
--   The one-time re-sort of the mail stored before the rule (MBX-03), for one
--   mailbox: NULL not run, then {"done": true, "at": ..., counts}. The counts
--   are the record of what it changed. The sync runs it by itself on TEST
--   only; on LIVE a person runs scripts/ops/mail-resort-plan.js --apply after
--   a preview and the owner's yes at that time.
--
-- email_rethread_move
--   One row per message the re-sort moved: from which conversation to which.
--   What it takes to answer "where did this email go?" or to put it back.
--   No foreign keys on the thread ids: the conversation a message left may be
--   gone, and that is exactly the row worth having.
--
-- Additive only: nothing is dropped or rewritten here; the re-sort is done by
-- mail.service.js `resortConversations` (by the sync on TEST, by the script on LIVE).
-- ============================================================================

ALTER TABLE email_message ADD COLUMN IF NOT EXISTS thread_index text;
ALTER TABLE email_message ADD COLUMN IF NOT EXISTS thread_index_guid text;

CREATE INDEX IF NOT EXISTS ix_email_message_thread_index_guid
  ON email_message (email_connection_id, thread_index_guid) WHERE thread_index_guid IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_email_message_in_reply_to
  ON email_message (email_connection_id, in_reply_to) WHERE in_reply_to IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_email_message_references
  ON email_message USING gin (references_header) WHERE references_header IS NOT NULL;

ALTER TABLE email_connection ADD COLUMN IF NOT EXISTS rethread_pass jsonb;

CREATE TABLE IF NOT EXISTS email_rethread_move (
  email_rethread_move_id bigserial PRIMARY KEY,
  email_connection_id    uuid NOT NULL REFERENCES email_connection(email_connection_id) ON DELETE CASCADE,
  email_message_id       uuid NOT NULL REFERENCES email_message(email_message_id) ON DELETE CASCADE,
  from_thread_id         uuid NOT NULL,
  to_thread_id           uuid NOT NULL,
  moved_at               timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_email_rethread_move_message ON email_rethread_move (email_message_id);

-- DOWN
-- DROP TABLE IF EXISTS email_rethread_move;
-- ALTER TABLE email_connection DROP COLUMN IF EXISTS rethread_pass;
-- DROP INDEX IF EXISTS ix_email_message_references;
-- DROP INDEX IF EXISTS ix_email_message_in_reply_to;
-- DROP INDEX IF EXISTS ix_email_message_thread_index_guid;
-- ALTER TABLE email_message DROP COLUMN IF EXISTS thread_index_guid;
-- ALTER TABLE email_message DROP COLUMN IF EXISTS thread_index;
