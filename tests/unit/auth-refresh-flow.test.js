"use strict";

/**
 * TC-Q2 — `refresh()` untested; only its extracted predicate is.
 *
 * `tests/unit/auth-refresh-rotation.test.js` covers `refreshTokenReused(session,
 * payload)` thoroughly, and that file is candid about why: the flow around it is
 * dependency-heavy, so the security decision was extracted into a pure function
 * and tested there. The audit's objection is the right one:
 *
 *   > If a refactor stopped calling `refreshTokenReused`, all five tests still
 *   > pass.
 *
 * That is testing an implementation detail instead of an outcome, on the
 * session-hijacking defence. This file tests the outcome. The predicate tests
 * stay — they cover the truth table cheaply — but nothing here reaches for
 * `refreshTokenReused` by name, so deleting the call site fails these tests
 * even if the predicate itself is left perfect and untouched.
 *
 * WHAT IS ASSERTED, and why each one is load-bearing
 *
 *   - a token that is not a refresh token is rejected — `typ` confusion is how
 *     an access token gets replayed as a refresh token
 *   - a token signed with the ACCESS secret is rejected, which is the only
 *     thing making two separate secrets worth having
 *   - a killed session, and a session belonging to someone else, are refused
 *   - REUSE OF A ROTATED-AWAY TOKEN revokes the whole session — asserted end to
 *     end by rotating once and re-presenting the original token, never by
 *     calling the predicate
 *   - the hour-long inactivity kill fires for every session (the 0494
 *     keep-signed-in exemption is gone) and is judged by the person's own
 *     activity as the browser reports it; the eight-hour sign-in length ends
 *     a session only at a pause, and the day-long backstop always
 *   - the rotated ACCESS token still carries `sid` (SEC-C2 — without it, logout
 *     after one refresh silently reverts to revoking nothing)
 *
 * The JWT layer is REAL: tokens are signed and verified with the configured
 * secrets, so `typ`, `sid`, `jti` and wrong-secret rejection are all genuinely
 * exercised rather than asserted against a stub. Only the I/O edges — the repo,
 * Redis session store, identity cache and event emitter — are mocked.
 */

const jwt = require("jsonwebtoken");

// ── I/O edges, mocked ────────────────────────────────────────────────────────
//
// Module-scoped state the factories close over, so each test can set the world
// up without re-instantiating a mock. Mirrors the pattern in
// orchestration-outbox.test.js.

let mockSession = null; // the row getActiveSession returns
// Set to make the next rotateRefreshJti lose the race: another refresh of the
// same session rotated it first, to this state (see "two refreshes at once").
let mockRaceTo = null;
let mockHolderStatus = "ACTIVE"; // the account's status, D2
const mockCalls = {
  killSession: [],
  touchSession: [],
  setRefreshJti: [],
  rotateRefreshJti: [],
  removeSession: [],
  invalidateUser: [],
  events: [],
};

jest.mock("../../src/modules/security/app_user/app_user.repo", () => ({
  getActiveSession: async () => mockSession,
  getUserSafe: async (client, id) => ({ user_id: id, status: mockHolderStatus }),
  killSession: async (client, sid, killedBy) => {
    mockCalls.killSession.push({ sid, killedBy });
  },
  touchSession: async (client, sid, idleSeconds) => {
    mockCalls.touchSession.push({ sid, idleSeconds });
  },
  setRefreshJti: async (client, sid, jti) => {
    mockCalls.setRefreshJti.push({ sid, jti });
    // The database is the source of truth for "the session's current token".
    // Reflecting the write back onto the session row is what lets a test
    // present the OLD token on a second call and get real reuse detection,
    // rather than a hand-asserted approximation of it.
    if (mockSession) mockSession.refresh_jti = jti;
  },
  // The compare-and-set rotation refresh() uses (migration 15370), reflected
  // back the way the UPDATE writes it: the token rotated from, and "just now".
  rotateRefreshJti: async (client, sid, fromJti, toJti) => {
    mockCalls.rotateRefreshJti.push({ sid, fromJti, toJti });
    if (mockRaceTo) {
      Object.assign(mockSession, mockRaceTo);
      mockRaceTo = null;
      return false;
    }
    if (!mockSession || (mockSession.refresh_jti || null) !== (fromJti || null)) return false;
    mockSession.previous_refresh_jti = mockSession.refresh_jti;
    mockSession.refresh_jti = toJti;
    mockSession.rotated_seconds_ago = 0;
    return true;
  },
  roleNames: async () => [],
}));

