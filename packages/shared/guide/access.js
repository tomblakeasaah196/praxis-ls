"use strict";
/**
 * "May this reader open that URL?", answered on the SERVER (Help Center PR 1).
 *
 * The twin of `canOpenRoute` in `client/src/lib/route-access.ts`. The Help
 * Center cuts every chapter to its reader before anything is sent
 * (doc/HELP_CENTER.md §5.3): a section about a screen reaches only a reader who
 * can open that screen, and a link to a screen they cannot open arrives as plain
 * text. That decision has to be the shell's own decision, or the guide would
 * describe screens the ribbon hides, and hide screens the ribbon offers.
 *
 * WHY A TWIN AND NOT ONE FUNCTION. The client's predicate is TypeScript over a
 * bundled JSON import and the `AREAS` array, and it is the most-called function
 * in the shell. Moving it would touch every offering surface to gain nothing.
 * So this is a second implementation of the same rules, and
 * `client/src/lib/route-access-twin.test.ts` runs both over every registered
 * route, every hub and every own-account page for a spread of roles and fails
 * on the first disagreement. The two lists that used to be private to the
 * client (`OWN_ACCOUNT`, `RECORD_GRANTED`) now live here and the client imports
 * them, so the rules that are data have one copy.
 *
 * THE RULES (each explained at length in route-access.ts):
 *   · a registered screen is gated by its `module_key`, matched by the longest
 *     registered prefix (a detail page is its list's), `/` exactly;
 *   · `module_key: null` is deliberately ungated; an unregistered path is open
 *     too, because hiding a screen for a forgotten registry line is worse;
 *   · a hub landing page (`/billing`) is gated by its sections, disjunctively;
 *   · a person's own account pages and the record-granted pages need no module;
 *   · a page that is one figure is closed to a role Field Visibility hides it from;
 *   · the approvals queue opens for whoever has a decision to take (`decides`);
 *   · the CEO opens everything, as rbac.js lets them; keys compare uppercased.
 */
const { parseAreas } = require("./areas");

/**
 * Pages about the signed-in person's OWN account. Their APIs need a session and
 * nothing else. The client's route-access.ts explains each entry; moved here on
 * 07/12/2026 so the server's answer and the shell's cannot drift.
 */
const OWN_ACCOUNT = Object.freeze([
  "/workspace/my-security",
  "/workspace/notifications",
  "/security/my-security",
  "/notifications",
]);

/** Pages whose server grants access PER RECORD, beyond the module grant. */
const RECORD_GRANTED = Object.freeze(["/hr/candidates"]);

/**
 * Pages that are ONE figure and nothing else, and the Field Visibility key that
 * hides it (Control, Roles, Hidden Fields). Offering such a page to someone it is hidden
 * from opens a refusal. The page's own API refuses on its own
 * (`src/shared/rbac/field-mask.js`); this keeps the tab, ⌘K, the guide and links
 * from offering it. `access.hiddenFields` carries the reader's masked keys.
 */
const SHOWS_FIELD = Object.freeze({ "/sales/margins": "dossier.margin" });
const hidesItsField = (access, pathname) => {
  const field = SHOWS_FIELD[clean(pathname)];
  return Boolean(field) && ((access && access.hiddenFields) || []).includes(field);
};

/**
 * Pages that open for whoever has something to decide, with or without the
 * module that registers them (APP-52). The approvals queue is listed with
 * Security & Access, and the people it is for are not: an accountant named as the
 * first step of the payment requests holds nothing there. Its API needs a session
 * and answers each person their own; `access.decides` (GET /permissions/mine)
 * says who has any, so nobody else is offered an empty page.
 */
const FOR_DECIDERS = Object.freeze(["/control/approvals"]);

const clean = (pathname) => String(pathname || "").split("?")[0].split("#")[0].replace(/\/+$/, "");

/**
 * The lookup tables, built once from the registry and the areas.
 * @param {{registry: {screens: {route: string, module_key: string|null}[]}, areas: object[]|string}} input
 *        `areas` is the parsed list, or the text of areas.ts.
 */
