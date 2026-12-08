-- ============================================================================
-- PLATFORM DB — 0138 A fault remembers every route it hit, and how often
-- (audit of 08/12/2026, "Fingerprinting")
-- ============================================================================
--
-- One fault (platform.error_event) is one signature per tenant. Its `route`
-- column follows the latest occurrence, so the 07/12 pool outage, which hit
-- about 30 routes, read as ONE fault named after whichever route flushed last.
-- Which routes, the count on each and their request ids were lost.
--
-- error_route keeps them: one row per fault and route (ids and query strings
-- folded to `:id`, so a route is the declared one, not one per record), with
-- its count, when it was first and last seen, and the request id of its latest
-- occurrence. Written by error-store.js in the same flush as error_hour, and
-- read by the fault drawer and the Fix Brief.
--
-- DOWN
-- Additive: one table, one index.
-- DROP TABLE IF EXISTS platform.error_route;

CREATE TABLE IF NOT EXISTS platform.error_route (
  error_id         uuid NOT NULL REFERENCES platform.error_event(error_id) ON DELETE CASCADE,
  route            text NOT NULL,
  occurrences      integer NOT NULL DEFAULT 0,
  first_seen       timestamptz NOT NULL DEFAULT now(),
  last_seen        timestamptz NOT NULL DEFAULT now(),
  last_request_id  text,
  PRIMARY KEY (error_id, route)
);

CREATE INDEX IF NOT EXISTS error_route_last_seen_idx ON platform.error_route (error_id, last_seen DESC);
