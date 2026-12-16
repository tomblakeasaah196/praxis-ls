-- ============================================================================
-- TENANT: 15390 Smart Comms chat: @mentions.
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 0430   comms_message, comms_group
-- 15030  comms_member.last_read_at as the read watermark
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- Owner request, 16 Dec 2026: in a group, type @ and name a colleague, and that
-- colleague is told even when they muted the group. `@all` names everyone.
-- The chat list marks a conversation with an unread mention of the reader with
-- an @, and the thread offers a jump to it.
--
-- The body stays plain text (`@Timothee Massomba`): who it names is resolved
-- against the members when the message is written, by the rule both sides
-- share (packages/shared/rules/mention-detect.js), and kept here. One row per
-- person the message reaches, `@all` expanded, so "does this conversation hold
-- an unread mention of me" is one indexed EXISTS on the list query and not a
-- re-parse of every unread body.
--
-- A NEW table, so its foreign keys are not the 13791 hazard
-- (tests/unit/migration-constraint-ordering.test.js).
-- ============================================================================

CREATE TABLE IF NOT EXISTS comms_message_mention (
  message_id  uuid NOT NULL REFERENCES comms_message(message_id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES app_user(user_id) ON DELETE CASCADE,
  group_id    uuid NOT NULL REFERENCES comms_group(group_id) ON DELETE CASCADE,
  via_all     boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (message_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_comms_message_mention_user_group
  ON comms_message_mention (user_id, group_id);
CREATE INDEX IF NOT EXISTS idx_comms_message_mention_group
  ON comms_message_mention (group_id);

COMMENT ON TABLE comms_message_mention IS
  'One row per person a chat message names with an @ (via_all for @all). Written with the message and rewritten on edit; the list''s @ badge and the thread''s mentions_me read it.';

-- DOWN
-- DROP TABLE IF EXISTS comms_message_mention;
