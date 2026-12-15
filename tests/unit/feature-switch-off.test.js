"use strict";

/**
 * A module switched off for the company disappears everywhere (decision D3;
 * Settings & Admin audit MC-01, MC-02, MC-04, MC-05, 15/12/2026).
 *
 * With Fleet off, only the routes refused: the Control Tower kept its Fleet
 * card, ⌘K offered Vehicles, /fleet drew "New vehicle" over the refusal, and
 * Praxis AI, which calls services directly, could read and write fleet records
 * for anyone holding the grant. The off set is now read from the routes
 * themselves (shared/http/feature-modules.js) and joined into every answer
 * that offers a module: navAccess (the shell, links, ⌘K screens, the Control
 * Tower, the Help Center), ⌘K's record search, Praxis AI's tools and
 * execution, and the Module Catalogue's Status column.
 */

const express = require("express");
const { requirePermission, requireAnyPermission } = require("../../src/middleware/rbac");
const fm = require("../../src/shared/http/feature-modules");

const FLEET_OFF = [
  { feature_key: "fleet", state: "off" },
  { feature_key: "fleet.maintenance", state: "off" },
  { feature_key: "operations", state: "on" },
];

/** A tenant connection whose `feature_state` holds `rows`. */
const stateClient = (rows, extra = () => null) => ({
  query: jest.fn(async (sql, params) => {
    if (/FROM feature_state/.test(sql)) return { rows };
    return extra(sql, params) || { rows: [] };
  }),
});

const GATES = new Map([
  ["MOD-39", new Set(["fleet"])],
  ["MOD-41", new Set(["fleet.maintenance"])],
  ["MOD-29", new Set([null, "operations"])],
  ["MOD-51", new Set(["accounting.core"])],
]);

afterEach(() => fm.setGatesForTest(null));

describe("which modules a feature switches off", () => {
  it("reads the module keys a router checks, nested routers and any-of gates included", () => {
    const inner = express.Router();
    inner.get("/x", requireAnyPermission([["MOD-44", "view"], ["MOD-45", "view"]]), (_q, r) => r.end());
    const router = express.Router();
    router.use(requirePermission("MOD-42", "view"));
    router.get("/", requirePermission("MOD-39", "view"), (_q, r) => r.end());
    router.use("/inner", inner);
    expect([...fm.moduleKeysOfRouter(router)].sort()).toEqual(["MOD-39", "MOD-42", "MOD-44", "MOD-45"]);
  });

  it("is off only when every route of the module sits behind a feature that is off", () => {
    const off = fm.offModulesFrom(FLEET_OFF, GATES);
    expect(off).toEqual(["MOD-39", "MOD-41"]);
    // MOD-29 has a route behind no feature, so it stays on whatever the switch.
    expect(fm.offModulesFrom([{ feature_key: "operations", state: "off" }], GATES)).toEqual([]);
    // A feature with no row is a projection fault, not Praxis's choice.
    expect(fm.offModulesFrom([{ feature_key: "fleet", state: "off" }], new Map([["MOD-51", new Set(["accounting.core"])]]))).toEqual([]);
    expect(fm.offModulesFrom([], GATES)).toEqual([]);
  });

  it("finds Fleet's modules from the real routes", () => {
    const off = fm.offModulesFrom([{ feature_key: "fleet", state: "off" }], fm.featureGates());
    expect(off).toEqual(expect.arrayContaining(["MOD-39", "MOD-40", "MOD-42", "MOD-43", "MOD-44", "MOD-45"]));
    // Operations has ungated routes and the catalogue is gated by no feature.
    expect(off).not.toContain("MOD-29");
    expect(off).not.toContain("MOD-67");
  });

  it("asks a stub client nothing, and needs no routes when nothing is off", async () => {
    expect(await fm.offModuleKeys({})).toEqual([]);
    fm.setGatesForTest(new Map([["MOD-1", new Set(["x"])]]));
    expect(await fm.offModuleKeys(stateClient([{ feature_key: "x", state: "on" }]))).toEqual([]);
    expect(await fm.offModuleKeys(stateClient([{ feature_key: "x", state: "off" }]))).toEqual(["MOD-1"]);
  });
});

