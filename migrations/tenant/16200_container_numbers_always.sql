-- TENANT DB: 16200 A service that moves containers always asks for their numbers.
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- A service type could be set to "Counts by type" (container_detail_mode =
-- 'GROUPED'), and the Containers window of its files then had no place for a
-- container number. A file of seventeen boxes could not say which of them went
-- out that day: a delivery note picks containers by their number. 12772 made
-- PER_BOX the default, and a service could still be put back to GROUPED.
--
-- The owner's decision (29/12/2026): a service that moves containers always has
-- the number boxes. They stay optional, so nothing is harder to save.
--
-- ── WHAT IT DOES ────────────────────────────────────────────────────────────
-- The choice is gone from the screen and from the server, which no longer reads
-- this column. The last services on GROUPED are moved off it here, so that a
-- server still on the previous version, during a deploy or after a rollback,
-- shows the number boxes too. The column stays for that same server.
--
-- No file, container or delivery note is changed.
-- Rerunnable: the second run finds nothing on GROUPED.
-- ============================================================================

UPDATE service_type
   SET container_detail_mode = 'PER_BOX'
 WHERE container_detail_mode = 'GROUPED';

COMMENT ON COLUMN service_type.container_detail_mode IS
  'Retired (16200): always PER_BOX and read by nothing. A service that moves containers (captures_containers) always has a place for each container''s number.';

-- DOWN
-- COMMENT ON COLUMN service_type.container_detail_mode IS NULL;
--
-- Which services were on GROUPED is deliberately not restored: it would only
-- hide the number boxes again. No container number is lost either way.
