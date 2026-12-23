-- ============================================================================
-- TENANT DB 15755: a delivery stage completes when the goods are delivered.
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- 9091 seeds every chain's delivery stage ("Delivery to consignee", "Delivery
-- and POD", "Proof of delivery"...) with `delivery_note.created` as the event
-- that completes it. That event fires when somebody SAVES A DRAFT: no number,
-- nothing printed, no truck. The stage is client-visible, so the client read
-- "delivered" on the strength of a form nobody had finished. It is the defect
-- 10693 corrected for the transit declaration, on the other paper.
--
--   DELIVERY, DELIVERY_POD, POD, SITE_DELIVERY  -> delivery_note.delivered
--       the client signed for the goods. The handler completes the stage once
--       the whole file is delivered, and starts it when a note goes out.
--   GATE_OUT (warehousing)                      -> delivery_note.issued
--       the goods leave with their note.
--
-- Only the seeded stages still on the seeded event move. A stage a tenant wired
-- itself, or already re-pointed, is left alone. Templates and the milestones
-- already stamped on open files both move, as in 10693; a completed one keeps
-- its history. TEST reads the same: the migration runs in both schemas, and the
-- service types TEST follows (15753) carry the same stages.
-- ============================================================================

UPDATE milestone_template_stage
   SET auto_advance_on_event = CASE WHEN code = 'GATE_OUT' THEN 'delivery_note.issued' ELSE 'delivery_note.delivered' END
 WHERE auto_advance_on_event = 'delivery_note.created'
   AND code IN ('DELIVERY', 'DELIVERY_POD', 'POD', 'SITE_DELIVERY', 'GATE_OUT');

UPDATE milestone_instance
   SET auto_advance_on_event = CASE WHEN code = 'GATE_OUT' THEN 'delivery_note.issued' ELSE 'delivery_note.delivered' END
 WHERE auto_advance_on_event = 'delivery_note.created'
   AND code IN ('DELIVERY', 'DELIVERY_POD', 'POD', 'SITE_DELIVERY', 'GATE_OUT')
   AND status <> 'DONE';

-- DOWN
-- Reverting re-arms the defect: a draft delivery note marks a file delivered.
--
-- UPDATE milestone_instance SET auto_advance_on_event = 'delivery_note.created'
--  WHERE auto_advance_on_event IN ('delivery_note.delivered', 'delivery_note.issued')
--    AND code IN ('DELIVERY', 'DELIVERY_POD', 'POD', 'SITE_DELIVERY', 'GATE_OUT') AND status <> 'DONE';
-- UPDATE milestone_template_stage SET auto_advance_on_event = 'delivery_note.created'
--  WHERE auto_advance_on_event IN ('delivery_note.delivered', 'delivery_note.issued')
--    AND code IN ('DELIVERY', 'DELIVERY_POD', 'POD', 'SITE_DELIVERY', 'GATE_OUT');
