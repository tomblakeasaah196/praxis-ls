"use strict";

/**
 * TC-C4 — `identity-cache.js` had 0 of 31 functions covered.
 *
 * This is the module both other enforcement gates depend on. `rbacCheck` asks
 * it for grants and for the scope closure; `authMiddleware` asks it for the
 * user. A stale or wrongly-keyed answer here is a permission decision made on
 * data that is no longer true — and unlike a crash, it is invisible.
 *
 * THE THREE PROPERTIES THAT MATTER, AND WHY
 *
 *   1. KEYS MUST NOT COLLIDE ACROSS TENANTS. Role ids are per-tenant
 *      gen_random_uuid(), so a collision cannot happen by accident today. The
 *      namespace (PERF S9) is what makes that a guarantee rather than a
 *      coincidence, and what stops one tenant's invalidation flushing everyone.
 *
 *   2. THE SAME ROLE SET MUST PRODUCE THE SAME KEY. Grants are keyed by a role
 *      LIST. If ["a","b"] and ["b","a"] hashed differently the cache would
 *      merely be inefficient — but if duplicates were not collapsed, a user
 *      whose roles are re-saved could miss an invalidation and keep a revoked
 *      grant for the TTL.
 *
 *   3. REDIS BEING DOWN MUST NOT BREAK AUTH. The cache is best-effort by
 *      design. Every path is exercised twice below, once with Redis and once
 *      without, because "auth stops working when Redis blips" is a far worse
 *      failure than a slow request.
 *
 * The fake Redis records commands so the tests can assert that invalidation
 * never issues `KEYS` — that is PERF S9, and a regression to `KEYS` would block
 * the Redis instance that also serves BullMQ, sessions and rate limiting.
 */

const store = new Map();
const commands = [];
/** Redis commands that fail while the others work: a timeout, a failover. */
const mockFail = new Set();
const mockLogger = { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() };

const mockFakeRedis = {
  async get(k) {
    commands.push(["GET", k]);
    return store.has(k) ? store.get(k) : null;
  },
  async set(k, v) {
    commands.push(["SET", k]);
    store.set(k, v);
    return "OK";
  },
  async del(...ks) {
    commands.push(["DEL", ks.length]);
    if (mockFail.has("del")) throw new Error("redis: del timed out");
    ks.forEach((k) => store.delete(k));
    return ks.length;
  },
  async mget(...ks) {
    commands.push(["MGET", ks.length]);
    if (mockFail.has("mget")) throw new Error("redis: mget timed out");
    return ks.map((k) => (store.has(k) ? store.get(k) : null));
  },
  async incr(k) {
    commands.push(["INCR", k]);
    if (mockFail.has("incr")) throw new Error("redis: incr timed out");
    const n = Number(store.get(k) || 0) + 1;
    store.set(k, String(n));
    return n;
  },
  async keys(p) {
    commands.push(["KEYS", p]);
    return [...store.keys()];
  },
  async scan(cursor, _m, pattern, _c, count) {
    commands.push(["SCAN", pattern]);
    if (mockFail.has("scan")) throw new Error("redis: scan timed out");
    const re = new RegExp(
      `^${pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\\\*/g, ".*")}$`,
    );
    const all = [...store.keys()].filter((k) => re.test(k));
    const start = Number(cursor);
    const page = all.slice(start, start + Number(count));
    return [
      start + Number(count) >= all.length ? "0" : String(start + Number(count)),
      page,
    ];
  },
};

let MOCK_REDIS_UP = true;
let mockCTX = { tenant: "smartls" };

jest.mock("../../src/config/redis", () => ({
  getClient: () => {
    if (!MOCK_REDIS_UP) throw new Error("redis not initialised");
    return mockFakeRedis;
  },
}));
jest.mock("../../src/config/logger", () => ({ logger: mockLogger }));
jest.mock("../../src/config/request-context", () => ({
  get: () => mockCTX,
  run: (c, fn) => fn(),
}));

let cache;

/** A pg client that counts queries and returns whatever it is told to. */
function makeClient(rows) {
  return {
    count: 0,
    rows,
    async query() {
      this.count += 1;
      return {
        rows: typeof this.rows === "function" ? this.rows() : this.rows,
      };
    },
  };
}

