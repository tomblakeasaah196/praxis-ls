-- ============================================================================
-- TENANT DB — 15240 The auditor's conversation in Smart Comms (SET-19, 10/12/2026).
--
-- The owner's decision, replacing the data room (15230): an auditor asks a
-- member of staff by name, and that person sees a conversation called
-- "(Auditor) <name>" in their ordinary Smart Comms chat, which appears only
-- once the auditor has asked. Staff answer with words, files and voice notes.
-- The CEO and Portal Access managers can read every such conversation. When
-- the auditor's access ends, the conversation stays, read only.
--
-- It IS a Smart Comms conversation (comms_group + comms_member + comms_message),
-- so the chat list, unread counts, notifications, files and the certified
-- export work for it unchanged. What is new:
--
--   comms_group kind CHECK   0340's CHECK listed five kinds. It is DROPPED,
--                            not widened: no constraint may be added to an
--                            existing table above 13791 (see
--                            tests/unit/migration-constraint-ordering.test.js).
--                            The kinds are smartcomm.validator's enum for a
--                            conversation a person opens, plus AUDITOR, which
--                            only portal_auditor_chat.service creates.
--   comms_message.sender_portal_access_id
--                            set on a message the AUDITOR wrote, whose
--                            sender_user_id is NULL (an auditor is not an
--                            app_user). A plain column by the same 13791 rule:
--                            only portal_auditor_chat.service writes it, and
--                            only with the grant its own request was signed
--                            in with.
--   comms_auditor_thread     one row per (auditor grant, staff member): which
--                            grant a conversation belongs to, whom it asks,
--                            the auditor's name as it read when they asked,
--                            and the auditor's own read mark. A new table, so
--                            it carries its keys.
-- ============================================================================

ALTER TABLE comms_group DROP CONSTRAINT IF EXISTS comms_group_kind_check;

ALTER TABLE comms_message ADD COLUMN IF NOT EXISTS sender_portal_access_id uuid;

CREATE TABLE IF NOT EXISTS comms_auditor_thread (
  group_id          uuid PRIMARY KEY REFERENCES comms_group(group_id) ON DELETE CASCADE,
  portal_access_id  uuid NOT NULL REFERENCES portal_access(portal_access_id),
  staff_user_id     uuid NOT NULL REFERENCES app_user(user_id),
  auditor_name      text NOT NULL,
  auditor_read_at   timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ux_comms_auditor_thread_pair UNIQUE (portal_access_id, staff_user_id)
);
CREATE INDEX IF NOT EXISTS ix_comms_auditor_thread_staff ON comms_auditor_thread (staff_user_id);

-- DOWN
--   DROP TABLE IF EXISTS comms_auditor_thread;
--   ALTER TABLE comms_message DROP COLUMN IF EXISTS sender_portal_access_id;
--   -- The kind CHECK comes back only through a new table, by the 13791 rule
--   -- above; any AUDITOR conversation would have to go first.
