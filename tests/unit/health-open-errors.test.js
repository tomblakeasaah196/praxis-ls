"use strict";

/**
 * The health sweep's count of open errors per customer (found 25/12/2026).
 *
 * It asked each TENANT database for `error_event`, a table that exists only in
 * the platform database, so every sweep failed, a silent catch turned that into
 * null, and neither the figure on a support ticket nor the amber rule ever
 * worked. What the SQL counts (resolved, old and notice rows left out) is
 * checked against a real Postgres in tests/integration/health-open-errors.test.js.
 */

jest.mock("../../src/services/platform/db", () => ({ query: jest.fn(), opsQuery: jest.fn() }));
jest.mock("../../src/services/tenant/registry.service", () => ({
  poolStats: jest.fn(() => ({ detail: [] })),
  listActiveTenants: jest.fn(),
  withTenantConnection: jest.fn(),
}));
jest.mock("../../src/services/tenant/pooler-stats.service", () => ({ pools: jest.fn(async () => null) }));
jest.mock("../../src/services/platform/provisioning.service", () => ({
  fleetSchemaStatus: jest.fn(async () => ({ tenants: [] })),
}));
jest.mock("../../src/services/platform/runtime-config.service", () => ({
  opsTuning: jest.fn(async () => ({ healthErrorAmber: 50 })),
}));
jest.mock("../../src/shared/observability/capture", () => ({ capture: jest.fn() }));
jest.mock("../../src/config/logger", () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

const platformDb = require("../../src/services/platform/db");
const registry = require("../../src/services/tenant/registry.service");
const { capture } = require("../../src/shared/observability/capture");
const { logger } = require("../../src/config/logger");
const health = require("../../src/services/platform/health-rollup.service");

const TENANTS = ["busy", "quiet", "noisy"].map((slug) => ({ slug, tenant_id: `tid-${slug}`, db_name: `tenant_${slug}` }));
const SEEN = new Date("2026-12-25T08:00:00Z");

/** Every statement sent to a tenant database. */
let tenantSql;
/** What the platform database answers when asked for errors. */
let errorRows;

const errorReads = () => platformDb.opsQuery.mock.calls.filter(([sql]) => /error_event/.test(sql));

/** The sample written for each tenant, by the column names of the INSERT. */
function samples() {
  return Object.fromEntries(
    platformDb.opsQuery.mock.calls
      .filter(([sql]) => /INSERT INTO platform\.tenant_health/.test(sql))
      .map(([sql, values]) => {
        const columns = sql.match(/tenant_health\s*\(([^)]*)\)/)[1].split(",").map((c) => c.trim());
        const sample = Object.fromEntries(columns.map((c, i) => [c, values[i]]));
        return [sample.tenant_id, { ...sample, reasons: JSON.parse(sample.reasons) }];
      }),
  );
}

beforeEach(() => {
  tenantSql = [];
  errorRows = async () => [
    { tenant_id: "tid-busy", n: 3, last_at: SEEN },
    { tenant_id: "tid-noisy", n: 51, last_at: SEEN },
  ];
  registry.withTenantConnection.mockImplementation(async (_meta, _env, fn) =>
    fn({ query: async (sql) => { tenantSql.push(sql); return { rows: [] }; } }),
  );
  platformDb.opsQuery.mockImplementation(async (sql) => ({ rows: /error_event/.test(sql) ? await errorRows() : [] }));
});

describe("open errors per customer in the health sweep", () => {
  test("a customer with open errors has their number, and one with none has 0", async () => {
    await health.collectFleetHealth({ tenants: TENANTS });
    const s = samples();
    expect(s["tid-busy"]).toMatchObject({ error_count_24h: 3, last_error_at: SEEN, status: "GREEN" });
    expect(s["tid-quiet"]).toMatchObject({ error_count_24h: 0, last_error_at: null, status: "GREEN" });
  });

  test("over the limit the customer turns amber, and the reason says open errors", async () => {
    await health.collectFleetHealth({ tenants: TENANTS });
    expect(samples()["tid-noisy"]).toMatchObject({ status: "AMBER", reasons: ["51 open errors in 24h"] });
  });

  test("one question for the whole sweep, to the platform's table, on the background pool", async () => {
    await health.collectFleetHealth({ tenants: TENANTS });
    expect(errorReads()).toHaveLength(1);
    expect(errorReads()[0][0]).toMatch(/FROM platform\.error_event/);
    expect(platformDb.query).not.toHaveBeenCalled();
  });

  test("the customers' own databases are asked for the liveness probe and nothing else", async () => {
    await health.collectFleetHealth({ tenants: TENANTS });
    expect(registry.withTenantConnection).toHaveBeenCalledTimes(TENANTS.length);
    expect(new Set(tenantSql)).toEqual(new Set(["SELECT 1", "SELECT count(*) FROM app_user"]));
  });

  test("a failed read is not known, never 0, and is told once for the sweep", async () => {
    const err = Object.assign(new Error('relation "platform.error_event" does not exist'), { code: "42P01" });
    errorRows = async () => { throw err; };

    const r = await health.collectFleetHealth({ tenants: TENANTS });

    expect(r.total).toBe(3);
    for (const t of TENANTS) {
      expect(samples()[t.tenant_id]).toMatchObject({ error_count_24h: null, last_error_at: null, status: "GREEN" });
    }
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn.mock.calls[0][0]).toEqual({ err });
    expect(capture).toHaveBeenCalledTimes(1);
    expect(capture).toHaveBeenCalledWith(err, expect.objectContaining({ severity: "notice" }));
  });
});
