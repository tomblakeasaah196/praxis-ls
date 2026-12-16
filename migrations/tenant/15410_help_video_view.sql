-- ============================================================================
-- TENANT: 15410 who watched a training video, and for how long (MOD-81).
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 0110   permission, role
-- app_user
-- platform 0145  MOD-81 in the module catalogue
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- Owner request, 16 Dec 2026: on each training video, a Viewers button shows
-- which people opened it, how many times, how long they spent on it, and who
-- has not opened it yet. Each person also sees a Watched or Finished mark on
-- their own videos in the library.
--
-- ONE ROW PER OPENING. The player opens a row when the video page loads and
-- moves it forward while the video plays: `watched_seconds` counts only the
-- seconds the video was actually PLAYING in a visible tab (a paused tab left
-- open all afternoon adds nothing), and the server never lets it run ahead of
-- the time since the row was opened. `furthest_seconds` is the furthest point
-- reached; `finished` is set once it reaches 90% of the video, or the video
-- ends, and is never unset.
--
-- The video itself is a slug: videos are the platform's (platform.help_video),
-- shared by every company, so there is no foreign key to them here. Identity
-- data, read and written on the LIVE schema only (req.identityDb), like the
-- people it is about.
--
-- A NEW table, so its foreign key is not the 13791 hazard
-- (tests/unit/migration-constraint-ordering.test.js).
--
-- THE GRANT. SUPER_ADMIN reads MOD-81; the CEO bypasses RBAC; every other role
-- has nothing until the company grants it from the permission matrix. On a
-- FRESH tenant every tenant migration runs before the seeds, so this SELECT
-- FROM role finds no roles; seed 9099991 makes the same grant there.
-- ON CONFLICT DO NOTHING: a row that exists later is the company's own choice.
-- ============================================================================

CREATE TABLE IF NOT EXISTS help_video_view (
  view_id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug              text NOT NULL,
  user_id           uuid NOT NULL REFERENCES app_user(user_id) ON DELETE CASCADE,
  opened_at         timestamptz NOT NULL DEFAULT now(),
  last_seen_at      timestamptz NOT NULL DEFAULT now(),
  duration_seconds  integer NOT NULL DEFAULT 0 CHECK (duration_seconds >= 0),
  watched_seconds   integer NOT NULL DEFAULT 0 CHECK (watched_seconds >= 0),
  furthest_seconds  integer NOT NULL DEFAULT 0 CHECK (furthest_seconds >= 0),
  finished          boolean NOT NULL DEFAULT false
);

CREATE INDEX IF NOT EXISTS idx_help_video_view_slug_user
  ON help_video_view (slug, user_id);
CREATE INDEX IF NOT EXISTS idx_help_video_view_user
  ON help_video_view (user_id, slug);

COMMENT ON TABLE help_video_view IS
  'One row per time a person opened a Help Center training video: seconds actually played, furthest point, finished at 90%. Read by the Viewers list (MOD-81) and the library''s Watched mark (15410).';

INSERT INTO permission (role_id, module_key, can_create, can_read, can_update, can_delete, can_approve)
SELECT r.role_id, 'MOD-81', false, true, false, false, false
  FROM role r
 WHERE r.code = 'SUPER_ADMIN'
ON CONFLICT (role_id, module_key) DO NOTHING;

-- ============================================================================
-- VERIFY
--   SELECT count(*) FROM help_video_view;
--   SELECT r.code, p.can_read FROM permission p JOIN role r USING (role_id)
--    WHERE p.module_key = 'MOD-81';                     -- SUPER_ADMIN
--
-- DOWN
-- DELETE FROM permission WHERE module_key = 'MOD-81';
-- DROP TABLE IF EXISTS help_video_view;
-- ============================================================================
