-- ============================================================================
-- TENANT — 16510 Smart Comms calls: the caller decides if a call is recorded
-- (doc/SMART_COMMS_GROUP_CALLS_ENGINEERING_GUIDE.md, G0 and §4; owner,
-- 29/12/2026).
--
-- Staff are told in writing that calls are recorded, so the person called no
-- longer refuses: the CALLER chooses, the choice is ticked by default, and
-- both people read it before the answer and during the whole call. Recording
-- may be turned on during a call and never off again.
--
-- 1. recording_on. NULL is a call dialled before this change: the old rule
--    applies to it (recorded when the company records, unless
--    recording_declined_at says the person called refused).
--
-- 2. recording_on_at / recording_on_by. Filled ONLY when recording was turned
--    on during the call. The transcript starts at that moment, and what came
--    before it is not a gap.
--
-- 3. caller_app / callee_app. How new each person's open page is: 0 for a page
--    that says nothing (opened before this change), 1 for this one. A page at
--    0 would show nothing and record nothing if recording were turned on
--    during the call, so that is refused towards it.
--
-- Plain columns, no constraint (tests/unit/migration-constraint-ordering.test.js):
-- the call service is the one writer.
-- ============================================================================

ALTER TABLE comms_call ADD COLUMN IF NOT EXISTS recording_on boolean;
ALTER TABLE comms_call ADD COLUMN IF NOT EXISTS recording_on_at timestamptz;
ALTER TABLE comms_call ADD COLUMN IF NOT EXISTS recording_on_by uuid;
ALTER TABLE comms_call ADD COLUMN IF NOT EXISTS caller_app integer NOT NULL DEFAULT 0;
ALTER TABLE comms_call ADD COLUMN IF NOT EXISTS callee_app integer NOT NULL DEFAULT 0;

COMMENT ON COLUMN comms_call.recording_on IS
  'The caller''s choice for this call. NULL: dialled before 16510, the old rule applies.';
COMMENT ON COLUMN comms_call.recording_on_at IS
  'When recording was turned on DURING the call; NULL when it was on from the answer. The transcript starts here.';
COMMENT ON COLUMN comms_call.recording_on_by IS
  'Who turned recording on during the call; plain uuid, no FK, like the other actor columns on this table.';
COMMENT ON COLUMN comms_call.caller_app IS
  'How new the caller''s open page is (0: opened before 16510, 1: G0 of the group calls guide).';
COMMENT ON COLUMN comms_call.callee_app IS
  'How new the page of the person called is, from the answer on; same scale as caller_app.';

-- ============================================================================
-- VERIFY
--   SELECT column_name, data_type, is_nullable, column_default
--     FROM information_schema.columns
--    WHERE table_name = 'comms_call' AND table_schema = current_schema()
--      AND column_name IN ('recording_on','recording_on_at','recording_on_by','caller_app','callee_app');
--   -- five rows; the two *_app columns are NOT NULL DEFAULT 0
--
-- DOWN
--   ALTER TABLE comms_call DROP COLUMN IF EXISTS callee_app;
--   ALTER TABLE comms_call DROP COLUMN IF EXISTS caller_app;
--   ALTER TABLE comms_call DROP COLUMN IF EXISTS recording_on_by;
--   ALTER TABLE comms_call DROP COLUMN IF EXISTS recording_on_at;
--   ALTER TABLE comms_call DROP COLUMN IF EXISTS recording_on;
-- ============================================================================
