-- ============================================================================
-- TENANT: 15400 Smart Comms chat: Group Info (photo, admins, change lines).
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 0340   comms_group
-- 0430   comms_group.topic, comms_group.created_by, comms_member.member_role
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- Owner request, 16 Dec 2026: a Group Info window, close to WhatsApp's and
-- lean. A group gets a photo and a description, its creator can make members
-- admins (who may then change the group too), and every change to the group
-- is a grey line in the conversation ("Tom added Joel Efala").
--
-- The description is `comms_group.topic`, there since 0430 and never shown, so
-- it needs no column. The photo is a URL like `app_user.avatar_ref`: stored
-- through the image pipeline under the public `avatars` segment, with a random
-- name (src/shared/http/media-guard.js says why avatars are public).
--
-- The change lines are NOT messages. A row in comms_message would count as
-- unread, become the chat list's "last message", be searched, exported and
-- certified as something a person wrote. They are their own rows, drawn in the
-- thread between messages the way calls already are (listCallsForThread).
--
-- `ADMIN` has been allowed in comms_member.member_role since 0430 and was never
-- written; it is used from this release, so no constraint changes.
--
-- A NEW table, so its foreign keys are not the 13791 hazard
-- (tests/unit/migration-constraint-ordering.test.js).
-- ============================================================================

ALTER TABLE comms_group ADD COLUMN IF NOT EXISTS avatar_ref text;

COMMENT ON COLUMN comms_group.avatar_ref IS
  'The group photo, a /media URL under the avatars segment (image pipeline, avatar profile). NULL shows initials.';

CREATE TABLE IF NOT EXISTS comms_group_event (
  event_id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id         uuid NOT NULL REFERENCES comms_group(group_id) ON DELETE CASCADE,
  kind             text NOT NULL CHECK (kind IN (
                     'CREATED', 'MEMBER_ADDED', 'MEMBER_REMOVED', 'MEMBER_LEFT',
                     'ADMIN_GRANTED', 'ADMIN_REVOKED', 'OWNER_HANDED',
                     'RENAMED', 'DESCRIPTION_CHANGED', 'PHOTO_CHANGED', 'PHOTO_REMOVED')),
  actor_user_id    uuid REFERENCES app_user(user_id) ON DELETE SET NULL,
  subject_user_id  uuid REFERENCES app_user(user_id) ON DELETE SET NULL,
  detail           jsonb,
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_comms_group_event_group_time
  ON comms_group_event (group_id, created_at);

COMMENT ON TABLE comms_group_event IS
  'One row per change to a group (people, admins, name, description, photo). Drawn as a grey line in the thread; never a message.';

-- DOWN
-- DROP TABLE IF EXISTS comms_group_event;
-- ALTER TABLE comms_group DROP COLUMN IF EXISTS avatar_ref;
