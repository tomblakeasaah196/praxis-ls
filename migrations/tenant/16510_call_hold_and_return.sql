-- ============================================================================
-- TENANT DB: 16510 A call that is on hold, a second caller who waits, and when
-- each piece of a recording began.
--
-- Depends on: 14000 (comms_call), 14010 (comms_call_recording), 16500.
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- Owner, 29/12/2026. When a phone takes the microphone, or a person answers a
-- second call, the first one goes on hold: the server says who is away and
-- since when, and ends the hold after five minutes.
--
-- caller_away_since,
-- callee_away_since     that person is away from the call, since then. A call is
--                       on hold while either is set.
-- waiting               a ring that waits: the person called is on another call.
--                       (Also set for an instant while two calls change places,
--                       smartcomm.call.repo.js swapCalls: a unique index is
--                       checked row by row, and neither row may be counted
--                       twice on the way.)
-- started_ms            where a piece of the recording begins, in milliseconds
--                       from the answer. Null for every piece recorded before
--                       this: those keep the rule they had, the lengths of the
--                       pieces before them added up.
--
-- One person has at most one live call and one call on hold, and one caller
-- waiting for them. That is what the indexes say now; the two of 14000 said one
-- call of any kind.
--
-- The reasons a call ended are checked by the application since 14040
-- (smartcomm.call.vocab.js), where `hold_timeout` joins them.
-- ============================================================================

ALTER TABLE comms_call ADD COLUMN IF NOT EXISTS caller_away_since timestamptz;
ALTER TABLE comms_call ADD COLUMN IF NOT EXISTS callee_away_since timestamptz;
ALTER TABLE comms_call ADD COLUMN IF NOT EXISTS waiting boolean NOT NULL DEFAULT false;
ALTER TABLE comms_call_recording ADD COLUMN IF NOT EXISTS started_ms integer;

-- The new ones first, so there is no moment without a rule.
CREATE UNIQUE INDEX IF NOT EXISTS uq_comms_call_one_live_caller ON comms_call (caller_id)
  WHERE caller_away_since IS NULL AND callee_away_since IS NULL
    AND (status = 'RINGING' OR (status = 'IN_CALL' AND NOT waiting));
CREATE UNIQUE INDEX IF NOT EXISTS uq_comms_call_one_live_callee ON comms_call (callee_id)
  WHERE caller_away_since IS NULL AND callee_away_since IS NULL
    AND status IN ('RINGING', 'IN_CALL') AND NOT waiting;
CREATE UNIQUE INDEX IF NOT EXISTS uq_comms_call_one_held_caller ON comms_call (caller_id)
  WHERE status = 'IN_CALL' AND NOT waiting
    AND (caller_away_since IS NOT NULL OR callee_away_since IS NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS uq_comms_call_one_held_callee ON comms_call (callee_id)
  WHERE status = 'IN_CALL' AND NOT waiting
    AND (caller_away_since IS NOT NULL OR callee_away_since IS NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS uq_comms_call_one_waiting_callee ON comms_call (callee_id)
  WHERE status = 'RINGING' AND waiting;

DROP INDEX IF EXISTS uq_comms_call_one_active_caller;
DROP INDEX IF EXISTS uq_comms_call_one_active_callee;

-- VERIFY
--   SELECT indexname FROM pg_indexes WHERE tablename = 'comms_call' AND indexname LIKE 'uq%' ORDER BY 1;
--
-- DOWN (with no call going on: a held or a waiting one would break the old rule)
--   CREATE UNIQUE INDEX IF NOT EXISTS uq_comms_call_one_active_caller ON comms_call (caller_id)
--     WHERE status IN ('RINGING', 'IN_CALL');
--   CREATE UNIQUE INDEX IF NOT EXISTS uq_comms_call_one_active_callee ON comms_call (callee_id)
--     WHERE status IN ('RINGING', 'IN_CALL');
--   DROP INDEX IF EXISTS uq_comms_call_one_live_caller;
--   DROP INDEX IF EXISTS uq_comms_call_one_live_callee;
--   DROP INDEX IF EXISTS uq_comms_call_one_held_caller;
--   DROP INDEX IF EXISTS uq_comms_call_one_held_callee;
--   DROP INDEX IF EXISTS uq_comms_call_one_waiting_callee;
--   ALTER TABLE comms_call_recording DROP COLUMN IF EXISTS started_ms;
--   ALTER TABLE comms_call DROP COLUMN IF EXISTS waiting;
--   ALTER TABLE comms_call DROP COLUMN IF EXISTS callee_away_since;
--   ALTER TABLE comms_call DROP COLUMN IF EXISTS caller_away_since;
