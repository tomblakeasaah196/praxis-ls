-- Clock reminders and the automatic clock-out (Configure review 09/12/2026,
-- tracker rows TIM-01, TIM-02, TIM-03).
--
-- 1. attendance_log.auto_closed_at: set when the system, not the person, closed
--    an open shift (about two hours after the person's end time, at their last
--    recorded activity). NULL for every shift a person or a manager closed. The
--    attendance log shows it as an "Auto Closed" tag; a manager's Reopen and
--    the employee's own Undo clear it, because the shift is then running again.
--
-- 2. attendance_reminder: one row per person, per day, per kind of reminder.
--    The table is how a once-a-minute sweep stays silent about a reminder it
--    already sent, and how "Still Working" is remembered:
--      CLOCK_IN   sent at the person's start time, once a day.
--      CLOCK_OUT  sent at their end time; "Still Working" sets snoozed_until,
--                 and the sweep sends again when the snooze has run out.
--    (employee_id, kind, work_date) is unique, so two workers racing for the
--    same minute cannot both send.

ALTER TABLE attendance_log
  ADD COLUMN IF NOT EXISTS auto_closed_at timestamptz;

COMMENT ON COLUMN attendance_log.auto_closed_at IS
  'Set when the system closed this shift automatically (15120). clock_out_at then holds the person''s last recorded activity, not a punch.';

CREATE INDEX IF NOT EXISTS ix_attendance_log_auto_closed
  ON attendance_log (auto_closed_at) WHERE auto_closed_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS attendance_reminder (
  attendance_reminder_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id    uuid NOT NULL REFERENCES employee(employee_id) ON DELETE CASCADE,
  kind           text NOT NULL CHECK (kind IN ('CLOCK_IN','CLOCK_OUT')),
  -- The local date of the working day the reminder belongs to, in the person's
  -- own time zone. For a clock-out it is the day the shift started.
  work_date      date NOT NULL,
  attendance_id  uuid REFERENCES attendance_log(attendance_id) ON DELETE SET NULL,
  first_sent_at  timestamptz NOT NULL DEFAULT now(),
  last_sent_at   timestamptz NOT NULL DEFAULT now(),
  sends          integer NOT NULL DEFAULT 1,
  -- "Still Working": no reminder until this moment.
  snoozed_until  timestamptz,
  devices_reached integer NOT NULL DEFAULT 0,
  UNIQUE (employee_id, kind, work_date)
);

CREATE INDEX IF NOT EXISTS ix_attendance_reminder_day
  ON attendance_reminder (work_date);

-- DOWN
-- DROP TABLE IF EXISTS attendance_reminder;
-- DROP INDEX IF EXISTS ix_attendance_log_auto_closed;
-- ALTER TABLE attendance_log DROP COLUMN IF EXISTS auto_closed_at;
