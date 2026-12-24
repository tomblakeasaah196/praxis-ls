-- ============================================================================
-- TENANT DB: 15745 a request carries the sizes of its packages, and an airport
-- is named once (retest of 22/12/2026, rows E2E-19 and E2E-56).
--
-- ── DEPENDENCIES ───────────────────────────────────────────────────────────
-- 0683   quote_request (origin_location, destination_location)
-- 0675   geo_place, the airports of the place catalogue
-- 15610  quote_request.package_count, quote_request.volume_cbm
-- 15740  geo_place.search_text, which its trigger writes again when a line changes
--
-- ── WHY ────────────────────────────────────────────────────────────────────
-- An air freight request from the website gave a weight and nothing else. Air
-- freight is priced on the larger of the weight and the volume, so the form now
-- asks how many packages and how big, and the request keeps what was answered:
--
--   package_sizes   [{ "qty": int, "length_cm", "width_cm", "height_cm" }],
--                   as the client typed them. `package_count` and `volume_cbm`
--                   (15610) are what they add up to, worked out by the server.
--
-- The catalogue wrote each airport as "code · name airport, city". Names that
-- already say it read "Douala Airport airport, Douala", and most repeated their
-- city: "Shanghai Pudong airport, Shanghai". They now read "Douala Airport",
-- "Shanghai Pudong Airport", with the city only where the name does not hold
-- it: "Incheon Airport, Seoul". The code stays at the head of the line, where
-- the staff app and the portal read it (place-meta `codeOf`). The airports the
-- library (15741) added have no such line: their name, city and code are columns,
-- and geo_place_public `publicLine` writes them the same way.
--
-- ── THE 13791 RULE ─────────────────────────────────────────────────────────
-- An existing table gains a PLAIN column only. The shape is held by
-- @praxis/shared quoteRequest, and the two intakes are its writers.
--
-- ── DATA ───────────────────────────────────────────────────────────────────
-- A website request keeps the line the visitor picked, so the requests that
-- hold an old one take the wording the website now offers: "Douala Airport
-- (DLA)". The touch trigger rests meanwhile: nobody edited those requests.
-- Rerunnable: a line that no longer has the old shape is left alone.
--
-- DOWN
-- ALTER TABLE quote_request DROP COLUMN IF EXISTS package_sizes;
-- (the airport lines are the same places in better words: nothing to undo)
--
-- ── VERIFY ─────────────────────────────────────────────────────────────────
-- 0 rows: SELECT formatted FROM geo_place WHERE kind = 'AIRPORT' AND formatted LIKE '% airport, %';
-- ============================================================================

ALTER TABLE quote_request ADD COLUMN IF NOT EXISTS package_sizes jsonb NOT NULL DEFAULT '[]'::jsonb;

COMMENT ON COLUMN quote_request.package_sizes IS
  'The packages as the client typed them (15745): [{qty, length_cm, width_cm, height_cm}]. package_count and volume_cbm are what they add up to. Validated by @praxis/shared quoteRequest, not a CHECK (13791).';

ALTER TABLE quote_request DISABLE TRIGGER trg_quote_request_updated;

WITH old AS (
  SELECT geo_place_id, formatted AS was,
         regexp_match(formatted, '^([A-Z]{3}) · (.+) airport, (.+)$') AS part
    FROM geo_place
   WHERE kind = 'AIRPORT' AND formatted ~ '^[A-Z]{3} · .+ airport, .+$'
), airport AS (
  SELECT geo_place_id, was, part[1] AS code,
         CASE WHEN part[2] ~* '\mairport$' THEN part[2] ELSE part[2] || ' Airport' END
         || CASE WHEN position(lower(part[3]) IN lower(part[2])) > 0 THEN '' ELSE ', ' || part[3] END AS name
    FROM old
), requests AS (
  UPDATE quote_request q
     SET origin_location      = COALESCE(o.name || ' (' || o.code || ')', q.origin_location),
         destination_location = COALESCE(d.name || ' (' || d.code || ')', q.destination_location)
    FROM quote_request same
    LEFT JOIN airport o ON o.was = same.origin_location
    LEFT JOIN airport d ON d.was = same.destination_location
   WHERE same.quote_request_id = q.quote_request_id AND (o.was IS NOT NULL OR d.was IS NOT NULL)
  RETURNING 1
)
UPDATE geo_place g SET formatted = airport.code || ' · ' || airport.name
  FROM airport WHERE g.geo_place_id = airport.geo_place_id;

ALTER TABLE quote_request ENABLE TRIGGER trg_quote_request_updated;
