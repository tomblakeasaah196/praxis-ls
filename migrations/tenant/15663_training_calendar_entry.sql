-- ============================================================================
-- TENANT: 15663 a training session has an entry in the calendar.
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 0360/0702  training
-- 13810      calendar_event
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- Staff booked on a session were never told, and nothing went in their
-- calendar (Empower QA HIR-24). Each session now has one entry whose guests are
-- the people booked and the trainer; this column is which one, so moving or
-- cancelling the session moves or removes the entry everybody sees.
--
-- A plain column, with no foreign key: no constraint may be added to an existing
-- table above 13791 (tests/unit/migration-constraint-ordering.test.js). Entries
-- are only ever switched off, never removed, so the link cannot dangle.
--
-- ── VERIFY ──────────────────────────────────────────────────────────────────
-- SELECT status, count(*), count(calendar_event_id) FROM training GROUP BY 1;
-- ============================================================================

ALTER TABLE training
  ADD COLUMN IF NOT EXISTS calendar_event_id uuid;

CREATE INDEX IF NOT EXISTS ix_training_calendar_event ON training(calendar_event_id) WHERE calendar_event_id IS NOT NULL;

COMMENT ON COLUMN training.calendar_event_id IS
  'The calendar entry this session has, once somebody with an account is booked on it (15663).';

-- DOWN:
-- DROP INDEX IF EXISTS ix_training_calendar_event;
-- ALTER TABLE training DROP COLUMN IF EXISTS calendar_event_id;
