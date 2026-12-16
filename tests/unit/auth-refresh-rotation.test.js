"use strict";
// Rotation reuse-detection (session 8). The refresh() flow is dependency-heavy
// (jwt/redis/repo), so the security-critical decision is a small pure predicate
// exported for exactly this test: is the presented refresh token the session's
// current one, or a rotated-away/replayed token?
const svc = require("../../src/modules/security/app_user/app_user.service");

describe("refresh-token rotation — reuse detection", () => {
  const jti = "11111111-1111-1111-1111-111111111111";
  const other = "22222222-2222-2222-2222-222222222222";

  test("current token (jti matches the session) is NOT reuse", () => {
    expect(svc.refreshTokenReused({ refresh_jti: jti }, { jti })).toBe(false);
  });

  test("rotated-away token (jti mismatch) IS reuse", () => {
    expect(svc.refreshTokenReused({ refresh_jti: jti }, { jti: other })).toBe(
      true,
    );
  });

  test("legacy session (null / absent refresh_jti) is grandfathered — not reuse", () => {
    expect(svc.refreshTokenReused({ refresh_jti: null }, { jti })).toBe(false);
    expect(svc.refreshTokenReused({}, { jti })).toBe(false);
  });

  test("a token with no jti is not treated as reuse (defensive)", () => {
    expect(svc.refreshTokenReused({ refresh_jti: jti }, {})).toBe(false);
    expect(svc.refreshTokenReused({ refresh_jti: jti }, null)).toBe(false);
  });

  test("missing session is not reuse", () => {
    expect(svc.refreshTokenReused(null, { jti })).toBe(false);
  });
});

describe("refresh-token rotation — the grace window (migration 15370)", () => {
  const cur = "11111111-1111-1111-1111-111111111111";
  const prev = "22222222-2222-2222-2222-222222222222";
  const older = "33333333-3333-3333-3333-333333333333";
  const session = (ago) => ({ refresh_jti: cur, previous_refresh_jti: prev, rotated_seconds_ago: ago });

  test("the token rotated from, within the window, is grace and not reuse", () => {
    expect(svc.refreshTokenState(session(0), { jti: prev })).toBe("grace");
    expect(svc.refreshTokenState(session(svc.REFRESH_GRACE_SECONDS), { jti: prev })).toBe("grace");
    expect(svc.refreshTokenReused(session(5), { jti: prev })).toBe(false);
  });

  test("the same token after the window is reuse", () => {
    expect(svc.refreshTokenState(session(svc.REFRESH_GRACE_SECONDS + 0.5), { jti: prev })).toBe("reused");
    expect(svc.refreshTokenReused(session(3600), { jti: prev })).toBe(true);
  });

  test("an older token is reuse even within the window", () => {
    expect(svc.refreshTokenState(session(1), { jti: older })).toBe("reused");
  });

  test("no rotation recorded yet (a session from before 15370) gives no grace", () => {
    expect(svc.refreshTokenState({ refresh_jti: cur, previous_refresh_jti: null, rotated_seconds_ago: null }, { jti: prev })).toBe("reused");
    expect(svc.refreshTokenState({ refresh_jti: cur, previous_refresh_jti: prev, rotated_seconds_ago: null }, { jti: prev })).toBe("reused");
  });

  test("a rotation stamped after the reading transaction began (a negative age) is within the window", () => {
    // now() is the transaction's start; a concurrent refresh can commit a later one.
    expect(svc.refreshTokenState(session(-0.4), { jti: prev })).toBe("grace");
    expect(svc.refreshTokenState(session("-0.400000"), { jti: prev })).toBe("grace");
  });

  test("the current token is current", () => {
    expect(svc.refreshTokenState(session(1), { jti: cur })).toBe("current");
  });

  test("the window is thirty seconds, as the platform console's", () => {
    const platform = require("../../src/services/platform/auth.service");
    expect(svc.REFRESH_GRACE_SECONDS * 1000).toBe(platform.REFRESH_GRACE_MS);
  });
});

