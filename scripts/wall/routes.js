/**
 * Every route the server really registers, read from the router itself. A route
 * added next year is in this list the day it is added.
 */
"use strict";

/** Where a nested router is mounted, back from the pattern Express keeps. */
function mountOf(layer) {
  if (!layer.regexp || layer.regexp.fast_slash) return "";
  const m = layer.regexp.source.match(/^\^\\\/(.*?)\\\/\?\(\?=\\\/\|\$\)$/);
  if (!m) throw new Error(`wall check: cannot read where a router is mounted: ${layer.regexp.source}`);
  return `/${m[1].replace(/\\(.)/g, "$1")}`;
}

/** router -> the folder it was written in, so an id can be looked for in the tables that folder reads. */
function homes() {
  const path = require("path");
  const out = new Map();
  for (const [file, m] of Object.entries(require.cache)) {
    if (!/[\\/]src[\\/].*routes\.js$/.test(file) || !m.exports) continue;
    for (const v of [m.exports, ...Object.values(m.exports)]) if (typeof v === "function" && v.stack) out.set(v, path.dirname(file));
  }
  return out;
}

function listRoutes(router = require("../../src/routes"), prefix = "/api") {
  const out = [];
  const home = homes();
  const walk = (r, at, dir) => {
    for (const layer of r.stack || []) {
      if (layer.route) {
        const paths = [].concat(layer.route.path);
        const mods = layer.route.stack.map((s) => s.handle && (s.handle.moduleKey || (s.handle.moduleKeys || []).join("/"))).filter(Boolean);
        for (const method of Object.keys(layer.route.methods)) {
          for (const p of paths) out.push({ method: method.toUpperCase(), path: `${at}${p === "/" ? "" : p}`, module: mods[0] || null, dir });
        }
      } else if (layer.handle && layer.handle.stack) walk(layer.handle, at + mountOf(layer), home.get(layer.handle) || dir);
    }
  };
  walk(router, prefix, null);
  return out.map((r) => ({ ...r, params: [...String(r.path).matchAll(/:([A-Za-z_]+)/g)].map((m) => m[1]) }));
}

/** The routes of the organisation's app. The console's own (/api/platform) hold no staff and need Praxis's sign-in. */
const tenantRoutes = (all) => all.filter((r) => r.path.startsWith("/api/tenant/"));

module.exports = { listRoutes, tenantRoutes, mountOf };
