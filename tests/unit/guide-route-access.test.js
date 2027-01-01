"use strict";
/**
 * The server's twin of canOpenRoute (packages/shared/guide/access.js), held to
 * the client's own cases (`client/src/lib/route-access.test.ts`) over the REAL
 * `screen-registry.json` and `areas.ts`, as the client's are. The client's
 * `route-access-twin.test.ts` then runs both implementations over every
 * registered route and fails on the first disagreement; this file keeps the
 * server's reading honest on its own side, in the backend suite CI runs.
 */

const fs = require("fs");
const path = require("path");
const ra = require("../../packages/shared/guide/access");

const ROOT = path.join(__dirname, "..", "..");
const model = ra.buildRouteModel({
  registry: JSON.parse(fs.readFileSync(path.join(ROOT, "client/src/app/screen-registry.json"), "utf8")),
  areas: fs.readFileSync(path.join(ROOT, "client/src/app/layout/areas.ts"), "utf8"),
});

const user = (modules, isCeo = false) => ({ modules, isCeo });
const moduleForPath = (p) => ra.moduleForPath(model, p);
const gating = (p) => ra.gatingModulesForPath(model, p);
const canOpen = (u, p) => ra.canOpenRoute(u, p, model);

describe("moduleForPath (server twin)", () => {
  it("resolves a registered screen, a detail path and the longest prefix", () => {
    expect(moduleForPath("/billing/invoices")).toBe("MOD-51");
    expect(moduleForPath("/billing/invoices/8f2c1d40-0000-4000-8000-000000000000")).toBe("MOD-51");
    expect(moduleForPath("/accounting/journals")).toBe("MOD-55");
    expect(moduleForPath("/accounting/journals/new")).toBe("MOD-55");
  });

  it("matches `/` exactly and never as a prefix", () => {
    expect(moduleForPath("/")).toBe("MOD-00A");
    expect(moduleForPath("/fleet")).not.toBe("MOD-00A");
  });

  it("ignores a query string, a hash and a trailing slash", () => {
    expect(moduleForPath("/billing/invoices?tab=draft")).toBe("MOD-51");
    expect(moduleForPath("/billing/invoices#row-3")).toBe("MOD-51");
    expect(moduleForPath("/billing/invoices/")).toBe("MOD-51");
  });

  it("does not let a route prefix-match a sibling that starts the same way", () => {
    // My Appearance is a My Workspace tab since SET-17 (10/12/2026).
    expect(moduleForPath("/workspace/my-appearance")).toBeNull();
    expect(moduleForPath("/my-appearance")).not.toBe("MOD-01");
  });

  it("says undefined for an unregistered path and null for an ungated one", () => {
    expect(moduleForPath("/nothing-here-at-all")).toBeUndefined();
    expect(moduleForPath("/help")).toBeNull();
  });
});

