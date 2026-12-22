-- ============================================================================
-- TENANT: 15720 a "minutes before" reminder has a time to ring at.
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 13810   task, calendar_event
-- 13890   workspace_reminder
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- LIVE, 22/12/2026: 16 of 16 event reminders and 12 of 12 task reminders set as
-- "N minutes before" had never rung. 13890 stored the minutes and required
-- `remind_at` to be empty beside them (its num_nulls CHECK), while the sweep
-- rings a row by `remind_at` alone. Only a repeating record's next occurrence
-- was ever given the time. From this release tasks.repo.armReminders writes it
-- on every create, edit and move; this file lets it, and does it once for the
-- rows saved before.
--
-- ── WHAT IT DOES ────────────────────────────────────────────────────────────
-- 1. Drops the CHECK that a row holds minutes OR an instant. Not replaced: no
--    constraint may be added to an existing table above 13791
--    (tests/unit/migration-constraint-ordering.test.js). The validator and
--    tasks.service.resolveReminderRows already refuse a reminder with neither.
-- 2. An "every occurrence" reminder is a template and never rings; its
--    occurrence gets a row of its own, as the code now writes it.
-- 3. Gives a ring time to the reminders whose moment is STILL AHEAD, on a
--    record that is not deleted, done or cancelled. A reminder whose moment has
--    gone keeps an empty `remind_at` and stays silent: nobody receives the old
--    ones. It is armed when its record is next moved.
--
-- The rule is reminder-time.js's: a task counts back from due_at, an event from
-- start_at, an all-day event from 08:00 on the company's clock (hr.timezone,
-- Africa/Douala when unset or unreadable).
--
-- Rerunnable: a second run arms only rows still without a time, so it also
-- catches any saved by the old code while the deploy was rolling.
-- ============================================================================

-- DESTRUCTIVE: DROP CONSTRAINT: a relative reminder now holds its minutes and its ring time; the service enforces the rest. No data changes.
ALTER TABLE workspace_reminder DROP CONSTRAINT IF EXISTS workspace_reminder_check;

COMMENT ON COLUMN workspace_reminder.reminder_minutes IS
  'Relative preset (minutes before the owner due/start). NULL on a reminder at a chosen time.';
COMMENT ON COLUMN workspace_reminder.remind_at IS
  'The instant it rings. Chosen by the author, or worked out from the owner date and reminder_minutes by tasks.repo.armReminders (15720). NULL = silent: a series template, or a relative reminder whose moment had passed when it was written.';

INSERT INTO workspace_reminder (
  owner_type, owner_id, reminder_minutes, reminder_sent_at, ordinal, label, email, scope, created_by, updated_by
)
SELECT s.owner_type, s.owner_id, s.reminder_minutes, s.reminder_sent_at, s.ordinal, s.label, s.email, 'this', s.created_by, s.updated_by
  FROM workspace_reminder s
 WHERE s.scope = 'series' AND s.reminder_minutes IS NOT NULL AND s.is_deleted = false
   AND NOT EXISTS (
     SELECT 1 FROM workspace_reminder o
      WHERE o.owner_type = s.owner_type AND o.owner_id = s.owner_id AND o.ordinal = s.ordinal
        AND o.scope = 'this' AND o.is_deleted = false)
ON CONFLICT DO NOTHING;

