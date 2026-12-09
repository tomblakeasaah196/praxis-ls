/**
 * A notification about a module the reader can no longer open is not shown
 * (owner, 08/12/2026: "he should not even see the module at all").
 *
 * WHY AT READ TIME. Producers already pick recipients by grant when they write
 * (`recipientsWithPermission`), but a notification outlives the grant it was
 * written under: a person who loses Smart Comms at ten o'clock still had
 * forty "new message" rows from nine, each with a title, a body and an unread
 * count on the bell. The bell dropped the LINK on a row it could not open and
 * kept the words. So the inbox, its three figures and the unread count are cut
 * here, on the server, by the same rule the shell uses to offer a screen.
 *
 * THE RULE IS THE SHELL'S. A row's `link_url` is gated by the registered
 * screen it falls under, longest route first, exactly as `canOpenRoute` reads a
 * path (packages/shared/guide/access.js, through help-access.js's model). A
 * row with no link, a link to an unregistered page, or to a deliberately
 * ungated one (`module_key: null`) is shown: hiding a notification because a
 * registry line is missing is worse than showing one. The CEO sees everything,
 * as rbac.js lets them.
 *
 * The decision travels to SQL as two parallel arrays (route, allowed), so the
 * page size, the total and the unread figure all count the same rows.
 */
"use strict";

const { routeModel } = require("../help/help-access");
const permissionRepo = require("../security/permission/permission.repo");

/**
 * `{ routes, allowed }` for this reader, or null when nothing is hidden from
 * them. `identityDb`: grants are identity data and resolve against LIVE whatever
 * environment is being looked at, as /permissions/mine does.
 */
async function readerGate(req) {
  const user = req.user || {};
  if (user.is_ceo === true || !user.user_id) return null;
  const modules = await req.identityDb((c) => permissionRepo.visibleModuleKeys(c, user.role_ids || []));
  return gateFor(modules);
}

/** The same for a caller the AI runner hands over, read on the client it has. */
async function gateForActor(client, actor) {
  if (!actor || actor.is_ceo === true || !actor.user_id) return null;
  return gateFor(await permissionRepo.visibleModuleKeys(client, actor.role_ids || []));
}

/** The arrays for a set of readable module keys. Exported for the tests. */
function gateFor(modules) {
  // A module every signed-in person holds is held here too, or the bell hides
  // what the shell offers (permission.repo.js OPEN_TO_EVERYONE).
  const held = new Set([...(modules || []), ...(permissionRepo.OPEN_TO_EVERYONE || [])].map((k) => String(k).toUpperCase()));
  const routes = [];
  const allowed = [];
  for (const s of routeModel().byLength) {
    // A pattern (`/comms/calls/:callId`) is covered by its list's route, which
    // the longest-prefix match reaches first anyway.
    if (!s.route || s.route.includes(":") || s.route === "/") continue;
    routes.push(s.route);
    allowed.push(s.module === null || held.has(String(s.module).toUpperCase()));
  }
  if (allowed.every(Boolean)) return null;
  return { routes, allowed };
}

/**
 * The SQL predicate for `notification` rows, its parameters appended to
 * `params`. `link_url` is reduced to its path; the most specific registered
 * route it falls under decides, and no route at all means shown.
 */
function predicate(gate, params) {
  if (!gate) return null;
  params.push(gate.routes, gate.allowed);
  const r = "$" + (params.length - 1);
  const a = "$" + params.length;
  const path = "rtrim(split_part(split_part(link_url, '?', 1), '#', 1), '/')";
  return `COALESCE((SELECT g.allowed FROM unnest(${r}::text[], ${a}::boolean[]) AS g(route, allowed)
            WHERE ${path} = g.route OR left(${path}, length(g.route) + 1) = g.route || '/'
            ORDER BY length(g.route) DESC LIMIT 1), true)`;
}

module.exports = { readerGate, gateForActor, gateFor, predicate };
