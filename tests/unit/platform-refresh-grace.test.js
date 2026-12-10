"use strict";

/**
 * Two console windows renewing one platform sign-in (3 Dec 2026).
 *
 * The installed admin app and a browser tab both renewed with the same refresh
 * token; the second use was read as a stolen copy and the whole session ended,
 * after which every save failed with 401. The server now accepts a second use
 * for REFRESH_GRACE_MS and hands back the same session the first caller got.
 * Past the window, reuse still kills the chain.
 *
 * The JWT layer is real; only the platform database is an in-memory table.
 */

const jwt = require("jsonwebtoken");

const mockSessions = new Map();
const mockUser = { platform_user_id: "11111111-1111-4111-8111-111111111111", email: "a@example.test", full_name: "A", role: "PLATFORM_ROOT_ADMIN", is_active: true };
// The clock starts at the real time this file loads, on a whole second. It
// was once pinned to 3 Dec 2026, and the sessions built from it expire seven
// days later: any clock the code read besides the mocked Date.now (a bare
// `new Date()`, jsonwebtoken's own) then failed the suite from 10 Dec on.
const START = Math.floor(Date.now() / 1000) * 1000;
let mockClock = START;

jest.mock("../../src/services/platform/db", () => {
  const crypto = require("crypto");
  const row = (id) => mockSessions.get(id);
  return {
    query: async (sql, params = []) => {
      const q = sql.replace(/\s+/g, " ");
      if (/FROM platform\.platform_user WHERE platform_user_id/.test(q)) return { rows: [mockUser] };
      if (/INSERT INTO platform\.platform_session/.test(q)) {
        const id = crypto.randomUUID();
        mockSessions.set(id, {
          session_id: id,
          platform_user_id: params[0],
          refresh_jti: params[1],
          issued_at: new Date(mockClock).toISOString(),
          expires_at: new Date(mockClock + 7 * 86_400_000).toISOString(),
          killed_at: null,
          replaced_by: null,
        });
        return { rows: [{ session_id: id }], rowCount: 1 };
      }
      if (/SET replaced_by = \$2/.test(q)) {
        const s = row(params[0]);
        if (!s || (/replaced_by IS NULL/.test(q) && s.replaced_by)) return { rows: [], rowCount: 0 };
        s.replaced_by = params[1];
        return { rows: [], rowCount: 1 };
      }
      if (/SET killed_at = now\(\) WHERE session_id = \$1$/.test(q.trim())) {
        const s = row(params[0]);
        if (s) s.killed_at = new Date(mockClock).toISOString();
        return { rows: [], rowCount: s ? 1 : 0 };
      }
      if (/WITH RECURSIVE chain/.test(q)) {
        let id = params[0];
        while (id && row(id)) {
          row(id).killed_at = row(id).killed_at || new Date(mockClock).toISOString();
          id = row(id).replaced_by;
        }
        return { rows: [], rowCount: 1 };
      }
      if (/FROM platform\.platform_session WHERE session_id = \$1/.test(q)) {
        const s = row(params[0]);
        return { rows: s ? [{ ...s }] : [] };
      }
      throw new Error(`unexpected query in test: ${q.slice(0, 120)}`);
    },
  };
});

const auth = require("../../src/services/platform/auth.service");
const { config } = require("../../src/config/env");

const realNow = Date.now;
beforeEach(() => {
  mockSessions.clear();
  mockClock = START;
  Date.now = () => mockClock;
});
afterAll(() => {
  Date.now = realNow;
});

/** A refresh token for a fresh session, as login would make it. */
function loginToken() {
  const crypto = require("crypto");
  const id = crypto.randomUUID();
  const jti = crypto.randomUUID();
  mockSessions.set(id, {
    session_id: id,
    platform_user_id: mockUser.platform_user_id,
    refresh_jti: jti,
    issued_at: new Date(mockClock).toISOString(),
    expires_at: new Date(mockClock + 7 * 86_400_000).toISOString(),
    killed_at: null,
    replaced_by: null,
  });
  return jwt.sign({ sub: mockUser.platform_user_id, typ: "platform_refresh", sid: id, jti }, config.JWT_REFRESH_SECRET, { expiresIn: "7d" });
}

