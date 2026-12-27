"use strict";
/**
 * CA-01 (Settings & Admin audit, 15/12/2026): Settings → Calls read the
 * company's call settings through `/settings`, which is MOD-70's, so a role
 * without Settings view saw the shipped defaults presented as its company's.
 * The read now lives under Calls, gated on MOD-64V view, and reports a failure
 * instead of falling back to defaults.
 */
const express = require("express");
const request = require("supertest");

jest.mock("../../src/middleware/auth", () => ({
  authMiddleware: (req, _res, next) => {
    req.user = { user_id: "11111111-1111-1111-1111-111111111111" };
    next();
  },
}));
jest.mock("../../src/middleware/rbac", () => ({
  requirePermission: (module, action) => (req, _res, next) => {
    req.gates = [...(req.gates || []), `${module}:${action}`];
    next();
  },
  readPermissions: async () => [],
}));
jest.mock("../../src/middleware/feature-gate", () => ({
  requireFeature: () => (_req, _res, next) => next(),
}));
jest.mock("../../src/config/redis", () => ({ getClient: () => ({ call: jest.fn() }) }));

const calls = require("../../src/modules/smartcomm/smartcomm.call.service");
const { router } = require("../../src/modules/smartcomm/smartcomm.routes");
const { errorHandler } = require("../../src/middleware/error-handler");

function app(query) {
  const a = express();
  a.use(express.json());
  a.use((req, _res, next) => {
    req.tenant = { slug: "acme" };
    req.env = "live";
    req.tenantDb = (fn) => fn({ query });
    req.identityDb = req.tenantDb;
    next();
  });
  a.use("/smartcomm", router);
  a.use(errorHandler);
  return a;
}

describe("GET /smartcomm/calls/company-settings", () => {
  test("reads what real calls use, whichever mode is on screen", async () => {
    const live = jest.fn(async () => ({ rows: [{ key: "call_recording", value: { enabled: true } }] }));
    const test = jest.fn(async () => ({ rows: [{ key: "call_recording", value: { enabled: false } }] }));
    const a = express();
    a.use((req, _res, next) => {
      req.tenant = { slug: "acme" };
      req.env = "sandbox";
      req.tenantDb = (fn) => fn({ query: test });
      req.identityDb = (fn) => fn({ query: live });
      next();
    });
    a.use("/smartcomm", router);
    a.use(errorHandler);
    const res = await request(a).get("/smartcomm/calls/company-settings");
    expect(res.body.data.call_recording).toEqual({ enabled: true });
    expect(test).not.toHaveBeenCalled();
  });

  test("returns the three stored values, gated on Calls view and nothing from Settings", async () => {
    const query = jest.fn(async () => ({ rows: [
      { key: "call_recording", value: { enabled: true, retention_days: 14 } },
      { key: "call_noise_suppression", value: { enabled: true } },
    ] }));
    let seen = null;
    const a = express();
    a.use((req, _res, next) => {
      req.tenant = { slug: "acme" };
      req.env = "live";
      req.tenantDb = (fn) => fn({ query });
      req.identityDb = req.tenantDb;
      next();
    });
    a.use((req, res, next) => {
      res.on("finish", () => { seen = req.gates; });
      next();
    });
    a.use("/smartcomm", router);
    a.use(errorHandler);
    const res = await request(a).get("/smartcomm/calls/company-settings");
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      call_recording: { enabled: true, retention_days: 14 },
      call_noise_suppression: { enabled: true },
      call_privacy: null,
    });
    expect(seen).toEqual(["MOD-64V:view"]);
  });

  test("a failed read is an error, never the defaults", async () => {
    const res = await request(app(async () => { throw new Error("setting table unreadable"); }))
      .get("/smartcomm/calls/company-settings");
    expect(res.status).toBeGreaterThanOrEqual(500);
  });

  test("the service does not fail open", async () => {
    await expect(calls.companySettings({ query: async () => { throw new Error("down"); } })).rejects.toThrow("down");
  });
});