function buildRouteModel({ registry, areas }) {
  const screens = (registry && registry.screens) || [];
  const byLength = screens
    .map((s) => ({ route: s.route, module: s.module_key === undefined ? null : s.module_key }))
    .sort((a, b) => b.route.length - a.route.length);
  const exact = new Map(screens.map((s) => [s.route, s.module_key]));
  // A page's `?view=` views, each on its own module: holding any opens the page
  // (route-access.ts VIEW_MODULES).
  const views = new Map();
  for (const s of screens) {
    const m = /^([^?]+)\?view=[^&]+$/.exec(s.route || "");
    if (!m || !s.module_key) continue;
    const list = views.get(m[1]) || [];
    if (!list.includes(s.module_key)) list.push(s.module_key);
    views.set(m[1], list);
  }
  const list = typeof areas === "string" ? parseAreas(areas) : areas || [];
  return { byLength, exact, views, areas: list, hubs: ((registry && registry.hubs) || []).map((h) => h.route) };
}

/** The module that gates a PATH: `undefined` unregistered, `null` ungated. */
function moduleForPath(model, pathname) {
  const path = clean(pathname) || "/";
  if (path === "/") {
    const root = model.byLength.find((s) => s.route === "/");
    return root ? root.module : undefined;
  }
  const hit = model.byLength.find((s) => s.route !== "/" && (path === s.route || path.startsWith(s.route + "/")));
  return hit ? hit.module : undefined;
}

const sectionRoute = (area, section) => section.to || `${area.basePath}/${section.key}`;

/** The area a path is inside, longest prefix first (areas.ts `areaForPath`). */
function areaForPath(model, pathname) {
  if (pathname === "/") return model.areas.find((a) => a.key === "tower");
  let best;
  for (const a of model.areas) {
    if (!a.basePath) continue;
    if (pathname !== a.basePath && !pathname.startsWith(a.basePath + "/")) continue;
    if (!best || a.basePath.length > best.basePath.length) best = a;
  }
  if (best) return best;
  return model.areas.find((a) => a.sections.some((s) => s.to && (pathname === s.to || pathname.startsWith(s.to + "/"))));
}

/** The module of the one view a link names, when it names a registered one. */
function viewModuleOf(model, pathname) {
  const [rawPath, query = ""] = String(pathname || "").split("#")[0].split("?");
  const v = new URLSearchParams(query).get("view");
  if (!v) return undefined;
  const hit = model.exact.get(`${rawPath.replace(/\/+$/, "")}?view=${v}`);
  return hit || undefined;
}

/** Every module that would open this path; empty means no grant is required. */
function gatingModulesForPath(model, pathname) {
  const path = clean(pathname);
  if (OWN_ACCOUNT.some((p) => path === p || path.startsWith(p + "/"))) return [];
  if (RECORD_GRANTED.some((p) => path.startsWith(p + "/"))) return [];
  // A link to one view (`/billing/invoices?view=ageing`) is that view's.
  const view = viewModuleOf(model, pathname);
  if (view) return [view];
  const direct = moduleForPath(model, pathname);
  if (direct) return [direct, ...((model.views && model.views.get(path)) || [])];
  if (direct === null) return [];
  // A hub link may carry a query (`/billing?tab=Overview`); the area is the
  // path's, as the client reads it.
  const area = areaForPath(model, String(pathname || "").split("?")[0].split("#")[0]);
  if (!area) return [];
  const mods = [];
  for (const section of area.sections) {
    const mod = model.exact.get(sectionRoute(area, section));
    if (mod === null || mod === undefined) return [];
    if (!mods.includes(mod)) mods.push(mod);
  }
  return mods;
}

/** The modules switched off for the company, from navAccess's `off`. */
const offSet = (access) => new Set(((access && access.off) || []).map((k) => String(k).toUpperCase()));

