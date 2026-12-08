-- ============================================================================
-- TENANT — 15010 Smart Comms chat: delivered and read, the WhatsApp way.
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 0430   comms_member.last_read_at, comms_message.delivery (never written)
-- 14000  comms_user_presence.last_seen_at
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- The owner's decisions of 8 Dec 2026: one grey tick when a message is stored,
-- two grey ticks when it has reached the other person's device (Praxis open on
-- any screen), two ticks in the accent colour when they have actually seen it.
-- In a group the ticks move when EVERY member has it, and "Message Info" lists
-- who has it and who has read it, with the time.
--
-- `comms_message.delivery` has carried SENT/DELIVERED/READ since 0430 and
-- nothing ever wrote it, so every message showed one tick forever. A column on
-- the message cannot answer "delivered to whom" in a group anyway, so state is
-- derived instead, from two per-member watermarks:
--
--   comms_member.last_read_at        exists: moved when the person has SEEN
--                                    the conversation (tab in front, at the
--                                    bottom of the thread).
--   comms_member.last_delivered_at   NEW: moved when the person's device is
--                                    reachable (socket connected) after a
--                                    message from someone else.
--
-- A message is delivered to a member when GREATEST(delivered, read) is at or
-- after its created_at, read when last_read_at is. Read implies delivered.
--
-- ── WHY A MARK LOG AS WELL ──────────────────────────────────────────────────
-- A watermark says WHETHER, not WHEN: by the time a sender opens Message Info
-- the watermark has moved on. `comms_receipt_mark` keeps one row each time a
-- watermark moves PAST a message from someone else (not on every beat), so the
-- time a message was read by a person is the first READ mark at or after it.
-- That is the exact moment, not an estimate, and the log only grows when there
-- was something new to receive or read.
--
-- ── IDEMPOTENT SEND ────────────────────────────────────────────────────────
-- The bubble now appears before the server answers, with a clock. A send whose
-- answer was lost is retried with the same `client_ref`, and the unique index
-- turns the retry into "here is the message you already sent" rather than a
-- duplicate. Plain column + index on an existing table: no constraint may ride
-- on one above 13791 (tests/unit/migration-constraint-ordering.test.js).
--
-- ── BACKFILL ───────────────────────────────────────────────────────────────
-- `last_delivered_at` starts at the person's last seen: if they had Praxis open
-- after a message was written, it reached their device. Hidden "last seen"
-- does not matter here, the column is never shown, only compared.
-- ============================================================================

ALTER TABLE comms_member ADD COLUMN IF NOT EXISTS last_delivered_at timestamptz;

UPDATE comms_member m
   SET last_delivered_at = p.last_seen_at
  FROM comms_user_presence p
 WHERE p.user_id = m.user_id
   AND m.last_delivered_at IS NULL;

CREATE TABLE IF NOT EXISTS comms_receipt_mark (
  group_id  uuid NOT NULL REFERENCES comms_group(group_id) ON DELETE CASCADE,
  user_id   uuid NOT NULL REFERENCES app_user(user_id) ON DELETE CASCADE,
  kind      text NOT NULL CHECK (kind IN ('DELIVERED', 'READ')),
  at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (group_id, user_id, kind, at)
);

ALTER TABLE comms_message ADD COLUMN IF NOT EXISTS client_ref uuid;
CREATE UNIQUE INDEX IF NOT EXISTS uq_comms_message_client_ref
  ON comms_message (sender_user_id, client_ref) WHERE client_ref IS NOT NULL;

COMMENT ON COLUMN comms_member.last_delivered_at IS
  'When this member''s device last received the channel (socket connected after a message from someone else). Delivered = GREATEST(this, last_read_at) >= message.created_at.';
COMMENT ON TABLE comms_receipt_mark IS
  'One row each time a member''s delivered/read watermark moves past a message from someone else. The first mark at or after a message is when it was delivered/read (Message Info).';
COMMENT ON COLUMN comms_message.client_ref IS
  'The sender''s own id for an optimistic send; a retry with the same ref returns the stored message instead of a duplicate.';

-- DOWN
-- DROP INDEX IF EXISTS uq_comms_message_client_ref;
-- ALTER TABLE comms_message DROP COLUMN IF EXISTS client_ref;
-- DROP TABLE IF EXISTS comms_receipt_mark;
-- ALTER TABLE comms_member DROP COLUMN IF EXISTS last_delivered_at;
