"use strict";

/**
 * Email Deliverability in the admin console (SET-04, owner decision 10/12/2026).
 *
 * Deliverability left the tenant: no screen, no API, no notification. What
 * replaces it is this monitor, and these tests pin the four things that decide
 * whether it can be trusted:
 *
 *   1. CAPABILITY GATING. Reading every tenant's sending domains is ops.read;
 *      Check Now runs live DNS and blocklist lookups against a tenant's
 *      database, which is ops.operate. Neither is visible by reading a handler.
 *   2. THE LOOP. One tenant whose database cannot be read is listed with its
 *      reason and the rest still come back; tenants are read one after another
 *      and from LIVE, never in parallel and never from TEST.
 *   3. THE SHAPE. A domain the tenant sends from that has never been checked is
 *      listed as never checked, not left out; one failing record fails the
 *      domain.
 *   4. WHO IS TOLD. A PASS to FAIL transition becomes a notice in Praxis's
 *      morning summary, from the daily job and from Check Now alike.
 */

const express = require("express");
const request = require("supertest");

jest.mock("../../src/modules/mail/deliverability/deliverability.service", () => ({
  dashboard: jest.fn(async () => []),
  history: jest.fn(async () => []),
  checkAll: jest.fn(async () => ({ domains: 0, results: [] })),
}));
jest.mock("../../src/modules/mail/deliverability/deliverability.repo", () => ({
  sendingDomains: jest.fn(async () => []),
}));

const deliverability = require("../../src/modules/mail/deliverability/deliverability.service");
const repo = require("../../src/modules/mail/deliverability/deliverability.repo");
const monitor = require("../../src/services/platform/deliverability-monitor.service");

const T = (slug, extra = {}) => ({ slug, tenant_id: `${slug}-id`, display_name: slug.toUpperCase(), status: "LIVE", ...extra });

beforeEach(() => jest.clearAllMocks());

/* ── 1. Capability gating ─────────────────────────────────────────────────── */

describe("routes: capability gating", () => {
  let CAPS = new Set();
  const makeApp = () => {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.platformUser = { platform_user_id: "u1", role: "PLATFORM_SUPPORT" };
      req.platformCaps = CAPS;
      next();
    });
    app.use("/", require("../../src/modules/platform/deliverability/deliverability.routes"));
    app.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: { code: err.code, message: err.message } }));
    return app;
  };

  let overview;
  let history;
  let checkTenant;
  beforeEach(() => {
    CAPS = new Set();
    overview = jest.spyOn(monitor, "overview").mockResolvedValue({ tenants: [], totals: {} });
    history = jest.spyOn(monitor, "history").mockResolvedValue({ slug: "acme", domain: "acme.cm", rows: [] });
    checkTenant = jest.spyOn(monitor, "checkTenant").mockResolvedValue({ slug: "acme", domains: [] });
  });
  afterEach(() => jest.restoreAllMocks());

  test("the overview needs ops.read", async () => {
    await request(makeApp()).get("/ops/deliverability").expect(403);
    CAPS = new Set(["ops.read"]);
    await request(makeApp()).get("/ops/deliverability").expect(200);
    expect(overview).toHaveBeenCalledTimes(1);
  });

  test("a domain's history needs ops.read, and validates the domain and the limit", async () => {
    const url = "/ops/deliverability/acme/domains/acme.cm/history";
    await request(makeApp()).get(url).expect(403);
    CAPS = new Set(["ops.read"]);
    await request(makeApp()).get(`${url}?limit=20`).expect(200);
    expect(history).toHaveBeenCalledWith({ slug: "acme", domain: "acme.cm", limit: 20 });
    await request(makeApp()).get("/ops/deliverability/acme/domains/not a domain/history").expect(422);
    await request(makeApp()).get(`${url}?limit=5000`).expect(422);
    await request(makeApp()).get("/ops/deliverability/ACME!/domains/acme.cm/history").expect(422);
  });

  test("Check Now needs ops.operate: ops.read alone is refused", async () => {
    CAPS = new Set(["ops.read"]);
    await request(makeApp()).post("/ops/deliverability/acme/check").expect(403);
    expect(checkTenant).not.toHaveBeenCalled();
    CAPS = new Set(["ops.read", "ops.operate"]);
    await request(makeApp()).post("/ops/deliverability/acme/check").expect(200);
    expect(checkTenant).toHaveBeenCalledWith({ slug: "acme" });
  });

  test("the routes are mounted on the platform router, behind its auth", () => {
    const router = require("../../src/modules/platform/platform.routes");
    const paths = [];
    const walk = (r) => {
      for (const l of r.stack || []) {
        if (l.route) paths.push(l.route.path);
        else if (l.handle && l.handle.stack) walk(l.handle);
      }
    };
    walk(router);
    expect(paths).toEqual(expect.arrayContaining([
      "/ops/deliverability",
      "/ops/deliverability/:slug/domains/:domain/history",
      "/ops/deliverability/:slug/check",
    ]));
  });
});

