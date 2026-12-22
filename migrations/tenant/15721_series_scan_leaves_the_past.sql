-- ============================================================================
-- TENANT: 15721 the past occurrences of a repeat leave the every-minute scan.
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 13840   recurrence_rule, recurrence_series_id, recurrence_cursor_at and the
--         two partial indexes replaced here
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- A repeating row creates one occurrence, when its own date comes, and that one
-- creates the next. 13840 looked at a row again when the occurrence it had
-- created fell due: it computed the same date, lost the insert and matched again
-- the minute after, for good. The scan takes the 200 oldest first, so about 200
-- past occurrences would have stopped every new one, and its reminders.
--
-- tasks.repo.listSpawnDue* now reads only rows that have created nothing yet.
--
-- ── WHAT IT DOES ────────────────────────────────────────────────────────────
-- 1. Two partial indexes that hold those rows and no others, so the scan costs
--    one row per live series however long its history. The old two are dropped:
--    nothing reads them any more.
-- 2. A repeat added by EDITING a saved task or event never got a series id, so
--    the one-per-date rule (ux_*_series_occurrence) did not protect it. It gets
--    its own, as a repeat chosen at creation always did.
--
-- No reminder is written, armed or stamped here, so nobody can receive one
-- because of this file. A series that had been held back catches up one
-- occurrence a minute, and a reminder whose moment has gone stays silent.
--
-- Rerunnable: every statement is guarded, and a second run finds no row left.
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_task_series_to_spawn
  ON task (due_at)
  WHERE recurrence_rule IS NOT NULL AND is_deleted = false AND recurrence_cursor_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_calendar_event_series_to_spawn
  ON calendar_event (start_at)
  WHERE recurrence_rule IS NOT NULL AND is_deleted = false AND recurrence_cursor_at IS NULL;

DROP INDEX IF EXISTS idx_task_recurrence_due;
DROP INDEX IF EXISTS idx_calendar_event_recurrence_due;

UPDATE task SET recurrence_series_id = task_id
 WHERE recurrence_rule IS NOT NULL AND recurrence_series_id IS NULL;
UPDATE calendar_event SET recurrence_series_id = calendar_event_id
 WHERE recurrence_rule IS NOT NULL AND recurrence_series_id IS NULL;

COMMENT ON COLUMN task.recurrence_cursor_at IS
  'The occurrence this row has created. NULL until it has, which is what the spawn scan reads (15721): a row creates one, and that one carries the series on. Set even when the insert loses the unique-index race.';
COMMENT ON COLUMN calendar_event.recurrence_cursor_at IS
  'The occurrence this row has created. NULL until it has. Same mechanism as task.recurrence_cursor_at; see that column.';

-- ============================================================================
-- VERIFY
--   -- What the next scan will read: one row per live series at most (a handful)
--   SELECT count(*) FROM task WHERE recurrence_rule IS NOT NULL AND is_deleted = false
--      AND recurrence_cursor_at IS NULL AND due_at <= now();
--   -- No repeat without a series (expect 0, and the same on calendar_event):
--   SELECT count(*) FROM task WHERE recurrence_rule IS NOT NULL AND recurrence_series_id IS NULL;
--
-- DOWN (the series ids stay: the code before it reads them the same way)
--   CREATE INDEX IF NOT EXISTS idx_task_recurrence_due
--     ON task (COALESCE(recurrence_cursor_at, due_at))
--     WHERE recurrence_rule IS NOT NULL AND is_deleted = false AND due_at IS NOT NULL;
--   CREATE INDEX IF NOT EXISTS idx_calendar_event_recurrence_due
--     ON calendar_event (COALESCE(recurrence_cursor_at, start_at))
--     WHERE recurrence_rule IS NOT NULL AND is_deleted = false;
--   DROP INDEX IF EXISTS idx_task_series_to_spawn;
--   DROP INDEX IF EXISTS idx_calendar_event_series_to_spawn;
-- ============================================================================
