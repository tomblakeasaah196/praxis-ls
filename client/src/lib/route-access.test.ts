/**
 * "May this user open that URL?" — the predicate every offering surface shares.
 *
 * THE CASE THAT MATTERS IS THE DETAIL PAGE. The registry lookup the ribbon uses
 * is an exact match, which is correct for it (it only ever asks about routes it
 * built from the registry) and silently wrong here: the URL bar produces
 * `/billing/invoices/8f2c…`, an exact lookup finds no entry, "no entry" means
 * ungated, and every detail page in the product becomes a hole in the gate. So
 * the prefix behaviour is not a convenience — it is the reason this function
 * exists rather than a call to `moduleForRoute`.
 *
 * The other three are the ones where being WRONG IN THE STRICT DIRECTION costs
 * more than being wrong in the loose one: an unregistered route, a deliberately
 * ungated one, and a CEO with no grant rows. Hiding a screen because somebody
 * forgot a registry line is a bug nobody would ever think to look for.
 *
 * These run against the REAL `screen-registry.json`, not a fixture. A fixture
 * would pass while the registry said something else, which is the only way this
 * can actually fail in production.
 */
import { describe, it, expect } from "vitest";
import {
  canOpenRoute,
  gatingModulesForPath,
  moduleForPath,
} from "./route-access";
import { AREAS } from "@/app/layout/areas";
import type { NavAccess } from "./nav-access";

const user = (modules: string[], isCeo = false): NavAccess => ({
  modules,
  groups: [],
  byGroup: {},
  isCeo,
  version: "v",
});

describe("moduleForPath", () => {
  it("resolves a registered screen to its module", () => {
    expect(moduleForPath("/billing/invoices")).toBe("MOD-51");
  });

  it("resolves a DETAIL path under a registered screen", () => {
    expect(
      moduleForPath("/billing/invoices/8f2c1d40-0000-4000-8000-000000000000"),
    ).toBe("MOD-51");
  });

  it("prefers the longest registered prefix", () => {
    // `/finance` and `/accounting/journals` are both registered and gate different
    // modules. Matching the shorter one first would hand every Finance screen
    // the hub's grant.
    expect(moduleForPath("/accounting/journals")).toBe("MOD-55");
    expect(moduleForPath("/accounting/journals/new")).toBe("MOD-55");
  });

  it("matches `/` exactly and never as a prefix", () => {
    // As a prefix it matches the entire application, which would give every
    // route in the product the dashboard's module.
    expect(moduleForPath("/")).toBe("MOD-00A");
    expect(moduleForPath("/fleet")).not.toBe("MOD-00A");
  });

  it("ignores a query string, a hash and a trailing slash", () => {
    expect(moduleForPath("/billing/invoices?tab=draft")).toBe("MOD-51");
    expect(moduleForPath("/billing/invoices#row-3")).toBe("MOD-51");
    expect(moduleForPath("/billing/invoices/")).toBe("MOD-51");
  });

  it("does not let one route prefix-match a sibling that merely starts the same way", () => {
    // `/master` must not swallow `/my-appearance`. The registry has both, and a
    // naive `startsWith` gates a personal preferences screen on master data.
    // My Appearance is a My Workspace tab since SET-17 (10/12/2026); the old
    // path redirects to it, and neither is gated on master data.
    expect(moduleForPath("/workspace/my-appearance")).toBeNull();
    expect(moduleForPath("/my-appearance")).not.toBe("MOD-01");
  });

  it("says `undefined` for an unregistered path and `null` for an ungated one", () => {
    // Two different statements. The caller treats both as openable, but only
    // one of them is a deliberate decision, and conflating them here would hide
    // a missing registry entry forever.
    expect(moduleForPath("/nothing-here-at-all")).toBeUndefined();
    expect(moduleForPath("/help")).toBeNull();
  });
});

