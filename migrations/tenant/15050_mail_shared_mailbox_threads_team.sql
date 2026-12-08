-- A shared mailbox's mail is seen by everyone it is shared with.
--
-- Owner decision, 08/12/2026, after a colleague given "Can send" on
-- info@smartlsgroup.com opened an empty Inbox. Every thread was written with
-- the column default, PRIVATE (10759), and nothing copied the mailbox's own
-- visibility onto it, so only the person who connected a shared mailbox could
-- read its mail. The engine now sets a new thread's visibility from its mailbox
-- (src/modules/mail/triage/visibility.js, `initialFor`); this file brings the
-- mail already synced into line.
--
-- The owner chose: existing mail opens up too, and a shared mailbox has no
-- Private mail at all. So:
--   1. a SHARED or DELEGATED mailbox that still says PRIVATE (the 10723
--      backfill wrote that) becomes TEAM;
--   2. every PRIVATE thread in such a mailbox becomes TEAM, or COMPANY where the
--      mailbox says COMPANY.
-- Personal mailboxes are not touched: they have no members, and their mail
-- stays private to their owner.
--
-- Runs once per schema like every tenant migration. Mail lives in the live
-- schema; on the sandbox pass the tables are empty or stale and the same rule
-- applies harmlessly. Safe to run twice: a second run finds nothing PRIVATE.

UPDATE email_connection
   SET visibility = 'TEAM'
 WHERE kind IN ('SHARED', 'DELEGATED')
   AND visibility = 'PRIVATE';

UPDATE email_thread t
   SET visibility = CASE WHEN c.visibility = 'COMPANY' THEN 'COMPANY' ELSE 'TEAM' END
  FROM email_connection c
 WHERE c.email_connection_id = t.email_connection_id
   AND c.kind IN ('SHARED', 'DELEGATED')
   AND t.visibility = 'PRIVATE';

-- IRREVERSIBLE: which threads were PRIVATE before this ran is not recorded, and
-- the owner decided shared-mailbox mail is never private, so there is nothing to
-- put back. The pre-deploy dump (scripts/deploy.sh) holds the old values.
