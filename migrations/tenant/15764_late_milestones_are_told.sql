-- ============================================================================
-- TENANT DB 15764: a late milestone tells somebody, once (owner, 24/12/2026).
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- The twice-daily scan found the milestones that had become late and wrote an
-- event nobody listened to. It also compared the milestones with themselves a
-- moment earlier, so one that became late because somebody saved the file, and
-- not during the scan, was never found at all.
--
-- ── WHAT CHANGES ────────────────────────────────────────────────────────────
--   1. `milestone_instance.told_health`: what people were last told about this
--      milestone, DELAYED or BREACH_FORECAST. Empty: nothing, or it recovered.
--      The scan tells what differs from it, whoever wrote `health` in between.
--   2. `milestone_rebaseline_log.told_at`: when people were told that the engine
--      moved a promised date by itself (the AUTO_RELEASE policy). The moves made
--      before today are history and are not announced.
--   3. The three alerts: put in charge of a file, a milestone is late, a promised
--      date can no longer be met.
--
-- The milestones late today are told at the first scan, in one message: nobody
-- was ever told of them.
--
-- Rerunnable: every DDL is guarded, and the old moves are marked only by the run
-- that creates the column.
-- ============================================================================

ALTER TABLE milestone_instance ADD COLUMN IF NOT EXISTS told_health text;
COMMENT ON COLUMN milestone_instance.told_health IS
  'What people were last told about this milestone (15764): DELAYED or BREACH_FORECAST, null when nothing is to be said. Written by milestone.late alone.';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = current_schema() AND table_name = 'milestone_rebaseline_log' AND column_name = 'told_at'
  ) THEN
    ALTER TABLE milestone_rebaseline_log ADD COLUMN told_at timestamptz;
    UPDATE milestone_rebaseline_log SET told_at = occurred_at WHERE outcome = 'LOCK_RELEASED';
  END IF;
END $$;
COMMENT ON COLUMN milestone_rebaseline_log.told_at IS
  'When people were told that this move released a promised date (15764). Only LOCK_RELEASED rows are told.';

INSERT INTO event_type (key, module_key, name, description, is_security_critical, is_approvable) VALUES
 ('dossier.in_charge', 'MOD-29', 'Person in charge of a file changed',
  'Somebody was put in charge of an operations file. They are told.', false, false),
 ('milestone.overdue', 'MOD-31', 'Milestone late',
  'The day a milestone was due has passed. The person in charge of the file and the roles in Also Tell are told.', false, false),
 ('milestone.sla_breach_forecast', 'MOD-31', 'Promised date can no longer be met',
  'What is left on a file does not fit before the date it was promised for. The person in charge, the roles in Also Tell and the CEO are told.', false, false)
ON CONFLICT (key) DO NOTHING;

-- DOWN
-- DELETE FROM event_type WHERE key IN ('dossier.in_charge', 'milestone.overdue', 'milestone.sla_breach_forecast');
-- DESTRUCTIVE: forgets who was told what. The next scan of this version tells it all again.
-- ALTER TABLE milestone_rebaseline_log DROP COLUMN IF EXISTS told_at;
-- ALTER TABLE milestone_instance DROP COLUMN IF EXISTS told_health;
