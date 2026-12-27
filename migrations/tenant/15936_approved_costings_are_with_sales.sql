-- ============================================================================
-- TENANT DB: 15936 an approved costing is with Sales (COST-5).
--
-- ── DEPENDENCIES ───────────────────────────────────────────────────────────
-- 15510  costing_request        0320  costing        10700s  task
--
-- ── WHY ────────────────────────────────────────────────────────────────────
-- Approving a costing now sends it to Sales by itself and the Send to Sales
-- button is gone (owner and CEO, 26/12/2026). A costing approved before that,
-- which nobody had sent yet, would wait for a button that no longer exists.
--
-- ── DATA ───────────────────────────────────────────────────────────────────
-- Those requests become PRICED, dated when their costing was approved, and the
-- deadline task of whoever priced them is done. The lead then reads "Costing
-- ready" and offers Create Quotation. Nobody is rung: a migration tells nobody.
-- A request whose costing is still being priced or approved is not touched.
--
-- Running it again finds nothing.
--
-- DOWN
-- Nothing to undo in the schema. A row it moved is one whose priced_at equals its
-- costing's approved_at; back to the button it would be:
-- -- UPDATE costing_request cr SET status = 'IN_PROGRESS', priced_at = NULL, priced_by = NULL
-- --   FROM costing c WHERE c.costing_id = cr.costing_id AND cr.status = 'PRICED' AND cr.priced_at = c.approved_at;
--
-- ── VERIFY ─────────────────────────────────────────────────────────────────
-- 0 rows:
-- SELECT cr.costing_request_id FROM costing_request cr JOIN costing c USING (costing_id)
--  WHERE cr.status IN ('OPEN', 'IN_PROGRESS') AND c.status = 'APPROVED_LOCKED';
-- ============================================================================

WITH sent AS (
  UPDATE costing_request cr
     SET status = 'PRICED', priced_at = COALESCE(c.approved_at, now()),
         priced_by = COALESCE(cr.assigned_to, c.approver_id), updated_at = now()
    FROM costing c
   WHERE c.costing_id = cr.costing_id
     AND cr.status IN ('OPEN', 'IN_PROGRESS')
     AND c.status = 'APPROVED_LOCKED'
  RETURNING cr.task_id
)
UPDATE task t
   SET status = 'DONE', completed_at = now(), updated_at = now()
  FROM sent
 WHERE t.task_id = sent.task_id AND t.status NOT IN ('DONE', 'CANCELLED');
