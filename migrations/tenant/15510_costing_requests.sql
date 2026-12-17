-- ============================================================================
-- TENANT: 15510 costing requests: Sales asks Operations to price a prospect's
-- request, and the costing waits on the request until the file opens (ENG-04).
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 0320   costing (dossier_id NOT NULL)
-- 14511  quote_request.stage, quote_request.lead_id, quote_request.dossier_id
-- task, app_user, lead
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- Review meeting 09/12/2026 and owner decisions Q3, Q5, Q6, Q9, Q10 (16/12)
-- and 17/12/2026:
--
--   1. Sales asks for a costing FROM THE REQUEST on the lead. Operations price
--      it in a Costing Requests queue under Costing and never open Leads.
--   2. A request has a deadline (a task with a reminder), watchers, and goes
--      to Operations as a team or to a named officer; any officer can be
--      assigned from the queue.
--   3. Operations give back a FULL costing, priced in the ordinary Costing
--      editor with no operations file yet (the "scratch pad" of the meeting).
--      A prospect is never given a file just to be priced, so the Control
--      Tower never counts one.
--   4. When the request is won, the file opens with what the request already
--      holds and the costing attaches to it: nothing is retyped.
--   5. The request carries the service type's file fields (`file_details`),
--      required when Request Costing is sent and handed to the file on the win.
--
-- ── THE 13791 RULE ───────────────────────────────────────────────────────────
-- `costing` and `quote_request` already exist, so they gain PLAIN columns only
-- (tests/unit/migration-constraint-ordering.test.js). What would have been a
-- CHECK or a foreign key is held by the services and said where each column is
-- declared:
--   costing.quote_request_id   the request a file-less costing prices; the
--                              costing service writes it only from a costing
--                              request, and the win moves the costing to the
--                              file. A costing has a file, a request, or both.
--   quote_request.file_details the service type's file fields, keyed as the
--                              form keys them; validated by the shipment
--                              details engine (shipment_details.applyValues).
-- `costing_request` is NEW, so it carries its own constraints.
-- Dropping NOT NULL is not a constraint in pg_constraint, so 13791 ignores it.
-- ============================================================================

-- A costing may now price a request before any file exists.
ALTER TABLE costing ALTER COLUMN dossier_id DROP NOT NULL;
ALTER TABLE costing ADD COLUMN IF NOT EXISTS quote_request_id uuid;

COMMENT ON COLUMN costing.quote_request_id IS
  'The request this costing prices (15510). Set when Operations price a costing request; a costing with no file has one. The win opens the file and sets dossier_id; this column stays as the record of where it came from. No FK (13791): the costing service is the only writer.';

-- One live costing per request while it has no file, as one per file once it does.
CREATE UNIQUE INDEX IF NOT EXISTS uq_costing_one_live_per_request
  ON costing (quote_request_id)
  WHERE quote_request_id IS NOT NULL AND dossier_id IS NULL AND status <> 'REJECTED';

ALTER TABLE quote_request ADD COLUMN IF NOT EXISTS file_details jsonb NOT NULL DEFAULT '{}'::jsonb;

COMMENT ON COLUMN quote_request.file_details IS
  'The service type''s file fields for this request, keyed as the service type form keys them (15510). Required fields are enforced when a costing is requested; the win opens the file with them. Validated by shipment_details.applyValues, not by a CHECK (13791).';

CREATE TABLE IF NOT EXISTS costing_request (
  costing_request_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quote_request_id   uuid NOT NULL REFERENCES quote_request(quote_request_id) ON DELETE CASCADE,
  lead_id            uuid REFERENCES lead(lead_id) ON DELETE SET NULL,
  status             text NOT NULL DEFAULT 'OPEN'
                       CHECK (status IN ('OPEN', 'IN_PROGRESS', 'PRICED', 'CANCELLED')),
  note               text CHECK (note IS NULL OR length(note) <= 2000),
  due_at             timestamptz NOT NULL,
  requested_by       uuid REFERENCES app_user(user_id),
  -- NULL = the Operations team: anyone who may price costings sees it as New.
  assigned_to        uuid REFERENCES app_user(user_id),
  watcher_ids        uuid[] NOT NULL DEFAULT '{}'::uuid[],
  -- The deadline, on the assignee's desk with a reminder (a workspace task).
  task_id            uuid REFERENCES task(task_id) ON DELETE SET NULL,
  costing_id         uuid REFERENCES costing(costing_id) ON DELETE SET NULL,
  priced_at          timestamptz,
  priced_by          uuid REFERENCES app_user(user_id),
  cancelled_at       timestamptz,
  cancelled_by       uuid REFERENCES app_user(user_id),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'PRICED' OR (costing_id IS NOT NULL AND priced_at IS NOT NULL))
);

-- One live ask per request: asking again while one is open is a mistake.
CREATE UNIQUE INDEX IF NOT EXISTS uq_costing_request_one_live
  ON costing_request (quote_request_id)
  WHERE status IN ('OPEN', 'IN_PROGRESS');

-- The queue reads by status and deadline; the lead's record by its request.
CREATE INDEX IF NOT EXISTS ix_costing_request_queue ON costing_request (status, due_at);
CREATE INDEX IF NOT EXISTS ix_costing_request_lead ON costing_request (lead_id);
CREATE INDEX IF NOT EXISTS ix_costing_request_assignee ON costing_request (assigned_to) WHERE assigned_to IS NOT NULL;

COMMENT ON TABLE costing_request IS
  'Sales asks Operations to price a request (15510, ENG-04). OPEN until an officer starts a costing, IN_PROGRESS while it is priced, PRICED when the officer sends it back to Sales, or CANCELLED by Sales. The deadline is a workspace task with a reminder.';

-- DOWN
-- DROP TABLE IF EXISTS costing_request;
-- ALTER TABLE quote_request DROP COLUMN IF EXISTS file_details;
-- DROP INDEX IF EXISTS uq_costing_one_live_per_request;
-- -- A costing still without a file has nowhere to go: remove those first.
-- DELETE FROM costing WHERE dossier_id IS NULL;
-- ALTER TABLE costing DROP COLUMN IF EXISTS quote_request_id;
-- ALTER TABLE costing ALTER COLUMN dossier_id SET NOT NULL;