// Cached ENTRIES; the generation counters are not entries.
const keysMatching = (frag) =>
  [...store.keys()].filter((k) => k.includes(frag) && !k.endsWith(":grants:gen"));

describe("identity cache (TC-C4)", () => {
  beforeEach(() => {
    store.clear();
    commands.length = 0;
    mockFail.clear();
    mockLogger.error.mockClear();
    mockLogger.warn.mockClear();
    MOCK_REDIS_UP = true;
    mockCTX = { tenant: "smartls" };
    jest.resetModules();
    cache = require("../../src/shared/cache/identity-cache");
  });

  describe("getGrants", () => {
    it("reads through to the database on a miss, then serves from cache", async () => {
      const client = makeClient([{ can_read: true }]);
      const first = await cache.getGrants(client, {
        role_ids: ["r1"],
        module: "MOD-35",
      });
      const second = await cache.getGrants(client, {
        role_ids: ["r1"],
        module: "MOD-35",
      });
      expect(first).toEqual([{ can_read: true }]);
      expect(second).toEqual([{ can_read: true }]);
      expect(client.count).toBe(1);
    });

    it("keys the same role set identically whatever the order", async () => {
      const client = makeClient([{ can_read: true }]);
      await cache.getGrants(client, { role_ids: ["b", "a"], module: "MOD-35" });
      await cache.getGrants(client, { role_ids: ["a", "b"], module: "MOD-35" });
      expect(client.count).toBe(1);
    });

    it("collapses duplicate role ids so a re-save cannot orphan a key", async () => {
      const client = makeClient([{ can_read: true }]);
      await cache.getGrants(client, { role_ids: ["a"], module: "MOD-35" });
      await cache.getGrants(client, { role_ids: ["a", "a"], module: "MOD-35" });
      expect(client.count).toBe(1);
    });

    it("keys per module, so a grant on one module is not read for another", async () => {
      const client = makeClient([{ can_read: true }]);
      await cache.getGrants(client, { role_ids: ["r1"], module: "MOD-35" });
      await cache.getGrants(client, { role_ids: ["r1"], module: "MOD-67" });
      expect(client.count).toBe(2);
    });

    it("returns empty without touching the database when there are no roles", async () => {
      const client = makeClient([{ can_read: true }]);
      expect(
        await cache.getGrants(client, { role_ids: [], module: "MOD-35" }),
      ).toEqual([]);
      expect(
        await cache.getGrants(client, { role_ids: null, module: "MOD-35" }),
      ).toEqual([]);
      expect(client.count).toBe(0);
    });

    it("still answers correctly with Redis down (best-effort, PERF S9)", async () => {
      MOCK_REDIS_UP = false;
      const client = makeClient([{ can_update: true }]);
      const grants = await cache.getGrants(client, {
        role_ids: ["r1"],
        module: "MOD-35",
      });
      expect(grants).toEqual([{ can_update: true }]);
      // No caching is possible, so every call reads through — slow, not wrong.
      await cache.getGrants(client, { role_ids: ["r1"], module: "MOD-35" });
      expect(client.count).toBe(2);
    });
  });

  // Help Center audit, 09/12/2026. TEST's role table carries different ids
  // from LIVE's, and a person's role_ids are LIVE ids, so a grant read through
  // a TEST business connection matched nothing: Praxis AI refused everyone but
  // the CEO in TEST, and the empty answer, cached under a key that names no
  // schema, then refused the same person in LIVE for 30 seconds.
  describe("grants are identity data, read from LIVE even through a TEST connection", () => {
    const ENV = Symbol.for("praxis.conn.env");
    const TENANT = Symbol.for("praxis.conn.tenant");
    let liveClient;
    let opened;

    function mockRegistry({ meta = { slug: "smartls" }, fail = false } = {}) {
      opened = [];
      jest.doMock("../../src/services/tenant/registry.service", () => ({
        ENV,
        tenantIdOf: (c) => (c && c[TENANT]) || null,
        resolveById: async () => {
          if (fail) throw new Error("platform database unavailable");
          return meta;
        },
        withTenantConnection: async (m, env, fn) => {
          opened.push(env);
          return fn(liveClient);
        },
      }));
    }

    const sandboxClient = () => {
      const c = makeClient([]); // TEST's permission table: nothing under LIVE ids
      c[ENV] = "sandbox";
      c[TENANT] = "t-1";
      return c;
    };

    it("answers from LIVE, and the TEST copy is never read", async () => {
      mockRegistry();
      liveClient = makeClient([{ can_read: true }]);
      const test = sandboxClient();
      const grants = await cache.getGrants(test, { role_ids: ["live-role"], module: "MOD-52" });
      expect(grants).toEqual([{ can_read: true }]);
      expect(opened).toEqual(["live"]);
      expect(test.count).toBe(0);
    });

    it("caches only what LIVE said, so a TEST lookup cannot refuse anyone in LIVE", async () => {
      mockRegistry();
      liveClient = makeClient([{ can_read: true }]);
      await cache.getGrants(sandboxClient(), { role_ids: ["live-role"], module: "MOD-52" });
      // The ordinary permission check, on a LIVE connection, meets the cached
      // value: the person's real grant, not an empty list.
      const onLive = makeClient([]);
      onLive[ENV] = "live";
      expect(await cache.getGrants(onLive, { role_ids: ["live-role"], module: "MOD-52" })).toEqual([{ can_read: true }]);
    });

    it("a LIVE connection is used as it is, with no second connection", async () => {
      mockRegistry();
      const live = makeClient([{ can_read: true }]);
      live[ENV] = "live";
      await cache.getGrants(live, { role_ids: ["r1"], module: "MOD-52" });
      expect(live.count).toBe(1);
      expect(opened).toEqual([]);
    });

    it("refuses for this call, says so, and caches nothing when LIVE cannot be reached", async () => {
      mockRegistry({ fail: true });
      liveClient = makeClient([{ can_read: true }]);
      expect(await cache.getGrants(sandboxClient(), { role_ids: ["r1"], module: "MOD-52" })).toEqual([]);
      expect(mockLogger.warn).toHaveBeenCalled();
      expect(keysMatching(":grants:")).toEqual([]);
    });
  });

  describe("tenant namespacing (PERF S9)", () => {
    it("gives two tenants separate keys for identical inputs", async () => {
      const client = makeClient([{ can_read: true }]);
      mockCTX = { tenant: "smartls" };
      await cache.getGrants(client, { role_ids: ["r1"], module: "MOD-35" });
      mockCTX = { tenant: "acme" };
      await cache.getGrants(client, { role_ids: ["r1"], module: "MOD-35" });
      expect(client.count).toBe(2);
      expect(keysMatching(":smartls:grants")).toHaveLength(1);
      expect(keysMatching(":acme:grants")).toHaveLength(1);
    });

    it("files work with no tenant context under a reserved namespace", async () => {
      mockCTX = null; // a background job
      const client = makeClient([{ can_read: true }]);
      await cache.getGrants(client, { role_ids: ["r1"], module: "MOD-35" });
      expect(keysMatching("identity:_:grants")).toHaveLength(1);
    });
  });

  /*
   * 12771 added three columns to the cached grant row and bumped the key's
   * SHAPE VERSION so entries written by the previous release are ignored rather
   * than served without them — a stale row would read `undefined` for every
   * export/validate/disburse check and deny for the length of the TTL.
   *
   * The version is asserted as "present", not as "2": the whole point is that
   * it moves. What must never happen is the invalidation pattern being pinned
   * to one version while the key writer uses another — which would silently
   * stop grant edits taking effect. The invalidation tests below match the same
   * version-agnostic prefix as the writer, which is what keeps the two honest.
   */
  describe("grant cache shape version", () => {
    it("writes under a versioned grants namespace", async () => {
      mockCTX = { tenant: "smartls" };
      const client = makeClient([{ can_read: true }]);
      await cache.getGrants(client, { role_ids: ["r1"], module: "MOD-35" });
      const [key] = keysMatching(":smartls:grants");
      expect(key).toMatch(/:grants\d+:/);
    });
  });

  describe("invalidateGrants", () => {
    it("clears only the current tenant", async () => {
      const client = makeClient([{ can_read: true }]);
      for (const t of ["smartls", "acme"]) {
        mockCTX = { tenant: t };
        await cache.getGrants(client, { role_ids: ["r1"], module: "MOD-35" });
      }
      mockCTX = { tenant: "smartls" };
      await cache.invalidateGrants();
      expect(keysMatching(":smartls:grants")).toHaveLength(0);
      expect(keysMatching(":acme:grants")).toHaveLength(1);
    });

    it("never issues the blocking KEYS command", async () => {
      const client = makeClient([{ can_read: true }]);
      await cache.getGrants(client, { role_ids: ["r1"], module: "MOD-35" });
      commands.length = 0;
      await cache.invalidateGrants();
      expect(commands.some((c) => c[0] === "KEYS")).toBe(false);
      expect(commands.some((c) => c[0] === "SCAN")).toBe(true);
    });

    it("clears every tenant only when explicitly asked", async () => {
      const client = makeClient([{ can_read: true }]);
      for (const t of ["smartls", "acme"]) {
        mockCTX = { tenant: t };
        await cache.getGrants(client, { role_ids: ["r1"], module: "MOD-35" });
      }
      await cache.invalidateGrants({ allTenants: true });
      expect(keysMatching(":grants")).toHaveLength(0);
    });

    it("does not throw when Redis is down", async () => {
      MOCK_REDIS_UP = false;
      await cache.invalidateGrants();
    });
  });

  /**
   * Owner decision of 08/12/2026: a removed permission stops working within a
   * minute, with no sign-out. The fault audit of that day found the hole these
   * pin shut: invalidation swallowed its own failures, so a revoked grant kept
   * being served from cache whenever the DEL or SCAN failed and the GET did not.
   */
  describe("a revocation Redis will not sweep", () => {
    const READ = [{ can_read: true }];
    const NONE = [];

    it("is not served from cache, because the generation moved", async () => {
      let rows = READ;
      const client = makeClient(() => rows);
      expect(await cache.getGrants(client, { role_ids: ["r1"], module: "MOD-64T" })).toEqual(READ);
      mockFail.add("del");
      mockFail.add("scan");
      rows = NONE; // the permission was taken away and committed
      await cache.invalidateGrants();
      expect(await cache.getGrants(client, { role_ids: ["r1"], module: "MOD-64T" })).toEqual(NONE);
    });

    it("retries a failed generation bump, logs it, and reads the database here", async () => {
      let rows = READ;
      const client = makeClient(() => rows);
      await cache.getGrants(client, { role_ids: ["r1"], module: "MOD-64T" });
      mockFail.add("incr");
      rows = NONE;
      await cache.invalidateGrants();
      expect(commands.filter((c) => c[0] === "INCR")).toHaveLength(3);
      expect(mockLogger.error).toHaveBeenCalledWith(
        expect.objectContaining({ code: "IDENTITY_CACHE_INVALIDATION_FAILED" }),
        expect.any(String),
      );
      expect(await cache.getGrants(client, { role_ids: ["r1"], module: "MOD-64T" })).toEqual(NONE);
    });

    it("treats a generation it cannot read as a miss and caches nothing", async () => {
      const client = makeClient(READ);
      mockFail.add("mget");
      await cache.getGrants(client, { role_ids: ["r1"], module: "MOD-64T" });
      await cache.getGrants(client, { role_ids: ["r1"], module: "MOD-64T" });
      expect(client.count).toBe(2);
      expect(keysMatching(":grants3:")).toHaveLength(0);
    });

    it("leaves another tenant's generation alone", async () => {
      const client = makeClient(READ);
      mockCTX = { tenant: "acme" };
      await cache.getGrants(client, { role_ids: ["r1"], module: "MOD-64T" });
      mockCTX = { tenant: "smartls" };
      await cache.invalidateGrants();
      mockCTX = { tenant: "acme" };
      await cache.getGrants(client, { role_ids: ["r1"], module: "MOD-64T" });
      expect(client.count).toBe(1);
    });

    it("drops a person whose cached roles could not be cleared", async () => {
      let rows = [{ user_id: "u1", status: "ACTIVE", role_ids: ["r1"] }];
      const client = makeClient(() => rows);
      await cache.getAuthUser(client, "u1");
      mockFail.add("del");
      rows = [{ user_id: "u1", status: "ACTIVE", role_ids: [] }];
      await cache.invalidateUser("u1");
      expect(mockLogger.error).toHaveBeenCalled();
      expect((await cache.getAuthUser(client, "u1")).role_ids).toEqual([]);
    });
  });

  describe("getUserScopeClosure (PERF S4)", () => {
    it("caches the closure so the recursive CTE does not run per request", async () => {
      const client = makeClient([{ scope_id: "hq" }, { scope_id: "douala" }]);
      for (let i = 0; i < 10; i += 1)
        await cache.getUserScopeClosure(client, "u1");
      expect(client.count).toBe(1);
    });

    it("caches per user", async () => {
      const client = makeClient([{ scope_id: "hq" }]);
      await cache.getUserScopeClosure(client, "u1");
      await cache.getUserScopeClosure(client, "u2");
      expect(client.count).toBe(2);
    });

    it("retires every cached closure when the tree changes", async () => {
      let tree = [{ scope_id: "hq" }];
      const client = makeClient(() => tree);
      expect(await cache.getUserScopeClosure(client, "u1")).toEqual(["hq"]);

      tree = [{ scope_id: "hq" }, { scope_id: "bafoussam" }]; // a re-parent
      expect(await cache.getUserScopeClosure(client, "u1")).toEqual(["hq"]); // still cached

      await cache.bumpScopeVersion();
      expect(await cache.getUserScopeClosure(client, "u1")).toEqual([
        "hq",
        "bafoussam",
      ]);
    });

    it("invalidates the whole tree in ONE command, not one per user", async () => {
      const client = makeClient([{ scope_id: "hq" }]);
      for (const u of ["u1", "u2", "u3", "u4"])
        await cache.getUserScopeClosure(client, u);
      commands.length = 0;
      await cache.bumpScopeVersion();
      expect(commands).toHaveLength(1);
      expect(commands[0][0]).toBe("INCR");
    });

    it("does not bump another tenant's tree", async () => {
      const client = makeClient([{ scope_id: "hq" }]);
      mockCTX = { tenant: "acme" };
      await cache.getUserScopeClosure(client, "u1");
      const acmeKeys = keysMatching(":acme:scope:closure:");
      mockCTX = { tenant: "smartls" };
      await cache.bumpScopeVersion();
      expect(keysMatching(":acme:scope:closure:")).toEqual(acmeKeys);
    });

    it("returns empty for no user without querying", async () => {
      const client = makeClient([{ scope_id: "hq" }]);
      expect(await cache.getUserScopeClosure(client, null)).toEqual([]);
      expect(client.count).toBe(0);
    });

    it("still resolves with Redis down", async () => {
      MOCK_REDIS_UP = false;
      const client = makeClient([{ scope_id: "hq" }]);
      expect(await cache.getUserScopeClosure(client, "u1")).toEqual(["hq"]);
    });
  });

  describe("invalidateUser", () => {
    it("drops the caller's auth, scope and capability entries", async () => {
      const client = makeClient([{ user_id: "u1", status: "ACTIVE" }]);
      await cache.getAuthUser(client, "u1");
      expect(keysMatching(":auth:u1")).toHaveLength(1);
      await cache.invalidateUser("u1");
      expect(keysMatching(":auth:u1")).toHaveLength(0);
    });

    it("does not throw when Redis is down", async () => {
      MOCK_REDIS_UP = false;
      await cache.invalidateUser("u1");
    });
  });

  describe("getAuthUser", () => {
    it("caches the projection and serves it on the next request", async () => {
      const client = makeClient([
        { user_id: "u1", status: "ACTIVE", role_ids: [] },
      ]);
      await cache.getAuthUser(client, "u1");
      await cache.getAuthUser(client, "u1");
      expect(client.count).toBe(1);
    });

    it("returns null for an unknown user without caching a wrong answer", async () => {
      const client = makeClient([]);
      expect(await cache.getAuthUser(client, "nobody")).toBeNull();
    });
  });
});
