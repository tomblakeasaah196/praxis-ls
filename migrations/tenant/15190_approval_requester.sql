-- Who raised an approval, recorded on the approval itself.
--
-- Until now "the requester" (the person told when their request is approved or
-- rejected, and the person maker-checker keeps from deciding it) was worked out
-- on every read as the earliest attributed actor in event_log for the record.
-- That guess fails in two ways that both lose a notification:
--   * it is NULL when the event was logged without an actor (a module that
--     opens its chain directly, or a TEST write whose actor did not survive
--     the cross-schema guard), so nobody is told the outcome;
--   * it is whoever touched the record first, not whoever asked for the
--     decision.
--
-- requested_by is set when the chain opens, from the person who submitted, and
-- copied onto every later step of the same chain. It is a plain uuid with no
-- foreign key: identity rows live in the live schema while TEST approvals live
-- in sandbox, which is the FK trap emit.js documents.

ALTER TABLE approval_task
  ADD COLUMN IF NOT EXISTS requested_by uuid;

COMMENT ON COLUMN approval_task.requested_by IS
  'The person who raised this approval (15190). Notified of the outcome; cannot decide it (maker-checker). NULL only for system-raised approvals.';

-- Existing approvals keep the answer they had: the earliest attributed actor.
UPDATE approval_task t
   SET requested_by = (
         SELECT el.actor_user_id FROM event_log el
          WHERE el.entity_ref = t.entity_ref AND el.actor_user_id IS NOT NULL
          ORDER BY el.created_at ASC LIMIT 1)
 WHERE t.requested_by IS NULL;

CREATE INDEX IF NOT EXISTS ix_approval_task_requested_by
  ON approval_task (requested_by) WHERE requested_by IS NOT NULL;

-- Every approval on the Approvals list (owner, 10/12/2026). A decision a module
-- takes on its own screen (a salary advance, a client change request, a held
-- punch, a portal payment proof) now opens an approval_task too, with no
-- workflow behind it. The list shows it, Awaiting Me shows it, the approvers
-- are told, and its row opens the record, where the decision is made.
--   decision_label  what is being decided ("Salary advance request"), shown as
--                   the stage where a chain would show its workflow name.
--   decide_action   the grant on module_key that decides it, when that is not
--                   `approve` (a portal payment proof is decided with `edit`):
--                   the list shows the row to holders of THAT grant.
--   open_url        where Open takes the decider, when the record's own type
--                   has no page of its own (a change request opens its client).
ALTER TABLE approval_task
  ADD COLUMN IF NOT EXISTS decision_label text,
  ADD COLUMN IF NOT EXISTS decide_action text,
  ADD COLUMN IF NOT EXISTS open_url text;

-- Reminders (owner, 10/12/2026): an approval undecided after 24 hours reminds
-- its approvers once; after 48 hours the CEO is told it is stuck, once.
ALTER TABLE approval_task
  ADD COLUMN IF NOT EXISTS reminded_at timestamptz,
  ADD COLUMN IF NOT EXISTS escalated_at timestamptz;

CREATE INDEX IF NOT EXISTS ix_approval_task_pending_age
  ON approval_task (created_at) WHERE status = 'PENDING';

-- DOWN
-- DROP INDEX IF EXISTS ix_approval_task_pending_age;
-- DROP INDEX IF EXISTS ix_approval_task_requested_by;
-- ALTER TABLE approval_task
--   DROP COLUMN IF EXISTS escalated_at,
--   DROP COLUMN IF EXISTS reminded_at,
--   DROP COLUMN IF EXISTS open_url,
--   DROP COLUMN IF EXISTS decide_action,
--   DROP COLUMN IF EXISTS decision_label,
--   DROP COLUMN IF EXISTS requested_by;
