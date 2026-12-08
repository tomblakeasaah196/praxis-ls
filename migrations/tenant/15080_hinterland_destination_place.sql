-- ============================================================================
-- TENANT — 15080 A Hinterland Transit file's final destination is a place.
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 0310  service_type
-- 0660  service_type_field_set, service_type_field
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- Live QA of 08/12/2026: a Hinterland Transit file Shanghai → Douala → Bria drew
-- Shanghai → Douala on the Control Tower and nothing after it. The file's final
-- destination was a TEXT field, so "Bria" was stored as words and never became a
-- catalogue place, and a leg is drawn only when both of its ends have a real
-- coordinate (an assumed point is the fabricated route the map refuses to draw).
--
-- Rail Hinterland Transit's final destination has been a GEO_PLACE from the
-- start; road Hinterland Transit was the one destination on any form that was
-- not a place picker.
--
-- ── WHAT ────────────────────────────────────────────────────────────────────
-- Hinterland Transit's `final_destination` becomes GEO_PLACE in every version of
-- its form. The value keeps its column (`place_delivery`), so nothing stored
-- moves. The verified-place check runs only when a file is OPENED, so an
-- existing file with a typed destination is never blocked from being edited: it
-- draws its last leg once the destination is picked from the place search.
--
-- Seed 9092 carries the same value for a workspace provisioned after this.

UPDATE service_type_field f
   SET data_type = 'GEO_PLACE'
  FROM service_type_field_set fs
  JOIN service_type st ON st.service_type_id = fs.service_type_id
 WHERE f.service_type_field_set_id = fs.service_type_field_set_id
   AND st.key = 'HINTERLAND_TRANSIT'
   AND f.key = 'final_destination'
   AND f.data_type = 'TEXT';

-- DOWN
-- UPDATE service_type_field f SET data_type = 'TEXT'
--   FROM service_type_field_set fs JOIN service_type st ON st.service_type_id = fs.service_type_id
--  WHERE f.service_type_field_set_id = fs.service_type_field_set_id
--    AND st.key = 'HINTERLAND_TRANSIT' AND f.key = 'final_destination';
