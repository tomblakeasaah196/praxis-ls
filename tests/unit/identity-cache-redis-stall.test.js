"use strict";

/**
 * Faults 5401d321, fa5b1e90, 0f2ffb24, 4dbb47a0 (10/12/2026,
 * TenantConnectionHeld): GET /api/tenant/search and
 * GET /api/tenant/smartcomm/calls/ringing held a tenant database connection
 * for over 2 minutes.
 *
 * The grant and user lookups run inside `req.identityDb`, holding the
 * request's connection, and the shared Redis client is built with
 * `maxRetriesPerRequest: null`: while Redis reconnects, a command waits in the
 * offline queue and never settles. This fake is exactly that, a Redis whose
 * commands never answer. A lookup must still answer from the database, quickly,
 * and the ones after it must not each pay the wait again.
 */

const mockStalled = { commands: 0 };
const mockNever = () => {
  mockStalled.commands += 1;
  return new Promise(() => {});
};

jest.mock("../../src/config/redis", () => ({
  getClient: () => ({ get: mockNever, set: mockNever, mget: mockNever, incr: mockNever, del: mockNever, scan: mockNever }),
}));
jest.mock("../../src/config/logger", () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));

const cache = require("../../src/shared/cache/identity-cache");

/** A database client that answers every grant read with one row. */
function db() {
  const calls = [];
  return {
    calls,
    query: async (sql, params) => {
      calls.push(sql);
      return { rows: [{ can_read: true, can_create: false, can_update: false, can_delete: false, can_approve: false, can_export: false, can_validate: false, can_disburse: false, can_test: false, _params: params }] };
    },
  };
}

describe("identity cache when Redis stops answering", () => {
  test("grants come from the database within a second, not never", async () => {
    const client = db();
    const started = Date.now();
    const rows = await cache.getGrants(client, { role_ids: ["r1"], module: "MOD-01" });
    expect(rows[0].can_read).toBe(true);
    expect(client.calls.length).toBe(1);
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  test("the next lookups skip Redis instead of each waiting again (a search reads ~27 modules)", async () => {
    const client = db();
    const before = mockStalled.commands;
    const started = Date.now();
    for (let i = 0; i < 27; i++) await cache.getGrants(client, { role_ids: ["r1"], module: `MOD-${i}` });
    expect(client.calls.length).toBe(27);
    expect(mockStalled.commands).toBe(before);
    expect(Date.now() - started).toBeLessThan(1_000);
  });
});