describe("a hub landing page is gated by its sections (server twin)", () => {
  it("resolves an unregistered hub to its sections' modules, disjunctively", () => {
    expect(moduleForPath("/accounting")).toBeUndefined();
    expect(gating("/accounting").length).toBeGreaterThan(1);
    expect(gating("/accounting")).toContain("MOD-55");
    expect(canOpen(user(["MOD-55"]), "/accounting")).toBe(true);
    expect(canOpen(user(["MOD-33", "MOD-35"]), "/accounting")).toBe(false);
    expect(canOpen(user(["MOD-55"]), "/billing/invoices")).toBe(false);
    expect(canOpen(user(["MOD-55"]), "/accounting/journals")).toBe(true);
    expect(canOpen(user(["MOD-51"]), "/wms")).toBe(false);
    expect(canOpen(user(["MOD-35"]), "/wms")).toBe(true);
  });

  it("leaves no area landing page ungated by accident", () => {
    // An area naming its `family` (the Help Center) is open to everyone on purpose.
    const wideOpen = model.areas
      .filter((a) => a.basePath && !a.family && gating(a.basePath).length === 0)
      .map((a) => a.basePath);
    expect(wideOpen).toEqual([]);
  });

  it("reads every area of areas.ts", () => {
    // Each area literal names its basePath as a string; the type and the
    // helpers name it as `string` or a parameter. One parsed area per literal.
    const { stripComments } = require("../../packages/shared/guide/areas");
    const src = stripComments(fs.readFileSync(path.join(ROOT, "client/src/app/layout/areas.ts"), "utf8"));
    const literals = (src.match(/basePath:\s*"/g) || []).length;
    expect(model.areas).toHaveLength(literals);
    expect(model.areas.find((a) => a.key === "accounting").sections.length).toBe(5);
    expect(model.areas.find((a) => a.key === "finance")).toBeUndefined();
  });
});

describe("own account and record-granted pages (server twin)", () => {
  const finance = user(["MOD-51"]);

  it("opens a person's own pages whatever their role", () => {
    expect(canOpen(finance, "/workspace/my-security")).toBe(true);
    expect(canOpen(finance, "/workspace/my-security?highlight=passkey")).toBe(true);
    expect(canOpen(finance, "/security/my-security")).toBe(true);
    expect(canOpen(finance, "/workspace/notifications")).toBe(true);
    expect(canOpen(user([]), "/workspace/notifications")).toBe(true);
    expect(canOpen(finance, "/notifications")).toBe(true);
  });

  it("still refuses Control", () => {
    for (const p of ["/control/users", "/control/roles", "/control/approval-chains", "/control/approvals", "/control/audit"]) {
      expect(canOpen(finance, p)).toBe(false);
    }
  });

  it("opens the approvals queue, and nothing beside it, for whoever has something to decide", () => {
    const accountant = { ...user(["MOD-49"]), decides: true };
    expect(canOpen(accountant, "/control/approvals")).toBe(true);
    expect(canOpen(accountant, "/control")).toBe(true);
    expect(canOpen(accountant, "/control/approval-chains")).toBe(false);
    expect(canOpen({ ...accountant, off: ["MOD-67"] }, "/control/approvals")).toBe(false);
  });

  it("opens a record-granted page's records, which the server decides", () => {
    expect(gating("/hr/candidates/abc")).toEqual([]);
  });
});

describe("canOpenRoute (server twin)", () => {
  it.each([
    ["/accounting/journals", "MOD-55"],
    ["/billing/invoices?view=ageing", "MOD-52"],
    ["/accounting/chart-of-accounts", "MOD-06"],
    ["/billing/proformas?view=pro-formas", "MOD-27"],
  ])("%s is gated by %s", (route, module) => {
    expect(gating(route)).toEqual([module]);
  });

  // Receivables is the Invoices tab's Ageing view since 17/12/2026.
  it("gates a link to the Ageing view on MOD-52, and the Invoices page on either", () => {
    expect(canOpen(user(["MOD-52"]), "/billing/invoices?view=ageing")).toBe(true);
    expect(canOpen(user(["MOD-51"]), "/billing/invoices?view=ageing")).toBe(false);
    expect(gating("/billing/invoices")).toEqual(["MOD-51", "MOD-52"]);
  });

  // Finance and Sales both ask clients for deposits (owner, 28/12/2026).
  it("opens Proformas & Deposits for Finance and for Sales, and its Pro Formas view for quotations alone", () => {
    expect(gating("/billing/proformas")).toEqual(["MOD-50", "MOD-27"]);
    expect(canOpen(user(["MOD-52"]), "/billing/proformas")).toBe(false);
    expect(canOpen(user(["MOD-50"]), "/billing/proformas?view=pro-formas")).toBe(false);
  });

  it("allows a granted module and refuses another, detail pages too", () => {
    expect(canOpen(user(["MOD-51"]), "/billing/invoices")).toBe(true);
    expect(canOpen(user(["MOD-33"]), "/billing/invoices")).toBe(false);
    expect(canOpen(user(["MOD-33"]), "/billing/invoices/8f2c")).toBe(false);
    expect(canOpen(user(["MOD-55"]), "/accounting/journals")).toBe(true);
    expect(canOpen(user(["MOD-05"]), "/accounting/journals")).toBe(false);
  });

  it("lets a CEO with no grant rows through, as rbac.js does", () => {
    expect(canOpen(user([], true), "/billing/invoices")).toBe(true);
  });

  it("opens an ungated and an unregistered route to anyone", () => {
    expect(canOpen(user([]), "/help")).toBe(true);
    expect(canOpen(user([]), "/some/screen/nobody/registered")).toBe(true);
  });

  it("compares keys case-insensitively", () => {
    expect(canOpen(user(["mod-51"]), "/billing/invoices")).toBe(true);
  });
});

describe("canDo (server twin)", () => {
  const serge = { modules: ["MOD-55"], actions: { "MOD-55": ["create"] } };

  it("reads view from the modules and the rest from the action grants", () => {
    expect(ra.canDo(serge, "MOD-55", "view")).toBe(true);
    expect(ra.canDo(serge, "mod-55", "create")).toBe(true);
    expect(ra.canDo(serge, "MOD-55", "approve")).toBe(false);
    expect(ra.canDo(serge, "MOD-51", "view")).toBe(false);
  });

  it("lets the CEO do everything, and nobody anything without an answer", () => {
    expect(ra.canDo({ modules: [], isCeo: true }, "MOD-99", "delete")).toBe(true);
    expect(ra.canDo(null, "MOD-55", "view")).toBe(false);
  });
});
