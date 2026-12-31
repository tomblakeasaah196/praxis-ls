-- 16701_steps_before_the_goods_leave.sql
--
-- A delivery note could be sent for approval, numbered and handed to a driver
-- while the goods were still held by customs or by the shipping line (meeting of
-- 31/12/2026). It is now refused until the steps that hand the goods over are
-- done. Not "every step before delivery": the exit from the port, the haulage
-- and the offloading come AFTER the note, and would have blocked every job.
--
-- So each stage of a service says it itself:
--
--   milestone_template_stage.is_before_goods_leave
--                      "must be done before the goods leave", ticked and
--                      unticked in Service Stages
--   milestone_instance.is_before_goods_leave
--                      the same on the stages of a file, copied when it opens
--   milestone_taken_off.stage
--                      a stage taken off a file as not needed asks for nothing;
--                      it has the mark again when it is put back
--
-- WHICH STAGES. Every one up to the step that hands the goods over:
--
--   sea import              the shipping line's release (customs release included)
--   air import              cargo released from bond
--   hinterland transit      the carrier's release
--   inland transport        truck and driver assigned
--   warehousing             the goods received note, then the release order. Not
--                           stock control, cycle count and storage billing: they
--                           go on as long as the goods are stored, and would
--                           have stopped every partial release
--   end to end, air and sea import clearance
--   project cargo           import clearance
--   rail transport          the wagon is at its siding, ready to be unloaded
--   rail hinterland, end to end rail   clearance at destination
--
-- None for sea and air export, customs brokerage and business representation.
--
-- A service whose stages a company changed keeps its own list: the stages up to
-- its own release are marked, and those it kept by their code. The release is
-- found by its code. A stage a delivery note completes by itself is never one of
-- them: the note would wait for itself.
--
-- ONCE. A list that already has a marked stage is left as it is, so running this
-- again changes nothing a company chose since. A workspace built from now on gets
-- the marks from its seed (9091), which says the same.
--
-- AND THE CEO. Only the CEO lets a note leave before its steps are done, with a
-- reason (delivery_note.let_through_*). It is given for the steps that were left
-- that day: `let_through_steps`. One reopened afterwards is a new question.

-- The nightly reset of TEST replays every migration in ONE transaction, and an
-- earlier one wrote rows of this table: its deferred trigger (15753) still waits
-- for them, and Postgres refuses to alter a table with a pending trigger. So it
-- answers now, and at once for the rest of that transaction, so that the rows
-- written below do not stop the next migration that alters this table.
SET CONSTRAINTS trg_milestone_template_stage_follow_live IMMEDIATE;

ALTER TABLE milestone_template_stage ADD COLUMN IF NOT EXISTS is_before_goods_leave boolean NOT NULL DEFAULT false;
ALTER TABLE milestone_instance       ADD COLUMN IF NOT EXISTS is_before_goods_leave boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN milestone_template_stage.is_before_goods_leave IS
  'Must be done before the goods leave: a delivery note of a file of this service is refused until it is (16701).';
COMMENT ON COLUMN milestone_instance.is_before_goods_leave IS
  'Must be done before the goods leave, as its service says (16701). A delivery note of the file is refused until it is.';

ALTER TABLE delivery_note
  ADD COLUMN IF NOT EXISTS let_through_at     timestamptz,
  ADD COLUMN IF NOT EXISTS let_through_by     uuid,
  ADD COLUMN IF NOT EXISTS let_through_reason text,
  ADD COLUMN IF NOT EXISTS let_through_steps  text[];

-- No foreign key: one added to an existing table after 13791 stops a new tenant
-- from being built (migration-constraint-ordering.test.js).
COMMENT ON COLUMN delivery_note.let_through_by IS
  'The app_user who let this note through before the steps of its file were done (16701).';
COMMENT ON COLUMN delivery_note.let_through_steps IS
  'The codes of the steps that were not done when the CEO let this note through (16701). One that is not in it stops the note again.';

