-- ============================================================================
-- PLATFORM DB — 0137 Faults close themselves, and remember how (owner, 8 Dec 2026)
-- ============================================================================
--
-- Until now a fault closed only by hand, so fixed problems piled up and the
-- Status page read worse than the platform was. The owner chose two ways for a
-- fault to close on its own, beside the hand:
--
--   deploy  a deploy went live containing a pull request whose body or commit
--           message says `Fixes-Fault: <error_id>` (scripts/ops/faults-deployed.js,
--           run by scripts/deploy.sh). The fault names that PR.
--   quiet   no new occurrence for 3 days (the error-maintenance "quiet" job).
--
-- Either way a new occurrence reopens it as Came Back, exactly as before
-- (error-store.js's upsert), and that upsert now also clears the columns below.
--
-- error_event gains:
--   resolved_via     'hand' | 'deploy' | 'quiet' (NULL while open; NULL on rows
--                    resolved before this migration, which the console reads
--                    as by hand, since that was the only way then)
--   resolved_pr / resolved_pr_url / resolved_commit   the fix that closed it
--   first_release    the build it was first seen on. `release` follows the
--                    latest occurrence, so "when did this start" had no answer.
--                    Back-filled from `release`, the best there is.
--
-- error_resolution is the history a Fix Brief needs for a fault that came
-- back: every time it was closed (how, by whom, which PR) and when it returned.
-- Written by a trigger, so the four paths that close or reopen a fault (the
-- console, a deploy, the quiet sweep, a new occurrence) cannot forget it.
--
-- DOWN
-- Additive: two triggers, one function, one table, six nullable columns.
-- DROP TRIGGER IF EXISTS trg_error_event_resolution ON platform.error_event;
-- DROP FUNCTION IF EXISTS platform.error_event_resolution();
-- DROP TABLE IF EXISTS platform.error_resolution;
-- ALTER TABLE platform.error_event DROP COLUMN IF EXISTS first_release;
-- ALTER TABLE platform.error_event DROP COLUMN IF EXISTS resolved_commit;
-- ALTER TABLE platform.error_event DROP COLUMN IF EXISTS resolved_pr_url;
-- ALTER TABLE platform.error_event DROP COLUMN IF EXISTS resolved_pr;
-- ALTER TABLE platform.error_event DROP COLUMN IF EXISTS resolved_via;

ALTER TABLE platform.error_event ADD COLUMN IF NOT EXISTS resolved_via text;
ALTER TABLE platform.error_event ADD COLUMN IF NOT EXISTS resolved_pr integer;
ALTER TABLE platform.error_event ADD COLUMN IF NOT EXISTS resolved_pr_url text;
ALTER TABLE platform.error_event ADD COLUMN IF NOT EXISTS resolved_commit text;
ALTER TABLE platform.error_event ADD COLUMN IF NOT EXISTS first_release text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
      JOIN pg_class t     ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE c.conname = 'error_event_resolved_via_chk'
       AND t.relname = 'error_event'
       AND n.nspname = 'platform'
  ) THEN
    ALTER TABLE platform.error_event
      ADD CONSTRAINT error_event_resolved_via_chk CHECK (resolved_via IN ('hand', 'deploy', 'quiet'));
  END IF;
END $$;

UPDATE platform.error_event SET first_release = release WHERE first_release IS NULL AND release IS NOT NULL;

-- The quiet sweep reads open faults by how long they have been silent.
CREATE INDEX IF NOT EXISTS ix_error_event_open_last_seen
  ON platform.error_event (last_seen) WHERE resolved_at IS NULL;

