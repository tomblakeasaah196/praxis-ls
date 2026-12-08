-- ============================================================================
-- TENANT — 15070 The history of a file's committed delivery date.
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 0310  dossier, milestone_instance
-- 0650  milestone_rebaseline_log (the neighbour this table is NOT: that log
--       records every forecast the ENGINE moved; this one records the promise a
--       PERSON changed)
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- Owner, 08/12/2026, on the Milestones screen: "can we have access to the date of
-- the delivery first of all, so we edit it?" The committed date is the SLA stage's
-- `planned_due`, stamped from `dossier.promised_delivery_date` when the file
-- opened. It could be edited only on the file's own form, and editing it there
-- did not move the chain at all (milestone.schedule takes the locked stage's
-- stamped date over the file's new one).
--
-- Moving a promise made to a client is a decision, so it leaves a record a person
-- can read on the screen: the date before, the date after, why, who and when.
-- The audit trail carries the same fact for a reviewer; this table is what the
-- screen reads, so history never depends on parsing audit rows.
--
-- ── NO FOREIGN KEY ON THE PERSON ────────────────────────────────────────────
-- `changed_by` is a plain uuid and the name is copied beside it. A
-- REFERENCES app_user(user_id) would raise 23503 under TEST, where identity lives
-- in the LIVE schema (src/shared/events/emit.js resolveActorId), and a name copied
-- at write time is what the history shows even after the person has left.
--
-- Plain table, new in this file: nothing here rides a constraint on an older one
-- above 13791 (tests/unit/migration-constraint-ordering.test.js).

CREATE TABLE IF NOT EXISTS milestone_commitment_change (
  milestone_commitment_change_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dossier_id            uuid NOT NULL REFERENCES dossier(dossier_id) ON DELETE CASCADE,
  milestone_instance_id uuid REFERENCES milestone_instance(milestone_instance_id) ON DELETE SET NULL,
  occurred_at           timestamptz NOT NULL DEFAULT now(),
  old_date              date,
  new_date              date NOT NULL,
  -- Required when the change is made on the Milestones screen; empty when it
  -- arrives from the file's own form, which has never asked for one.
  reason                text,
  -- MILESTONES: the Change Date box. FILE_FORM: the date field on the file's form.
  -- AI: Praxis AI, after the person confirmed it.
  source                text NOT NULL DEFAULT 'MILESTONES'
                          CHECK (source IN ('MILESTONES', 'FILE_FORM', 'AI')),
  changed_by            uuid,
  changed_by_name       text
);

CREATE INDEX IF NOT EXISTS ix_milestone_commitment_change_dossier
  ON milestone_commitment_change (dossier_id, occurred_at DESC);

-- DOWN
-- The table only holds the screen's history; the dates themselves live on the
-- dossier and the SLA stage, so dropping it loses the "why" and nothing else.
-- DROP INDEX IF EXISTS ix_milestone_commitment_change_dossier;
-- DROP TABLE IF EXISTS milestone_commitment_change;
