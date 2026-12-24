-- ============================================================================
-- TENANT: 15766 who was told about a costing request, and when (LED-07).
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 15510  costing_request
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- Everyone concerned is told twice about a costing request, by the bell and by
-- a chat message: when it is asked, and when it comes back. The lead shows who
-- was told and when, and offers Remind, which says when it was last used. None
-- of that can be read back from the bell, which a person may have switched off
-- or cleared, so each telling is kept here: one row per person.
--
-- `bell` and `chat` say which of the two really went, so a person nobody could
-- reach is shown as not reached. Chat is never posted in TEST.
--
-- `user_id` and `sent_by` have no foreign key, as `costing_request.watcher_ids`
-- has none: people are identity data, read from the live schema in both modes.
-- ============================================================================

CREATE TABLE IF NOT EXISTS costing_request_notice (
  costing_request_notice_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  costing_request_id        uuid NOT NULL REFERENCES costing_request(costing_request_id) ON DELETE CASCADE,
  kind                      text NOT NULL CHECK (kind IN ('REQUESTED', 'ASSIGNED', 'REMINDER', 'PRICED', 'WITHDRAWN')),
  user_id                   uuid NOT NULL,
  sent_by                   uuid,
  bell                      boolean NOT NULL DEFAULT false,
  chat                      boolean NOT NULL DEFAULT false,
  created_at                timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ix_costing_request_notice_request
  ON costing_request_notice (costing_request_id, created_at);

COMMENT ON TABLE costing_request_notice IS
  'Who was told about a costing request, when, and by which channel (15766, LED-07): one row per person per telling. The lead shows it and Remind reads its last use from it.';

-- DOWN
-- DROP TABLE IF EXISTS costing_request_notice;
