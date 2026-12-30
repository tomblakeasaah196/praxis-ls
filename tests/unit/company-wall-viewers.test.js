"use strict";
/**
 * The company wall (ACC-09): every route names who reads.
 *
 * With the wall on, a database connection nobody was named on finds no person
 * at all. That is the safe side to fail on, and it is also a page that breaks
 * for everybody the day the switch goes on. So every route of the app is walked
 * here in the order Express runs it, and one that reaches its handler without
 * `authMiddleware`, `portalAuth`, `publicReader` or `callKeyAuth` (the key to
 * one call, which names the person it was signed for: smartcomm-call-key.test.js)
 * before it fails by name.
 */
const { discover } = require("../../src/shared/http/module-loader");
const { authMiddleware } = require("../../src/middleware/auth");
const { publicReader } = require("../../src/middleware/public-reader");
const { portalAuth } = require("../../src/modules/portal_auth/portal_auth.middleware");
const { callKeyAuth } = require("../../src/modules/smartcomm/smartcomm.call.key");

// `portalAuth(type)` makes a new function per portal; each carries `.portal`.
const NAMERS = new Set([authMiddleware, publicReader, callKeyAuth]);
const names = (fn) => NAMERS.has(fn) || (typeof fn === "function" && fn.name === portalAuth().name && "portal" in fn);

/** `METHOD /path` of every route no middleware has named a reader for. */
function unnamed(router, prefix = "", named = false) {
  const out = [];
  let here = named;
  // `router.use(["/threads", "/intake"], authMiddleware)` names a reader for
  // those paths only.
  const partly = [];
  for (const l of (router && router.stack) || []) {
    if (l.route) {
      const own = (l.route.stack || []).some((h) => names(h.handle));
      if (!here && !own && !partly.some((re) => re.test(l.route.path))) {
        out.push(`${Object.keys(l.route.methods).join("/").toUpperCase()} ${prefix}${l.route.path}`);
      }
    } else if (l.handle && l.handle.stack) {
      out.push(...unnamed(l.handle, `${prefix}${l.regexp.fast_slash ? "" : l.regexp.source}`, here));
    } else if (names(l.handle) && l.regexp.fast_slash) {
      here = true;
    } else if (names(l.handle)) {
      partly.push(l.regexp);
    }
  }
  return out;
}

const modules = discover()
  .map((m) => ({ name: `${m.group}/${m.module}`, def: require(m.routesFile) }))
  .filter((m) => m.def && m.def.router);

describe("a visitor's route, and somebody signed in", () => {
  const { SYSTEM } = require("../../src/shared/db/viewer");
  const call = (req) => { let out = "not called"; publicReader(req, {}, (err) => { out = err || null; }); return out; };

  test("reads as the system for a visitor", () => {
    const viewAs = jest.fn();
    expect(call({ viewAs })).toBeNull();
    expect(viewAs).toHaveBeenCalledWith(SYSTEM);
  });

  test("refuses, and says so, once somebody is signed in: it would open both companies to them", () => {
    const viewAs = jest.fn();
    expect(call({ viewAs, user: { user_id: "u" } })).toMatchObject({ code: "PUBLIC_ROUTE_SIGNED_IN", status: 500 });
    expect(viewAs).not.toHaveBeenCalled();
  });
});

describe("every route tells the database who is reading", () => {
  it("looks at every module, not merely at enough of them", () => {
    expect(modules.length).toBeGreaterThanOrEqual(95);
    expect(NAMERS.has(undefined)).toBe(false);
  });

  it.each(modules)("$name", ({ def }) => {
    expect(unnamed(def.router)).toEqual([]);
  });
});
