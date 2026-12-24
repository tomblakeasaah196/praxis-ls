"use strict";

/**
 * Pick-lists (src/middleware/pick-list.js): a person who can use a form can
 * load the lists it picks from, without being given the screen that MANAGES
 * those lists.
 *
 * The case that started it (08/12/2026): Smart LS's "Care Business Partner" and
 * "Customer Service Representative" have Work on Clients and No Access on
 * Currencies, so the currency dropdown on their forms came back refused.
 *
 * Every list is proven against the REAL mounted routes, the way the request
 * would reach them, for a person who holds a module that consumes the list and
 * nothing on the module that manages it:
 *
 *   1. the list route answers them, with the picker fields and nothing else;
 *   2. every OTHER route of the managing module still refuses them;
 *   3. a holder of the managing module still gets the rows whole.
 *
 * And the registry itself is held honest: every declared route is mounted with
 * its list, nothing mounts a list it is not declared under, and no shape ever
 * carries a field that reads like a price, a secret or a status.
 */

let mockGrants = {};
let mockAuthUser = null;

jest.mock("../../src/shared/cache/identity-cache", () => ({
  getAuthUser: async () => mockAuthUser,
  getGrants: async (_client, { module }) => mockGrants[module] || [],
  getUserScopeClosure: async () => [],
  getUserCapabilities: async () => ({ capabilities: [], is_line_manager: false }),
}));

const jwt = require("jsonwebtoken");
const { config } = require("../../src/config/env");
const { authMiddleware } = require("../../src/middleware/auth");
const { discover } = require("../../src/shared/http/module-loader");
const { PICK_LISTS, cutBody, VIEW_COLUMN } = require("../../src/middleware/pick-list");
const { ACTION_COLUMN } = require("../../src/middleware/rbac");
const { MODULE_NAMES } = require("@praxis/shared").moduleNames;

const WORK = { can_read: true, can_create: true, can_update: true };
const VIEW = { can_read: true };

/**
 * Who each list is opened for: a person with Work (or View) on a module whose
 * form picks from the list, and nothing on the module that manages it. Each is
 * a real consumer named in the PR's audit.
 */
const CONSUMER = {
  currencies: { module: "MOD-03", why: "Clients=Work, the reported case" },
  "dictionary-lines": { module: "MOD-27", why: "Quotations=Work picks a line" },
  "dictionary-siblings": { module: "MOD-27", why: "Quotations=Work, the line guard" },
  "dictionary-refs": { module: "MOD-29", why: "Operations Files=Work picks a container type" },
  accounts: { module: "MOD-05", why: "Financial Dictionary=Work maps a line's posting" },
  "tax-jurisdictions": { module: "MOD-27", why: "Quotations=Work picks a VAT code" },
  "tax-codes": { module: "MOD-27", why: "Quotations=Work picks a VAT code" },
  "rate-providers": { module: "MOD-29", why: "Operations Files=Work picks a carrier" },
  entities: { module: "MOD-03", why: "Clients=Work picks the billing entity" },
  "party-document-types": { module: "MOD-64", why: "Documents=Work uploads a KYC paper" },
  "milestone-owners": { module: "MOD-29", why: "Operations Files=Work edits a chain" },
  "service-types": { module: "MOD-00A", why: "Control Tower=View filters by service" },
  users: { module: "MOD-20", why: "Leads=Work picks an owner" },
};

/**
 * A route of the managing module that is the consumer's too, by a decision and
 * with a right of its own. Named here, so opening another one is never by accident.
 */
const ALSO_THEIRS = {
  // A file names a haulier nobody has added yet: its name and its kind, and nothing
  // else of the register (owner, 23/12/2026). carrier-from-file.test.js proves that.
  "rate-providers": ["POST /rate-providers/from-file"],
};

const GATE = /rbacCheck|anyPermissionCheck|capabilityCheck|ceoCheck/;

/* ── the mounted surface ───────────────────────────────────────────────── */

function mountPathOf(layer) {
  const src = layer.regexp && layer.regexp.source;
  if (!src || src === "^\\/?(?=\\/|$)") return "";
  const m = src.match(/^\^\\\/(.*?)\\\/\?\(\?=\\\/\|\$\)$/);
  return m ? `/${m[1].replace(/\\\//g, "/")}` : "";
}