WITH tz AS (
  SELECT COALESCE(
           (SELECT z.name FROM pg_timezone_names z
             WHERE z.name = (SELECT s.value #>> '{}' FROM setting s WHERE s.section = 'hr' AND s.key = 'timezone')
             LIMIT 1),
           'Africa/Douala') AS name
),
owner AS (
  SELECT 'task' AS owner_type, t.task_id AS owner_id, t.due_at AS counts_from
    FROM task t
   WHERE t.is_deleted = false AND t.status NOT IN ('DONE', 'CANCELLED')
  UNION ALL
  SELECT 'calendar_event', e.calendar_event_id,
         CASE WHEN e.all_day
              THEN ((e.start_at AT TIME ZONE tz.name)::date + time '08:00') AT TIME ZONE tz.name
              ELSE e.start_at END
    FROM calendar_event e CROSS JOIN tz
   WHERE e.is_deleted = false
)
UPDATE workspace_reminder r
   SET remind_at = o.counts_from - make_interval(mins => r.reminder_minutes), updated_at = now()
  FROM owner o
 WHERE o.owner_type = r.owner_type AND o.owner_id = r.owner_id
   AND r.is_deleted = false AND r.scope = 'this'
   AND r.reminder_minutes IS NOT NULL AND r.remind_at IS NULL AND r.reminder_sent_at IS NULL
   AND o.counts_from - make_interval(mins => r.reminder_minutes) > now();

-- The task panel shows when its reminder goes off from the task's own copy.
UPDATE task t SET remind_at = r.remind_at
  FROM workspace_reminder r
 WHERE r.owner_type = 'task' AND r.owner_id = t.task_id AND r.ordinal = 1 AND r.scope = 'this' AND r.is_deleted = false
   AND r.reminder_minutes IS NOT NULL AND r.remind_at > now() AND r.reminder_sent_at IS NULL
   AND t.remind_at IS DISTINCT FROM r.remind_at;
UPDATE calendar_event e SET remind_at = r.remind_at
  FROM workspace_reminder r
 WHERE r.owner_type = 'calendar_event' AND r.owner_id = e.calendar_event_id AND r.ordinal = 1 AND r.scope = 'this' AND r.is_deleted = false
   AND r.reminder_minutes IS NOT NULL AND r.remind_at > now() AND r.reminder_sent_at IS NULL
   AND e.remind_at IS DISTINCT FROM r.remind_at;

-- ============================================================================
-- VERIFY
--   -- No reminder that is still to come is left silent (expect 0 rows):
--   SELECT r.workspace_reminder_id FROM workspace_reminder r
--     LEFT JOIN task t ON r.owner_type = 'task' AND t.task_id = r.owner_id
--     LEFT JOIN calendar_event e ON r.owner_type = 'calendar_event' AND e.calendar_event_id = r.owner_id
--    WHERE r.is_deleted = false AND r.scope = 'this' AND r.remind_at IS NULL AND r.reminder_sent_at IS NULL
--      AND ((t.is_deleted = false AND t.status NOT IN ('DONE', 'CANCELLED')
--            AND t.due_at - make_interval(mins => r.reminder_minutes) > now())
--        OR (e.is_deleted = false AND NOT e.all_day
--            AND e.start_at - make_interval(mins => r.reminder_minutes) > now()));
--   -- Nothing old is waiting to ring (expect 0 a minute after the deploy):
--   SELECT count(*) FROM workspace_reminder
--    WHERE is_deleted = false AND reminder_sent_at IS NULL AND remind_at < now() - interval '5 minutes';
--
-- DOWN (with the code from before it: that code cannot ring a relative row)
--   UPDATE workspace_reminder o SET is_deleted = true
--     FROM workspace_reminder s
--    WHERE s.owner_type = o.owner_type AND s.owner_id = o.owner_id AND s.ordinal = o.ordinal
--      AND s.scope = 'series' AND s.is_deleted = false
--      AND o.scope = 'this' AND o.reminder_minutes IS NOT NULL AND o.is_deleted = false;
--   UPDATE workspace_reminder SET remind_at = NULL WHERE reminder_minutes IS NOT NULL;
--   UPDATE task SET remind_at = NULL WHERE reminder_minutes IS NOT NULL;
--   UPDATE calendar_event SET remind_at = NULL WHERE reminder_minutes IS NOT NULL;
--   ALTER TABLE workspace_reminder ADD CONSTRAINT workspace_reminder_check
--     CHECK (num_nulls(reminder_minutes, remind_at) = 1);
-- ============================================================================