const sidOf = (t) => jwt.decode(t).sid;

describe("platform refresh: two windows, one sign-in", () => {
  test("the same token twice within the grace window: both renew, onto the same session, nothing killed", async () => {
    const t0 = loginToken();
    const a = await auth.refresh({ refreshToken: t0 });
    mockClock += 5_000;
    const b = await auth.refresh({ refreshToken: t0 });
    expect(sidOf(b.refresh_token)).toBe(sidOf(a.refresh_token));
    expect(b.access_token).toBeTruthy();
    expect([...mockSessions.values()].filter((s) => s.killed_at)).toEqual([]);
    // And the chain carries on from there.
    const c = await auth.refresh({ refreshToken: b.refresh_token });
    expect(sidOf(c.refresh_token)).not.toBe(sidOf(b.refresh_token));
  });

  test("the same token after the grace window is reuse, and ends the whole chain", async () => {
    const t0 = loginToken();
    const a = await auth.refresh({ refreshToken: t0 });
    mockClock += auth.REFRESH_GRACE_MS + 1_000;
    await expect(auth.refresh({ refreshToken: t0 })).rejects.toMatchObject({ code: "SESSION_REVOKED", status: 401 });
    await expect(auth.refresh({ refreshToken: a.refresh_token })).rejects.toMatchObject({ code: "SESSION_REVOKED" });
  });

  test("grace follows the chain to its live end, but not through a killed session", async () => {
    const t0 = loginToken();
    const a = await auth.refresh({ refreshToken: t0 });
    const b = await auth.refresh({ refreshToken: a.refresh_token });
    mockClock += 2_000;
    const late = await auth.refresh({ refreshToken: t0 });
    expect(sidOf(late.refresh_token)).toBe(sidOf(b.refresh_token));

    mockSessions.get(sidOf(b.refresh_token)).killed_at = new Date(mockClock).toISOString();
    await expect(auth.refresh({ refreshToken: t0 })).rejects.toMatchObject({ code: "SESSION_REVOKED" });
  });

  test("a token for the session with a different jti is never given grace", async () => {
    const t0 = loginToken();
    await auth.refresh({ refreshToken: t0 });
    const forged = jwt.sign({ sub: mockUser.platform_user_id, typ: "platform_refresh", sid: sidOf(t0), jti: "22222222-2222-4222-8222-222222222222" }, config.JWT_REFRESH_SECRET, { expiresIn: "7d" });
    await expect(auth.refresh({ refreshToken: forged })).rejects.toMatchObject({ code: "SESSION_REVOKED" });
  });
});

describe("platform who-am-I (GET /api/platform/me)", () => {
  test("returns the same user shape as login, with the role's capabilities", async () => {
    const me = await auth.whoAmI(mockUser);
    expect(me).toMatchObject({ platform_user_id: mockUser.platform_user_id, email: mockUser.email, full_name: "A", role: "PLATFORM_ROOT_ADMIN" });
    // Root Admin: the whole catalogue, so Monitoring, Users and Roles all show.
    expect(me.capabilities).toEqual(expect.arrayContaining(["ops.read", "errors.read", "users.read", "roles.read"]));
  });

  test("is routed behind the platform sign-in and asks for no capability", () => {
    const src = require("fs").readFileSync(require("path").join(__dirname, "../../src/modules/platform/platform.routes.js"), "utf8");
    expect(src.indexOf('router.get("/me", c.me)')).toBeGreaterThan(src.indexOf("router.use(platformAuth)"));
  });
});

describe("GET /me answers for the caller only", () => {
  test("the controller passes the verified caller and nothing from the request", async () => {
    const spy = jest.spyOn(auth, "whoAmI");
    const c = require("../../src/modules/platform/platform.controller");
    const caller = { ...mockUser, platform_user_id: "33333333-3333-4333-8333-333333333333" };
    const res = { json: jest.fn() };
    await c.me({ platformUser: caller, query: { id: mockUser.platform_user_id }, params: {}, body: { platform_user_id: "x" } }, res, (e) => { throw e; });
    expect(spy).toHaveBeenCalledWith(caller);
    expect(res.json.mock.calls[0][0].data.platform_user_id).toBe(caller.platform_user_id);
    spy.mockRestore();
  });
});