describe("a hub landing page is gated by its sections, not by one module", () => {
  /**
   * THE HOLE THIS CLOSED. `/finance`, `/wms` and eleven more are routed in
   * app.tsx and absent from the registry — so the literal reading is
   * "unregistered, therefore ungated, therefore anyone can open it". Those are
   * precisely the routes ⌘K's curated shortcuts and the launcher tiles point
   * at, which means the two widest offers in the product would both have kept
   * offering Finance to a warehouse role after this whole change.
   */
  it("resolves an unregistered hub to the modules of its sections", () => {
    expect(moduleForPath("/accounting")).toBeUndefined();
    const mods = gatingModulesForPath("/accounting");
    expect(mods.length).toBeGreaterThan(1);
    expect(mods).toContain("MOD-55");
  });

  it("opens the hub for a user who holds ANY of them", () => {
    // A user with only Journals must still reach Accounting: the ribbon already
    // shows them that tab, and a hub they cannot open with a section they can
    // read is a contradiction the user experiences as a bug.
    expect(canOpenRoute(user(["MOD-55"]), "/accounting")).toBe(true);
  });

  it("refuses the hub for a user who holds none", () => {
    expect(canOpenRoute(user(["MOD-33", "MOD-35"]), "/accounting")).toBe(false);
  });

  it("still gates the sections individually", () => {
    // Reaching the hub is not reaching everything in it.
    expect(canOpenRoute(user(["MOD-55"]), "/accounting")).toBe(true);
    expect(canOpenRoute(user(["MOD-55"]), "/billing/invoices")).toBe(false);
    expect(canOpenRoute(user(["MOD-55"]), "/accounting/journals")).toBe(true);
  });

  it("applies to every hub, not just the one that was noticed", () => {
    expect(canOpenRoute(user(["MOD-51"]), "/wms")).toBe(false);
    expect(canOpenRoute(user(["MOD-35"]), "/wms")).toBe(true);
  });

  it("leaves NO area landing page ungated by accident", () => {
    // The regression guard for the hole itself, over the real AREAS list rather
    // than the handful spelled out above. An area that resolves to no module is
    // a hub anyone can open, and the way that happens is not malice — it is one
    // new hub whose sections nobody added to the registry, which is the same
    // omission that made all thirteen of them open before this.
    // An area that names its `family` is open to everyone on purpose: the Help
    // Center, which filters each chapter by the reader's access on the server.
    const wideOpen = AREAS.filter(
      (a) => a.basePath && !a.family && gatingModulesForPath(a.basePath).length === 0,
    ).map((a) => a.basePath);
    expect(wideOpen).toEqual([]);
  });
});

describe("a person's own account page needs no module grant", () => {
  // Someone with Finance and nothing from Governance & Security.
  const finance = user(["MOD-51"]);

  it("opens My Security for anyone, as the account menu offers it to everyone", () => {
    expect(canOpenRoute(finance, "/workspace/my-security")).toBe(true);
    expect(canOpenRoute(finance, "/workspace/my-security?highlight=passkey")).toBe(true);
    // The old address redirects there and must not be refused on the way.
    expect(canOpenRoute(finance, "/security/my-security")).toBe(true);
  });

  it("EVERYONE MAY OPEN THEIR OWN NOTIFICATIONS, whatever their role", () => {
    // The bell is on every screen and its "View All" goes here. The page was
    // registered under Security & Access, so it refused everyone who is not an
    // administrator a list of their own notifications.
    expect(canOpenRoute(finance, "/workspace/notifications")).toBe(true);
    expect(canOpenRoute(user([]), "/workspace/notifications")).toBe(true);
    expect(canOpenRoute(finance, "/notifications")).toBe(true);
  });

  it("still refuses Control", () => {
    expect(canOpenRoute(finance, "/control/users")).toBe(false);
    expect(canOpenRoute(finance, "/control/roles")).toBe(false);
    expect(canOpenRoute(finance, "/control")).toBe(false);
    // And the tabs beside them that ARE administration: their APIs require
    // the module.
    expect(canOpenRoute(finance, "/control/approval-chains")).toBe(false);
    expect(canOpenRoute(finance, "/control/approvals")).toBe(false);
    expect(canOpenRoute(finance, "/control/audit")).toBe(false);
  });
});