/* ── 2. The loop ──────────────────────────────────────────────────────────── */

describe("overview: every LIVE tenant, one at a time", () => {
  test("a tenant that cannot be read is listed with its reason, and the rest still come back", async () => {
    const seen = [];
    const withTenant = jest.fn(async (t, env, fn) => {
      seen.push([t.slug, env]);
      if (t.slug === "broken") throw new Error("connection refused");
      return fn({ tenant: t.slug });
    });
    deliverability.dashboard.mockResolvedValue([
      { domain: "acme.cm", record: "SPF", verdict: "PASS", value: "v=spf1", checked_at: "2026-12-10T05:00:00.000Z" },
    ]);
    repo.sendingDomains.mockResolvedValue(["acme.cm"]);
    const out = await monitor.overview({ listTenants: async () => [T("acme"), T("broken"), T("zeta")], withTenant });

    expect(out.tenants.map((t) => [t.slug, t.ok])).toEqual([["acme", true], ["broken", false], ["zeta", true]]);
    expect(out.tenants[1].error).toBe("connection refused");
    expect(out.tenants[1].domains).toEqual([]);
    expect(out.totals).toEqual(expect.objectContaining({ tenants: 3, unreadable: 1, domains: 2 }));
    // LIVE only: TEST has the sample data, not the tenant's real sending domains.
    expect(seen.every(([, env]) => env === "live")).toBe(true);
  });

  test("tenants are read sequentially, never all at once", async () => {
    let open = 0;
    let peak = 0;
    const withTenant = async (_t, _env, fn) => {
      open += 1;
      peak = Math.max(peak, open);
      await new Promise((r) => setTimeout(r, 5));
      const out = await fn({});
      open -= 1;
      return out;
    };
    await monitor.overview({ listTenants: async () => [T("a1"), T("b2"), T("c3"), T("d4")], withTenant });
    expect(peak).toBe(1);
  });
});

/* ── 3. The shape ─────────────────────────────────────────────────────────── */

