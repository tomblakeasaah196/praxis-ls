-- ============================================================================
-- TENANT: 15630 Mail that was stored with no sender is asked about again, and
-- a sender with no display name is shown by the name Praxis has for them.
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 10731  email_message, email_thread
-- 15420  email_connection.rethread_pass (the pattern copied here)
-- 0511   client_contact, supplier_contact
-- 10736  the lower(email) indexes this adds the contacts' to
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- Smart LS, operations mailbox, 21 Dec 2026: a colleague's RFC was listed as
-- "unknown" and read "From unknown@unknown", and Reply addressed nobody. The
-- sync stored that placeholder whenever it could not read a sender, and two
-- gaps made that likelier than it should be: only the first entry of From was
-- read (an unquoted comma, `From: Happy, Line <line.happy@smartls.cm>`, makes
-- the first entry a name with no address), and nothing else was tried (Sender,
-- Reply-To, Return-Path; Outlook's `sender`). The reader is fixed
-- (src/modules/mail/mail/sender.js); the mail stored before it is asked about
-- again by the pass below. The owner said yes to the repair the same day.
--
-- email_connection.sender_pass
--   The one-time pass over one mailbox's messages stored as `unknown@unknown`:
--   NULL not run, {"after": <email_message_id>, "repaired", "left"} part way,
--   then {"done": true, "at", "repaired", "left"}. The sync runs it by itself,
--   on LIVE as well, a batch at a time (mail.service `repairUnknownSenders`):
--   it only replaces the placeholder with the sender the provider names.
--
-- client_contact / supplier_contact lower(email)
--   A sender whose mail carries no display name (`log1@cvci-export.com`) is
--   shown by the name our records have for the address, else the whole
--   address (owner, 21 Dec 2026). The list looks the contacts up by address,
--   so they get the index 10736 gave the parties themselves.
--
-- Additive only: nothing is dropped or rewritten here.
-- ============================================================================

ALTER TABLE email_connection ADD COLUMN IF NOT EXISTS sender_pass jsonb;

CREATE INDEX IF NOT EXISTS idx_client_contact_email_lower   ON client_contact   (lower(email)) WHERE email IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_supplier_contact_email_lower ON supplier_contact (lower(email)) WHERE email IS NOT NULL;

-- DOWN
-- DROP INDEX IF EXISTS idx_supplier_contact_email_lower;
-- DROP INDEX IF EXISTS idx_client_contact_email_lower;
-- ALTER TABLE email_connection DROP COLUMN IF EXISTS sender_pass;
