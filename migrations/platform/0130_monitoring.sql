-- ============================================================================
-- PLATFORM DB — 0130 Monitoring: Status, Performance, Faults and alerts
-- (doc/OPS_PLATFORM_PLAN.md, PR 2; ported from MyCity's system_health).
-- ============================================================================
--
-- On 3 Dec 2026 the main server's disk filled and nobody was told: no CPU,
-- memory or disk figure was collected anywhere, and almost no failure emailed
-- anyone. Everything below exists so that cannot happen quietly again.
--
-- request_stat        one row a minute of every /api/ request, from every API
--                     process. Counts are ADDED on conflict, so the primary,
--                     the standby and a restart inside one minute land in one
--                     row. `buckets` holds latency counts (bounds in
--                     shared/observability/request-stats.js): bucket counts add
--                     across processes, a per-process p95 does not, which is why
--                     the response time is stored this way.
-- route_stat          the same, per declared route, a quarter hour at a time.
-- perf_sample         one row a minute written by the worker: the whole server
--                     as the host collector container read it, each compose
--                     service's share (`services`), and whether the API answered
--                     ready. Availability is counted from `api_up`.
-- disk_use            what fills the disk, every 15 minutes: the collector's
--                     folder sizes plus pg_database_size summed across tenants.
-- process_beat        one row per API or worker process, refreshed each minute.
--                     The worker heartbeat check reads it; a new row is a start.
-- schedule_run        when each repeating job last ran and whether it worked.
--                     A scheduler that stops is otherwise invisible.
-- performance_target  the one row Edit Targets writes. No row = the defaults.
-- monitor_alert       one row per urgent condition (app down, disk over 85%,
--                     a new fatal fault): when it started, when it was last sent
--                     (repeat at most hourly) and when it cleared (All Clear).
-- monitor_digest      one row per 8am summary sent, so a restart at 08:01 never
--                     sends it twice.
-- error_event         gains Came Back (regressions, returned_at) and Spiking
--                     (spiked_at); error_hour gains the per hour counts and the
--                     people behind them, which Today, People and spikes need.
-- perf_percentile()   a percentile from bucket counts, so p95 is worked out in
--                     SQL over any window.

CREATE TABLE IF NOT EXISTS platform.request_stat (
  minute         timestamptz PRIMARY KEY,
  requests       bigint  NOT NULL DEFAULT 0,
  errors         bigint  NOT NULL DEFAULT 0,  -- 5xx
  client_errors  bigint  NOT NULL DEFAULT 0,  -- 4xx
  slow           bigint  NOT NULL DEFAULT 0,  -- at or over 1 s
  total_ms       bigint  NOT NULL DEFAULT 0,
  max_ms         integer NOT NULL DEFAULT 0,
  buckets        integer[] NOT NULL DEFAULT '{}',
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS platform.route_stat (
  bucket         timestamptz NOT NULL,
  method         text NOT NULL,
  route          text NOT NULL,
  requests       integer NOT NULL DEFAULT 0,
  errors         integer NOT NULL DEFAULT 0,
  client_errors  integer NOT NULL DEFAULT 0,
  slow           integer NOT NULL DEFAULT 0,
  total_ms       bigint  NOT NULL DEFAULT 0,
  max_ms         integer NOT NULL DEFAULT 0,
  buckets        integer[] NOT NULL DEFAULT '{}',
  created_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (bucket, method, route)
);

CREATE TABLE IF NOT EXISTS platform.perf_sample (
  minute            timestamptz PRIMARY KEY,
  cores             smallint,
  cpu_busy_pct      numeric(5,2),
  cpu_steal_pct     numeric(5,2),
  cpu_iowait_pct    numeric(5,2),
  load_1m           numeric(6,2),
  memory_total_mb   integer,
  memory_in_use_mb  integer,
  memory_cache_mb   integer,
  memory_free_mb    integer,
  swap_total_mb     integer,
  swap_used_mb      integer,
  disk_total_mb     integer,
  disk_used_mb      integer,
  disk_free_mb      integer,
  disk_read_kb      bigint,   -- per minute
  disk_written_kb   bigint,   -- per minute
  disk_busy_pct     numeric(5,2),
  network_in_kb     bigint,   -- per minute
  network_out_kb    bigint,   -- per minute
  tcp_connections   integer,
  -- { "api": { "cpu_pct": 1.2, "memory_mb": 410, "containers": 2 }, ... }
  -- keyed by compose service group. jsonb rather than a column per service,
  -- because the services are the compose file's to change, not this table's.
  services          jsonb NOT NULL DEFAULT '{}'::jsonb,
  -- How old the collector's reading was when the worker took it. NULL = no
  -- collector at all (a laptop, or the container is not running).
  collector_age_s   integer,
  api_up            boolean,
  created_at        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS platform.disk_use (
  taken_at   timestamptz PRIMARY KEY,
  -- { "tenant_databases": bytes, "platform_database": bytes, "documents": bytes, ... }
  parts      jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS platform.process_beat (
  instance       text PRIMARY KEY,
  role           text NOT NULL CHECK (role IN ('api', 'worker')),
  host           text NOT NULL,
  pid            integer NOT NULL,
  release        text,
  started_at     timestamptz NOT NULL,
  last_beat_at   timestamptz NOT NULL DEFAULT now(),
  memory_mb      integer,
  heap_mb        integer,
  loop_delay_ms  integer,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS process_beat_last_idx ON platform.process_beat (last_beat_at DESC);
CREATE INDEX IF NOT EXISTS process_beat_started_idx ON platform.process_beat (role, started_at DESC);

CREATE TABLE IF NOT EXISTS platform.schedule_run (
  name             text PRIMARY KEY,   -- "queue:job"
  last_run_at      timestamptz,
  duration_ms      integer,
  ok               boolean,
  note             text,
  runs             bigint NOT NULL DEFAULT 0,
  failures         bigint NOT NULL DEFAULT 0,
  last_failure_at  timestamptz,
  total_ms         bigint NOT NULL DEFAULT 0,
  max_ms           integer NOT NULL DEFAULT 0,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS platform.performance_target (
  performance_target_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  singleton          boolean NOT NULL DEFAULT true UNIQUE CHECK (singleton),
  availability_pct   numeric(5,2) NOT NULL DEFAULT 99.90,
  response_p95_ms    integer NOT NULL DEFAULT 800,
  error_pct          numeric(5,2) NOT NULL DEFAULT 1.00,
  disk_warn_pct      smallint NOT NULL DEFAULT 85,
  disk_down_pct      smallint NOT NULL DEFAULT 95,
  memory_warn_pct    smallint NOT NULL DEFAULT 90,
  memory_down_pct    smallint NOT NULL DEFAULT 95,
  cpu_warn_pct       smallint NOT NULL DEFAULT 85,
  cpu_down_pct       smallint NOT NULL DEFAULT 95,
  updated_by         uuid REFERENCES platform.platform_user(platform_user_id) ON DELETE SET NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS platform.monitor_alert (
  alert_key     text PRIMARY KEY,       -- "app.down", "disk.high", "fault.fatal:<signature>"
  kind          text NOT NULL,          -- "app.down", "disk.high", "fault.fatal"
  title         text NOT NULL,
  detail        text,
  -- A one-shot alert (a new fatal fault) is sent once and never repeats or
  -- clears; a condition (disk over 85%) repeats hourly and ends in an All Clear.
  one_shot      boolean NOT NULL DEFAULT false,
  first_at      timestamptz NOT NULL DEFAULT now(),
  last_sent_at  timestamptz,
  sends         integer NOT NULL DEFAULT 0,
  cleared_at    timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS monitor_alert_open_idx ON platform.monitor_alert (first_at DESC) WHERE cleared_at IS NULL;

CREATE TABLE IF NOT EXISTS platform.monitor_digest (
  day        date PRIMARY KEY,          -- the Lagos day it was sent for
  sent_at    timestamptz NOT NULL DEFAULT now(),
  summary    jsonb NOT NULL DEFAULT '{}'::jsonb
);

ALTER TABLE platform.error_event ADD COLUMN IF NOT EXISTS regressions integer NOT NULL DEFAULT 0;
ALTER TABLE platform.error_event ADD COLUMN IF NOT EXISTS returned_at timestamptz;
ALTER TABLE platform.error_event ADD COLUMN IF NOT EXISTS spiked_at timestamptz;

CREATE TABLE IF NOT EXISTS platform.error_hour (
  error_id     uuid NOT NULL REFERENCES platform.error_event(error_id) ON DELETE CASCADE,
  hour         timestamptz NOT NULL,
  occurrences  integer NOT NULL DEFAULT 0,
  -- The people it happened to this hour (user ids, at most 200). People
  -- affected is the distinct count across hours.
  users        text[] NOT NULL DEFAULT '{}',
  PRIMARY KEY (error_id, hour)
);

CREATE INDEX IF NOT EXISTS error_hour_hour_idx ON platform.error_hour (hour DESC);

CREATE OR REPLACE TRIGGER trg_schedule_run_updated
  BEFORE UPDATE ON platform.schedule_run FOR EACH ROW EXECUTE FUNCTION platform.set_updated_at();
CREATE OR REPLACE TRIGGER trg_performance_target_updated
  BEFORE UPDATE ON platform.performance_target FOR EACH ROW EXECUTE FUNCTION platform.set_updated_at();
CREATE OR REPLACE TRIGGER trg_monitor_alert_updated
  BEFORE UPDATE ON platform.monitor_alert FOR EACH ROW EXECUTE FUNCTION platform.set_updated_at();

-- The q-th percentile of a histogram: hist[i] requests took at most bounds[i]
-- ms, and the last count (one past the bounds) took longer. Straight-line
-- inside the bucket it falls in; the overflow bucket reads as the last bound.
-- NULL when the histogram is empty.
CREATE OR REPLACE FUNCTION platform.perf_percentile(hist bigint[], bounds integer[], q numeric)
RETURNS integer
LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  total bigint := 0;
  target numeric;
  running bigint := 0;
  i integer;
  n bigint;
  lower_ms numeric;
BEGIN
  IF hist IS NULL THEN RETURN NULL; END IF;
  FOR i IN 1 .. coalesce(array_length(hist, 1), 0) LOOP
    total := total + coalesce(hist[i], 0);
  END LOOP;
  IF total = 0 THEN RETURN NULL; END IF;
  target := q * total;
  FOR i IN 1 .. array_length(hist, 1) LOOP
    n := coalesce(hist[i], 0);
    IF n > 0 AND running + n >= target THEN
      IF i > coalesce(array_length(bounds, 1), 0) THEN
        RETURN bounds[array_length(bounds, 1)];
      END IF;
      lower_ms := CASE WHEN i = 1 THEN 0 ELSE bounds[i - 1] END;
      RETURN round(lower_ms + (bounds[i] - lower_ms) * (target - running) / n)::integer;
    END IF;
    running := running + n;
  END LOOP;
  RETURN bounds[array_length(bounds, 1)];
END;
$$;

-- DOWN
-- Fully additive: new tables, three nullable or defaulted columns, one function.
-- DROP FUNCTION IF EXISTS platform.perf_percentile(bigint[], integer[], numeric);
-- DROP TABLE IF EXISTS platform.error_hour;
-- ALTER TABLE platform.error_event DROP COLUMN IF EXISTS spiked_at;
-- ALTER TABLE platform.error_event DROP COLUMN IF EXISTS returned_at;
-- ALTER TABLE platform.error_event DROP COLUMN IF EXISTS regressions;
-- DROP TABLE IF EXISTS platform.monitor_digest;
-- DROP TABLE IF EXISTS platform.monitor_alert;
-- DROP TABLE IF EXISTS platform.performance_target;
-- DROP TABLE IF EXISTS platform.schedule_run;
-- DROP TABLE IF EXISTS platform.process_beat;
-- DROP TABLE IF EXISTS platform.disk_use;
-- DROP TABLE IF EXISTS platform.perf_sample;
-- DROP TABLE IF EXISTS platform.route_stat;
-- DROP TABLE IF EXISTS platform.request_stat;
