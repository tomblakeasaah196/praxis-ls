"use strict";
/**
 * The doors of a group call (guide §3.8): which switch, which right and which
 * limit each has, and what a page may send. The life behind them is in
 * tests/integration/group-call-*.test.js, against a real database.
 */
jest.mock("../../src/middleware/feature-gate", () => ({
  requireFeature: (key) => Object.assign((_req, _res, next) => next(), { feature: key }),
}));
jest.mock("../../src/middleware/rbac", () => ({
  requirePermission: (module, action) => Object.assign((_req, _res, next) => next(), { right: `${module} ${action}` }),
  readPermissions: async () => [],
}));

const { groupCall } = require("@praxis/shared");
const rateLimit = require("../../src/shared/http/rate-limit");
const { router } = require("../../src/modules/smartcomm/smartcomm.routes");

function doors(method, path) {
  const layer = router.stack.find((l) => l.route && l.route.path === path && l.route.methods[method]);
  const fns = layer.route.stack.map((s) => s.handle);
  return {
    features: fns.map((f) => f.feature).filter(Boolean),
    right: fns.map((f) => f.right).filter(Boolean),
    limit: fns.filter(rateLimit.isRateLimiter).map((f) => `${f.praxisRateLimit} ${f.praxisRateLimitMax}`),
  };
}

describe("each door of a group call", () => {
  test.each([
    ["post", "/calls/group", "MOD-64V create", "call-dial 8"],
    ["post", "/calls/:id/join", "MOD-64V view", "call-join 60"],
    ["post", "/calls/:id/people", "MOD-64V view", "call-people 10"],
    ["delete", "/calls/:id/people/:userId", "MOD-64V view", "call-host 60"],
    ["post", "/calls/:id/people/:userId/mute", "MOD-64V view", "call-host 60"],
    ["post", "/calls/:id/mute-all", "MOD-64V view", "call-host 60"],
    ["post", "/calls/:id/lock", "MOD-64V view", "call-host 60"],
    ["post", "/calls/:id/host", "MOD-64V view", "call-host 60"],
    ["post", "/calls/:id/screen", "MOD-64V view", "call-join 60"],
  ])("%s %s asks for the two switches, %s and %s", (method, path, right, limit) => {
    expect(doors(method, path)).toEqual({ features: ["calls", "group_calls"], right: [right], limit: [limit] });
  });

  test("leaving and ending are never behind a switch: turning group calls off keeps nobody on one", () => {
    expect(doors("post", "/calls/:id/leave")).toEqual({ features: [], right: ["MOD-64V view"], limit: [] });
    expect(doors("post", "/calls/:id/end")).toEqual({ features: [], right: ["MOD-64V view"], limit: ["call-host 60"] });
    // Sharing asks for both and stopping for none: group-call-show.test.js.
    expect(doors("post", "/calls/:id/show")).toEqual({ features: [], right: ["MOD-64V view"], limit: ["call-show 30"] });
  });
});

describe("what a page may send", () => {
  const ID = "55555555-5555-4555-8555-555555555555";
  const ok = (schema, body) => groupCall[schema].safeParse(body).success;

  test("a page too old to know a group starts none and joins none", () => {
    expect(ok("start", { app: 3, group_id: ID })).toBe(true);
    expect(ok("start", { app: 2, group_id: ID })).toBe(false);
    expect(ok("start", { group_id: ID })).toBe(false);
    expect(ok("join", { app: 2 })).toBe(false);
    expect(ok("join", { app: 3, stay: 3 })).toBe(true);
  });

  test("leaving asks for nothing at all, so that nothing stands in its way", () => {
    expect(ok("leave", {})).toBe(true);
    expect(ok("leave", { stay: 2, closing: true })).toBe(true);
  });

  test("a new host now, or the one who leads when I leave: one of the two", () => {
    expect(ok("host", { user_id: ID })).toBe(true);
    expect(ok("host", { next: ID })).toBe(true);
    expect(ok("host", { next: null })).toBe(true);
    expect(ok("host", {})).toBe(false);
    expect(ok("host", { user_id: ID, next: ID })).toBe(false);
  });

  test("somebody has to be named to be added, and a word that is not known is refused", () => {
    expect(ok("people", { user_ids: [ID] })).toBe(true);
    expect(ok("people", { user_ids: [] })).toBe(false);
    expect(ok("lock", { locked: true, forever: true })).toBe(false);
  });

  test("a screen is shown for oneself only; stopping may name whose", () => {
    expect(ok("show", { on: true, stay: 1 })).toBe(true);
    expect(ok("show", { on: false })).toBe(true);
    expect(ok("show", { on: false, user_id: ID })).toBe(true);
    expect(ok("show", { on: true, user_id: ID })).toBe(false);
    expect(ok("show", {})).toBe(false);
  });
});