describe("shape", () => {
  const NOW = Date.parse("2026-12-10T06:00:00.000Z");

  test("one failing record fails the domain, and the newest check is the domain's", () => {
    const [d] = monitor.shape([
      { domain: "acme.cm", record: "SPF", verdict: "PASS", checked_at: "2026-12-10T05:00:00.000Z" },
      { domain: "acme.cm", record: "DKIM", verdict: "FAIL", suggestion: "Publish the selector", checked_at: "2026-12-10T05:01:00.000Z" },
    ], ["acme.cm"], NOW);
    expect(d.verdict).toBe("FAIL");
    expect(d.last_checked_at).toBe("2026-12-10T05:01:00.000Z");
    expect(d.records.DKIM).toEqual(expect.objectContaining({ verdict: "FAIL", suggestion: "Publish the selector" }));
    expect(monitor.failingNow(d)).toBe(true);
  });

  test("a sending domain never checked is listed as never checked, not left out", () => {
    const out = monitor.shape([], ["Acme.CM"], NOW);
    expect(out).toEqual([{ domain: "acme.cm", verdict: null, last_checked_at: null, stale: false, hosted: true, records: {} }]);
  });

  /* The false alarms LIVE showed on 10/12/2026: domains left months ago, and a
   * reverse DNS row from an earlier run, both judged as current. */
  test("a domain the tenant no longer sends from is not listed, whatever its old rows say", () => {
    const out = monitor.shape([
      { domain: "smartlsgroup.com", record: "DKIM", verdict: "PASS", checked_at: "2026-12-10T05:00:00.000Z" },
      { domain: "okveggies.com.ng", record: "SPF", verdict: "FAIL", checked_at: "2026-09-14T05:00:00.000Z" },
    ], ["smartlsgroup.com"], NOW);
    expect(out.map((d) => d.domain)).toEqual(["smartlsgroup.com"]);
  });

  test("a record left over from an earlier run is not part of the current answer", () => {
    const [d] = monitor.shape([
      { domain: "acme.cm", record: "SPF", verdict: "PASS", checked_at: "2026-12-10T05:00:00.000Z" },
      { domain: "acme.cm", record: "RBL", verdict: "UNKNOWN", checked_at: "2026-12-09T05:00:00.000Z" },
    ], ["acme.cm"], NOW);
    expect(d.records.RBL).toBeUndefined();
    expect(d.verdict).toBe("PASS");
    expect(d.hosted).toBe(true);
  });

  test("an old verdict is stale and does not count as failing now", () => {
    const [d] = monitor.shape([
      { domain: "acme.cm", record: "SPF", verdict: "FAIL", checked_at: "2026-11-20T05:00:00.000Z" },
    ], ["acme.cm"], NOW);
    expect(d.stale).toBe(true);
    expect(d.verdict).toBe("FAIL");
    expect(monitor.failingNow(d)).toBe(false);
  });

  test("an own server's reverse DNS and blocklists are part of the answer", () => {
    const [d] = monitor.shape([
      { domain: "acme.cm", record: "SPF", verdict: "PASS", checked_at: "2026-12-10T05:00:00.000Z" },
      { domain: "acme.cm", record: "PTR", verdict: "PASS", checked_at: "2026-12-10T05:00:02.000Z" },
    ], ["acme.cm"], NOW);
    expect(d.hosted).toBe(false);
    expect(d.records.PTR.verdict).toBe("PASS");
  });

  test("the overview passes the tenant's sending domains through", async () => {
    deliverability.dashboard.mockResolvedValue([]);
    repo.sendingDomains.mockResolvedValue(["new.cm"]);
    const out = await monitor.overview({ listTenants: async () => [T("acme")], withTenant: (_t, _e, fn) => fn({}) });
    expect(out.tenants[0].domains).toEqual([expect.objectContaining({ domain: "new.cm", last_checked_at: null })]);
    expect(out.totals.never_checked).toBe(1);
  });
});

/* ── 4. Check Now, history and who is told ────────────────────────────────── */