describe("navAccess leaves the off modules out, the CEO's answer included", () => {
  const CATALOGUE = [
    { module_key: "MOD-29", group_key: "fulfill", name: "Ops", sort_order: 1 },
    { module_key: "MOD-39", group_key: "fulfill", name: "Vehicles", sort_order: 2 },
    { module_key: "MOD-51", group_key: "transact", name: "Invoices", sort_order: 3 },
  ];
  function load() {
    jest.resetModules();
    jest.doMock("../../src/modules/catalogue/catalogue.repo", () => ({ listModules: async () => CATALOGUE }));
    jest.doMock("../../src/modules/security/permission/permission.repo", () => ({
      ...jest.requireActual("../../src/modules/security/permission/permission.repo"),
      visibleModuleKeys: async () => ["MOD-29", "MOD-39"],
      grantedActions: async () => ({ "MOD-39": ["create"], "MOD-29": ["create"] }),
    }));
    jest.doMock("../../src/shared/events/emit", () => ({ audit: jest.fn(), emit: jest.fn() }));
    require("../../src/shared/http/feature-modules").setGatesForTest(GATES);
    return require("../../src/modules/security/permission/permission.service");
  }
  afterEach(() => jest.resetModules());

  it("drops a switched-off module from modules, actions and tabs, and lists it in off", async () => {
    const svc = load();
    const ceo = await svc.navAccess(stateClient(FLEET_OFF), { role_ids: [], is_ceo: true });
    expect(ceo.modules).toEqual(["MOD-29", "MOD-51"]);
    expect(ceo.actions["MOD-39"]).toBeUndefined();
    expect(ceo.byGroup.fulfill).toEqual(["MOD-29"]);
    expect(ceo.off).toEqual(["MOD-39", "MOD-41"]);

    const officer = await svc.navAccess(stateClient(FLEET_OFF), { role_ids: ["r1"] });
    expect(officer.modules).toEqual(["MOD-29"]);
    expect(Object.keys(officer.actions)).toEqual(["MOD-29"]);
  });

  it("moves the version when the switch moves, so the shell revalidates", async () => {
    const svc = load();
    const on = await svc.navAccess(stateClient([{ feature_key: "fleet", state: "on" }]), { role_ids: [], is_ceo: true });
    const off = await svc.navAccess(stateClient(FLEET_OFF), { role_ids: [], is_ceo: true });
    expect(on.off).toEqual([]);
    expect(on.version).not.toBe(off.version);
  });

  it("hides nothing when the switch cannot be read: the routes still refuse", async () => {
    const svc = load();
    const broken = { query: jest.fn(async () => { throw new Error("relation feature_state does not exist"); }) };
    const out = await svc.navAccess(broken, { role_ids: [], is_ceo: true });
    expect(out.modules).toContain("MOD-39");
    expect(out.off).toEqual([]);
  });
});

describe("the Help Center reads the same answer", () => {
  const { routeAccess } = require("@praxis/shared");
  const model = routeAccess.buildRouteModel({
    registry: { screens: [{ route: "/fleet/vehicles", module_key: "MOD-39" }, { route: "/finance/invoices", module_key: "MOD-51" }], hubs: [], redirects: [] },
    areas: "",
  });

  it("closes an off module's pages and steps to the CEO too", () => {
    const ceo = { modules: [], isCeo: true, off: ["MOD-39"] };
    expect(routeAccess.canOpenRoute(ceo, "/fleet/vehicles", model)).toBe(false);
    expect(routeAccess.canOpenRoute(ceo, "/finance/invoices", model)).toBe(true);
    expect(routeAccess.canDo(ceo, "MOD-39", "view")).toBe(false);
    expect(routeAccess.canDo(ceo, "MOD-51", "create")).toBe(true);
  });
});

