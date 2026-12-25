-- ============================================================================
-- TENANT: 15785 certified copies of emails.
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 10731  email_thread, email_message
-- 10760  email_archive (the seal a copy is checked against)
-- 0340   document_vault (where the PDF is kept)
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- A person can take emails out of the mailbox as a PDF that a client, a bank or
-- a court can check: one email, several, or the whole conversation. Each copy
-- carries a code and a QR, and this row is what the code opens.
--
-- `facts` is what the public page shows, FROZEN when the copy is issued: who
-- wrote to whom, when, the subject, and what was checked. It never holds the
-- text of an email: the page answers anybody holding the code, and the owner
-- decided that the words stay in the PDF (24/12/2026).
--
-- `artifact_hash` is the SHA-256 of the exact file issued. A file dropped on
-- the public page is compared with it.
--
-- `email_thread_id` is cleared, not followed, when a conversation is deleted:
-- a copy already sent to somebody must still answer when its code is scanned.
-- An approved purge removes the copies with the conversation (purge/plan.js).
-- ============================================================================

CREATE TABLE IF NOT EXISTS email_certified_copy (
  email_certified_copy_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  verify_code       text NOT NULL UNIQUE,
  email_thread_id   uuid REFERENCES email_thread(email_thread_id) ON DELETE SET NULL,
  message_ids       uuid[] NOT NULL CHECK (cardinality(message_ids) > 0),
  emails_total      integer NOT NULL CHECK (emails_total > 0),
  subject           text,
  language          text NOT NULL CHECK (language IN ('en', 'fr')),
  status            text NOT NULL DEFAULT 'PREPARING' CHECK (status IN ('PREPARING', 'READY', 'FAILED')),
  failure           text,
  facts             jsonb NOT NULL DEFAULT '{}'::jsonb,
  artifact_hash     text,
  page_count        integer,
  -- No ON DELETE: the public page compares a file with this one, so the
  -- Library's Trash keeps it as it keeps any file still in use.
  document_vault_id uuid REFERENCES document_vault(doc_id),
  issued_by         uuid REFERENCES app_user(user_id) ON DELETE SET NULL,
  issued_by_name    text NOT NULL,
  issued_by_title   text,
  issued_at         timestamptz NOT NULL DEFAULT now(),
  withdrawn_at      timestamptz,
  withdrawn_by      uuid REFERENCES app_user(user_id) ON DELETE SET NULL,
  withdrawn_reason  text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ck_email_certified_copy_ready
    CHECK (status <> 'READY' OR artifact_hash IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS ix_email_certified_copy_thread
  ON email_certified_copy (email_thread_id, issued_at DESC);

COMMENT ON TABLE email_certified_copy IS
  'Certified copies of emails (15785): one row per PDF issued, opened by the code printed on it. Read by the public page /v/:code.';
COMMENT ON COLUMN email_certified_copy.facts IS
  'What the public page shows, frozen at issue. Never the text of an email.';
COMMENT ON COLUMN email_certified_copy.emails_total IS
  'How many emails the conversation held at issue, so the copy says how many it leaves out.';

INSERT INTO event_type (key, module_key, name, description) VALUES
  ('email.copy.issued',     'MOD-72', 'Certified copy issued',
   'Emails were taken out of a mailbox as a certified PDF.'),
  ('email.copy.downloaded', 'MOD-72', 'Certified copy downloaded',
   'The PDF of a certified copy of emails was downloaded again.'),
  ('email.copy.withdrawn',  'MOD-72', 'Certified copy withdrawn',
   'A certified copy of emails was withdrawn: its code now says so.')
ON CONFLICT (key) DO NOTHING;

-- DOWN
-- DELETE FROM event_type WHERE key IN ('email.copy.issued', 'email.copy.downloaded', 'email.copy.withdrawn');
-- DROP TABLE IF EXISTS email_certified_copy;
