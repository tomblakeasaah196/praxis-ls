-- ============================================================================
-- TENANT DB: 15921 A note on a stage, for the team.
--
-- Depends on: 0310 (milestone_instance), 10703 (public_progress_note).
--
-- WHY. The only note a stage could carry was the one the client reads. Owner,
-- 25/12/2026: one Note button, the note stays with the team unless "Show to the
-- client" is ticked, and unticking it takes it off the client's portal.
--
-- One note, in one of two columns: public_progress_note when the client may read
-- it, team_note when not. The client portal and the public tracking page read the
-- first and never the second, so a note cannot reach a client by being forgotten.
-- ============================================================================

ALTER TABLE milestone_instance ADD COLUMN IF NOT EXISTS team_note text;

COMMENT ON COLUMN milestone_instance.team_note IS
  'The stage''s note while only the team may read it (15921). Shown to the client, the same note is in public_progress_note instead, and this is empty.';

-- DOWN
-- ALTER TABLE milestone_instance DROP COLUMN IF EXISTS team_note;
