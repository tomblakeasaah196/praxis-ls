-- ============================================================================
-- TENANT DB: 15370 a grace window on refresh-token reuse detection
-- (doc/AUTH_SESSIONS.md, Trap 2).
--
-- Every refresh rotates the session's refresh token, and presenting one that
-- was rotated away revokes the session (0453). That also revoked sessions
-- nobody had stolen: the server rotated and answered, the answer was lost
-- (a page load cancelled the request, a phone dropped its connection), and
-- the retry presented the token just rotated away. Met on 15/12/2026 while
-- filming the Library video: the first page of a shot cut off the sign-in's
-- own refresh, and the next request was read as theft.
--
-- The session now remembers the token it was rotated FROM and when. For
-- app_user.service REFRESH_GRACE_SECONDS after a rotation, that one token is
-- answered with the session's current refresh token (re-signed, not rotated
-- again); after that, or for any older token, it is reuse as before.
--
-- Plain columns, written only by app_user.repo rotateRefreshJti. NULL on every
-- existing session until its next refresh, which is exactly "no grace yet".
-- ============================================================================

ALTER TABLE user_session ADD COLUMN IF NOT EXISTS previous_refresh_jti uuid;
ALTER TABLE user_session ADD COLUMN IF NOT EXISTS refresh_rotated_at timestamptz;

-- DOWN
-- ALTER TABLE user_session DROP COLUMN IF EXISTS refresh_rotated_at;
-- ALTER TABLE user_session DROP COLUMN IF EXISTS previous_refresh_jti;
