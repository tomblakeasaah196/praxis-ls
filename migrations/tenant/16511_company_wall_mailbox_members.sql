-- ============================================================================
-- TENANT DB: 16511 Who Works in a Mailbox Is Read With the Mailbox
-- ============================================================================
--
-- The rule on email_connection_member (16500) went by the person alone. A mailbox
-- hidden from the reader kept the lines of the people they do see, a CEO's for
-- one, so its member list still said that it exists. A line now follows the
-- mailbox as well as the person.
--
-- Asleep with the wall off, like every rule.

DO $do$
DECLARE
  s text := current_schema();
BEGIN
  EXECUTE format('DROP POLICY IF EXISTS company_wall ON %I.email_connection_member', s);
  EXECUTE format('CREATE POLICY company_wall ON %1$I.email_connection_member
      USING ((SELECT live.company_wall_open())
             OR (user_id = ANY ((SELECT live.company_wall_users())::uuid[])
                 AND email_connection_id <> ALL ((SELECT %1$I.company_wall_hidden_mailboxes())::uuid[])))
      WITH CHECK ((SELECT live.company_wall_open()) OR user_id = ANY ((SELECT live.company_wall_users())::uuid[]))', s);
END
$do$;

-- DOWN
-- Run 16500 again for the rule of email_connection_member: by user_id alone.