/**
 * APP-52. An accountant named as the first step of the payment requests holds
 * nothing in Security & Access, and the queue is registered there.
 */
describe("the approvals queue opens for whoever has something to decide", () => {
  const accountant: NavAccess = { ...user(["MOD-49"]), decides: true };

  it("opens the queue, one of its rows and the hub it is in", () => {
    expect(canOpenRoute(accountant, "/control/approvals")).toBe(true);
    expect(canOpenRoute(accountant, "/control/approvals?focus=8f2c")).toBe(true);
    expect(canOpenRoute(accountant, "/control")).toBe(true);
  });

  it("opens nothing else in Control", () => {
    for (const p of ["/control/approval-chains", "/control/users", "/control/roles", "/control/portal-access", "/control/audit", "/control/overview"])
      expect({ p, open: canOpenRoute(accountant, p) }).toEqual({ p, open: false });
  });

  it("is not offered to somebody nothing comes to", () => {
    expect(canOpenRoute(user(["MOD-49"]), "/control/approvals")).toBe(false);
    expect(canOpenRoute({ ...user(["MOD-49"]), decides: false }, "/control")).toBe(false);
  });

  it("stays open for whoever reads Security & Access, and shut for everyone when that is switched off", () => {
    expect(canOpenRoute(user(["MOD-67"]), "/control/approvals")).toBe(true);
    expect(canOpenRoute({ ...accountant, off: ["MOD-67"] }, "/control/approvals")).toBe(false);
  });
});

/**
 * A SCREEN IS GATED BY THE MODULE ITS OWN API IS GUARDED WITH.
 *
 * Four Finance screens were registered under a neighbour's key: Journals under
 * the Financial Dictionary's, Receivables under the General Ledger's, the Chart
 * of Accounts under Profit and Loss's and Proformas under Receivables'. Nothing
 * failed. A role granted Journal Entries was not shown Journals, and a role
 * granted the Financial Dictionary was shown a Journals tab whose list the API
 * refused. Found on 17 Nov 2026 by comparing each screen's key with the module
 * its read actions are guarded with.
 */
describe("the four Finance screens are gated by their own module", () => {
  it.each([
    ["/accounting/journals", "MOD-55"],
    ["/billing/invoices?view=ageing", "MOD-52"],
    ["/accounting/chart-of-accounts", "MOD-06"],
    ["/billing/proformas?view=pro-formas", "MOD-27"],
  ])("%s is %s", (route, module) => {
    expect(gatingModulesForPath(route)).toEqual([module]);
  });

  // Receivables is the Invoices tab's Ageing view since 17/12/2026: a link to
  // the view gates on the view's module, the page on both.
  it("gates the Ageing view on MOD-52 alone, and its page on either", () => {
    expect(canOpenRoute(user(["MOD-52"]), "/billing/invoices?view=ageing")).toBe(true);
    expect(canOpenRoute(user(["MOD-51"]), "/billing/invoices?view=ageing")).toBe(false);
    expect(canOpenRoute(user(["MOD-52"]), "/billing/invoices")).toBe(true);
    expect(canOpenRoute(user(["MOD-51"]), "/billing/invoices")).toBe(true);
  });

  // Finance and Sales both ask clients for deposits (owner, 28/12/2026): the
  // page opens for either, and a pro forma is the quotation's own paper.
  it("opens Proformas & Deposits for Finance and for Sales, and its Pro Formas view for quotations alone", () => {
    expect(gatingModulesForPath("/billing/proformas")).toEqual(["MOD-50", "MOD-27"]);
    expect(canOpenRoute(user(["MOD-52"]), "/billing/proformas")).toBe(false);
    expect(canOpenRoute(user(["MOD-50"]), "/billing/proformas?view=pro-formas")).toBe(false);
  });

  it("a Journal Entries grant opens Journals, and a Financial Dictionary grant does not", () => {
    expect(canOpenRoute(user(["MOD-55"]), "/accounting/journals")).toBe(true);
    expect(canOpenRoute(user(["MOD-05"]), "/accounting/journals")).toBe(false);
  });
});

