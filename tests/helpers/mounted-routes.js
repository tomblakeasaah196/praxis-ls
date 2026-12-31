"use strict";

/**
 * Every route the product mounts, as a request would reach it: `ROUTES`, and
 * the same by "GET /clients" in `byKey`. `handles` is what the request goes
 * through in turn: the login, the gates, the rules, the answer.
 *
 * Read from the routers themselves, so a test over all of them cannot be out of
 * date. The module that reads a mocked file sees the mock, as long as the test
 * declares it before it requires this.
 */

const { discover } = require("../../src/shared/http/module-loader");

function mountPathOf(layer) {
  const src = layer.regexp && layer.regexp.source;
  if (!src || src === "^\\/?(?=\\/|$)") return "";
  const m = src.match(/^\^\\\/(.*?)\\\/\?\(\?=\\\/\|\$\)$/);
  return m ? `/${m[1].replace(/\\\//g, "/")}` : "";
}

function walk(router, prefix, out, file) {
  for (const layer of router.stack || []) {
    if (layer.route) {
      for (const method of Object.keys(layer.route.methods)) {
        const full = `${prefix}${layer.route.path}`.replace(/\/+$/, "") || "/";
        out.push({ key: `${method.toUpperCase()} ${full}`, handles: layer.route.stack.map((s) => s.handle), file });
      }
    } else if (layer.handle && layer.handle.stack) {
      walk(layer.handle, prefix + mountPathOf(layer), out, file);
    }
  }
}

const ROUTES = [];
for (const m of discover()) {
  let def = null;
  try {
    def = require(m.routesFile);
  } catch {
    /* a module that fails to load is auth-coverage.test.js's finding */
  }
  if (!def || !def.router) continue;
  walk(def.router, def.basePath === "/" ? "" : def.basePath || "", ROUTES, m.routesFile);
}

module.exports = { ROUTES, byKey: new Map(ROUTES.map((r) => [r.key, r])), mountPathOf };
