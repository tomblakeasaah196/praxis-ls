-- ============================================================================
-- TENANT DB: 15922 The empty container's way back, and its reminders.
--
-- Depends on: 0310 (milestone_instance), 15764 (event_type rows for milestones).
--
-- WHY. The empty container was planned like any other stage, so its day meant
-- nothing: too early for a trip across a border, too late for a delivery next
-- door. Owner, 26/12/2026: the days are agreed file by file with the shipping
-- line, somebody types them on the file, and they count from the day the
-- container leaves the port. With nothing typed there is no deadline.
--
-- The days themselves are on the file, not here: details_json.free_time_empty_days,
-- the number the extra charge simulator counts detention with. One number, typed on
-- the stage or in the file's form, read by both.
--
--   free_from      the day it left the port, when a person had to say so. Empty,
--                  the file's containers or its terminal exit stage say it
--   reminded_on    the last day somebody was reminded, so one scan a day tells it
--
-- The alert goes out 2 days before the last free day, the day before, and on the
-- day itself ("Automatic. Very important."), or as each company sets it.
-- ============================================================================

ALTER TABLE milestone_instance ADD COLUMN IF NOT EXISTS free_from date;
ALTER TABLE milestone_instance ADD COLUMN IF NOT EXISTS reminded_on date;

COMMENT ON COLUMN milestone_instance.free_from IS
  'The day the container left the port, typed by a person (15922). Empty: read from the file''s containers, else from its terminal exit stage.';
COMMENT ON COLUMN milestone_instance.reminded_on IS
  'The last day the person in charge was reminded of the last free day (15922). Written by milestone.reminders alone.';

INSERT INTO event_type (key, module_key, name, description, is_security_critical, is_approvable) VALUES
 ('milestone.empty_due', 'MOD-31', 'Empty container due back',
  'The last day before the shipping line charges for an empty container is near. The person in charge of the file is told.', false, false)
ON CONFLICT (key) DO NOTHING;

-- DOWN
-- DELETE FROM event_type WHERE key = 'milestone.empty_due';
-- DESTRUCTIVE: forgets the days a person said the containers left the port.
-- ALTER TABLE milestone_instance DROP COLUMN IF EXISTS reminded_on;
-- ALTER TABLE milestone_instance DROP COLUMN IF EXISTS free_from;

