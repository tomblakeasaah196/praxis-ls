-- ============================================================================
-- TENANT — 15681 Attendance: missions, suspensions, and a shift put right.
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 0697   attendance_day and its status CHECK
-- 15120  attendance_log.auto_closed_at (the automatic clock-out)
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- 1. Two more things a day can be. Somebody away on a mission read "On Leave",
--    as if they had taken a holiday, and somebody suspended read "Absent", as
--    if they had failed to come when they had been told not to. ON_MISSION and
--    SUSPENDED say what the day was; neither is ever late, absent or charged.
--
-- 2. `reopened_at` / `reopened_by`. A shift the system closed and a manager
--    reopened was closed again by the next one-minute check, because its end
--    time had passed hours ago. The check now counts from the moment a manager
--    set the shift running again. NULL = never corrected by hand.
--
-- The status CHECK is dropped, not rewritten: a constraint added to an existing
-- table by a later migration is what 13791 had to repair (as 14930 did for
-- sanctions). One function writes the column, the nightly reconciler, and it can
-- only write a word from attendance.rules `DAY_STATUSES`; a test holds it to
-- that. No row is rewritten: a past day changes only when it is run again.

ALTER TABLE attendance_day DROP CONSTRAINT IF EXISTS attendance_day_status_check;

COMMENT ON COLUMN attendance_day.status IS
  'PRESENT, LATE, ABSENT, ON_LEAVE, ON_MISSION, SUSPENDED, OFF, WEEKEND or HOLIDAY. Written only by attendance.reconcile, from attendance.rules DAY_STATUSES.';

ALTER TABLE attendance_log ADD COLUMN IF NOT EXISTS reopened_at timestamptz;
ALTER TABLE attendance_log ADD COLUMN IF NOT EXISTS reopened_by uuid;

COMMENT ON COLUMN attendance_log.reopened_at IS
  'When a manager last corrected how this shift ended (took the clock-out off, or entered the right time). The automatic clock-out waits two hours from it. NULL = never.';
COMMENT ON COLUMN attendance_log.reopened_by IS
  'app_user who did. No foreign key: a user id may belong to the live schema while the row is in the test one.';

-- DOWN
-- ALTER TABLE attendance_log DROP COLUMN IF EXISTS reopened_by, DROP COLUMN IF EXISTS reopened_at;
-- UPDATE attendance_day SET status = 'ON_LEAVE' WHERE status = 'ON_MISSION';
-- UPDATE attendance_day SET status = 'OFF' WHERE status = 'SUSPENDED';
-- ALTER TABLE attendance_day ADD CONSTRAINT attendance_day_status_check
--   CHECK (status IN ('PRESENT','LATE','ABSENT','ON_LEAVE','OFF','WEEKEND','HOLIDAY'));
