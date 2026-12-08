-- ============================================================================
-- PLATFORM DB — 0140 What only the host sees, per minute (audit of 08/12/2026,
-- Infra 1 and 2)
-- ============================================================================
--
-- nginx answering 502/503/504 because the app did not never reached the app,
-- and a container killed for memory or restarted by Docker left no trace but a
-- line on a chart. The host collector now counts both each minute
-- (scripts/ops/edge-log.js, scripts/ops/container-state.js), and the worker
-- keeps them with the minute's sample:
--
--   edge        { total, s5xx, s500, s502, s503, s504, s429 } nginx answered
--   containers  { <service>: { restarts_new, restarts_15m, oom_new, health, … } }
--   planned     the minute fell in announced work (a deploy's roll), so its
--               errors are Monitoring's and not a fault (edge-watch.service.js)
--
-- DOWN
-- Additive: three nullable columns.
-- ALTER TABLE platform.perf_sample DROP COLUMN IF EXISTS edge, DROP COLUMN IF EXISTS containers, DROP COLUMN IF EXISTS planned;

ALTER TABLE platform.perf_sample ADD COLUMN IF NOT EXISTS edge jsonb;
ALTER TABLE platform.perf_sample ADD COLUMN IF NOT EXISTS containers jsonb;
ALTER TABLE platform.perf_sample ADD COLUMN IF NOT EXISTS planned boolean;