describe("checkTenant (Check Now)", () => {
  const fell = {
    domains: 1,
    results: [{ domain: "acme.cm", regressions: [{ domain: "acme.cm", record: "DKIM", from: "PASS", to: "FAIL", suggestion: "Publish the selector" }] }],
  };

  test("runs every sending domain of the tenant on LIVE and tells Praxis what fell", async () => {
    deliverability.checkAll.mockResolvedValue(fell);
    const raise = jest.fn(async () => ({}));
    const withTenant = jest.fn(async (_t, _env, fn) => fn({}));
    const out = await monitor.checkTenant({ slug: "acme" }, { resolve: async () => T("acme"), withTenant, raise });

    expect(withTenant).toHaveBeenCalledWith(expect.objectContaining({ slug: "acme" }), "live", expect.any(Function));
    expect(deliverability.checkAll).toHaveBeenCalledTimes(1);
    expect(out).toEqual(expect.objectContaining({ slug: "acme", checked: 1, regressions: 1 }));
    expect(raise).toHaveBeenCalledWith(expect.objectContaining({
      event: monitor.EVENT,
      severity: "notify",
      tenant: "acme",
      subject: expect.stringContaining("acme.cm"),
      detail: expect.stringContaining("DKIM: PASS to FAIL"),
    }));
  });

  test("an unknown organisation is a 404 and a suspended one a 409, before anything runs", async () => {
    await expect(monitor.checkTenant({ slug: "nope" }, { resolve: async () => null })).rejects.toMatchObject({ status: 404 });
    await expect(
      monitor.checkTenant({ slug: "gone" }, { resolve: async () => T("gone", { status: "SUSPENDED" }) }),
    ).rejects.toMatchObject({ status: 409 });
    expect(deliverability.checkAll).not.toHaveBeenCalled();
  });

  test("nothing fell, nobody is told", async () => {
    deliverability.checkAll.mockResolvedValue({ domains: 1, results: [{ domain: "acme.cm", regressions: [] }] });
    const raise = jest.fn();
    await monitor.checkTenant({ slug: "acme" }, { resolve: async () => T("acme"), withTenant: (_t, _e, fn) => fn({}), raise });
    expect(raise).not.toHaveBeenCalled();
  });

  test("a summary that cannot be written does not fail the check", async () => {
    deliverability.checkAll.mockResolvedValue(fell);
    const raise = jest.fn(async () => { throw new Error("platform db down"); });
    const out = await monitor.checkTenant({ slug: "acme" }, { resolve: async () => T("acme"), withTenant: (_t, _e, fn) => fn({}), raise });
    expect(out.regressions).toBe(1);
  });
});

describe("history", () => {
  test("reads one domain of one tenant from LIVE, newest first as stored", async () => {
    deliverability.history.mockResolvedValue([
      { record: "SPF", verdict: "FAIL", value: null, suggestion: "Add include", checked_at: new Date("2026-12-10T05:00:00Z") },
    ]);
    const withTenant = jest.fn(async (_t, _e, fn) => fn({}));
    const out = await monitor.history({ slug: "acme", domain: "Acme.CM", limit: 10 }, { resolve: async () => T("acme"), withTenant });
    expect(deliverability.history).toHaveBeenCalledWith(expect.anything(), "acme.cm", { limit: 10 });
    expect(withTenant.mock.calls[0][1]).toBe("live");
    expect(out.rows[0]).toEqual(expect.objectContaining({ record: "SPF", verdict: "FAIL", checked_at: "2026-12-10T05:00:00.000Z" }));
  });
});

describe("the daily job tells Praxis, not the tenant", () => {
  test("the handler hands the run to reportRegressions after the tenant connection is released", async () => {
    jest.resetModules();
    const order = [];
    jest.doMock("../../src/services/tenant/registry.service", () => ({
      withTenantConnection: async (_m, _e, fn) => {
        const out = await fn({});
        order.push("released");
        return out;
      },
    }));
    jest.doMock("../../src/modules/mail/deliverability/deliverability.service", () => ({
      checkAll: async () => ({ domains: 1, results: [] }),
    }));
    jest.doMock("../../src/modules/mail/mail/mailbox.repo", () => ({ sweepSendWindows: async () => ({ rowCount: 0 }) }));
    const report = jest.fn(async () => { order.push("reported"); return { reported: 0 }; });
    jest.doMock("../../src/services/platform/deliverability-monitor.service", () => ({ reportRegressions: report }));
    const handler = require("../../src/jobs/handlers/deliverability-check");
    const meta = { slug: "acme", db_name: "praxis_acme" };
    const out = await handler({ data: { tenantMeta: meta, env: "live" } });
    expect(report).toHaveBeenCalledWith(meta, expect.objectContaining({ domains: 1 }));
    expect(order).toEqual(["released", "reported"]);
    expect(out.swept_send_windows).toBe(0);
    jest.dontMock("../../src/services/tenant/registry.service");
  });
});
