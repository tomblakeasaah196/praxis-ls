"use strict";
/**
 * May this reader see this help video? (doc/HELP_CENTER.md §7.4)
 *
 * A video is for everyone signed in when its `audience` is "all"; otherwise for whoever can open at
 * least one of the routes it films. "Can open" is the client's `canOpenRoute` (client/src/lib/
 * route-access.ts), asked on the server, before anything leaves it.
 *
 * NARROW ON PURPOSE, AND TEMPORARY. The server's full twin of `canOpenRoute` is Help Center PR 1's
 * (§12.1), built in parallel with this one. Until both are merged this file answers the same three
 * states from the same registry: a registered route with a module needs it, a registered route with
 * `module_key: null` is open, an unregistered one is open; and a hub landing page (not registered)
 * opens when any screen under it opens, which is what the client's area sections amount to. PR 3
 * replaces this with PR 1's twin (decided with JBS Praxis, 07/12/2026), so there is one answer again.
 */
const path = require("node:path");

const REGISTRY = path.resolve(__dirname, "../../../client/src/app/screen-registry.json");

let screens = null;
function registry() {
  if (!screens) {
    const reg = require(REGISTRY);
    screens = (reg.screens || [])
      .filter((s) => typeof s.route === "string" && !s.public)
      .map((s) => ({ route: s.route, module: s.module_key === undefined ? null : s.module_key }))
      .sort((a, b) => b.route.length - a.route.length);
  }
  return screens;
}

const clean = (p) => String(p || "").split(/[?#]/)[0].replace(/\/+$/, "") || "/";

/**
 * The modules any one of which opens `route`; empty when no grant is needed. Undefined-versus-null
 * is the client's distinction and is kept: only a MOD key gates.
 */
function gatingModules(route, list = registry()) {
  const p = clean(route);
  if (p === "/") {
    const root = list.find((s) => s.route === "/");
    return root && root.module ? [root.module] : [];
  }
  const hit = list.find((s) => s.route !== "/" && (p === s.route || p.startsWith(s.route + "/")));
  if (hit) return hit.module ? [hit.module] : [];
  // A hub: every screen under it, disjunctively. An ungated one opens the whole hub.
  const under = list.filter((s) => s.route.startsWith(p + "/"));
  if (!under.length || under.some((s) => !s.module)) return [];
  return [...new Set(under.map((s) => s.module))];
}

/** `access` is the reader's navigation access ({ modules, isCeo }), as permission.service.navAccess gives it. */
function canOpen(access, route) {
  const wanted = gatingModules(route);
  if (!wanted.length) return true;
  if (access && access.isCeo) return true;
  const held = new Set(((access && access.modules) || []).map((k) => String(k).toUpperCase()));
  return wanted.some((m) => held.has(String(m).toUpperCase()));
}

module.exports = { gatingModules, canOpen };
