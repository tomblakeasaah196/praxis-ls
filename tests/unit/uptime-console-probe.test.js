"use strict";

/**
 * The console host is probed at its root, tenant hosts at the API health path.
 *
 * INCIDENT 2026-12-16: the console host moved to the ops server on 3 Dec. That
 * server holds the console's files and no API, and answers every /api/* with
 * 410 CONSOLE_OUTDATED (ops-server/edge/conf/Caddyfile). The probe kept asking
 * the console host for /api/health/ready, so every admin sample read 410 and
 * DOWN while the console was up, and the worker logged "uptime probe DOWN"
 * every five minutes.
 *
 * The database, the vault and the network are doubles: what is asserted is the
 * URL each host is asked for, and that a 200 from the console root reads as up.
 */

const mockQuery = jest.fn();
jest.mock("../../src/services/platform/db", () => ({
  query: (...a) => mockQuery(...a),
  opsQuery: (...a) => mockQuery(...a),
}));

const mockConfig = { PLATFORM_HOST: "", PLATFORM_CONSOLE_HOST: "Admin.Praxis.test" };
jest.mock("../../src/config/env", () => ({ config: mockConfig }));

jest.mock("../../src/config/logger", () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

const mockTuning = {
  uptimeProbePath: "/api/health/ready",
  uptimeProbeScheme: "https",
  uptimeProbeTimeoutMs: 1000,
};
jest.mock("../../src/services/platform/runtime-config.service", () => ({
  opsTuning: jest.fn(async () => mockTuning),
}));

const uptime = require("../../src/services/platform/uptime.service");

const TENANT_ROWS = [{ host: "acme.praxis.test", tenant_id: "t-1", slug: "acme" }];

let realFetch;
beforeEach(() => {
  mockQuery.mockReset();
  mockQuery.mockImplementation(async (sql) =>
    /FROM platform\.subdomain/.test(sql) ? { rows: TENANT_ROWS } : { rows: [], rowCount: 1 },
  );
  realFetch = global.fetch;
  // The two servers as they are on LIVE: the console host serves files and
  // answers 410 for anything under /api; the tenant host serves the API.
  global.fetch = jest.fn(async (url) => {
    const u = new URL(url);
    if (u.hostname === "admin.praxis.test") {
      return { status: u.pathname.startsWith("/api/") ? 410 : 200 };
    }
    return { status: u.pathname === "/api/health/ready" ? 200 : 404 };
  });
});
afterEach(() => {
  global.fetch = realFetch;
});

describe("uptime probe targets", () => {
  test("the console host is a target with its own root path; tenant hosts name none", async () => {
    const targets = await uptime.probeTargets();
    expect(targets).toEqual([
      { host: "acme.praxis.test", tenant_id: "t-1", slug: "acme" },
      { host: "admin.praxis.test", tenant_id: null, slug: null, path: "/" },
    ]);
    expect(uptime.CONSOLE_PROBE_PATH).toBe("/");
  });

  test("the console host is asked for its root, never the tuned API path", async () => {
    const r = await uptime.probeHost({ host: "admin.praxis.test", tenant_id: null, slug: null, path: "/" });
    expect(global.fetch).toHaveBeenCalledWith("https://admin.praxis.test/", expect.any(Object));
    expect(r).toMatchObject({ up: true, status_code: 200, error: null });
  });

  test("a tenant host is still asked for the tuned API path", async () => {
    await uptime.probeHost({ host: "acme.praxis.test", tenant_id: "t-1", slug: "acme" });
    expect(global.fetch).toHaveBeenCalledWith("https://acme.praxis.test/api/health/ready", expect.any(Object));
  });

  test("a full sweep records both hosts as up, and nothing is logged DOWN", async () => {
    const { logger } = require("../../src/config/logger");
    logger.error.mockClear();

    const r = await uptime.probeAll();

    expect(r).toMatchObject({ probed: 2, down: 0 });
    const inserts = mockQuery.mock.calls.filter(([sql]) => /INSERT INTO platform\.uptime_sample/.test(sql));
    expect(inserts.map(([, p]) => [p[0], p[2], p[3]])).toEqual([
      ["acme.praxis.test", true, 200],
      ["admin.praxis.test", true, 200],
    ]);
    expect(logger.error).not.toHaveBeenCalled();
  });

  test("the bug, as it was: the console host asked for the API path reads 410 and DOWN", async () => {
    // Guards the double above: if it stopped answering 410 under /api, the
    // tests before this one would pass whatever path the console was probed on.
    const r = await uptime.probeHost({ host: "admin.praxis.test", tenant_id: null, slug: null });
    expect(r).toMatchObject({ up: false, status_code: 410 });
  });
});
