-- ============================================================================
-- TENANT: 15790 a task Praxis gives to a team, and the first to take it (LED-09).
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 13810  task
-- 15780  task_notice, task_note, task.assigned_by, task.overdue_told_for
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- A website request was put on ONE desk, the head of the company's, and the two
-- people who could answer it were never asked. It is now asked of everybody who
-- may work on leads, and it belongs to the first who takes it.
--
-- ── task_offer ───────────────────────────────────────────────────────────────
-- Who was asked. The task has no `assigned_to` until one of them takes it; the
-- rows stay after that, so the others can still open what they were sent and
-- read who has it.
--
-- ── task.auto_kind, task.auto_facts ──────────────────────────────────────────
-- Which automatic task it is (packages/shared/schemas/workspace-task.js
-- AUTO_KINDS) and what it says about its record: the service, the route, who to
-- call. NULL on every task a person made. `created_by` cannot be NULL, so an
-- automatic task carries the first of the people it comes from there, and
-- nothing reads it as "made by them": every reader asks `auto_kind` first.
--
-- ── WHAT IS ALREADY OPEN ─────────────────────────────────────────────────────
-- A lead's open "Answer ... request" step becomes one of these, on the desk it
-- is on. The sweep then closes the ones whose prospect was already written to.
-- They are stamped as reminded, so nobody gets a morning of alerts about work
-- that was late before this existed. Their title now says which company it is,
-- in the words lead.step-words.js knows, so it still reads in both languages.
-- ============================================================================

ALTER TABLE task ADD COLUMN IF NOT EXISTS auto_kind text;
ALTER TABLE task ADD COLUMN IF NOT EXISTS auto_facts jsonb;
ALTER TABLE task ADD COLUMN IF NOT EXISTS team_reminded_at timestamptz;
COMMENT ON COLUMN task.auto_kind IS
  'Which automatic task this is (15790): LEAD_NEW, ENQUIRY, QUOTATION_ACCEPTED, PAYMENT_PROOF, CLIENT_DOCUMENT; or LEAD_STEP, a next step Praxis set on a lead. NULL when a person made it.';
COMMENT ON COLUMN task.auto_facts IS
  'What an automatic task says about its record, in both languages where they differ (15790). Read by the description, the chat card and the messages.';
COMMENT ON COLUMN task.team_reminded_at IS
  'When its team, and the head of the company for a lead, were told it is still waiting (15790). Once.';

CREATE TABLE IF NOT EXISTS task_offer (
  task_id    uuid NOT NULL REFERENCES task(task_id) ON DELETE CASCADE,
  -- People are identity data, read from the live schema in both modes: no FK, as task_notice.
  user_id    uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (task_id, user_id)
);
CREATE INDEX IF NOT EXISTS ix_task_offer_user ON task_offer (user_id);
COMMENT ON TABLE task_offer IS
  'Who an automatic task was asked of (15790, LED-09). It is nobody''s until the first of them takes it.';

CREATE INDEX IF NOT EXISTS ix_task_auto_open ON task (auto_kind, entity_type, entity_id)
  WHERE auto_kind IS NOT NULL AND is_deleted = false AND status NOT IN ('DONE', 'CANCELLED');

UPDATE task t SET auto_kind = 'LEAD_NEW', team_reminded_at = now(),
       title = CASE WHEN btrim(COALESCE(l.company_name, '')) = '' THEN t.title ELSE left(
         CASE WHEN t.title IN ('Answer website request', 'Répondre à la demande du site web') THEN 'Answer the website request from '
              WHEN t.title IN ('Answer portal request', 'Répondre à la demande du portail')   THEN 'Answer the portal request from '
              ELSE 'Answer the request from ' END || btrim(l.company_name), 300) END
  FROM lead l
 WHERE t.entity_type = 'lead' AND l.lead_id = t.entity_id AND t.auto_kind IS NULL AND t.is_deleted = false
   AND t.status NOT IN ('DONE', 'CANCELLED')
   AND t.title IN ('Answer website request', 'Répondre à la demande du site web',
                   'Answer portal request', 'Répondre à la demande du portail',
                   'Answer request', 'Répondre à la demande');

INSERT INTO event_type (key, module_key, name, is_security_critical, is_approvable) VALUES
 ('task.offered', 'MOD-00A', 'Workspace task for a team to take', false, false),
 ('task.taken',   'MOD-00A', 'Workspace task taken',              false, false),
 ('task.waiting', 'MOD-00A', 'Workspace task still waiting',      false, false)
ON CONFLICT (key) DO NOTHING;

-- DOWN
-- DELETE FROM event_type WHERE key IN ('task.offered', 'task.taken', 'task.waiting');
-- DROP INDEX IF EXISTS ix_task_auto_open;
-- DROP TABLE IF EXISTS task_offer;
-- ALTER TABLE task DROP COLUMN IF EXISTS team_reminded_at;
-- ALTER TABLE task DROP COLUMN IF EXISTS auto_facts;
-- ALTER TABLE task DROP COLUMN IF EXISTS auto_kind;
