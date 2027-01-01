/**
 * The server's twin of `canOpenRoute` gives the client's answer, for every route
 * the product has (Help Center PR 1, doc/HELP_CENTER.md §5.3).
 *
 * The Help Center cuts a chapter on the SERVER to the screens the reader may
 * open, and the guide gate reads the same rules in CI. Neither can import this
 * file, so `@praxis/shared/guide/access.js` holds a twin that reads the screen
 * registry and `areas.ts` as data. Two implementations of one rule drift unless
 * something compares them, and a drift is invisible: a step the client would
 * offer is cut from the guide, or a step for a screen the reader cannot open is
 * sent to them, and no screen looks wrong. So both run here over every
 * registered screen, hub, section and own-account page, for a spread of roles,
 * and must agree on each.
 *
 * Run against the REAL registry and the REAL `areas.ts`, for the reason
 * `route-access.test.ts` gives: a fixture passes while the product says
 * something else.
 */
import { describe, it, expect } from "vitest";
import { routeAccess } from "@praxis/shared";
import registry from "@/app/screen-registry.json";
import areasSource from "@/app/layout/areas.ts?raw";
import { AREAS } from "@/app/layout/areas";
import { canDo, canOpenRoute, gatingModulesForPath, moduleForPath } from "./route-access";
import type { NavAccess } from "./nav-access";

const model = routeAccess.buildRouteModel({ registry, areas: areasSource });

const allModules = [
  ...new Set(
    registry.screens.map((s) => s.module_key).filter((k): k is string => typeof k === "string"),
  ),
].sort();

const role = (modules: string[], extra: Partial<NavAccess> = {}): NavAccess => ({
  modules,
  groups: [],
  byGroup: {},
  isCeo: false,
  version: "v",
  ...extra,
});

/** A spread of readers: nobody, one module, a desk's worth, lower-case keys, all, the CEO. */
const ROLES: Record<string, NavAccess> = {
  nobody: role([]),
  "finance clerk": role(["MOD-51", "MOD-55"]),
  "operations officer": role(["MOD-29", "MOD-30", "MOD-31"]),
  "lower-case keys": role(["mod-51", "mod-10"]),
  "every second module": role(allModules.filter((_, i) => i % 2 === 0)),
  "every module": role(allModules),
  ceo: role([], { isCeo: true }),
  // D4: Treasury view alone opens the pickers, not the Treasury page.
  "sales with treasury pickers": role(["MOD-09", "MOD-29"], { actions: { "MOD-29": ["create"] } }),
  "treasury keeper": role(["MOD-09"], { actions: { "MOD-09": ["edit"] } }),
  // Field Visibility: a page that is one hidden figure closes, its module's others do not.
  "sales, margins hidden": role(["MOD-27", "MOD-28"], { hiddenFields: ["dossier.margin"] }),
  // APP-52: whoever has something to decide opens the approvals queue and its hub.
  "accountant who validates payment requests": role(["MOD-49"], { decides: true }),
  "approver, security switched off": role(["MOD-49"], { decides: true, off: ["MOD-67"] }),
  // Decision D3: a module switched off for the company closes for everyone.
  "ceo, fleet switched off": role([], { isCeo: true, off: ["MOD-39", "MOD-40", "MOD-42", "MOD-43", "MOD-44", "MOD-45"] }),
  "every module, operations switched off": role(allModules, { off: ["MOD-29", "MOD-31"] }),
};

/** Every address the product can be asked about, and a record under each. */
const ROUTES = [
  ...new Set([
    ...registry.screens.map((s) => s.route),
    ...registry.hubs.map((h) => h.route),
    ...AREAS.flatMap((a) => [a.basePath || "/", ...a.sections.map((s) => s.to || `${a.basePath}/${s.key}`)]),
    ...routeAccess.OWN_ACCOUNT,
    ...routeAccess.RECORD_GRANTED,
  ]),
]
  .filter((r) => r && !r.includes(":"))
  .flatMap((r) => [r, `${r.replace(/\/$/, "")}/8f2c1a9e-0000-4000-8000-000000000001`, `${r}?tab=Overview`]);

describe("the server's areas.ts reader", () => {
  it("reads every area and section the client has", () => {
    const parsed = routeAccess.parseAreas(areasSource) as {
      key: string;
      basePath: string;
      to?: string;
      sections: { key: string; to?: string }[];
    }[];
    const shape = (a: { key: string; basePath: string; to?: string; sections: readonly { key: string; to?: string }[] }) => ({
      key: a.key,
      basePath: a.basePath,
      to: a.to ?? null,
      sections: a.sections.map((s) => ({ key: s.key, to: s.to ?? null })),
    });
    expect(parsed.map(shape)).toEqual(AREAS.map(shape));
  });
});

describe("the server twin and the client agree", () => {
  it("on which module gates each address", () => {
    const differ: string[] = [];
    for (const r of ROUTES) {
      const server = routeAccess.moduleForPath(model, r);
      const client = moduleForPath(r.split("?")[0]);
      if (server !== client) differ.push(`${r}: server ${String(server)}, client ${String(client)}`);
      const sg = routeAccess.gatingModulesForPath(model, r);
      // A `?view=` names a view, and a link to one gates on its module alone.
      const cg = gatingModulesForPath(r);
      if (JSON.stringify(sg) !== JSON.stringify(cg)) differ.push(`${r}: server [${sg}], client [${cg}]`);
    }
    expect(differ).toEqual([]);
  });

  it.each(Object.keys(ROLES))("on what %s may open", (name) => {
    const access = ROLES[name];
    const differ = ROUTES.filter(
      (r) => routeAccess.canOpenRoute(access, r, model) !== canOpenRoute(access, r),
    );
    expect(differ).toEqual([]);
  });

  it("on what each reader may do, whenever the reader's actions are known", () => {
    const readers: NavAccess[] = [
      role(["MOD-51"], { actions: { "MOD-51": ["create", "edit"] } }),
      role(["MOD-51"], { actions: {} }),
      role(["mod-51"], { actions: { "MOD-51": ["approve"] } }),
      role([], { isCeo: true, actions: {} }),
      role([], { isCeo: true, actions: {}, off: ["MOD-51"] }),
      role(["MOD-51"], { actions: { "MOD-51": ["create"] }, off: ["mod-51"] }),
    ];
    for (const access of readers) {
      for (const action of ["create", "edit", "delete", "approve", "export"] as const) {
        expect(routeAccess.canDo(access, "mod-51", action)).toBe(canDo(access, "mod-51", action));
        expect(routeAccess.canDo(access, "MOD-52", action)).toBe(canDo(access, "MOD-52", action));
      }
    }
  });

  it("differs on purpose when actions are unknown: the client offers, the server sends nothing on a guess", () => {
    const unknown = role(["MOD-51"]);
    expect(canDo(unknown, "MOD-51", "create")).toBe(true);
    expect(routeAccess.canDo(unknown, "MOD-51", "create")).toBe(false);
  });

  it("covers a real spread: some addresses open to one role and closed to another", () => {
    const clerk = ROLES["finance clerk"];
    const open = ROUTES.filter((r) => routeAccess.canOpenRoute(clerk, r, model));
    expect(open.length).toBeGreaterThan(10);
    expect(open.length).toBeLessThan(ROUTES.length);
  });
});
