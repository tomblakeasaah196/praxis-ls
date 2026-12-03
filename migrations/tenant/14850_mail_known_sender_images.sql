-- ============================================================================
-- TENANT DB — 14850 Images load from the people we know (B-12).
--
-- WHY THIS MIGRATION EXISTS
--
-- Company Mail holds a stranger's remote images back behind "Show images", so
-- a tracking pixel cannot report who opened a message (image-trust.service.js).
-- The owner's decision of 3 Dec 2026, after the SmartLS demo: images load by
-- themselves from KNOWN senders, which now includes
--
--   written_to  anyone this user, or the mailbox the message arrived in, has
--               sent mail to (To, Cc or Bcc), and
--   contact     a saved contact person at a client, supplier or one of our own
--               companies.
--
-- Both are asked once per conversation opened, for its handful of sender
-- addresses. These indexes make each of those an index probe:
--
--   1. The recipients of SENT mail, as one array, in a GIN index limited to
--      outbound rows. The query asks `(to || cc || bcc) @> ARRAY[address]`,
--      the exact expression indexed here, and stops at the first match. Without
--      it the question is a scan of every message the mailbox ever sent.
--
--   2. The three contact tables' `email` (citext), which had no index: the
--      lookup compares `email = ANY($1::citext[])`, case-insensitively, which a
--      plain btree on a citext column serves.
--
-- Created without CONCURRENTLY on purpose, as 10736 explains: the runner wraps
-- each file in a transaction. email_message is the largest table here; the GIN
-- index covers only outbound rows, and building it holds writes to the table
-- for the length of that build, once.
--
-- Idempotent: every statement is IF NOT EXISTS.
-- ============================================================================

CREATE INDEX IF NOT EXISTS ix_email_message_out_recipients
  ON email_message USING GIN ((to_address || cc_address || bcc_address))
  WHERE direction = 'OUT';

CREATE INDEX IF NOT EXISTS ix_client_contact_email   ON client_contact   (email);
CREATE INDEX IF NOT EXISTS ix_supplier_contact_email ON supplier_contact (email);
CREATE INDEX IF NOT EXISTS ix_entity_contact_email   ON entity_contact   (email);

-- ============================================================================
-- VERIFY
--   SELECT indexname FROM pg_indexes
--    WHERE indexname IN ('ix_email_message_out_recipients', 'ix_client_contact_email',
--                        'ix_supplier_contact_email', 'ix_entity_contact_email');   -- 4
--   EXPLAIN SELECT 1 FROM email_message
--    WHERE direction = 'OUT' AND (to_address || cc_address || bcc_address) @> ARRAY['a@b.cm'::citext];
--     -- expect a Bitmap Index Scan on ix_email_message_out_recipients
--
-- DOWN
--   DROP INDEX IF EXISTS ix_entity_contact_email;
--   DROP INDEX IF EXISTS ix_supplier_contact_email;
--   DROP INDEX IF EXISTS ix_client_contact_email;
--   DROP INDEX IF EXISTS ix_email_message_out_recipients;
-- ============================================================================