describe("⌘K's record search skips an off module's providers", () => {
  it("for the CEO as for anyone", async () => {
    fm.setGatesForTest(GATES);
    const service = require("../../src/services/search/search.service");
    const allowed = await service.allowedModules(stateClient(FLEET_OFF), { is_ceo: true }, ["MOD-39", "MOD-51"]);
    expect([...allowed]).toEqual(["MOD-51"]);
  });
});

describe("Praxis AI neither offers nor runs an off module's actions", () => {
  const authz = require("../../src/services/ai/action-authz");

  it("refuses an off module's write, the CEO included, in the person's words", async () => {
    fm.setGatesForTest(GATES);
    const def = { action_key: "create_vehicle", required_permission: "MOD-39:create", is_write: true };
    await expect(authz.assertAllowed(stateClient(FLEET_OFF), { user_id: "u", is_ceo: true }, def)).rejects.toMatchObject({
      code: "AI_ACTION_FORBIDDEN",
      message: "This is switched off for your company.",
    });
    const onDef = { action_key: "draft_invoice", required_permission: "MOD-51:create", is_write: true };
    await expect(authz.assertAllowed(stateClient(FLEET_OFF), { user_id: "u", is_ceo: true }, onDef)).resolves.toBe(true);
  });

  it("drops an off module's tools from the catalogue the model is offered", async () => {
    fm.setGatesForTest(GATES);
    const orchestrator = require("../../src/services/ai/orchestrator.service");
    const rows = [
      { action_key: "list_vehicles", required_permission: "MOD-39:view", is_write: false },
      { action_key: "list_invoices", required_permission: "MOD-51:view", is_write: false },
      { action_key: "search_help", required_permission: "signed-in", is_write: false },
    ];
    const client = stateClient(FLEET_OFF, (sql) => (/ai_action_catalogue/.test(sql) ? { rows } : null));
    const tools = await orchestrator.loadTools(client);
    expect(tools.map((t) => t.action_key)).toEqual(["list_invoices", "search_help"]);
    expect((await authz.filterAllowed(client, { is_ceo: true }, rows)).map((t) => t.action_key)).toEqual(["list_invoices", "search_help"]);
  });
});

describe("the Module Catalogue says what is on and off", () => {
  it("reads every module with its state, in the catalogue's order", async () => {
    jest.resetModules();
    jest.doMock("../../src/modules/catalogue/catalogue.repo", () => ({
      listModules: async () => [
        { module_key: "MOD-51", group_key: "transact", name: "Invoices", name_fr: "Factures", sort_order: 51 },
        { module_key: "MOD-39", group_key: "fulfill", name: "Vehicles", name_fr: "Véhicules", sort_order: 39 },
      ],
    }));
    require("../../src/shared/http/feature-modules").setGatesForTest(GATES);
    const service = require("../../src/modules/catalogue/catalogue.service");
    const rows = await service.listStatus(stateClient(FLEET_OFF));
    expect(rows.map((r) => [r.module_key, r.state])).toEqual([["MOD-39", "off"], ["MOD-51", "on"]]);
    expect(rows[0].name_fr).toBe("Véhicules");
    expect(rows[0].sort_order).toBeUndefined();
    jest.resetModules();
  });

  it("is gated MOD-70 view, the key its tab is registered under", () => {
    const { router } = require("../../src/modules/catalogue/catalogue.routes");
    const layer = router.stack.find((l) => l.route && l.route.path === "/status");
    expect(layer.route.stack.map((s) => s.handle.moduleKey).filter(Boolean)).toEqual(["MOD-70"]);
    const registry = require("../../client/src/app/screen-registry.json");
    expect(registry.screens.find((s) => s.route === "/settings/catalogue").module_key).toBe("MOD-70");
  });
});
