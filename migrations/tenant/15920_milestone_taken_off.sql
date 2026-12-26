-- ============================================================================
-- TENANT DB: 15920 A stage taken off one file, and what puts it back.
--
-- Depends on: 0310 (dossier, milestone_instance, q_ticket), 0650
-- (milestone_rebaseline_log), 0677 (dossier_itinerary_leg.milestone_instance_id),
-- 13950 (task_milestone). It reads none of them here: the code does.
--
-- WHY. A file opens with every stage its service foresees, and some never happen
-- on it: customs does not ask for an inspection, a client collects the empty
-- container. Owner, 25/12/2026: a stage can be taken off one file with a short
-- reason, it leaves the list for the company and for the client, the shares of
-- the others make 100 again, and one line says who took it off and why, with a
-- button to put it back.
--
-- ── MOVED OUT, NOT MARKED ───────────────────────────────────────────────────
-- About twenty readers list a file's stages: the portal, the tracking page, the
-- dashboards, the late scan, the closing of the file, Praxis AI. A "taken off"
-- mark on milestone_instance would have to be remembered by each of them, and
-- the one that forgot would show a client a stage the company says is not there.
-- The row leaves the table instead, and waits here whole.
--
-- stage   the row as it was, as JSON, so a column added later needs nothing here.
-- links   what pointed at it (tasks, itinerary legs, a client's question, the
--         record of its dates), by table, so putting it back restores them.
--
-- The stage comes back under the id it had, so the key is that id: a stage is on
-- the file or off it, never both, and cannot be taken off twice.
--
-- ── NO FOREIGN KEY ON THE PERSON ────────────────────────────────────────────
-- As in 15070: under TEST the person lives in the LIVE schema, and the name is
-- copied so the line still reads after they have left.
-- ============================================================================

CREATE TABLE IF NOT EXISTS milestone_taken_off (
  milestone_instance_id uuid        PRIMARY KEY,
  dossier_id            uuid        NOT NULL REFERENCES dossier(dossier_id) ON DELETE CASCADE,
  code                  text        NOT NULL,
  label                 text        NOT NULL,
  label_en              text,
  stage                 jsonb       NOT NULL,
  links                 jsonb       NOT NULL DEFAULT '{}'::jsonb,
  reason                text        NOT NULL CHECK (char_length(btrim(reason)) >= 3),
  taken_off_at          timestamptz NOT NULL DEFAULT now(),
  taken_off_by          uuid,
  taken_off_by_name     text
);

COMMENT ON TABLE milestone_taken_off IS
  'Stages taken off one operations file (15920), whole, with the reason and who did it. Putting one back moves it to milestone_instance again under the same id.';

CREATE INDEX IF NOT EXISTS ix_milestone_taken_off_dossier
  ON milestone_taken_off (dossier_id, taken_off_at DESC);

-- DOWN
-- A stage still in here is off its file for good once the table goes: put back
-- the ones that matter first.
-- DROP INDEX IF EXISTS ix_milestone_taken_off_dossier;
-- DROP TABLE IF EXISTS milestone_taken_off;