/**
 * Pages that need more than their module's `view`: the client's `WIDER_READ`
 * (route-access.ts, owner decision D4 of 15/12/2026). Treasury opens for
 * MOD-09 `edit` or Journals (MOD-55) `view`; `view` alone is the pickers'.
 * `actions` absent reads as the client reads it (unknown, offered), so the two
 * agree; the server's own navAccess always carries `actions`.
 */
const treasuryReader = (access, held) => {
  const edit = !access.actions || (Array.isArray(access.actions["MOD-09"]) && access.actions["MOD-09"].includes("edit"));
  return edit || held.has("MOD-55");
};
const WIDER_READ = [
  { prefix: "/master/treasury-accounts", also: treasuryReader },
  // Transact › Treasury › Accounts shows every balance (TRX-61): the same rule.
  { prefix: "/treasury/accounts", also: treasuryReader },
  // The reconciliation workspace reads every statement and count (MOD-83,
  // §7.3); its API keeps requireTreasuryReader, so the page does too.
  { prefix: "/treasury/reconciliation", also: treasuryReader },
];

/** Does this address open because its reader has decisions to take? The hub it is in does too. */
function opensToDecide(access, pathname, model) {
  if (!access || access.decides !== true) return false;
  const path = clean(pathname);
  const off = offSet(access);
  return FOR_DECIDERS.some((page) => {
    if (off.has(String(moduleForPath(model, page)).toUpperCase())) return false;
    if (path === page || path.startsWith(page + "/")) return true;
    return page.startsWith(path + "/") && moduleForPath(model, path) === undefined;
  });
}

/**
 * @param {{modules: string[], isCeo?: boolean, decides?: boolean, off?: string[]}} access  `GET /permissions/mine`'s answer
 */
function canOpenRoute(access, pathname, model) {
  const wanted = gatingModulesForPath(model, pathname);
  if (wanted.length === 0) return true;
  // Switched off for the company (decision D3): nobody opens it, the CEO included.
  const off = offSet(access);
  if (off.size && wanted.every((m) => off.has(String(m).toUpperCase()))) return false;
  if (access && access.isCeo === true) return true;
  if (opensToDecide(access, pathname, model)) return true;
  const held = new Set(((access && access.modules) || []).map((k) => String(k).toUpperCase()));
  if (!wanted.some((m) => held.has(String(m).toUpperCase()))) return false;
  const path = String(pathname || "").split("?")[0].split("#")[0].replace(/\/+$/, "");
  if (hidesItsField(access, path)) return false;
  const wider = WIDER_READ.find((w) => path === w.prefix || path.startsWith(w.prefix + "/"));
  return wider ? wider.also(access || {}, held) : true;
}

/**
 * May this reader do `action` on `module`? rbac.js's answer, from navAccess.
 *
 * ONE DELIBERATE DIFFERENCE FROM THE CLIENT. The client's `canDo` offers a
 * button when `actions` is absent, because a cached record or an older API may
 * not carry the field and hiding every write button on the first paint after a
 * deploy is worse than one refusal. Here the caller computed navAccess itself,
 * so absent means nothing is held, and a guide step is never sent on a guess.
 * `client/src/lib/route-access-twin.test.ts` pins both halves.
 */
function canDo(access, module, action) {
  if (!access) return false;
  const key = String(module).toUpperCase();
  if (offSet(access).has(key)) return false;
  if (access.isCeo === true) return true;
  if (action === "view") return (access.modules || []).some((k) => String(k).toUpperCase() === key);
  const held = access.actions ? access.actions[key] : null;
  return Array.isArray(held) && held.includes(action);
}

exports.OWN_ACCOUNT = OWN_ACCOUNT;
exports.RECORD_GRANTED = RECORD_GRANTED;
exports.SHOWS_FIELD = SHOWS_FIELD;
exports.FOR_DECIDERS = FOR_DECIDERS;
exports.hidesItsField = hidesItsField;
exports.buildRouteModel = buildRouteModel;
exports.moduleForPath = moduleForPath;
exports.areaForPath = areaForPath;
exports.gatingModulesForPath = gatingModulesForPath;
exports.canOpenRoute = canOpenRoute;
exports.canDo = canDo;
exports.parseAreas = parseAreas;
