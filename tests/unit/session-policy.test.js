"use strict";

/**
 * Session policy: the lock rule's arithmetic (an hour idle, eight hours per
 * sign-in but never mid-work, a day-long backstop), and the fresh-auth rule
 * that stops a stolen access token becoming a permanent way into an account.
 */

jest.mock("argon2", () => ({
  verify: jest.fn(async (hash, pw) => hash === `hash:${pw}`),
}));

const { config } = require("../../src/config/env");
const policy = require("../../src/modules/security/app_user/session-policy");

/** A client that answers the two queries assertFreshAuth makes. */
function clientWith({ sessionAge = null, passwordHash = "hash:correct", status = "ACTIVE" } = {}) {
  return {
    query: jest.fn(async (sql) => {
      if (/FROM user_session/.test(sql)) return { rows: sessionAge === null || sessionAge === undefined ? [] : [{ age_seconds: sessionAge }] };
      if (/FROM app_user/.test(sql)) return { rows: [{ password_hash: passwordHash, status }] };
      throw new Error(`unexpected query: ${sql}`);
    }),
  };
}

describe("ttlSeconds", () => {
  it.each([
    ["15m", 900],
    ["30d", 2592000],
    ["2h", 7200],
    ["45", 45],
    ["45s", 45],
    [3600, 3600],
  ])("%s → %s seconds", (input, out) => {
    expect(policy.ttlSeconds(input)).toBe(out);
  });

  it("falls back on nonsense rather than minting a token that never expires", () => {
    expect(policy.ttlSeconds("forever", 900)).toBe(900);
  });
});

describe("the sign-in length", () => {
  const MAX = config.SESSION_LENGTH_MIN * 60;

  it("is eight hours by default: the owner's rule", () => {
    expect(config.SESSION_LENGTH_MIN).toBe(480);
    expect(policy.maxAgeSeconds()).toBe(8 * 3600);
    expect(policy.lengthText()).toBe("8 hours");
  });

  it("counts down from sign-in and never goes negative", () => {
    expect(policy.remainingSeconds(0)).toBe(MAX);
    expect(policy.remainingSeconds(MAX - 1)).toBe(1);
    expect(policy.remainingSeconds(MAX + 500)).toBe(0);
  });

  it("treats an unknown age as a new session, never as a mass sign-out", () => {
    expect(policy.remainingSeconds(null)).toBe(MAX);
    expect(policy.remainingSeconds(undefined)).toBe(MAX);
  });

  it("caps the access token at what is left, and the refresh token at the backstop", () => {
    expect(policy.accessTtlFor(MAX)).toBe(15 * 60);
    expect(policy.accessTtlFor(120)).toBe(120);
    expect(policy.refreshTtlFor(policy.hardMaxSeconds())).toBe(policy.hardMaxSeconds());
    expect(policy.refreshTtlFor(42)).toBe(42);
  });
});

describe("verdict(): the whole lock rule as a truth table", () => {
  const LEN = policy.maxAgeSeconds();
  const IDLE = policy.idleSeconds();
  const PAUSE = policy.pauseSeconds();
  const HARD = policy.hardMaxSeconds();

  it("uses an hour idle, a ten-minute pause and a day-long backstop by default", () => {
    expect(IDLE).toBe(3600);
    expect(PAUSE).toBe(600);
    expect(HARD).toBe(86400);
  });

  it.each([
    // [what, age, stored idle, reported idle, ok, reason or overtime]
    ["a working person mid-session", 3600, 30, 5, true, false],
    ["typing a long form with no request for 70 min", 3600, 70 * 60, 2, true, false],
    ["an hour and a second with no activity", 3600, 10, IDLE + 1, false, "inactivity_timeout"],
    ["exactly an hour idle (the check is >)", 3600, 10, IDLE, true, false],
    ["an old client, judged by its last refresh", 3600, IDLE + 1, undefined, false, "inactivity_timeout"],
    ["working through the eighth hour", LEN + 1800, 10, 30, true, true],
    ["the first pause after eight hours", LEN + 1800, 10, PAUSE, false, "session_max_age"],
    ["an old client at eight hours", LEN, 10, undefined, false, "session_max_age"],
    ["a full day, however active", HARD, 1, 1, false, "session_max_age"],
  ])("%s", (_what, age, stored, reported, ok, extra) => {
    const v = policy.verdict({ ageSeconds: age, storedIdleSeconds: stored, reportedIdleSeconds: reported });
    expect(v.ok).toBe(ok);
    if (ok) expect(v.overtime).toBe(extra);
    else expect(v.reason).toBe(extra);
  });

  it("never mints an access token past a pause once in overtime", () => {
    const v = policy.verdict({ ageSeconds: LEN + 60, storedIdleSeconds: 1, reportedIdleSeconds: 1 });
    expect(v.accessTtl).toBeLessThanOrEqual(PAUSE);
    expect(v.expiresIn).toBe(0);
  });

  it("treats a nonsense report as no claim of activity", () => {
    expect(policy.reportedIdle("abc")).toBeNull();
    expect(policy.reportedIdle(-5)).toBeNull();
    expect(policy.reportedIdle(null)).toBeNull();
    expect(policy.reportedIdle(12.7)).toBe(12);
  });
});

describe("assertFreshAuth — enrolling a new way to sign in", () => {
  const args = { sessionId: "s-1", userId: "u-1" };

  it("allows it straight after signing in, without asking for anything", async () => {
    await expect(policy.assertFreshAuth(clientWith({ sessionAge: 60 }), args)).resolves.toEqual({ via: "recent_sign_in" });
  });

  it("asks for the password once the sign-in is no longer fresh", async () => {
    const age = config.CREDENTIAL_ENROL_WINDOW_MIN * 60 + 1;
    await expect(policy.assertFreshAuth(clientWith({ sessionAge: age }), args)).rejects.toMatchObject({
      code: "REAUTH_REQUIRED",
      status: 403,
    });
  });

  it("accepts the right password on a stale session", async () => {
    await expect(
      policy.assertFreshAuth(clientWith({ sessionAge: 99999 }), { ...args, currentPassword: "correct" }),
    ).resolves.toEqual({ via: "password" });
  });

  it("refuses the wrong password with a 403, never a 401 that would lock the screen", async () => {
    await expect(
      policy.assertFreshAuth(clientWith({ sessionAge: 99999 }), { ...args, currentPassword: "wrong" }),
    ).rejects.toMatchObject({ code: "INVALID_CURRENT_PASSWORD", status: 403 });
  });

  it("treats a token with no session (pre-binding) or a killed session as stale", async () => {
    await expect(policy.assertFreshAuth(clientWith({ sessionAge: null }), args)).rejects.toMatchObject({ code: "REAUTH_REQUIRED" });
    await expect(policy.assertFreshAuth(clientWith({ sessionAge: 10 }), { ...args, sessionId: null })).rejects.toMatchObject({
      code: "REAUTH_REQUIRED",
    });
  });
});
