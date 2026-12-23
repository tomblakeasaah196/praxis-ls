-- ============================================================================
-- TENANT: 15761 A rail transit goes by rail, then by road (operations file, Itinerary).
--
-- A Rail Hinterland Transit file names an origin station, a railhead at the
-- border and a final destination. 0673 gave the service one leg by rail, of the
-- type that starts at the railhead: so the train was drawn from the railhead to
-- the final destination, where there is no line, and the way from the first
-- station to the railhead was filled in as a voyage by sea.
--
-- It is now what the two other rail services have: the main carriage by rail,
-- station to station, customs there, and the final delivery by road.
--
-- A service has no screen for its usual legs, so a workspace holds the shape
-- 0673 or 11743 wrote. Anything else was put there on purpose and is left alone.
-- The seed (9080) says the same for a new workspace, and TEST follows LIVE (15753).
-- ============================================================================
UPDATE service_type
   SET itinerary_template = '[{"leg_type":"MAIN_CARRIAGE","mode":"RAIL"},{"leg_type":"CUSTOMS","mode":"OTHER","is_optional":true},{"leg_type":"FINAL_DELIVERY","mode":"LAND","is_optional":true}]'::jsonb
 WHERE key = 'RAIL_HINTERLAND_TRANSIT'
   AND itinerary_template = '[{"leg_type":"INLAND_TRANSIT","mode":"RAIL"},{"leg_type":"CUSTOMS","mode":"OTHER","is_optional":true},{"leg_type":"FINAL_DELIVERY","mode":"LAND","is_optional":true}]'::jsonb;

-- DOWN
-- UPDATE service_type SET itinerary_template = '[{"leg_type":"INLAND_TRANSIT","mode":"RAIL"},{"leg_type":"CUSTOMS","mode":"OTHER","is_optional":true},{"leg_type":"FINAL_DELIVERY","mode":"LAND","is_optional":true}]'::jsonb WHERE key = 'RAIL_HINTERLAND_TRANSIT' AND itinerary_template = '[{"leg_type":"MAIN_CARRIAGE","mode":"RAIL"},{"leg_type":"CUSTOMS","mode":"OTHER","is_optional":true},{"leg_type":"FINAL_DELIVERY","mode":"LAND","is_optional":true}]'::jsonb;
