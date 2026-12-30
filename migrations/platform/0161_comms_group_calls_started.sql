-- ============================================================================
-- PLATFORM DB: 0161 how many of the calls were group calls
-- (doc/SMART_COMMS_GROUP_CALLS_ENGINEERING_GUIDE.md, chapter G2).
-- ============================================================================
--
-- A group call counts in 0107's columns like any other: started, answered (a
-- second person came in), failed, how long. This says how many of them were
-- groups. "No device said it rang" (ring_none) is about the one person a
-- one-to-one call rings, so a group is never counted there.
--
-- Grain, idempotence and retention are 0107's: one row per tenant, environment
-- and day, derived again on every run. Days before this have none.
--
-- DOWN
--   ALTER TABLE platform.comms_call_metric DROP COLUMN IF EXISTS group_calls_started;
-- ============================================================================

ALTER TABLE platform.comms_call_metric
  ADD COLUMN IF NOT EXISTS group_calls_started integer NOT NULL DEFAULT 0;

-- DOWN
-- ALTER TABLE platform.comms_call_metric DROP COLUMN IF EXISTS group_calls_started;
