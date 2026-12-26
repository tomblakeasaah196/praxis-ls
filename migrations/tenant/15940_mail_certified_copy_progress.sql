-- ============================================================================
-- TENANT: 15940 how far a certified copy has got.
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 15785  email_certified_copy
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- Preparing a copy reads the original of each email back from the mail server,
-- one after the other. The window showed a spinner and nothing else, and at
-- the first company ten emails took 68 seconds: people thought it never ended
-- (year-end review, MLB-05). The window now says "4 of 10", and this is where
-- the job writes the 4.
--
-- ── DATA ────────────────────────────────────────────────────────────────────
-- One column with a default: nothing to fill in. A copy issued before this one
-- is READY or FAILED, and the count is read only while a copy is PREPARING.
-- ============================================================================

ALTER TABLE email_certified_copy
  ADD COLUMN IF NOT EXISTS emails_done integer NOT NULL DEFAULT 0;

COMMENT ON COLUMN email_certified_copy.emails_done IS
  'How many of its emails have been read and checked so far (15940). Read only while the copy is PREPARING.';

-- DOWN
-- ALTER TABLE email_certified_copy DROP COLUMN IF EXISTS emails_done;