function walk(router, prefix, out, file) {
  for (const layer of router.stack || []) {
    if (layer.route) {
      for (const method of Object.keys(layer.route.methods)) {
        const full = `${prefix}${layer.route.path}`.replace(/\/+$/, "") || "/";
        out.push({ key: `${method.toUpperCase()} ${full}`, handles: layer.route.stack.map((s) => s.handle), file });
      }
    } else if (layer.handle && layer.handle.stack) {
      walk(layer.handle, prefix + mountPathOf(layer), out, file);
    }
  }
}

const ROUTES = [];
for (const m of discover()) {
  let def = null;
  try {
    def = require(m.routesFile);
  } catch {
    /* a module that fails to load is auth-coverage.test.js's finding */
  }
  if (!def || !def.router) continue;
  walk(def.router, def.basePath === "/" ? "" : def.basePath || "", ROUTES, m.routesFile);
}

const pickOf = (route) => route.handles.find((h) => typeof h.pickList === "string");
const byKey = new Map(ROUTES.map((r) => [r.key, r]));

/* ── calling a gate the way Express would ──────────────────────────────── */

const person = (moduleKey, grant = WORK) => {
  mockGrants = moduleKey ? { [moduleKey]: [grant] } : {};
  return { user_id: "u-1", role_ids: ["r-1"], is_ceo: false };
};

function fakeRes() {
  const res = { headers: {}, sent: undefined };
  res.set = (k, v) => { res.headers[k] = v; return res; };
  res.json = (body) => { res.sent = body; return res; };
  return res;
}

async function run(handle, { user, query = {} } = {}) {
  const req = { user, query, identityDb: (fn) => fn({}) };
  const res = fakeRes();
  let nexted = false;
  let error = null;
  try {
    await handle(req, res, () => { nexted = true; });
  } catch (err) {
    error = err;
  }
  return { req, res, nexted, error };
}

/* ── fixtures: a row carrying everything a picker needs AND must not get ── */

const SECRET = {
  default_price: 125000,
  default_price_rate_id: "rate-1",
  usage_count: 41,
  posts_debit_account: "4431",
  brackets: [{ upto: 62000, rate: 0.1 }],
  status: "DISABLED",
  password_hash: "$2b$12$not-a-real-hash",
  last_login_at: "2026-12-08T09:00:00Z",
  share_capital: 10000000,
  iban: "CM21 0000 0000 0000",
};

function fullRow(shape) {
  const row = { ...SECRET };
  for (const f of shape) {
    if (typeof f === "string") row[f] = `${f}-value`;
    else for (const [k, sub] of Object.entries(f)) row[k] = [fullRow(sub)];
  }
  return row;
}

/** The fields a cut row must hold exactly: the shape's, recursively. */
function expectCut(row, shape) {
  const want = shape.flatMap((f) => (typeof f === "string" ? [f] : Object.keys(f)));
  expect(Object.keys(row).sort()).toEqual([...want].sort());
  for (const k of Object.keys(SECRET)) expect(row).not.toHaveProperty(k);
  for (const f of shape) {
    if (typeof f === "string") continue;
    for (const [k, sub] of Object.entries(f)) for (const r of row[k]) expectCut(r, sub);
  }
}

/* ═════════════════════════════════════════════════════════════════════════ */

