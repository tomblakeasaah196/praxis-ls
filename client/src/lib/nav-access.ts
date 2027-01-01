/**
 * What the navigation shell is allowed to render — `GET /permissions/mine`.
 *
 * The taxonomy is the SERVER'S. `groups` is the ordered list of workflow verbs
 * this user has any module in, and `byGroup` says which modules fall under
 * each; both come from `platform.module_catalogue.group_key`, so there is no
 * second copy of the grouping in this codebase to drift from it. The client's
 * only contribution is presentation — a label and a glyph per verb
 * (`app/layout/ribbon-model.ts`), and the route a module key belongs to
 * (`app/screen-registry.json`).
 *
 * `version` is a short digest the server recomputes per request. The shell uses
 * it as a CHEAP "did anything move" hint and nothing more — the decision about
 * what to DO with a change is made by comparing the `modules` sets, in
 * `nav-access-cache.ts`. That split is deliberate: the digest answers "is this
 * the same answer as last time", which is not the same question as "did this
 * user lose something", and only the second one may throw away unsaved work.
 */
import { tenant } from "./api-client";

/**
 * What a grant lets someone do beyond reading. `requirePermission`'s own words
 * (`src/middleware/rbac.js`), so a screen asks about a button in the same word
 * its route is guarded with: `edit`, never `update`.
 */
export type GrantAction =
  | "create"
  | "edit"
  | "delete"
  | "approve"
  | "export"
  | "validate"
  | "disburse"
  | "test";

export type NavAccess = {
  /** MOD-xx keys this user can read, sorted. */
  modules: string[];
  /**
   * MOD-xx → what this user may do on it beyond reading. A module they can
   * only read has no entry.
   *
   * OPTIONAL, AND ABSENT IS NOT EMPTY. An API that predates this field, or a
   * cached record written by a build that did, has no `actions` at all. Reading
   * that as "holds nothing" would strip every write button from every screen
   * for everybody on the first paint after a deploy. Absent means "unknown",
   * and unknown is offered (`canDo` in route-access.ts).
   */
  actions?: Record<string, string[]>;
  /** The workflow verbs those keys fall into, in catalogue order. */
  groups: string[];
  /** verb → its visible module keys. Same partition as `groups`, spelled out. */
  byGroup: Record<string, string[]>;
  /** The CEO bypass the enforcement path applies, so the shell agrees with it. */
  isCeo: boolean;
  /**
   * Something comes to this person to be approved, whatever module it belongs
   * to. It opens Control, Approvals to an approver who holds nothing in Security
   * & Access (`opensToDecide` in route-access.ts). Absent (an older API, an older
   * cached record) the page is offered by its module alone, as before.
   */
  decides?: boolean;
  version: string;
  /**
   * Modules switched off for the whole ORGANISATION, which no role opens, the
   * CEO's included. The API lists the company's off modules (decision D3:
   * Praxis switches them in its console) and has already left them out of
   * `modules`, `actions` and `byGroup`; the shell adds Praxis AI (MOD-78) when
   * the company has the assistant off (`withSwitchedOff`). The ribbon, links,
   * ⌘K and the Control Tower stop offering them, and their address shows a
   * switched-off page.
   */
  off?: string[];
  /**
   * Figures Field Visibility hides from this person's role ("dossier.margin").
   * The shell adds them from the signed-in user; a page that shows only one of
   * them is not offered (@praxis/shared routeAccess.SHOWS_FIELD).
   */
  hiddenFields?: string[];
};

/** Praxis AI's own line. Off with the company's assistant switch. */
export const AI_MODULE = "MOD-78";

/**
 * `access` with `keys` switched off for the organisation: gone from what the
 * role reads (so the ribbon drops the area) and listed in `off` (so the CEO's
 * bypass does not bring it back). Returns the same object when nothing changes,
 * so a memo keyed on it does not churn.
 */
export function withSwitchedOff(access: NavAccess, keys: string[]): NavAccess {
  if (!keys.length) return access;
  const gone = new Set(keys.map((k) => k.toUpperCase()));
  const keep = (k: string) => !gone.has(String(k).toUpperCase());
  const byGroup: Record<string, string[]> = {};
  for (const [verb, list] of Object.entries(access.byGroup ?? {})) byGroup[verb] = list.filter(keep);
  const actions = access.actions
    ? Object.fromEntries(Object.entries(access.actions).filter(([k]) => keep(k)))
    : undefined;
  return {
    ...access,
    modules: access.modules.filter(keep),
    byGroup,
    ...(actions ? { actions } : {}),
    off: [...new Set([...(access.off ?? []), ...gone])],
  };
}

/**
 * What the shell renders before the answer arrives, and if it never does.
 *
 * EMPTY, NOT EVERYTHING. A failed permissions fetch must not fall open into a
 * full ribbon: the destinations would 403 on click, which looks like a broken
 * product rather than a restricted one, and it would flash a CEO's surface at
 * someone who is not one. The icon rail's fixed entries (Control Tower, search)
 * are not gated on this, so the shell is still usable while it loads.
 */
export const NO_ACCESS: NavAccess = {
  modules: [],
  groups: [],
  byGroup: {},
  isCeo: false,
  version: "",
};

/**
 * Coerce whatever came back into the shape the shell indexes into.
 *
 * NOT DEFENSIVE PROGRAMMING FOR ITS OWN SAKE. The shell reads `groups.filter`
 * and `Object.entries(byGroup)` on the very first render, so a response that is
 * missing a key — an older API still deployed, a proxy returning an envelope, a
 * test fixture — is not a degraded ribbon, it is a TypeError inside a render
 * that takes the whole application down. The chrome is the one component that
 * cannot afford to be the thing that crashes: every screen is inside it.
 *
 * Exported because the OPTIMISTIC CACHE reads through it too. A record written
 * by an older build of this app is exactly the "older shape" case above, and it
 * arrives at first paint — before any network call — so an untrusted cache would
 * be a way to crash the shell with no server involved at all.
 */
export function coerceNavAccess(raw: unknown): NavAccess {
  const a = (raw ?? {}) as Partial<NavAccess>;
  return {
    modules: Array.isArray(a.modules) ? a.modules : [],
    groups: Array.isArray(a.groups) ? a.groups : [],
    byGroup:
      a.byGroup && typeof a.byGroup === "object" && !Array.isArray(a.byGroup)
        ? a.byGroup
        : {},
    isCeo: Boolean(a.isCeo),
    ...(a.decides === true ? { decides: true } : {}),
    version: typeof a.version === "string" ? a.version : "",
    ...coerceActions(a.actions),
    ...(Array.isArray(a.off) && a.off.length
      ? { off: a.off.filter((k): k is string => typeof k === "string").map((k) => k.toUpperCase()) }
      : {}),
  };
}

/** `{ actions }` when the response carried a usable map, `{}` when it did not,
 *  so an older API stays "unknown" instead of becoming "nothing". */
function coerceActions(raw: unknown): { actions?: Record<string, string[]> } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const actions: Record<string, string[]> = {};
  for (const [key, held] of Object.entries(raw as Record<string, unknown>)) {
    if (Array.isArray(held))
      actions[key.toUpperCase()] = held.filter((h): h is string => typeof h === "string");
  }
  return { actions };
}

export const fetchNavAccess = async (): Promise<NavAccess> =>
  coerceNavAccess(await tenant<unknown>("/permissions/mine"));
