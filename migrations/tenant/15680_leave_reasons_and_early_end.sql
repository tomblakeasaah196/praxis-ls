-- ============================================================================
-- TENANT — 15680 A refused leave says why, and leave can end early.
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 0696   leave_request.days, leave_ledger
-- 14970  leave_request.cancel_note, cancelled_by
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- 1. `decision_note`. A leave refused in Approvals carried its reason on the
--    approval task and nowhere else, and the Leave screen asked for none, so
--    the employee saw "Rejected" and never why. The reason now lives on the
--    request, which is what My HR reads.
--
-- 2. `booked_ends_on` / `booked_days`. Cancelling leave part-way gave EVERY day
--    back, the days already taken included. It now ends the leave the day before
--    and returns only what is left, so `ends_on` and `days` move. These two keep
--    what was approved, so the record still says "approved to Friday, ended
--    Wednesday" rather than quietly rewriting the approval. NULL = never cut.
--
-- Old rows keep NULL in all three. No backfill: the reasons already written on
-- approval tasks are copied where the task names one, because an employee asking
-- today why last month's leave was refused deserves the answer that exists.

ALTER TABLE leave_request ADD COLUMN IF NOT EXISTS decision_note  text;
ALTER TABLE leave_request ADD COLUMN IF NOT EXISTS booked_ends_on date;
ALTER TABLE leave_request ADD COLUMN IF NOT EXISTS booked_days    numeric(6,2);

COMMENT ON COLUMN leave_request.decision_note IS
  'Why the request was refused (or what the approver said when granting it). Read by the employee in My HR.';
COMMENT ON COLUMN leave_request.booked_ends_on IS
  'The last day as approved, when the leave was later ended early (ends_on then holds the last day taken). NULL = never ended early.';
COMMENT ON COLUMN leave_request.booked_days IS
  'The days as approved, when the leave was later ended early (days then holds the days taken). NULL = never ended early.';

UPDATE leave_request lr
   SET decision_note = t.note
  FROM (SELECT DISTINCT ON (entity_ref) entity_ref, note
          FROM approval_task
         WHERE status = 'REJECTED' AND entity_ref LIKE 'leave\_allowance:%'
           AND length(btrim(coalesce(note, ''))) >= 3
         ORDER BY entity_ref, acted_at DESC NULLS LAST) t
 WHERE t.entity_ref = 'leave_allowance:' || lr.leave_request_id::text
   AND lr.status = 'REJECTED'
   AND lr.decision_note IS NULL;

-- DOWN
-- ALTER TABLE leave_request
--   DROP COLUMN IF EXISTS booked_days,
--   DROP COLUMN IF EXISTS booked_ends_on,
--   DROP COLUMN IF EXISTS decision_note;
