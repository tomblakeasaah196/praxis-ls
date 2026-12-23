-- ============================================================================
-- SEED (TENANT DB) — 90999993 Margin Simulation stops asking for approvals.
--
-- Margin Simulation was removed (owner's decision, 23/12/2026): a quotation has
-- its own Margin tab, and Sales & CRM, Margins adds them up. Nothing raises its
-- events any more, and its records have no screen to be decided on.
--
--   1. An approval still waiting on a simulation is closed as CANCELLED, so it
--      does not sit in Approvals with nothing behind it.
--   2. A chain a company bound to `margin_simulation.submitted` is retired, not
--      deleted: past approvals point at its steps (15130).
--   3. The event is no longer approvable, so Approval Chains does not offer it.
--      An event no chain ever used is deleted.
--
-- The simulations themselves stay: `margin_simulation` and its lines are kept
-- with every row in them, and nothing reads or writes them.
--
-- WHY A SEED. 9098 inserts these events, and on a fresh database every seed runs
-- after every migration, so this has to sort after 9098 (9026 is the precedent).
-- ============================================================================

UPDATE approval_task
   SET status = 'CANCELLED', acted_at = now(), note = 'Closed because Margin Simulation was removed.'
 WHERE entity_ref LIKE 'margin_simulation:%' AND status = 'PENDING';

UPDATE workflow w
   SET is_active = false, retired_at = COALESCE(w.retired_at, now())
  FROM event_type et
 WHERE et.event_type_id = w.event_type_id
   AND et.key LIKE 'margin_simulation.%'
   AND (w.is_active OR w.retired_at IS NULL);

UPDATE event_type
   SET is_approvable = false, approval_needed = false
 WHERE key LIKE 'margin_simulation.%'
   AND (is_approvable OR approval_needed IS DISTINCT FROM false);

-- DESTRUCTIVE: nothing raises these events since Margin Simulation was removed; one a chain used is kept
DELETE FROM event_type et
 WHERE et.key LIKE 'margin_simulation.%'
   AND NOT EXISTS (SELECT 1 FROM workflow w WHERE w.event_type_id = et.event_type_id);

-- DOWN
-- IRREVERSIBLE: the screen these events came from was removed by owner decision.
-- To restore the catalogue rows, re-run 9098.
