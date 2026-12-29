-- ============================================================================
-- TENANT: 16420 A draft written outside Praxis is a draft, and an email that
-- left once is stored once (MAI-33, MAI-34, MAI-35).
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 10731  email_thread, email_message
-- 10738  email_draft, email_send_queue
-- 15420  email_rethread_move (a joined conversation's moves are written there)
-- 15630  email_connection.sender_pass (the pattern the pass below copies)
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- Owner decisions, 29 Dec 2026.
--
-- Outlook saves an unfinished email to the server's Drafts folder every few
-- minutes, each time as a new message under a new Message-ID. The sync stored
-- every version as an email of its own, so a conversation showed emails that
-- were never sent ("Sent from another device"), and the answer clock counted
-- them as the answer.
--
-- email_server_draft
--   One row per draft written outside Praxis, updated in place while it is
--   saved over and over. Never an email_message, so no conversation, count,
--   clock, summary or timeline can meet it. LIVE is in the mailbox's Drafts
--   folder now; TRASHED is an old one (discarded, or a version Praxis stored
--   before this change); GONE is no longer on the server, or cleared from the
--   Trash screen. `version` is what the server calls this very save (IMAP: the
--   folder's UIDVALIDITY and the UID): it says whether the draft changed after
--   somebody opened it in Praxis. `draft_ref` is the provider's own lasting
--   name for the draft, where it has one (Microsoft, Google).
--
-- email_draft.email_server_draft_id / server_draft_version / has_own_signature
--   The draft in the mailbox this Praxis draft continues, the save of it that
--   was opened, and whether its text already ends with the signature the other
--   program put there, so that sending does not add a second one.
-- email_send_queue.email_server_draft_id / server_draft_outcome
--   The same on the send, and what became of the mailbox's draft once the
--   email had left: PENDING (to move to Trash at the next sync), TRASHED,
--   CHANGED (saved again in the meantime, so left alone) or GONE.
--
-- email_message.email_thread_id may be NULL, with set_aside_*
--   A stored row that is not an email anybody sent or received on its own: an
--   old draft version (DRAFT), or the second copy of an email that left once
--   (DUPLICATE, with `duplicate_of` naming the copy that was delivered). It is
--   taken out of its conversation and kept: nothing is deleted, and
--   `set_aside_thread_id` says where it was. No foreign key on that column: the
--   conversation it left may have held nothing else and be gone.
--
-- email_message.alt_message_ids
--   Every other Message-ID this email exists under. The mail host files a copy
--   when it sends and Outlook uploads a second one under its own id, so a reply
--   may name either.
--
-- email_connection.tidy_pass
--   The one-time correction of the mail stored before this, for one mailbox:
--   NULL not run, counts and a cursor part way, then {"done": true, ...}. The
--   counts are the record of what it changed. It reads the mailbox and never
--   changes anything in it.
--
-- PLAIN COLUMNS ON THE TABLES THAT EXISTED: no CHECK and no foreign key on
--   email_draft, email_send_queue or email_message. 13791 copies the constraints
--   of live into sandbox before this file has run there, and stops a new
--   organisation from being created (the header of 13794). What they would have
--   said is kept by the code, and noted where each column is added below. The
--   new table may carry any constraint it likes, and does.
--
-- Additive only: nothing is dropped or rewritten here.
-- ============================================================================

CREATE TABLE IF NOT EXISTS email_server_draft (
  email_server_draft_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email_connection_id   uuid NOT NULL REFERENCES email_connection(email_connection_id) ON DELETE CASCADE,
  external_message_id   text NOT NULL,
  draft_ref             text,
  version               text,
  provider_folder       text,
  message_id_header     text,
  in_reply_to           text,
  references_header     text[],
  thread_index          text,
  -- The conversation it answers, where that is known. It decides who may see
  -- the draft beside the mailbox itself; the draft is never shown inside it.
  email_thread_id       uuid REFERENCES email_thread(email_thread_id) ON DELETE SET NULL,
  -- The stored email it answers, so that continuing it in Praxis sends a reply.
  answers_message_id    uuid REFERENCES email_message(email_message_id) ON DELETE SET NULL,
  subject               text,
  to_address            citext[] NOT NULL DEFAULT '{}',
  cc_address            citext[] NOT NULL DEFAULT '{}',
  bcc_address           citext[] NOT NULL DEFAULT '{}',
  body_preview          text,
  attachment_names      text[] NOT NULL DEFAULT '{}',
  written_in            text,
  saved_at              timestamptz NOT NULL DEFAULT now(),
  status                text NOT NULL DEFAULT 'LIVE' CHECK (status IN ('LIVE', 'TRASHED', 'GONE')),
  sent_at               timestamptz,
  sent_by               uuid REFERENCES app_user(user_id) ON DELETE SET NULL,
  -- The stored row this came from, for a version Praxis kept before this change.
  source_message_id     uuid REFERENCES email_message(email_message_id) ON DELETE SET NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (email_connection_id, external_message_id)
);

CREATE INDEX IF NOT EXISTS ix_email_server_draft_list
  ON email_server_draft (email_connection_id, status, saved_at DESC);
CREATE INDEX IF NOT EXISTS ix_email_server_draft_thread
  ON email_server_draft (email_thread_id) WHERE email_thread_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_email_server_draft_source
  ON email_server_draft (source_message_id) WHERE source_message_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_email_server_draft_answers
  ON email_server_draft (answers_message_id) WHERE answers_message_id IS NOT NULL;

-- An email_server_draft, with no key (see above). It is always looked up there, so
-- a draft that is gone reads as none, and a purge clears the link (links.js).
ALTER TABLE email_draft ADD COLUMN IF NOT EXISTS email_server_draft_id uuid;
ALTER TABLE email_draft ADD COLUMN IF NOT EXISTS server_draft_version text;
ALTER TABLE email_draft ADD COLUMN IF NOT EXISTS has_own_signature boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS ix_email_draft_server_draft
  ON email_draft (email_server_draft_id) WHERE email_server_draft_id IS NOT NULL;

-- The same link, looked up and cleared the same way.
ALTER TABLE email_send_queue ADD COLUMN IF NOT EXISTS email_server_draft_id uuid;
-- PENDING, TRASHED, CHANGED or GONE: checked by `outcome` in mail/set-aside.js.
ALTER TABLE email_send_queue ADD COLUMN IF NOT EXISTS server_draft_outcome text;
CREATE INDEX IF NOT EXISTS ix_email_send_queue_server_draft
  ON email_send_queue (email_server_draft_id) WHERE email_server_draft_id IS NOT NULL;

-- In no conversation if and only if it was set aside, for the reason DRAFT or
-- DUPLICATE: kept by `place` and `takeOut` in mail/set-aside.js, which every
-- statement that writes these columns uses.
ALTER TABLE email_message ALTER COLUMN email_thread_id DROP NOT NULL;
ALTER TABLE email_message ADD COLUMN IF NOT EXISTS set_aside_reason text;
ALTER TABLE email_message ADD COLUMN IF NOT EXISTS set_aside_at timestamptz;
ALTER TABLE email_message ADD COLUMN IF NOT EXISTS set_aside_thread_id uuid;
-- The email_message that stays, with no key (see above). When it is deleted its
-- second copies go with it, and a sealed one that stays stops naming it, in the
-- same transaction (thread.service `remove`); a purge does the same (mail-plan.js).
ALTER TABLE email_message ADD COLUMN IF NOT EXISTS duplicate_of uuid;
ALTER TABLE email_message ADD COLUMN IF NOT EXISTS alt_message_ids text[];

CREATE INDEX IF NOT EXISTS ix_email_message_set_aside_thread
  ON email_message (set_aside_thread_id) WHERE set_aside_thread_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_email_message_duplicate_of
  ON email_message (duplicate_of) WHERE duplicate_of IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_email_message_alt_ids
  ON email_message USING gin (alt_message_ids) WHERE alt_message_ids IS NOT NULL;
-- The other copy of an email is looked for by mailbox and the second it was sent.
CREATE INDEX IF NOT EXISTS ix_email_message_sent_moment
  ON email_message (email_connection_id, received_at) WHERE direction = 'OUT' AND folder = 'SENT';

ALTER TABLE email_connection ADD COLUMN IF NOT EXISTS tidy_pass jsonb;

-- VERIFY (read only)
--   SELECT tidy_pass FROM email_connection WHERE tidy_pass IS NOT NULL;
--   SELECT set_aside_reason, count(*) FROM email_message WHERE set_aside_at IS NOT NULL GROUP BY 1;
--   SELECT status, count(*) FROM email_server_draft GROUP BY 1;
--   -- In no conversation exactly when set aside (expect 0):
--   SELECT count(*) FROM email_message WHERE (email_thread_id IS NULL) <> (set_aside_reason IS NOT NULL);
--
-- DOWN
-- A row whose conversation is gone goes back to the conversation of the copy it
-- doubled, else to one made for it, so that no email is lost by going back.
-- UPDATE email_message m SET email_thread_id = t.email_thread_id
--   FROM email_thread t WHERE m.email_thread_id IS NULL AND t.email_thread_id = m.set_aside_thread_id;
-- UPDATE email_message m SET email_thread_id = k.email_thread_id
--   FROM email_message k WHERE m.email_thread_id IS NULL AND k.email_message_id = m.duplicate_of;
-- INSERT INTO email_thread (email_connection_id, thread_key, subject, message_count, first_message_at, last_message_at)
--   SELECT m.email_connection_id, 'set-aside:' || m.email_message_id, m.subject, 1, m.received_at, m.received_at
--     FROM email_message m WHERE m.email_thread_id IS NULL ON CONFLICT DO NOTHING;
-- UPDATE email_message m SET email_thread_id = t.email_thread_id
--   FROM email_thread t WHERE m.email_thread_id IS NULL AND t.thread_key = 'set-aside:' || m.email_message_id;
-- ALTER TABLE email_message ALTER COLUMN email_thread_id SET NOT NULL;
-- DROP INDEX IF EXISTS ix_email_message_sent_moment;
-- DROP INDEX IF EXISTS ix_email_message_alt_ids;
-- DROP INDEX IF EXISTS ix_email_message_duplicate_of;
-- DROP INDEX IF EXISTS ix_email_message_set_aside_thread;
-- ALTER TABLE email_message DROP COLUMN IF EXISTS alt_message_ids, DROP COLUMN IF EXISTS duplicate_of,
--   DROP COLUMN IF EXISTS set_aside_thread_id, DROP COLUMN IF EXISTS set_aside_at, DROP COLUMN IF EXISTS set_aside_reason;
-- ALTER TABLE email_send_queue DROP COLUMN IF EXISTS server_draft_outcome, DROP COLUMN IF EXISTS email_server_draft_id;
-- ALTER TABLE email_draft DROP COLUMN IF EXISTS has_own_signature, DROP COLUMN IF EXISTS server_draft_version, DROP COLUMN IF EXISTS email_server_draft_id;
-- DROP TABLE IF EXISTS email_server_draft;
-- ALTER TABLE email_connection DROP COLUMN IF EXISTS tidy_pass;
