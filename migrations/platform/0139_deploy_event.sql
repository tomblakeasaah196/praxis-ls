-- ============================================================================
-- PLATFORM DB — 0139 How each deploy ended (audit of 08/12/2026, Infra 3)
-- ============================================================================
--
-- A deploy that failed left one line in a text file on the server
-- (.deploy-state/deploys.log) and, when `set -e` ended it, no email at all. A
-- failed migration's error went with the `--rm` container that printed it.
--
-- scripts/deploy.sh now writes one row here when it ends: the build, what it
-- replaced, who ran it, the step it was on when it failed, its exit code and
-- the last lines of its output (scrubbed), through scripts/ops/deploy-event.js.
-- A deploy that fails before this migration has run on a server cannot write
-- its row; its line in deploys.log and its email still say so.
--
-- DOWN
-- Additive: one table, one index.
-- DROP TABLE IF EXISTS platform.deploy_event;

CREATE TABLE IF NOT EXISTS platform.deploy_event (
  deploy_event_id  bigserial PRIMARY KEY,
  at               timestamptz NOT NULL DEFAULT now(),
  build_sha        text NOT NULL,
  previous_sha     text,
  deployer         text,
  ref              text,
  host             text,
  outcome          text NOT NULL CHECK (outcome IN ('succeeded', 'failed', 'rolled_back')),
  step             text,
  exit_code        integer,
  detail           text
);

CREATE INDEX IF NOT EXISTS deploy_event_at_idx ON platform.deploy_event (at DESC);
