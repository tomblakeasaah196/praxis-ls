"use strict";

/**
 * GET /api/health/tenants (incident 2026-12-07). SmartLS could not get a
 * database connection for 20 minutes while /health/ready answered 200, because
 * ready asks Postgres and Postgres was fine. This check takes one connection
 * from every organisation's own pool, and the outside watchers poll it.
 */

const express = require("express");
const request = require("supertest");

function appWith({ failing = [], down = [], listFails = false } = {}) {
  jest.resetModules();
  const calls = { checks: 0 };
  jest.doMock("../../src/services/tenant/registry.service", () => ({
    listActiveTenants: async () => {
      if (listFails) throw new Error("platform db down");
      return [{ slug: "smartls" }, { slug: "acme" }, { slug: "beta" }];
    },
    withTenantConnection: async (meta, _env, fn) => {
      calls.checks += 1;
      if (failing.includes(meta.slug)) throw new Error("timeout exceeded when trying to connect");
      if (down.includes(meta.slug)) throw new Error("connect ECONNREFUSED 10.0.0.9:5432");
      return fn({ query: async () => ({ rows: [{ "?column?": 1 }] }) });
    },
  }));
  const { router } = require("../../src/routes/health");
  const app = express();
  app.use("/api", router);
  return { app, calls };
}

afterEach(() => jest.resetModules());

describe("GET /api/health/tenants", () => {
  it("answers 200 when every organisation gets a connection", async () => {
    const { app } = appWith();
    const res = await request(app).get("/api/health/tenants");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, status: "answering", organisations: 3, failing: 0, exhausted: 0 });
  });

  it("answers 503 when one organisation's pool refuses, and does not name it", async () => {
    const { app } = appWith({ failing: ["smartls"] });
    const res = await request(app).get("/api/health/tenants");
    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({ ok: false, status: "exhausted", organisations: 3, failing: 1, exhausted: 1 });
    // Public endpoint, public probe logs: a count, never an organisation.
    expect(JSON.stringify(res.body)).not.toMatch(/smartls/);
  });

  it("checks at most once per half minute however often it is asked", async () => {
    const { app, calls } = appWith();
    await Promise.all([1, 2, 3, 4, 5].map(() => request(app).get("/api/health/tenants")));
    await request(app).get("/api/health/tenants");
    expect(calls.checks).toBe(3); // one per organisation, once
  });

  it("says unknown, not fine, when the organisations cannot be listed", async () => {
    const { app } = appWith({ listFails: true });
    const res = await request(app).get("/api/health/tenants");
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ ok: false, status: "unknown" });
  });

  describe("?only=exhausted, the container healthcheck and deploy gate", () => {
    it("fails when this process's own pool refuses a checkout, which a restart cures", async () => {
      const { app } = appWith({ failing: ["smartls"] });
      const res = await request(app).get("/api/health/tenants?only=exhausted");
      expect(res.status).toBe(503);
    });

    it("passes when an organisation's database is down for its own reasons, which a restart would not cure", async () => {
      const { app } = appWith({ down: ["acme"] });
      const res = await request(app).get("/api/health/tenants?only=exhausted");
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ status: "failing", failing: 1, exhausted: 0 });
      // The outside watchers, which ask without the parameter, still hear of it.
      expect((await request(app).get("/api/health/tenants")).status).toBe(503);
    });

    it("passes when the organisations cannot be listed", async () => {
      const { app } = appWith({ listFails: true });
      expect((await request(app).get("/api/health/tenants?only=exhausted")).status).toBe(200);
    });
  });
});
