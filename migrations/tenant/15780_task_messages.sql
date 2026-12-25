-- ============================================================================
-- TENANT: 15780 a task given to somebody is said to them in Smart Comms (LED-09).
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 13810  task
-- 0430   comms_message, comms_attachment (13794 attachment_kind, 14010 call_id)
-- 13820  the task.* event vocabulary
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- A task given to a colleague rang a bell and nothing else, in English, with no
-- date and nobody's name on it. The person who gives it now writes to them: a
-- direct message in both languages with the task itself under it, live. The
-- same for a task that is done, changed, given to someone else, or late.
--
-- ── task_notice: THE OUTBOX ──────────────────────────────────────────────────
-- Posting a chat message opens a transaction of its own, so it can only happen
-- after the task's has committed. The row is written WITH the task, sent right
-- after the commit, and swept each minute for whatever did not go (a worker
-- restart, a database hiccup). `dedupe_key` is what makes a telling one telling.
--
-- `rings` is false for the second sender of the same telling: two heads of the
-- company may both write, and the person's phone still rings once.
--
-- ── comms_message.auto ───────────────────────────────────────────────────────
-- What the app wrote by itself, as a kind and its facts, so the sender and the
-- receiver each read it in their own language. `body` keeps the words as the
-- receiver got them, for search, exports and the phone.
--
-- ── task.overdue_told_for ────────────────────────────────────────────────────
-- The due date the doer was last told had passed. Every task already late when
-- this runs is stamped as told: nobody gets a morning of messages about work
-- that was late long before the feature existed.
-- ============================================================================

ALTER TABLE task ADD COLUMN IF NOT EXISTS assigned_by uuid;
ALTER TABLE task ADD COLUMN IF NOT EXISTS overdue_told_for timestamptz;
COMMENT ON COLUMN task.assigned_by IS
  'Who put this task on its assignee''s desk (15780). NULL on a task given before then: read created_by.';
COMMENT ON COLUMN task.overdue_told_for IS
  'The due date its doer was told had passed (15780). A moved due date is a new one, so it differs again.';

UPDATE task SET overdue_told_for = due_at
 WHERE due_at <= now() AND overdue_told_for IS NULL;

CREATE INDEX IF NOT EXISTS ix_task_overdue_untold
  ON task (due_at)
  WHERE is_deleted = false AND assigned_to IS NOT NULL AND status NOT IN ('DONE', 'CANCELLED');

CREATE TABLE IF NOT EXISTS task_notice (
  task_notice_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id        uuid NOT NULL REFERENCES task(task_id) ON DELETE CASCADE,
  kind           text NOT NULL CHECK (char_length(kind) BETWEEN 1 AND 40),
  -- People are identity data, read from the live schema in both modes: no FK,
  -- as costing_request_notice (15766) has none.
  from_user_id   uuid,
  to_user_id     uuid NOT NULL,
  facts          jsonb NOT NULL DEFAULT '{}'::jsonb,
  dedupe_key     text NOT NULL UNIQUE,
  rings          boolean NOT NULL DEFAULT true,
  bell           boolean NOT NULL DEFAULT false,
  chat           boolean NOT NULL DEFAULT false,
  message_id     uuid,
  tries          integer NOT NULL DEFAULT 0,
  claimed_at     timestamptz,
  settled_at     timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_task_notice_unsent ON task_notice (created_at) WHERE settled_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_task_notice_task ON task_notice (task_id, created_at);
COMMENT ON TABLE task_notice IS
  'Who is told what about a task, by bell and by direct message (15780, LED-09). Written with the task, sent after its commit, swept each minute until settled_at.';

-- What was said on a task: a person's own words, or a line the app writes
-- (`auto`: its kind and facts, said in each reader's language).
CREATE TABLE IF NOT EXISTS task_note (
  task_note_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id      uuid NOT NULL REFERENCES task(task_id) ON DELETE CASCADE,
  body         text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 2000),
  auto         jsonb,
  created_by   uuid,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_task_note_task ON task_note (task_id, created_at);
COMMENT ON TABLE task_note IS
  'Notes on a task (15780): the doer''s own words, or a line Praxis writes when it closes the task itself.';

ALTER TABLE comms_message ADD COLUMN IF NOT EXISTS auto jsonb;
COMMENT ON COLUMN comms_message.auto IS
  'A message the app wrote for its sender: { kind, facts } (15780). Read in the reader''s language; NULL for what a person typed, and once they edit it.';

ALTER TABLE comms_attachment ADD COLUMN IF NOT EXISTS task_id uuid;
CREATE INDEX IF NOT EXISTS ix_comms_attachment_task ON comms_attachment (task_id) WHERE task_id IS NOT NULL;

INSERT INTO event_type (key, module_key, name, is_security_critical, is_approvable) VALUES
 ('task.moved',   'MOD-00A', 'Workspace task given to someone else', false, false),
 ('task.overdue', 'MOD-00A', 'Workspace task overdue',               false, false),
 ('task.note_added',   'MOD-00A', 'Note added to a workspace task',       false, false)
ON CONFLICT (key) DO NOTHING;

-- DOWN
-- DELETE FROM event_type WHERE key IN ('task.moved', 'task.overdue', 'task.note_added');
-- DROP INDEX IF EXISTS ix_comms_attachment_task;
-- DELETE FROM comms_attachment WHERE attachment_kind = 'TASK';
-- ALTER TABLE comms_attachment DROP COLUMN IF EXISTS task_id;
-- ALTER TABLE comms_message DROP COLUMN IF EXISTS auto;
-- DROP TABLE IF EXISTS task_note;
-- DROP TABLE IF EXISTS task_notice;
-- DROP INDEX IF EXISTS ix_task_overdue_untold;
-- ALTER TABLE task DROP COLUMN IF EXISTS overdue_told_for;
-- ALTER TABLE task DROP COLUMN IF EXISTS assigned_by;
