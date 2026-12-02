-- ============================================================================
-- TENANT — 14780 A person may connect several of their own mailboxes.
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 0522   email_connection.owner_user_id, ux_email_connection_owner_default
-- 10723  email_connection.kind, ux_email_connection_one_personal
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- 10723 allowed one live PERSONAL mailbox per user (PR-0 Q1). The owner
-- decided otherwise on 2 Dec 2026: somebody with two working addresses (his own
-- t.forghab@ sat under shared mailboxes because of this rule) connects both as
-- their own, private to them. The service-side refusal
-- (`assertNoPersonalMailbox`) goes in the same change, so the index is the only
-- thing left to remove.
--
-- ── WHAT STILL HOLDS ────────────────────────────────────────────────────────
-- · `ux_email_connection_owner_default` (0522): at most ONE default mailbox per
--   owner. With several personal mailboxes this is now the rule that matters,
--   and it is untouched.
-- · `ux_email_connection_address_live` (13776): one live connection per
--   address, so the same address cannot be connected twice by two people.
-- · Privacy: a PERSONAL mailbox is read by its owner and named members only
--   (visibility PRIVATE, `mailbox.repo.listForUser`), whatever their number.
-- ============================================================================

DROP INDEX IF EXISTS ux_email_connection_one_personal;

COMMENT ON COLUMN email_connection.kind IS
  'PERSONAL (one person''s own mailbox; a person may have several, one of them their default) | SHARED (team address with members) | DELEGATED (worked on another user''s behalf).';

-- VERIFY
--   -- Two live personal mailboxes for one owner are accepted:
--   SELECT indexname FROM pg_indexes WHERE indexname = 'ux_email_connection_one_personal';  -- 0 rows
--
-- DOWN
--   -- Restoring the index FAILS where the feature has been used: a person with
--   -- two live personal mailboxes is exactly what it refuses. Retire or hand
--   -- over the extra ones first (10723's backfill turned extras into SHARED +
--   -- PRIVATE, which is the same move).
--   CREATE UNIQUE INDEX IF NOT EXISTS ux_email_connection_one_personal
--     ON email_connection (owner_user_id)
--     WHERE kind = 'PERSONAL' AND status <> 'ARCHIVED' AND owner_user_id IS NOT NULL;
--   COMMENT ON COLUMN email_connection.kind IS
--     'PERSONAL (one per user, enforced by ux_email_connection_one_personal) | SHARED (team address with members) | DELEGATED (worked on another user''s behalf).';
-- ============================================================================