describe("the pick-list registry", () => {
  it("found the mounted surface, not a fraction of it", () => {
    expect(ROUTES.length).toBeGreaterThan(1500);
  });

  it("every declared route is mounted with ITS list", () => {
    for (const [name, spec] of Object.entries(PICK_LISTS)) {
      for (const key of spec.routes) {
        const route = byKey.get(key);
        expect({ key, mounted: !!route }).toEqual({ key, mounted: true });
        expect({ key, list: pickOf(route) && pickOf(route).pickList }).toEqual({ key, list: name });
      }
    }
  });

  it("nothing mounts a pick-list it is not declared under", () => {
    const declared = new Set(Object.values(PICK_LISTS).flatMap((s) => s.routes));
    const mounted = ROUTES.filter(pickOf).map((r) => r.key);
    expect(mounted.filter((k) => !declared.has(k))).toEqual([]);
    expect(mounted.length).toBe(declared.size);
  });

  it("only LIST reads are pick-lists, never a write", () => {
    for (const r of ROUTES.filter(pickOf)) expect(r.key.startsWith("GET ")).toBe(true);
  });

  it("names a real module for each list", () => {
    for (const spec of Object.values(PICK_LISTS)) expect(MODULE_NAMES[spec.module]).toBeTruthy();
  });

  it("decides 'holder' on the same column requirePermission(module, 'view') reads", () => {
    expect(VIEW_COLUMN).toBe(ACTION_COLUMN.view);
  });

  it("has a consumer test for every list, so none is opened untested", () => {
    expect(Object.keys(CONSUMER).sort()).toEqual(Object.keys(PICK_LISTS).sort());
  });

  it("never lets a price, a secret, a balance or a status into a picker", () => {
    const BANNED = /price|cost|amount|rate_id|salary|wage|password|hash|token|secret|iban|bank|account|balance|usage|posts_|bracket|capital|niu|rccm|phone|email|login|mfa|role|^status$/i;
    const fields = (shape) => shape.flatMap((f) => (typeof f === "string" ? [f] : Object.entries(f).flatMap(([k, s]) => [k, ...fields(s)])));
    for (const [name, spec] of Object.entries(PICK_LISTS)) {
      const bad = fields(spec.shape).filter((f) => BANNED.test(f));
      expect({ name, bad }).toEqual({ name, bad: [] });
    }
  });
});

describe.each(Object.entries(PICK_LISTS))("pick-list %s", (name, spec) => {
  const consumer = CONSUMER[name];

  it.each(spec.routes)(`%s answers ${consumer.why} with the picker fields only`, async (key) => {
    const gate = pickOf(byKey.get(key));
    const { res, nexted, error } = await run(gate, { user: person(consumer.module) });
    expect(error).toBeNull();
    expect(nexted).toBe(true);
    expect(res.headers["X-Praxis-Pick-List"]).toBe(name);

    // A list answer and a one-row answer are both cut.
    res.json({ data: [fullRow(spec.shape), fullRow(spec.shape)] });
    expect(res.sent.data).toHaveLength(2);
    for (const row of res.sent.data) expectCut(row, spec.shape);
    res.json({ data: fullRow(spec.shape) });
    expectCut(res.sent.data, spec.shape);
  });

  it(`every other route of ${spec.module}'s screen still refuses ${consumer.why}`, async () => {
    const files = new Set(spec.routes.map((k) => byKey.get(k).file));
    const others = ROUTES.filter((r) => files.has(r.file) && !pickOf(r) && !/ \/auth(\/|$)/.test(r.key));
    expect(others.length).toBeGreaterThan(0);
    const open = [];
    for (const route of others) {
      const gates = route.handles.filter((h) => GATE.test(h.name));
      let refused = false;
      for (const g of gates) {
        const { error } = await run(g, { user: person(consumer.module) });
        if (error && error.status === 403) { refused = true; break; }
      }
      if (!refused) open.push(route.key);
    }
    expect(open).toEqual(ALSO_THEIRS[name] || []);
  });

  it(`a holder of ${spec.module} still gets the rows whole`, async () => {
    const gate = pickOf(byKey.get(spec.routes[0]));
    const { res, nexted } = await run(gate, { user: person(spec.module, VIEW) });
    expect(nexted).toBe(true);
    expect(res.headers["X-Praxis-Pick-List"]).toBeUndefined();
    const whole = fullRow(spec.shape);
    res.json({ data: [whole] });
    expect(res.sent.data[0]).toEqual(whole);
  });
});

/**
 * The case the owner chose this fix for (08/12/2026): Care Business Partner and
 * Customer Service Representative hold Work on Clients and nothing on
 * Currencies, and Operations Officer holds Work on Operations Files and nothing
 * on Currencies (the customs declaration's currency field). Their forms must
 * load the currency list, and the Currencies screen itself must still be closed
 * to them, every endpoint of it, by name.
 */
