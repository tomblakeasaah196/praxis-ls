-- ============================================================================
-- PLATFORM DB — 0141 A paid service that stops answering pauses, heals and
-- tells (owner's decision 4, audit of 08/12/2026, Backend 7)
-- ============================================================================
--
-- Until now a paid service failing (Claude out of credit, the storage bucket,
-- the email provider) was a warn line at most: embeddings returned nothing,
-- transcription returned null, an R2 error was served as "not found". The
-- owner's rule (src/services/platform/service-health.service.js):
--
--   * one fault, and one alert that says what to do ("Top up Claude credit");
--   * a re-test every 15 minutes;
--   * once it answers, the failed work that is SAFE to repeat is redone
--     (AI answers, summaries, documents, syncs), never an email, a payment or
--     a message;
--   * then the fault closes, with an All Clear.
--
-- service_health   one row per paid service: ok or paused, the failures in the
--                  current 5 minute window, the provider's last words, and when
--                  it is next re-tested.
-- service_redo     safe background work parked while its service was paused,
--                  put back on its queue when the service answers again.
--
-- error_event.resolved_via (and error_resolution's) gains 'service': the fault
-- closed because the paid service answered again.
--
-- DOWN
-- Additive: two tables, and one more allowed value on two checks.
-- DROP TABLE IF EXISTS platform.service_redo;
-- DROP TABLE IF EXISTS platform.service_health;
-- (resolved_via: put the checks back to ('hand', 'deploy', 'quiet') after
--  rewriting any 'service' rows to 'quiet'.)

CREATE TABLE IF NOT EXISTS platform.service_health (
  service          text PRIMARY KEY,
  state            text NOT NULL DEFAULT 'ok' CHECK (state IN ('ok', 'paused')),
  failures         integer NOT NULL DEFAULT 0,
  window_start     timestamptz,
  last_error       text,
  last_failure_at  timestamptz,
  last_ok_at       timestamptz,
  paused_at        timestamptz,
  next_test_at     timestamptz,
  tests            integer NOT NULL DEFAULT 0,
  recovered_at     timestamptz,
  updated_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS platform.service_redo (
  redo_id     bigserial PRIMARY KEY,
  service     text NOT NULL,
  queue       text NOT NULL,
  job_name    text NOT NULL,
  payload     jsonb NOT NULL,
  dedupe_key  text NOT NULL,
  tenant      text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  redone_at   timestamptz,
  UNIQUE (service, dedupe_key)
);

CREATE INDEX IF NOT EXISTS ix_service_redo_pending
  ON platform.service_redo (service, created_at) WHERE redone_at IS NULL;

-- Re-run safe: each check is replaced only while it does not yet allow 'service'.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
      JOIN pg_class t     ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE c.conname = 'error_event_resolved_via_chk'
       AND t.relname = 'error_event'
       AND n.nspname = 'platform'
       AND pg_get_constraintdef(c.oid) LIKE '%service%'
  ) THEN
    ALTER TABLE platform.error_event DROP CONSTRAINT IF EXISTS error_event_resolved_via_chk;
    ALTER TABLE platform.error_event
      ADD CONSTRAINT error_event_resolved_via_chk CHECK (resolved_via IN ('hand', 'deploy', 'quiet', 'service'));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
      JOIN pg_class t     ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE c.conname = 'error_resolution_resolved_via_check'
       AND t.relname = 'error_resolution'
       AND n.nspname = 'platform'
       AND pg_get_constraintdef(c.oid) LIKE '%service%'
  ) THEN
    ALTER TABLE platform.error_resolution DROP CONSTRAINT IF EXISTS error_resolution_resolved_via_check;
    ALTER TABLE platform.error_resolution
      ADD CONSTRAINT error_resolution_resolved_via_check CHECK (resolved_via IN ('hand', 'deploy', 'quiet', 'service'));
  END IF;
END $$;
