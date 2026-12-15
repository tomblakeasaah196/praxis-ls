/**
 * Which modules are switched off for the company (decision D3, 15/12/2026).
 *
 * Praxis switches FEATURES (platform.feature_catalogue, projected into each
 * tenant's `feature_state`), and `requireFeature` refuses every route of a
 * module whose routes file names an off feature. Everything else in the product
 * speaks MODULES (MOD-xx): the ribbon, ⌘K, the Control Tower, Praxis AI and
 * the Help Center. With Fleet off they kept offering Vehicles over a refusal.
 *
 * The join is read from the routes themselves, so there is no second table to
 * keep in step: each routes file names its `feature`, and every
 * `requirePermission` it mounts carries its module key. A module is OFF when
 * every route that checks it sits behind a feature that is not on. One route
 * of it outside any feature (or behind one that is on) keeps it on, which is
 * the lenient direction: offering something the server refuses is recoverable,
 * hiding something it serves is not.
 *
 * Only an explicit `off` row counts as switched off. A feature with no row is
 * a projection fault the route gate already refuses; it is not Praxis's choice.
 */
"use strict";

const loader = require("./module-loader");
const { logger } = require("../../config/logger");

/** The module keys one middleware checks, from the tag rbac.js puts on it. */
function keysOf(handle) {
  if (!handle) return [];
  if (typeof handle.moduleKey === "string") return [handle.moduleKey];
  if (Array.isArray(handle.moduleKeys)) return handle.moduleKeys;
  return [];
}

/** Every module key a router checks, nested routers included. */
function moduleKeysOfRouter(router, out = new Set(), seen = new Set()) {
  if (!router || seen.has(router)) return out;
  seen.add(router);
  for (const layer of router.stack || []) {
    if (layer.route) {
      for (const l of layer.route.stack || []) for (const k of keysOf(l.handle)) out.add(String(k).toUpperCase());
    } else if (layer.handle && layer.handle.stack) {
      moduleKeysOfRouter(layer.handle, out, seen);
    } else {
      for (const k of keysOf(layer.handle)) out.add(String(k).toUpperCase());
    }
  }
  return out;
}

/**
 * MOD-xx -> the features its routes sit behind (`null` = a route behind none).
 * @param {Array<{feature?: string|null, router: object}>} defs
 */
function gatesFrom(defs) {
  const map = new Map();
  for (const def of defs) {
    if (!def || !def.router) continue;
    const feature = def.feature ? String(def.feature).toLowerCase() : null;
    for (const key of moduleKeysOfRouter(def.router)) {
      if (!map.has(key)) map.set(key, new Set());
      map.get(key).add(feature);
    }
  }
  return map;
}

let cached = null;

/** Built once per process from the same routes files the loader mounts. */
function featureGates() {
  if (cached) return cached;
  const defs = [];
  for (const m of loader.discover()) {
    try {
      // dynamic require: module path is discovered at runtime (trusted, local)
      defs.push(require(m.routesFile));
    } catch (err) {
      // taxonomy: degraded-optional — the loader records the same failure as
      // fatal; here a module that cannot load simply gates nothing.
      logger.warn({ err, module: m.module }, "[features] routes file not readable for the off set");
    }
  }
  cached = gatesFrom(defs);
  return cached;
}

/** For tests: a fixed map instead of the real routes. `null` resets. */
function setGatesForTest(map) {
  cached = map;
}

/**
 * The module keys switched off, from `feature_state` rows and the gates.
 * @param {Array<{feature_key: string, state: string}>} rows
 * @param {Map<string, Set<string|null>>} gates
 */
function offModulesFrom(rows, gates) {
  const valid = (rows || []).filter((r) => r && typeof r.feature_key === "string");
  if (!valid.some((r) => r.state === "off")) return [];
  const on = new Set(valid.filter((r) => r.state === "on").map((r) => r.feature_key.toLowerCase()));
  const off = new Set(valid.filter((r) => r.state === "off").map((r) => r.feature_key.toLowerCase()));
  const out = [];
  for (const [key, features] of gates) {
    if (features.has(null)) continue;
    const list = [...features];
    if (list.some((f) => on.has(f))) continue;
    if (!list.some((f) => off.has(f))) continue;
    out.push(key);
  }
  return out.sort();
}

/**
 * The company's off modules, on any tenant connection (`feature_state` is
 * projected into live and sandbox alike). A client with no `query` answers
 * nothing, so a caller that was handed a stub is unaffected.
 */
async function offModuleKeys(client) {
  if (!client || typeof client.query !== "function") return [];
  const res = await client.query("SELECT feature_key::text AS feature_key, state FROM feature_state");
  const rows = (res && res.rows) || [];
  // Nothing off: no need to read the routes at all.
  if (!rows.some((r) => r && typeof r.feature_key === "string" && r.state === "off")) return [];
  return offModulesFrom(rows, featureGates());
}

module.exports = { offModuleKeys, offModulesFrom, gatesFrom, moduleKeysOfRouter, featureGates, setGatesForTest };
