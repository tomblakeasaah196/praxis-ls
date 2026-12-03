-- ============================================================================
-- PLATFORM DB — 0120 The devices a platform console user gets alerts on.
--
-- The admin console became an installable app (PWA) on 3 Dec 2026, on the
-- owner's instruction "so it can run notifications". Until now a platform
-- notification had two legs: the row (platform.notification, 0092) and a
-- socket push to a console that happens to be open. Neither reaches a phone in
-- a pocket at 3am, which is when a full disk or a failed backup matters.
--
-- One row per browser subscription, the same shape as the tenant
-- `push_subscription` and `portal_push_subscription` tables, so the ONE sender
-- in src/shared/push/push.service.js serves all three: its pruning of gone
-- endpoints (404/410), its handling of a rotated VAPID key (vapid_key_hash,
-- 12770) and its last-used / last-failed columns.
--
-- The endpoint is the key because the push service hands out one endpoint per
-- browser profile; a second console user signing in on the same browser takes
-- the row over (the subscribe route upserts the owner), which is correct: the
-- device now belongs to whoever is signed in on it.
-- ============================================================================

CREATE TABLE IF NOT EXISTS platform.push_subscription (
  endpoint          text PRIMARY KEY,
  -- CASCADE: a removed console user's devices must stop receiving alerts the
  -- moment the user is deleted, not on the next failed send.
  platform_user_id  uuid NOT NULL REFERENCES platform.platform_user(platform_user_id) ON DELETE CASCADE,
  p256dh            text NOT NULL,
  auth              text NOT NULL,
  vapid_key_hash    text,
  user_agent        text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  last_used_at      timestamptz,
  last_failed_at    timestamptz,
  last_error        text
);

CREATE INDEX IF NOT EXISTS push_subscription_user_idx
  ON platform.push_subscription (platform_user_id);

-- DOWN
-- DROP TABLE IF EXISTS platform.push_subscription;
