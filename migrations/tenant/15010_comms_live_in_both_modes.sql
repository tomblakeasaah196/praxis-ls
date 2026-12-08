-- Smart Comms is real in both modes: drop the practice chats made in TEST.
--
-- Owner decision, 08/12/2026. Chat, Calls and Mail always show the real (live)
-- data, in LIVE and in TEST alike, because they are real people talking; TEST
-- changes business records only. The API now reads and writes every chat and
-- call in the live schema (src/modules/smartcomm/smartcomm.env.js), so the
-- sandbox copies of these tables are no longer read by anything. The owner chose
-- to DROP the practice chats people made in TEST until now, not to carry them
-- over into the real chat.
--
-- Only the SANDBOX schema is touched. Tenant migrations run once per schema
-- (live, then sandbox, with search_path set to it), so every statement sits
-- behind `current_schema() = 'sandbox'`, and on the live pass this file does
-- nothing at all. The tables stay (the same migration files build both schemas,
-- and a later migration may alter them); only their rows go.
--
-- On production at the time of writing both tenants held zero sandbox chats,
-- messages and calls (read-only check, 08/12/2026): the 14-day TEST wipe had
-- already cleared them. This file exists for every other copy of a database.
--
-- Safe to run twice: a second run finds empty tables.

DO $$
BEGIN
  IF current_schema() IS DISTINCT FROM 'sandbox' THEN
    RETURN;
  END IF;

  -- Scheduled messages first: their `message_id` references comms_message with
  -- no ON DELETE, so they must go before the messages do.
  -- DESTRUCTIVE: TEST-only practice chat, owner decision 08/12/2026 (dropped, not carried over).
  DELETE FROM comms_scheduled_message;

  -- Every channel, and through ON DELETE CASCADE everything hanging off one:
  -- members, messages (and their reactions, stars and attachments), drafts,
  -- media, and calls with their recordings, transcripts and summaries.
  -- DESTRUCTIVE: TEST-only practice chat, owner decision 08/12/2026 (dropped, not carried over).
  DELETE FROM comms_group;

  -- What is per person rather than per channel.
  -- DESTRUCTIVE: TEST-only quick phrases and last-seen rows, unread by the API since 08/12/2026.
  DELETE FROM comms_quick_reply;
  -- DESTRUCTIVE: TEST-only quick phrases and last-seen rows, unread by the API since 08/12/2026.
  DELETE FROM comms_user_presence;
  -- DESTRUCTIVE: a cache of third-party link previews, rebuilt on demand in live.
  DELETE FROM comms_link_preview;

  -- The bell's "new message" rows for those practice chats. Each links to
  -- /comms?channel=<a sandbox channel>, which no longer exists anywhere, so
  -- clicking one would only open a refused thread.
  -- DESTRUCTIVE: TEST bell rows that point at the practice chats removed above.
  DELETE FROM notification WHERE category = 'comms';
END
$$;

-- IRREVERSIBLE: the rows deleted above are practice chat the owner chose to drop.
-- There is no down: the answer is the pre-deploy dump (scripts/deploy.sh takes
-- one before every migrate), restored into the sandbox schema only. Nothing in
-- the live schema is changed by this file.
