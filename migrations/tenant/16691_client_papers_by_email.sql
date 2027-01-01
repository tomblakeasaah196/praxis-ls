-- ============================================================================
-- TENANT DB: 16691 the papers a client sends by email are the client's.
--
-- ── DEPENDENCIES ───────────────────────────────────────────────────────────
-- 10738  email_send_queue
-- 10747  email_attachment, email_attachment_classification
-- 16420  email_message.alt_message_ids
--
-- ── WHY (tenant test, 31/12/2026) ──────────────────────────────────────────
-- 1. "Not a Document". A file on "Received by Email" that is not one of the
--    client's papers has to leave the list for good, and nothing said so: SENT
--    BACK writes to the client, and REJECTED is a refusal of what the MAILBOX
--    proposed, which may still be right (a bill of lading is not one of the
--    client's own papers, and is still a bill of lading to file).
--
-- 2. Our own Message-ID. Gmail sends under an id of its own. The sent email
--    kept only Gmail's, while the document request remembers ours, so a client's
--    answer was not recognised. The code now keeps both; the emails already sent
--    get ours back from the queue they left by, which still holds it.
--
-- 3. The conversations of a lead that became a client stayed under the lead.
--    They move to the client, as they now do when the client is made.
--
-- Rerunnable: 2 and 3 change nothing the second time.

CREATE TABLE IF NOT EXISTS client_email_not_paper (
  client_id           uuid        NOT NULL REFERENCES client_master (client_id) ON DELETE CASCADE,
  email_attachment_id uuid        NOT NULL REFERENCES email_attachment (email_attachment_id) ON DELETE CASCADE,
  decided_by          uuid        REFERENCES app_user (user_id) ON DELETE SET NULL,
  decided_at          timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (client_id, email_attachment_id)
);
CREATE INDEX IF NOT EXISTS ix_client_email_not_paper_file ON client_email_not_paper (email_attachment_id);

CREATE INDEX IF NOT EXISTS ix_email_attachment_classification_file
  ON email_attachment_classification (email_attachment_id);

UPDATE email_message m
   SET alt_message_ids = ARRAY(SELECT DISTINCT i FROM unnest(COALESCE(m.alt_message_ids, '{}') || (q.payload->>'messageId')) AS i
                                WHERE i <> '' ORDER BY i)
  FROM email_send_queue q
 WHERE q.sent_message_id = m.email_message_id
   AND q.payload->>'messageId' <> ''
   AND q.payload->>'messageId' IS DISTINCT FROM m.message_id_header
   AND NOT (COALESCE(m.alt_message_ids, '{}') @> ARRAY[q.payload->>'messageId']);

UPDATE email_thread t
   SET entity_ref = 'client:' || COALESCE(l.client_id, main.client_id)::text
  FROM lead l
  LEFT JOIN lead main ON main.lead_id = l.merged_into_lead_id
 WHERE t.entity_ref = 'lead:' || l.lead_id::text
   AND COALESCE(l.client_id, main.client_id) IS NOT NULL;

-- DOWN
-- The ids and the links stay: both are true whatever the code reads them.
-- DROP INDEX IF EXISTS ix_email_attachment_classification_file;
-- DROP TABLE IF EXISTS client_email_not_paper;
