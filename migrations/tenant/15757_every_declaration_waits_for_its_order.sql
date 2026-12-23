-- ============================================================================
-- TENANT DB 15757: lodging a declaration completes the declaration stage, on
-- every service.
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- Record Declaration on a transit order says the file's declaration milestone is
-- completed. It was, on the two hinterland services: 10693 points their
-- T1_LODGED at `transit_order.lodged`. 9091 left the same step empty on every
-- other chain, so on a sea or air file the declaration was lodged, numbered and
-- final on the order while the file, and the client's timeline, still showed
-- "Customs declaration lodged" as not started.
--
--   DECLARATION_LODGED    sea import, air import, customs brokerage
--   EXPORT_DECLARATION    sea export, air export
--   IMPORT_DECLARATION    door to door by sea and by air. An order for the
--                         export side does not complete it: the handler reads
--                         the order's direction.
--
-- Only a stage with no event of its own is connected; one a tenant wired is left
-- alone. Templates and the milestones already on open files both move, as in
-- 10693 and 15755; a completed one keeps its history.
-- ============================================================================

UPDATE milestone_template_stage
   SET auto_advance_on_event = 'transit_order.lodged'
 WHERE auto_advance_on_event IS NULL
   AND code IN ('DECLARATION_LODGED', 'EXPORT_DECLARATION', 'IMPORT_DECLARATION');

UPDATE milestone_instance
   SET auto_advance_on_event = 'transit_order.lodged'
 WHERE auto_advance_on_event IS NULL
   AND code IN ('DECLARATION_LODGED', 'EXPORT_DECLARATION', 'IMPORT_DECLARATION')
   AND status <> 'DONE';

-- DOWN
-- UPDATE milestone_instance SET auto_advance_on_event = NULL
--  WHERE auto_advance_on_event = 'transit_order.lodged'
--    AND code IN ('DECLARATION_LODGED', 'EXPORT_DECLARATION', 'IMPORT_DECLARATION') AND status <> 'DONE';
-- UPDATE milestone_template_stage SET auto_advance_on_event = NULL
--  WHERE auto_advance_on_event = 'transit_order.lodged'
--    AND code IN ('DECLARATION_LODGED', 'EXPORT_DECLARATION', 'IMPORT_DECLARATION');