describe.each([
  ["Clients=Work, Currencies=None", "MOD-03"],
  ["Operations Files=Work, Currencies=None", "MOD-29"],
])("%s", (_label, moduleKey) => {
  const onlyThat = () => person(moduleKey);
  const CURRENCIES_SCREEN = [
    "GET /currencies/rates",
    "GET /currencies/rate-history",
    "GET /currencies/sync-status",
    "GET /currencies/rate",
    "GET /currencies/convert",
    "GET /currencies/:code/360",
    "POST /currencies",
    "POST /currencies/base",
    "POST /currencies/sync",
    "PATCH /currencies/:code",
    "DELETE /currencies/:code",
    "POST /currencies/rates",
    "POST /currencies/rates/release",
  ];

  it("loads the currency picker: codes and names, no usage figures", async () => {
    const { res, nexted, error, req } = await run(pickOf(byKey.get("GET /currencies")), {
      user: onlyThat(),
      query: { all: "1", usage: "1" },
    });
    expect(error).toBeNull();
    expect(nexted).toBe(true);
    expect(req.query).toEqual({ all: "1" });
    res.json({ data: [{ code: "XAF", name: "CFA franc", symbol: "FCFA", decimals: 0, is_base: true, is_active: true, usage_count: 41 }] });
    expect(res.sent.data).toEqual([{ code: "XAF", name: "CFA franc", symbol: "FCFA", decimals: 0, is_base: true, is_active: true }]);
  });

  it.each(CURRENCIES_SCREEN)("is still refused on %s", async (key) => {
    const route = byKey.get(key);
    expect({ key, mounted: !!route }).toEqual({ key, mounted: true });
    expect(pickOf(route)).toBeUndefined();
    const gates = route.handles.filter((h) => GATE.test(h.name));
    expect(gates.length).toBeGreaterThan(0);
    const { error, nexted } = await run(gates[0], { user: onlyThat() });
    expect(nexted).toBe(false);
    expect(error && error.status).toBe(403);
  });

  it("names every Currencies route that is not the picker", () => {
    const screen = ROUTES.filter((r) => / \/currencies(\/|$)/.test(r.key) && !pickOf(r))
      .map((r) => r.key);
    expect([...screen].sort()).toEqual([...CURRENCIES_SCREEN].sort());
  });
});

/**
 * "Every other signed-in caller" means a STAFF login. A client portal contact
 * or auditor signs in through portal_auth, whose token is signed with
 * the same JWT_ACCESS_SECRET but carries `typ: "portal"` and a portal_user id.
 * The staff `authMiddleware` refuses it twice over (wrong `typ`, and an id that
 * is not in app_user), and every pick-list route sits behind that middleware.
 */
describe("only a staff login reaches a pick-list", () => {
  /** Each route in the router's own order, with whether authMiddleware ran before it. */
  function authOrder(router, authed, out, prefix) {
    for (const layer of router.stack || []) {
      if (layer.route) {
        for (const method of Object.keys(layer.route.methods)) {
          const full = `${prefix}${layer.route.path}`.replace(/\/+$/, "") || "/";
          out.push({ key: `${method.toUpperCase()} ${full}`, authed, pick: layer.route.stack.some((h) => typeof h.handle.pickList === "string") });
        }
      } else if (layer.handle === authMiddleware) {
        authed = true;
      } else if (layer.handle && layer.handle.stack) {
        authOrder(layer.handle, authed, out, prefix + mountPathOf(layer));
      }
    }
    return out;
  }

  it("every pick-list route runs authMiddleware before the gate", () => {
    const files = new Set(ROUTES.filter(pickOf).map((r) => r.file));
    const seen = [];
    for (const file of files) {
      const def = require(file);
      authOrder(def.router, false, seen, def.basePath === "/" ? "" : def.basePath || "");
    }
    const picks = seen.filter((r) => r.pick);
    expect(picks.map((r) => r.key).sort()).toEqual(ROUTES.filter(pickOf).map((r) => r.key).sort());
    expect(picks.filter((r) => !r.authed).map((r) => r.key)).toEqual([]);
  });

  async function authenticate(claims) {
    const token = jwt.sign(claims, config.JWT_ACCESS_SECRET, { expiresIn: "5m" });
    const req = { headers: { authorization: `Bearer ${token}` }, identityDb: (fn) => fn({}) };
    let nexted = false;
    let error = null;
    try {
      await authMiddleware(req, {}, () => { nexted = true; });
    } catch (err) {
      error = err;
    }
    return { req, nexted, error };
  }

  beforeEach(() => {
    mockAuthUser = null;
  });

  it("refuses a client portal token, though it is signed with the same secret", async () => {
    mockAuthUser = { user_id: "pu-1", status: "ACTIVE", role_ids: [] };
    const { nexted, error } = await authenticate({ sub: "pu-1", email: "contact@client.test", typ: "portal" });
    expect(nexted).toBe(false);
    expect(error && [error.status, error.code]).toEqual([401, "INVALID_TOKEN"]);
  });

  it("refuses an access token whose id is not a staff login", async () => {
    const { nexted, error } = await authenticate({ sub: "pu-1", typ: "access" });
    expect(nexted).toBe(false);
    expect(error && [error.status, error.code]).toEqual([401, "USER_INACTIVE"]);
  });

  it("lets an active staff login through to the gate", async () => {
    mockAuthUser = { user_id: "u-1", email: "staff@tenant.test", status: "ACTIVE", role_ids: ["r-1"] };
    const { nexted, error, req } = await authenticate({ sub: "u-1", typ: "access" });
    expect(error).toBeNull();
    expect(nexted).toBe(true);
    expect(req.user.user_id).toBe("u-1");
  });
});

