"use strict";
/**
 * What the health sweep counts as an open error, against the REAL platform
 * database. The fault this guards (25/12/2026) was a query that no database
 * would answer: a stubbed one answered it happily for months.
 *
 * One transaction for the suite, rolled back at the end: the sweep's own
 * queries are sent down that connection. Needs the platform database (DB_*),
 * as the CI migrations job has it; self-skips otherwise.
 */
const hasDb = !!process.env.DATABASE_URL && !!process.env.DB_NAME;
const d = hasDb ? describe : describe.skip;

jest.mock("../../src/services/tenant/registry.service", () => ({
  poolStats: jest.fn(() => ({ detail: [] })),
  listActiveTenants: jest.fn(),
  withTenantConnection: jest.fn(async () => true),
}));
jest.mock("../../src/services/tenant/pooler-stats.service", () => ({ pools: jest.fn(async () => null) }));
jest.mock("../../src/services/platform/provisioning.service", () => ({
  fleetSchemaStatus: jest.fn(async () => ({ tenants: [] })),
}));
jest.mock("../../src/services/platform/runtime-config.service", () => ({ opsTuning: jest.fn(async () => ({})) }));

d("open errors per customer (real Postgres)", () => {
  const tag = Math.random().toString(36).slice(2, 8);
  const samples = {};
  let platformDb;
  let errors;
  let c;

  async function tenant(name) {
    const { rows } = await c.query(
      "INSERT INTO platform.tenant (slug, legal_name, display_name) VALUES ($1::text, $1::text, $1::text) RETURNING tenant_id, slug",
      [`errs-${name}-${tag}`],
    );
    return { name, db_name: `tenant_${name}`, ...rows[0] };
  }

  const fault = (t, signature, { level = "error", seenHoursAgo = 1, resolved = false, times = 1 } = {}) =>
    c.query(
      `INSERT INTO platform.error_event (tenant_id, signature, level, message, first_seen, last_seen, occurrence_count, resolved_at)
       VALUES ($1, $2, $3, 'test', now() - interval '10 days', now() - make_interval(hours => $4::int), $5, CASE WHEN $6 THEN now() END)`,
      [t && t.tenant_id, `${signature}-${tag}`, level, seenHoursAgo, times, resolved],
    );

  beforeAll(async () => {
    platformDb = require("../../src/services/platform/db");
    errors = require("../../src/services/platform/errors.service");
    const health = require("../../src/services/platform/health-rollup.service");
    c = await platformDb.getOpsPool().connect();
    await c.query("BEGIN");
    jest.spyOn(platformDb, "opsQuery").mockImplementation((sql, params) => c.query(sql, params));
    jest.spyOn(platformDb, "query").mockImplementation((sql, params) => c.query(sql, params));

    const tenants = {};
    for (const n of ["busy", "none", "fixed", "old", "notices"]) tenants[n] = await tenant(n);
    // Began ten days ago, still happening, 4,000 times: one open error.
    await fault(tenants.busy, "loop", { times: 4000 });
    await fault(tenants.busy, "crash", { level: "fatal", seenHoursAgo: 23 });
    await fault(tenants.busy, "fixed", { resolved: true });
    await fault(tenants.busy, "old", { seenHoursAgo: 25 });
    await fault(tenants.fixed, "fixed", { resolved: true });
    await fault(tenants.old, "old", { seenHoursAgo: 25 });
    await fault(tenants.notices, "notice", { level: "notice" });
    await fault(tenants.notices, "warning", { level: "warning" });
    // A fault of the platform itself belongs to no customer.
    await fault(null, "platform-wide");

    await health.collectFleetHealth({ tenants: Object.values(tenants) });
    for (const t of Object.values(tenants)) {
      const { rows } = await c.query("SELECT * FROM platform.tenant_health WHERE tenant_id = $1", [t.tenant_id]);
      samples[t.name] = { ...rows[0], slug: t.slug };
    }
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    if (c) {
      await c.query("ROLLBACK");
      c.release();
    }
    if (platformDb) await platformDb.close();
  });

  test("counts the kinds of error still open and seen in the last 24 hours, not every occurrence", () => {
    expect(samples.busy.error_count_24h).toBe(2);
    expect(Date.now() - new Date(samples.busy.last_error_at).getTime()).toBeLessThan(2 * 3600_000);
  });

  test.each([
    ["no error at all", "none"],
    ["only a fixed one", "fixed"],
    ["only one last seen 25 hours ago", "old"],
    ["only a notice and a warning", "notices"],
  ])("a customer with %s has 0, not an unknown", (_what, name) => {
    expect(samples[name].error_count_24h).toBe(0);
    expect(samples[name].last_error_at).toBeNull();
  });

  test("agrees with the Faults page: Active, Fatal and Error, last 24 hours", async () => {
    for (const s of Object.values(samples)) {
      const page = await errors.list({ tenant: s.slug, level: "fatal,error", from: new Date(Date.now() - 86_400_000).toISOString() });
      expect(page.total).toBe(s.error_count_24h);
    }
  });
});