CREATE TABLE IF NOT EXISTS platform.error_resolution (
  resolution_id    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  error_id         uuid NOT NULL REFERENCES platform.error_event(error_id) ON DELETE CASCADE,
  resolved_at      timestamptz NOT NULL,
  resolved_via     text NOT NULL DEFAULT 'hand' CHECK (resolved_via IN ('hand', 'deploy', 'quiet')),
  resolved_by      uuid REFERENCES platform.platform_user(platform_user_id) ON DELETE SET NULL,
  resolved_pr      integer,
  resolved_pr_url  text,
  resolved_commit  text,
  -- The build that was running when it was closed, and the one it came back on.
  resolved_release text,
  reopened_at      timestamptz,
  reopened_release text,
  -- 'occurrence' (it fired again: Came Back) or 'hand' (someone reopened it).
  reopened_how     text CHECK (reopened_how IN ('occurrence', 'hand'))
);

CREATE INDEX IF NOT EXISTS ix_error_resolution_error ON platform.error_resolution (error_id, resolved_at DESC);

CREATE OR REPLACE FUNCTION platform.error_event_resolution()
RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.resolved_at IS NULL AND NEW.resolved_at IS NOT NULL THEN
    INSERT INTO platform.error_resolution
      (error_id, resolved_at, resolved_via, resolved_by, resolved_pr, resolved_pr_url, resolved_commit, resolved_release)
    VALUES
      (NEW.error_id, NEW.resolved_at, COALESCE(NEW.resolved_via, 'hand'), NEW.resolved_by,
       NEW.resolved_pr, NEW.resolved_pr_url, NEW.resolved_commit, NEW.release)
    ON CONFLICT DO NOTHING;
  ELSIF OLD.resolved_at IS NOT NULL AND NEW.resolved_at IS NULL THEN
    UPDATE platform.error_resolution
       SET reopened_at = now(),
           reopened_release = NEW.release,
           -- The occurrence path counts a regression in the same statement.
           reopened_how = CASE WHEN NEW.regressions > OLD.regressions THEN 'occurrence' ELSE 'hand' END
     WHERE resolution_id = (SELECT resolution_id FROM platform.error_resolution
                             WHERE error_id = NEW.error_id AND reopened_at IS NULL
                             ORDER BY resolved_at DESC LIMIT 1);
  ELSIF NEW.resolved_at IS NOT NULL AND NEW.resolved_pr IS DISTINCT FROM OLD.resolved_pr THEN
    -- A deploy names the PR of a fault that had already closed itself (quiet):
    -- the open history row takes the PR too.
    UPDATE platform.error_resolution
       SET resolved_via = COALESCE(NEW.resolved_via, resolved_via),
           resolved_pr = NEW.resolved_pr,
           resolved_pr_url = NEW.resolved_pr_url,
           resolved_commit = NEW.resolved_commit
     WHERE resolution_id = (SELECT resolution_id FROM platform.error_resolution
                             WHERE error_id = NEW.error_id AND reopened_at IS NULL
                             ORDER BY resolved_at DESC LIMIT 1);
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER trg_error_event_resolution
  AFTER UPDATE OF resolved_at, resolved_pr ON platform.error_event
  FOR EACH ROW
  WHEN (OLD.resolved_at IS DISTINCT FROM NEW.resolved_at OR OLD.resolved_pr IS DISTINCT FROM NEW.resolved_pr)
  EXECUTE FUNCTION platform.error_event_resolution();

-- DOWN
-- DROP TRIGGER IF EXISTS trg_error_event_resolution ON platform.error_event;
-- DROP FUNCTION IF EXISTS platform.error_event_resolution();
-- DROP TABLE IF EXISTS platform.error_resolution;
-- ALTER TABLE platform.error_event DROP COLUMN IF EXISTS first_release;
-- ALTER TABLE platform.error_event DROP COLUMN IF EXISTS resolved_commit;
-- ALTER TABLE platform.error_event DROP COLUMN IF EXISTS resolved_pr_url;
-- ALTER TABLE platform.error_event DROP COLUMN IF EXISTS resolved_pr;
-- ALTER TABLE platform.error_event DROP COLUMN IF EXISTS resolved_via;
