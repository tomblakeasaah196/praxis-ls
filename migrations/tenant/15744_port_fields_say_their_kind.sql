-- ============================================================================
-- TENANT — 15744 A port field offers seaports, an airport field airports.
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 0310  service_type
-- 0660  service_type_field_set, service_type_field (ref_kind)
-- 14300 service_type.transport_mode
-- 15741 the port and airport library
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- "Port of loading" on an operations file and on Request Costing searched every
-- place there is: towns, warehouses and airports beside the ports. `ref_kind`
-- has always been how a field says what it offers (a carrier field says shipping
-- lines); no place field ever used it, because with some 320 places in the
-- catalogue a restricted field would often have come back empty. With the whole
-- library loaded (15741) it can say so (tracker PRT-04).
--
-- ── WHAT ────────────────────────────────────────────────────────────────────
-- In every version of every service type's form, a place field that has no
-- `ref_kind` yet:
--
--   SEAPORT   the port of entry of a transit, on any service; the port of
--             loading and of discharge on a sea service; the port of loading of
--             Hinterland Transit (its sea leg).
--   AIRPORT   the origin and destination airport, on any service; the two ends
--             of an air service.
--
-- NOT these, on purpose: rail stations and border railheads (not ports);
-- Project Cargo's "Origin" and "Destination", which may be a port, an airport or
-- a site; places of collection and delivery, which are addresses.
--
-- A field somebody already restricted keeps what they chose. Only the search is
-- narrowed: nothing stored on a file changes, and a file that already names an
-- inland terminal keeps it.
--
-- Seed 9092 carries the same values for a workspace provisioned after this.

UPDATE service_type_field f
   SET ref_kind = 'SEAPORT'
  FROM service_type_field_set fs
  JOIN service_type st ON st.service_type_id = fs.service_type_id
 WHERE f.service_type_field_set_id = fs.service_type_field_set_id
   AND f.data_type = 'GEO_PLACE'
   AND COALESCE(btrim(f.ref_kind), '') = ''
   AND (f.key = 'entry_port'
        OR (f.key IN ('pol', 'pod') AND st.transport_mode = 'SEA')
        OR (f.key = 'pol' AND st.key = 'HINTERLAND_TRANSIT'));

UPDATE service_type_field f
   SET ref_kind = 'AIRPORT'
  FROM service_type_field_set fs
  JOIN service_type st ON st.service_type_id = fs.service_type_id
 WHERE f.service_type_field_set_id = fs.service_type_field_set_id
   AND f.data_type = 'GEO_PLACE'
   AND COALESCE(btrim(f.ref_kind), '') = ''
   AND (f.key IN ('origin_airport', 'dest_airport')
        OR (f.key IN ('pol', 'pod') AND st.transport_mode = 'AIR'));

-- DOWN
-- UPDATE service_type_field f SET ref_kind = NULL
--   FROM service_type_field_set fs JOIN service_type st ON st.service_type_id = fs.service_type_id
--  WHERE f.service_type_field_set_id = fs.service_type_field_set_id
--    AND f.data_type = 'GEO_PLACE' AND f.ref_kind IN ('SEAPORT', 'AIRPORT')
--    AND f.key IN ('pol', 'pod', 'entry_port', 'origin_airport', 'dest_airport');