describe("the pick-list gate", () => {
  const gate = () => pickOf(byKey.get("GET /currencies"));

  it("refuses an unauthenticated caller instead of answering with less", async () => {
    const { error, nexted } = await run(gate(), { user: undefined });
    expect(nexted).toBe(false);
    expect(error.status).toBe(401);
  });

  it("lets the CEO through whole, exactly like requirePermission", async () => {
    mockGrants = {};
    const { res, nexted } = await run(gate(), { user: { user_id: "u-ceo", role_ids: [], is_ceo: true } });
    expect(nexted).toBe(true);
    res.json({ data: [{ code: "EUR", usage_count: 3 }] });
    expect(res.sent.data[0].usage_count).toBe(3);
  });

  it("does not treat a truthy non-boolean as the CEO flag", async () => {
    mockGrants = {};
    const { res } = await run(gate(), { user: { user_id: "u-x", role_ids: [], is_ceo: "yes" } });
    res.json({ data: [{ code: "EUR", usage_count: 3 }] });
    expect(res.sent.data[0]).toEqual({ code: "EUR" });
  });

  it("drops the Currencies screen's usage figures from a picker's query", async () => {
    const { req } = await run(gate(), { user: person("MOD-03"), query: { usage: "true", all: "true" } });
    expect(req.query).toEqual({ all: "true" });
  });

  it("asks the users list for ACTIVE logins only, and no other filter", async () => {
    const users = pickOf(byKey.get("GET /users"));
    const { req } = await run(users, {
      user: person("MOD-20"),
      query: { q: "mar", limit: "20", status: "DISABLED", role_id: "r-admin", sort: "last_login_at" },
    });
    expect(req.query).toEqual({ q: "mar", limit: "20", status: "ACTIVE" });
  });

  it("leaves a holder's users query alone", async () => {
    const users = pickOf(byKey.get("GET /users"));
    const { req } = await run(users, { user: person("MOD-67", VIEW), query: { status: "DISABLED" } });
    expect(req.query).toEqual({ status: "DISABLED" });
  });
});

describe("cutting an answer", () => {
  const shape = ["code", "name", { siblings: ["code"] }];

  it("passes an error through untouched, so a refusal is never an empty list", () => {
    const err = { error: { code: "NOT_FOUND", message: "Entity not found" }, request_id: "r" };
    expect(cutBody(err, shape)).toBe(err);
  });

  it("refuses a success body it does not recognise rather than guessing", () => {
    expect(() => cutBody("EUR,XAF", shape)).toThrow(expect.objectContaining({ code: "PICK_LIST_SHAPE" }));
    expect(() => cutBody({ rows: [] }, shape)).toThrow(expect.objectContaining({ code: "PICK_LIST_SHAPE" }));
    expect(() => cutBody({ data: ["EUR"] }, shape)).toThrow(expect.objectContaining({ code: "PICK_LIST_SHAPE" }));
  });

  it("keeps an empty list empty and a missing row missing", () => {
    expect(cutBody({ data: [] }, shape)).toEqual({ data: [] });
    expect(cutBody({ data: null }, shape)).toEqual({ data: null });
  });

  it("cuts nested rows and leaves out fields the row never had", () => {
    expect(cutBody({ data: [{ code: "A", secret: 1, siblings: [{ code: "B", secret: 2 }] }] }, shape))
      .toEqual({ data: [{ code: "A", siblings: [{ code: "B" }] }] });
  });
});