jest.mock("../../src/shared/cache/session-store", () => ({
  indexSession: async () => {},
  listActiveSessionIds: async () => [],
  removeSession: async (sid, userId) => {
    mockCalls.removeSession.push({ sid, userId });
  },
}));

jest.mock("../../src/shared/cache/identity-cache", () => ({
  invalidateUser: async (userId) => {
    mockCalls.invalidateUser.push(userId);
  },
  invalidateGrants: async () => {},
  getAuthUser: async () => null,
  getGrants: async () => [],
}));

jest.mock("../../src/shared/events/emit", () => ({
  emitEvent: async (client, e) => {
    mockCalls.events.push(e);
  },
  audit: async () => {},
  resolveActorId: async () => null,
  clearEventTypeCache: () => {},
  WATCHER_ROLE_CODES: [],
}));

const { config } = require("../../src/config/env");
const svc = require("../../src/modules/security/app_user/app_user.service");

// The client is never actually read — every query goes through the mocked repo.
// It exists so a call that bypasses the repo and queries directly is loud.
const client = {
  query() {
    throw new Error(
      "refresh() issued a direct query; every read must go through the repo",
    );
  },
};

const USER = "user-1";
const SID = "session-1";

function makeRefreshToken({
  userId = USER,
  sessionId = SID,
  jti = "jti-1",
  typ = "refresh",
  secret = config.JWT_REFRESH_SECRET,
  expiresIn = "30d",
} = {}) {
  return jwt.sign({ sub: userId, sid: sessionId, jti, typ }, secret, {
    expiresIn,
  });
}

/** A live session, idle for `idleSeconds` and `ageSeconds` old, whose current
 *  refresh jti is `jti`. */
function liveSession({
  jti = "jti-1",
  idleSeconds = 10,
  ageSeconds = 60,
  keepSignedIn = false,
} = {}) {
  return {
    session_id: SID,
    user_id: USER,
    killed_at: null,
    last_seen_at: new Date().toISOString(),
    created_at: new Date(Date.now() - ageSeconds * 1000).toISOString(),
    refresh_jti: jti,
    keep_signed_in: keepSignedIn,
    idle_seconds: idleSeconds,
    age_seconds: ageSeconds,
  };
}

async function expectRejection(promise, code) {
  let err = null;
  try {
    await promise;
  } catch (e) {
    err = e;
  }
  if (!err) throw new Error(`expected refresh() to throw ${code}, it resolved`);
  expect(err.code).toBe(code);
  expect(err.status).toBe(401);
  return err;
}

