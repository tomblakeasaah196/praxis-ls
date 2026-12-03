-- ============================================================================
-- PLATFORM DB — 0132 Quick PIN for the admin console
-- ============================================================================
--
-- The owner asked (3 Dec 2026) to sign in to the admin console with his email
-- and a four-digit PIN instead of the password, the way the tenant app's Quick
-- PIN already works. His two decisions, asked with the trade-off explained:
--
--   1. The PIN works from ANY device. It belongs to the person, not to the
--      browser, exactly as tenant migration 14230 (user_quick_pin) decided.
--   2. Exactly four digits, the tenant app's length.
--
-- Valid anywhere, an attacker needs only the email, so the protection sits on
-- the ACCOUNT (src/services/platform/quick-pin.service.js pinLogin), with the
-- tenant app's limits:
--
--   · five wrong PINs in a row, from anywhere, switch the PIN off;
--   · ten wrong PINs in any 30 days switch it off too: a patient attacker who
--     keeps under five (the owner's own correct PIN ends the run) still runs
--     out, at ten guesses a month;
--   · switched off means the row is DELETED. Only a password sign-in, then
--     setting a new PIN (which asks for the password again), brings it back.
--
-- The PIN stands in for the password, never for a second factor: an account
-- with an authenticator secret is refused after the PIN exactly as it is after
-- the password.
--
-- pin_hash           argon2id(PIN); never returned by any read.
-- failed_attempts    misses in a row; a right PIN resets it to 0.
-- window_started_at  start of the rolling 30-day window.
-- window_failures    misses inside that window; a right PIN does NOT reset it.

CREATE TABLE IF NOT EXISTS platform.platform_quick_pin (
  platform_user_id   uuid PRIMARY KEY REFERENCES platform.platform_user(platform_user_id) ON DELETE CASCADE,
  pin_hash           text NOT NULL,
  failed_attempts    integer NOT NULL DEFAULT 0,
  window_started_at  timestamptz,
  window_failures    integer NOT NULL DEFAULT 0,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  last_used_at       timestamptz
);

COMMENT ON TABLE platform.platform_quick_pin IS
  'One Quick PIN per platform user, valid on any device (0132). Deleted after 5 misses in a row or 10 in 30 days; see services/platform/quick-pin.service.js.';

-- ============================================================================
-- VERIFY
--   SELECT count(*) FROM platform.platform_quick_pin;   -- 0 until someone sets a PIN
--
-- DOWN
-- Fully additive: one new table, read by nothing else. Dropping it switches
-- every console PIN off; the password still signs everyone in.
-- DROP TABLE IF EXISTS platform.platform_quick_pin;
-- ============================================================================