describe("canOpenRoute", () => {
  it("allows a granted module", () => {
    expect(canOpenRoute(user(["MOD-51"]), "/billing/invoices")).toBe(true);
  });

  it("refuses one the user does not hold", () => {
    expect(canOpenRoute(user(["MOD-33"]), "/billing/invoices")).toBe(false);
  });

  it("refuses the detail page too, not only the list", () => {
    expect(canOpenRoute(user(["MOD-33"]), "/billing/invoices/8f2c")).toBe(
      false,
    );
  });

  it("lets a CEO with no grant rows through, because rbac.js does", () => {
    // The shell must agree with the enforcement path. Resolving from grants
    // alone locks a CEO out of an application that permits them everything.
    expect(canOpenRoute(user([], true), "/billing/invoices")).toBe(true);
  });

  it("allows an ungated route to anyone", () => {
    expect(canOpenRoute(user([]), "/help")).toBe(true);
  });

  it("allows an UNREGISTERED route rather than hiding it", () => {
    // Deliberate, and the same call `ribbon-model.ts` makes: offering a screen
    // the API will refuse is recoverable and visible; hiding one because a
    // registry line was forgotten is neither.
    expect(canOpenRoute(user([]), "/some/screen/nobody/registered")).toBe(true);
  });

  it("compares module keys case-insensitively", () => {
    expect(canOpenRoute(user(["mod-51"]), "/billing/invoices")).toBe(true);
  });
});

describe("D4: Treasury needs more than the pickers' view", () => {
  const reader = (modules: string[], actions?: Record<string, string[]>) =>
    ({ modules, groups: [], byGroup: {}, isCeo: false, version: "v", ...(actions ? { actions } : {}) }) as unknown as import("./nav-access").NavAccess;

  it("view alone does not open the page, the 360 or the Master Data tab", () => {
    const sales = reader(["MOD-09", "MOD-29"], { "MOD-29": ["create"] });
    expect(canOpenRoute(sales, "/master/treasury-accounts")).toBe(false);
    expect(canOpenRoute(sales, "/master/treasury-accounts/8f2c1a9e-0000-4000-8000-000000000001")).toBe(false);
  });

  it("edit on Treasury, or Journals view, opens it", () => {
    expect(canOpenRoute(reader(["MOD-09"], { "MOD-09": ["edit"] }), "/master/treasury-accounts")).toBe(true);
    expect(canOpenRoute(reader(["MOD-09", "MOD-55"], {}), "/master/treasury-accounts/x")).toBe(true);
  });

  it("a reader whose actions are unknown is offered it, as everywhere", () => {
    expect(canOpenRoute(reader(["MOD-09"]), "/master/treasury-accounts")).toBe(true);
  });

  // Treasury › Accounts shows every balance, so it asks what the Master Data
  // list asks (TRX-61, 17/12/2026).
  it("holds Treasury › Accounts to the same rule", () => {
    const sales = reader(["MOD-09", "MOD-29"], { "MOD-29": ["create"] });
    expect(canOpenRoute(sales, "/treasury/accounts")).toBe(false);
    expect(canOpenRoute(reader(["MOD-09"], { "MOD-09": ["edit"] }), "/treasury/accounts")).toBe(true);
    expect(canOpenRoute(reader(["MOD-09", "MOD-55"], {}), "/treasury/accounts")).toBe(true);
  });

  it("other Master Data pages are untouched", () => {
    expect(canOpenRoute(reader(["MOD-09", "MOD-01"], {}), "/master/entities")).toBe(true);
  });
});