WITH hands_over (service, steps) AS (VALUES
  ('SEA_FREIGHT_IMPORT',      ARRAY['PRE_ALERT','DOCS_VERIFIED','ARRIVAL_NOTICE','VESSEL_ARRIVED','DISCHARGE','DECLARATION_LODGED','INSPECTION','DUTIES_PAID','CUSTOMS_RELEASED','CARRIER_RELEASE']),
  ('AIR_FREIGHT_IMPORT',      ARRAY['PRE_ALERT','DOCS_VERIFIED','FLIGHT_DEPARTED','FLIGHT_ARRIVED','MANIFEST_BREAKDOWN','DECLARATION_LODGED','INSPECTION','DUTIES_PAID','CUSTOMS_RELEASED','HANDLING_SETTLED','CARGO_RELEASED']),
  ('HINTERLAND_TRANSIT',      ARRAY['TRANSPORT_ORDER','TRANSIT_DOCS','T1_LODGED','TRANSIT_BOND','CARRIER_RELEASE']),
  ('INLAND_TRANSPORTATION',   ARRAY['TRANSPORT_ORDER','DOCS_VERIFIED','TRUCK_ASSIGNED']),
  ('WAREHOUSING',             ARRAY['WORK_ORDER','INBOUND_BOOKED','GATE_IN','INSPECTION_COUNT','PUT_AWAY','GRN_ISSUED','RELEASE_ORDER']),
  ('END_TO_END_AIR_FREIGHT',  ARRAY['BOOKING','DOCS_VERIFIED','ORIGIN_PICKUP','EXPORT_CLEARANCE','AIRLINE_ACCEPTANCE','FLIGHT_DEPARTED','FLIGHT_ARRIVED','IMPORT_DECLARATION','INSPECTION','DUTIES_PAID','CUSTOMS_RELEASED']),
  ('END_TO_END_SEA_FREIGHT',  ARRAY['BOOKING','DOCS_VERIFIED','ORIGIN_PICKUP','EXPORT_CLEARANCE','GATE_IN_ORIGIN','VESSEL_DEPARTED','OCEAN_TRANSIT','VESSEL_ARRIVED','DISCHARGE','IMPORT_DECLARATION','CUSTOMS_CLEARED']),
  ('PROJECT_CARGO',           ARRAY['FEASIBILITY','METHOD_STATEMENT','PERMITS','EQUIPMENT_BOOKED','INSURANCE_BOUND','ORIGIN_LOADING','EXPORT_CLEARANCE','MAIN_CARRIAGE','ARRIVAL_DISCHARGE','IMPORT_CLEARANCE']),
  ('RAIL_TRANSPORTATION',     ARRAY['BOOKING_REQUEST','DOCS_VERIFIED','WAGON_ASSIGNED','LOADING_WAGON','CUSTOMS_SEALED','TRAIN_DEPARTED','IN_RAIL_TRANSIT','RAIL_CHECKPOINT','DEST_STATION_ARRIVED','WAGON_SPOTTED']),
  ('RAIL_HINTERLAND_TRANSIT', ARRAY['TRANSPORT_ORDER','TRANSIT_DOCS','T1_LODGED','TRANSIT_BOND','WAGON_LOADED','SEALED_ESCORT','TRAIN_DEPARTED','BORDER_CROSSING','DEST_STATION_ARRIVAL','DEST_CLEARANCE']),
  ('END_TO_END_RAIL_FREIGHT', ARRAY['BOOKING_REQUEST','DOCS_VERIFIED','CARGO_PICKUP','RAILHEAD_TRANSFER','CUSTOMS_SEALED','TRAIN_DEPARTED','IN_RAIL_TRANSIT','BORDER_CROSSING','DEST_STATION_ARRIVED','DEST_CLEARANCE'])
)
UPDATE milestone_template_stage s
   SET is_before_goods_leave = true
  FROM milestone_template t
  JOIN service_type st ON st.service_type_id = t.service_type_id
  JOIN hands_over h ON h.service = st.key
  -- The release is the last of its list.
  LEFT JOIN milestone_template_stage r
    ON r.milestone_template_id = t.milestone_template_id AND r.code = h.steps[cardinality(h.steps)]
 WHERE s.milestone_template_id = t.milestone_template_id
   AND (s.code = ANY (h.steps) OR s.stage_seq <= r.stage_seq)
   -- They go on while the goods are stored.
   AND NOT (st.key = 'WAREHOUSING' AND s.code IN ('INVENTORY_CONTROL', 'CYCLE_COUNT', 'STORAGE_BILLING'))
   AND COALESCE(s.auto_advance_on_event, '') NOT LIKE 'delivery\_note.%'
   AND NOT EXISTS (
     SELECT 1 FROM milestone_template_stage o
      WHERE o.milestone_template_id = t.milestone_template_id AND o.is_before_goods_leave
   );

-- The files that are open take it from the stages of their service, by the code.
-- A completed or cancelled file writes no delivery note any more.
UPDATE milestone_instance mi
   SET is_before_goods_leave = true
  FROM dossier d
  JOIN milestone_template t ON t.service_type_id = d.service_type_id AND t.is_active
  JOIN milestone_template_stage s ON s.milestone_template_id = t.milestone_template_id
 WHERE mi.dossier_id = d.dossier_id
   AND mi.code = s.code
   AND s.is_before_goods_leave
   AND NOT mi.is_before_goods_leave
   AND d.status NOT IN ('COMPLETED', 'CANCELLED');

UPDATE milestone_taken_off o
   SET stage = o.stage || jsonb_build_object('is_before_goods_leave', true)
  FROM dossier d
  JOIN milestone_template t ON t.service_type_id = d.service_type_id AND t.is_active
  JOIN milestone_template_stage s ON s.milestone_template_id = t.milestone_template_id
 WHERE o.dossier_id = d.dossier_id
   AND o.code = s.code
   AND s.is_before_goods_leave
   AND NOT (o.stage ? 'is_before_goods_leave');

-- VERIFY
--   SELECT st.key, string_agg(s.code, ', ' ORDER BY s.stage_seq)
--     FROM milestone_template_stage s JOIN milestone_template t USING (milestone_template_id)
--     JOIN service_type st USING (service_type_id)
--    WHERE t.is_active AND s.is_before_goods_leave GROUP BY 1 ORDER BY 1;
--
-- DOWN
-- UPDATE milestone_taken_off SET stage = stage - 'is_before_goods_leave' WHERE stage ? 'is_before_goods_leave';
-- ALTER TABLE delivery_note
--   DROP COLUMN IF EXISTS let_through_steps,
--   DROP COLUMN IF EXISTS let_through_reason,
--   DROP COLUMN IF EXISTS let_through_by,
--   DROP COLUMN IF EXISTS let_through_at;
-- ALTER TABLE milestone_instance       DROP COLUMN IF EXISTS is_before_goods_leave;
-- ALTER TABLE milestone_template_stage DROP COLUMN IF EXISTS is_before_goods_leave;