describe("refresh() end to end (TC-Q2)", () => {
  beforeEach(() => {
    mockSession = liveSession();
    mockHolderStatus = "ACTIVE";
    mockRaceTo = null;
    for (const k of Object.keys(mockCalls)) mockCalls[k].length = 0;
  });

  describe("token validity", () => {
    it("rejects a malformed token", async () => {
      await expectRejection(
        svc.refresh(client, { refreshToken: "not-a-jwt" }),
        "INVALID_TOKEN",
      );
    });

    it("rejects an expired refresh token", async () => {
      const token = makeRefreshToken({ expiresIn: "-1s" });
      await expectRejection(
        svc.refresh(client, { refreshToken: token }),
        "INVALID_TOKEN",
      );
    });

    it("rejects an ACCESS token presented as a refresh token", async () => {
      // typ confusion. middleware/auth.js rejects typ !== "access" in the other
      // direction; this is the same guard on this side, and without it the two
      // token families collapse into one.
      const token = makeRefreshToken({ typ: "access" });
      await expectRejection(
        svc.refresh(client, { refreshToken: token }),
        "INVALID_TOKEN",
      );
    });

    it("rejects a token signed with the access secret", async () => {
      // The only thing that makes JWT_ACCESS_SECRET != JWT_REFRESH_SECRET worth
      // enforcing at boot (env.js rejects them being equal).
      const token = makeRefreshToken({ secret: config.JWT_ACCESS_SECRET });
      await expectRejection(
        svc.refresh(client, { refreshToken: token }),
        "INVALID_TOKEN",
      );
    });

    it("rejects a refresh token that carries no session id", async () => {
      const token = jwt.sign(
        { sub: USER, jti: "jti-1", typ: "refresh" },
        config.JWT_REFRESH_SECRET,
        { expiresIn: "30d" },
      );
      await expectRejection(
        svc.refresh(client, { refreshToken: token }),
        "INVALID_TOKEN",
      );
    });
  });

  describe("session validity", () => {
    it("refuses a session that no longer exists", async () => {
      mockSession = null;
      await expectRejection(
        svc.refresh(client, { refreshToken: makeRefreshToken() }),
        "SESSION_REVOKED",
      );
    });

    it("refuses a killed session", async () => {
      // Remote session-kill has to actually stop the refresh, or "sign out
      // everywhere" ends at the next fifteen-minute boundary and no further.
      mockSession = liveSession();
      mockSession.killed_at = new Date().toISOString();
      await expectRejection(
        svc.refresh(client, { refreshToken: makeRefreshToken() }),
        "SESSION_REVOKED",
      );
    });

    it("refuses a suspended or locked account and ends its session (D2, audit S-03)", async () => {
      // Seen in the Control audit: a suspended person's refresh answered 200,
      // and reactivating them brought the old session back.
      for (const status of ["SUSPENDED", "LOCKED"]) {
        mockSession = liveSession();
        mockHolderStatus = status;
        mockCalls.killSession.length = 0;
        await expectRejection(svc.refresh(client, { refreshToken: makeRefreshToken() }), "SESSION_REVOKED");
        expect(mockCalls.killSession).toEqual([{ sid: SID, killedBy: USER }]);
      }
    });

    it("refuses a token whose subject is not the session's owner", async () => {
      // A valid signature over someone else's session id.
      const token = makeRefreshToken({ userId: "user-2" });
      await expectRejection(
        svc.refresh(client, { refreshToken: token }),
        "SESSION_REVOKED",
      );
    });
  });

  describe("rotation and reuse detection", () => {
    it("rotates the refresh token and records the new jti against the session", async () => {
      const token = makeRefreshToken({ jti: "jti-1" });
      const out = await svc.refresh(client, { refreshToken: token });

      expect(mockCalls.rotateRefreshJti).toHaveLength(1);
      const stamped = { sid: mockCalls.rotateRefreshJti[0].sid, jti: mockCalls.rotateRefreshJti[0].toJti };
      expect(stamped.sid).toBe(SID);
      expect(stamped.jti).not.toBe("jti-1");
      // Rotated FROM the token presented, so a concurrent rotation loses.
      expect(mockCalls.rotateRefreshJti[0].fromJti).toBe("jti-1");

      // The returned token must be the one that was stamped — if these drift,
      // the client stores a token the server will treat as reuse on next use.
      const rotated = jwt.verify(out.refresh_token, config.JWT_REFRESH_SECRET);
      expect(rotated.jti).toBe(stamped.jti);
      expect(rotated.sid).toBe(SID);
      expect(rotated.sub).toBe(USER);
      expect(rotated.typ).toBe("refresh");
    });

    it("revokes the whole session when a rotated-away token is presented again", async () => {
      // THE TEST TC-Q2 IS ABOUT. No reference to refreshTokenReused: rotate
      // once, then replay the original token the way a thief with a stolen
      // copy would. Remove the call site and this fails.
      const original = makeRefreshToken({ jti: "jti-1" });
      await svc.refresh(client, { refreshToken: original });
      expect(mockCalls.killSession).toHaveLength(0);
      // ...presented once the grace window for a lost answer has passed.
      mockSession.rotated_seconds_ago = svc.REFRESH_GRACE_SECONDS + 1;

      const err = await expectRejection(
        svc.refresh(client, { refreshToken: original }),
        "SESSION_REVOKED",
      );
      expect(err.message).toMatch(/reuse/i);

      // Revocation must be complete, not just an error to the caller: the row
      // is killed, Redis forgets the session, and the identity cache is
      // invalidated so no cached grant outlives it.
      expect(mockCalls.killSession).toHaveLength(1);
      expect(mockCalls.killSession[0]).toEqual({ sid: SID, killedBy: USER });
      expect(mockCalls.removeSession).toHaveLength(1);
      expect(mockCalls.invalidateUser).toContain(USER);

      const logout = mockCalls.events.filter(
        (e) => e.eventTypeKey === "auth.logged_out",
      );
      expect(logout).toHaveLength(1);
      expect(logout[0].payload).toMatchObject({
        reason: "refresh_token_reuse",
      });
    });

    it("does not rotate or touch the session when reuse is detected", async () => {
      // A revoked session must not have been simultaneously refreshed. Getting
      // this wrong hands the attacker a working token on the way out.
      mockSession = liveSession({ jti: "current" });
      const stale = makeRefreshToken({ jti: "rotated-away" });
      await expectRejection(
        svc.refresh(client, { refreshToken: stale }),
        "SESSION_REVOKED",
      );
      expect(mockCalls.rotateRefreshJti).toHaveLength(0);
      expect(mockCalls.touchSession).toHaveLength(0);
    });

    it("grandfathers a legacy session that has no jti stamped yet", async () => {
      // Sessions issued before rotation shipped have refresh_jti NULL. They
      // must keep working until their next refresh stamps one, or shipping
      // rotation logs the whole estate out.
      mockSession = liveSession({ jti: null });
      const out = await svc.refresh(client, {
        refreshToken: makeRefreshToken({ jti: "whatever" }),
      });
      expect(out.access_token).toBeTruthy();
      expect(mockCalls.killSession).toHaveLength(0);
      expect(mockCalls.rotateRefreshJti).toHaveLength(1);
      expect(mockCalls.rotateRefreshJti[0].toJti).toBeTruthy();
    });
  });

  describe("the grace window on a lost answer (doc/AUTH_SESSIONS.md, Trap 2)", () => {
    // The answer to a refresh can be lost after the server rotated: a page load
    // cancels the request, a phone drops its connection. The retry presents the
    // token just rotated away. Met filming the Library video on 15/12/2026,
    // where it ended the session mid-take.
    const jtiOf = (out) => jwt.verify(out.refresh_token, config.JWT_REFRESH_SECRET).jti;

    it("answers a retry with the token just rotated away, with the session's current token", async () => {
      const original = makeRefreshToken({ jti: "jti-1" });
      const lost = await svc.refresh(client, { refreshToken: original });
      const current = jtiOf(lost);

      const retry = await svc.refresh(client, { refreshToken: original });
      expect(jtiOf(retry)).toBe(current);
      expect(retry.access_token).toBeTruthy();
      expect(mockCalls.killSession).toHaveLength(0);
      // Not rotated again: a retry cannot slide the window forward.
      expect(mockCalls.rotateRefreshJti).toHaveLength(1);
      expect(mockSession.refresh_jti).toBe(current);
    });

    it("keeps answering retries inside the window, and the re-issued token renews normally", async () => {
      const original = makeRefreshToken({ jti: "jti-1" });
      const current = jtiOf(await svc.refresh(client, { refreshToken: original }));
      mockSession.rotated_seconds_ago = svc.REFRESH_GRACE_SECONDS;
      const again = await svc.refresh(client, { refreshToken: original });
      expect(jtiOf(again)).toBe(current);

      const next = await svc.refresh(client, { refreshToken: again.refresh_token });
      expect(jtiOf(next)).not.toBe(current);
      expect(mockCalls.rotateRefreshJti).toHaveLength(2);
      expect(mockCalls.killSession).toHaveLength(0);
    });

    it("still applies the session's own rules inside the window", async () => {
      const original = makeRefreshToken({ jti: "jti-1" });
      await svc.refresh(client, { refreshToken: original });
      mockSession.killed_at = new Date().toISOString();
      await expectRejection(svc.refresh(client, { refreshToken: original }), "SESSION_REVOKED");
    });

    it("revokes on a token older than the one the session was rotated from, even inside the window", async () => {
      const first = makeRefreshToken({ jti: "jti-1" });
      const second = await svc.refresh(client, { refreshToken: first });
      await svc.refresh(client, { refreshToken: second.refresh_token });
      expect(mockSession.rotated_seconds_ago).toBe(0);

      const err = await expectRejection(svc.refresh(client, { refreshToken: first }), "SESSION_REVOKED");
      expect(err.message).toMatch(/reuse/i);
      expect(mockCalls.killSession).toHaveLength(1);
    });

    it("two refreshes at once: the one that loses the rotation gets where it went", async () => {
      // Both read jti-1 as current; the other one rotated it to jti-2 first.
      mockRaceTo = { refresh_jti: "jti-2", previous_refresh_jti: "jti-1", rotated_seconds_ago: 0 };
      const out = await svc.refresh(client, { refreshToken: makeRefreshToken({ jti: "jti-1" }) });
      expect(jtiOf(out)).toBe("jti-2");
      expect(mockCalls.killSession).toHaveLength(0);
    });

    it("refuses, without ending the session, when the race left it somewhere this token cannot follow", async () => {
      mockRaceTo = { refresh_jti: "jti-3", previous_refresh_jti: "jti-2", rotated_seconds_ago: 0 };
      await expectRejection(
        svc.refresh(client, { refreshToken: makeRefreshToken({ jti: "jti-1" }) }),
        "SESSION_REVOKED",
      );
      expect(mockCalls.killSession).toHaveLength(0);
    });
  });

  describe("inactivity enforcement (owner decision, 3 Dec 2026)", () => {
    const IDLE = config.SESSION_IDLE_MIN * 60;

    it("is an hour of no real activity by default", () => {
      expect(config.SESSION_IDLE_MIN).toBe(60);
    });

    it("kills a session whose person has been idle past SESSION_IDLE_MIN", async () => {
      mockSession = liveSession({ idleSeconds: 5 });
      const err = await expectRejection(
        svc.refresh(client, { refreshToken: makeRefreshToken(), idleSeconds: IDLE + 1 }),
        "SESSION_EXPIRED",
      );
      expect(err.message).toMatch(/inactivity/i);

      expect(mockCalls.killSession).toHaveLength(1);
      expect(mockCalls.removeSession).toHaveLength(1);
      expect(mockCalls.invalidateUser).toContain(USER);
      const logout = mockCalls.events.filter(
        (e) => e.eventTypeKey === "auth.logged_out",
      );
      expect(logout).toHaveLength(1);
      expect(logout[0].payload).toMatchObject({ reason: "inactivity_timeout", idle_seconds: IDLE + 1 });
    });

    it("never locks out a person who is working, however long since the last refresh", async () => {
      // The bug the owner named: someone typing a long form makes no request
      // for 70 minutes, so the server's own clock says "idle". The browser
      // says they pressed a key two seconds ago, and the browser is right.
      mockSession = liveSession({ idleSeconds: 70 * 60 });
      const out = await svc.refresh(client, { refreshToken: makeRefreshToken(), idleSeconds: 2 });
      expect(out.access_token).toBeTruthy();
      expect(mockCalls.killSession).toHaveLength(0);
    });

    it("records the person's last activity, not the refresh", async () => {
      // A tab polling with nobody at it reports a growing idle time; the row
      // must not look busy because the tab is.
      mockSession = liveSession();
      await svc.refresh(client, { refreshToken: makeRefreshToken(), idleSeconds: 600 });
      expect(mockCalls.touchSession).toEqual([{ sid: SID, idleSeconds: 600 }]);
    });

    it("judges a client that reports nothing by its last refresh, as before", async () => {
      mockSession = liveSession({ idleSeconds: IDLE + 1 });
      await expectRejection(
        svc.refresh(client, { refreshToken: makeRefreshToken() }),
        "SESSION_EXPIRED",
      );
      expect(mockCalls.killSession).toHaveLength(1);
    });

    it("allows a session exactly at the boundary", async () => {
      // The check is `>`, not `>=`. Asserting the boundary is what stops a
      // later refactor from quietly making the window one sweep shorter.
      mockSession = liveSession({ idleSeconds: 5 });
      const out = await svc.refresh(client, {
        refreshToken: makeRefreshToken(),
        idleSeconds: IDLE,
      });
      expect(out.access_token).toBeTruthy();
      expect(mockCalls.killSession).toHaveLength(0);
    });

    it("no longer exempts keep_signed_in sessions from the idle kill", async () => {
      // 0494 let the checkbox hold a 30-day session through any idle period,
      // the unattended-desk hole the lock exists to close. A row written under
      // that rule gets no special treatment any more.
      mockSession = liveSession({ idleSeconds: IDLE + 1, keepSignedIn: true });
      await expectRejection(
        svc.refresh(client, { refreshToken: makeRefreshToken() }),
        "SESSION_EXPIRED",
      );
      expect(mockCalls.killSession).toHaveLength(1);
    });

    it("does not kill a session whose idle time is unknown", async () => {
      // getActiveSession can return a NULL idle_seconds if last_seen_at is
      // NULL. A NaN comparison must not become a logout.
      mockSession = liveSession();
      mockSession.idle_seconds = null;
      mockSession.last_seen_at = null;
      const out = await svc.refresh(client, {
        refreshToken: makeRefreshToken(),
      });
      expect(out.access_token).toBeTruthy();
      expect(mockCalls.killSession).toHaveLength(0);
    });
  });

  describe("the sign-in length (SESSION_LENGTH_MIN): never mid-work", () => {
    const LEN = config.SESSION_LENGTH_MIN * 60;
    const PAUSE = config.SESSION_PAUSE_MIN * 60;
    const HARD = config.SESSION_HARD_MAX_MIN * 60;

    it("is eight hours by default, with a ten-minute pause and a day-long backstop", () => {
      expect(config.SESSION_LENGTH_MIN).toBe(480);
      expect(config.SESSION_PAUSE_MIN).toBe(10);
      expect(config.SESSION_HARD_MAX_MIN).toBe(1440);
    });

    it("lets a person who is working carry on past eight hours", async () => {
      mockSession = liveSession({ ageSeconds: LEN + 3600, idleSeconds: 30 });
      const out = await svc.refresh(client, { refreshToken: makeRefreshToken(), idleSeconds: 20 });
      expect(out.access_token).toBeTruthy();
      expect(out.session_expires_in).toBe(0);
      expect(mockCalls.killSession).toHaveLength(0);
      // Past the length an access token lives no longer than one pause, so a
      // lifted token dies about when the screen would lock.
      const access = jwt.verify(out.access_token, config.JWT_ACCESS_SECRET);
      expect(access.exp - access.iat).toBeLessThanOrEqual(PAUSE);
    });

    it("ends it at the first pause after eight hours", async () => {
      mockSession = liveSession({ ageSeconds: LEN + 60, idleSeconds: 5 });
      const err = await expectRejection(
        svc.refresh(client, { refreshToken: makeRefreshToken(), idleSeconds: PAUSE }),
        "SESSION_EXPIRED",
      );
      expect(err.details).toMatchObject({ reason: "session_max_age" });
      expect(err.message).toMatch(/8 hours/);
      expect(mockCalls.killSession).toHaveLength(1);
      expect(mockCalls.removeSession).toHaveLength(1);
      expect(mockCalls.rotateRefreshJti).toHaveLength(0);
      const logout = mockCalls.events.filter((e) => e.eventTypeKey === "auth.logged_out");
      expect(logout[0].payload).toMatchObject({ reason: "session_max_age" });
    });

    it("gives no deferral to a client that cannot say whether anyone is there", async () => {
      // A build from before the rule reports no activity: it gets the old
      // behaviour at the length, never an open-ended session.
      mockSession = liveSession({ ageSeconds: LEN, idleSeconds: 10 });
      await expectRejection(
        svc.refresh(client, { refreshToken: makeRefreshToken() }),
        "SESSION_EXPIRED",
      );
    });

    it("ends a session at the day-long backstop, however active", async () => {
      mockSession = liveSession({ ageSeconds: HARD, idleSeconds: 1 });
      const err = await expectRejection(
        svc.refresh(client, { refreshToken: makeRefreshToken(), idleSeconds: 1 }),
        "SESSION_EXPIRED",
      );
      expect(err.details).toMatchObject({ reason: "session_max_age" });
    });

    it("asks again at the length: the access token does not outlive it", async () => {
      // Five minutes left: the access token stops at the eight-hour mark, so
      // the API asks then (and carries on only for a person who is working).
      // The refresh token does NOT stop there: someone typing across the mark
      // refreshes after it and must find it alive.
      mockSession = liveSession({ ageSeconds: LEN - 300 });
      const out = await svc.refresh(client, { refreshToken: makeRefreshToken(), idleSeconds: 3 });
      const now = Math.floor(Date.now() / 1000);
      const access = jwt.verify(out.access_token, config.JWT_ACCESS_SECRET);
      const refresh = jwt.verify(out.refresh_token, config.JWT_REFRESH_SECRET);
      expect(access.exp - now).toBeLessThanOrEqual(300);
      expect(refresh.exp - now).toBeGreaterThan(300);
      expect(refresh.exp - now).toBeLessThanOrEqual(HARD - LEN + 300);
      expect(out.session_expires_in).toBeGreaterThan(290);
      expect(out.session_expires_in).toBeLessThanOrEqual(300);
    });

    it("keeps the access token's own TTL when the session has longer left", async () => {
      mockSession = liveSession({ ageSeconds: 60 });
      const out = await svc.refresh(client, { refreshToken: makeRefreshToken() });
      const access = jwt.verify(out.access_token, config.JWT_ACCESS_SECRET);
      expect(access.exp - access.iat).toBe(15 * 60);
      expect(out.session_expires_in).toBe(LEN - 60);
      expect(out.session_max_age).toBe(LEN);
      expect(out.session_idle_limit).toBe(config.SESSION_IDLE_MIN * 60);
      expect(out.session_pause_limit).toBe(PAUSE);
    });
  });

  describe("the happy path's contract", () => {
    it("carries sid through rotation (SEC-C2)", async () => {
      // Without this the original logout bug comes back after fifteen minutes
      // of use: the client holds a post-refresh access token with no sid, and
      // logout has nothing to revoke.
      const out = await svc.refresh(client, {
        refreshToken: makeRefreshToken(),
      });
      const access = jwt.verify(out.access_token, config.JWT_ACCESS_SECRET);
      expect(access.sid).toBe(SID);
      expect(access.sub).toBe(USER);
      expect(access.typ).toBe("access");
      expect(access.jti).toBeTruthy();
    });

    it("bumps last_seen_at (as activity now) for a client that reports nothing", async () => {
      await svc.refresh(client, { refreshToken: makeRefreshToken() });
      expect(mockCalls.touchSession).toHaveLength(1);
      expect(mockCalls.touchSession[0]).toEqual({ sid: SID, idleSeconds: 0 });
    });

    it("returns the documented envelope", async () => {
      const out = await svc.refresh(client, {
        refreshToken: makeRefreshToken(),
      });
      expect(out.token_type).toBe("Bearer");
      expect(out.expires_in).toBe(config.JWT_ACCESS_TTL);
      expect(Object.keys(out).sort()).toEqual([
        "access_token",
        "expires_in",
        "refresh_token",
        "session_expires_in",
        "session_idle_limit",
        "session_max_age",
        "session_pause_limit",
        "token_type",
      ]);
    });

    it("emits NO token-refreshed event (silent refresh is machine noise)", async () => {
      // The event was removed because it drowned the Control Tower's
      // self-scoped "Recent activity" feed — silent refresh fires every ~15
      // min on every active tab. See the "no emitEvent + no audit here on
      // purpose" comment in refresh() and the regression test at
      // tests/security/no-refresh-audits.test.js.
      await svc.refresh(client, { refreshToken: makeRefreshToken() });
      expect(
        mockCalls.events.filter(
          (e) => e.eventTypeKey === "auth.token_refreshed",
        ),
      ).toHaveLength(0);
      expect(
        mockCalls.events.filter((e) => e.eventTypeKey === "auth.logged_out"),
      ).toHaveLength(0);
    });

    it("issues a different access token on each refresh", async () => {
      // Distinct jti per issue; a reused jti would break per-token revocation.
      const a = await svc.refresh(client, { refreshToken: makeRefreshToken() });
      const b = await svc.refresh(client, { refreshToken: a.refresh_token });
      expect(jwt.verify(a.access_token, config.JWT_ACCESS_SECRET).jti).not.toBe(
        jwt.verify(b.access_token, config.JWT_ACCESS_SECRET).jti,
      );
    });

    it("lets a client refresh repeatedly by following the rotation", async () => {
      // The ordinary case, three hops deep: each returned token is accepted
      // exactly once and the session is never killed.
      let token = makeRefreshToken();
      for (let i = 0; i < 3; i += 1) {
        const out = await svc.refresh(client, { refreshToken: token });
        token = out.refresh_token;
      }
      expect(mockCalls.killSession).toHaveLength(0);
      expect(mockCalls.rotateRefreshJti).toHaveLength(3);
    });
  });
});
