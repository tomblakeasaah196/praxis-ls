/**
 * Every search provider, discovered (tenant review, meeting 6, PR 4 — G5).
 *
 * The same principle as the AI action registrar (`services/ai/action-
 * registrar.js`): walk `src/modules` for `<module>.search.js`, and what is not
 * declared does not exist. Nobody edits a central list to make a module
 * searchable — the module says so next to itself — and
 * `scripts/check-search-registry.js` fails the build on a module with records
 * that neither declares a provider nor writes down why it has none.
 *
 * A provider file exports one provider or an array (client master answers for
 * clients AND their contacts). A provider names the `module` whose `view` grant
 * gates it, or is SELF-GATED: `module: null` and a `gate(identityClient, user)`
 * that returns what this reader may receive (null for nothing). One of the two
 * is required, and only one. Two providers claiming one `type` is a load
 * error, not a silent overwrite: the palette groups by type, and a duplicate
 * would merge two modules' results under one heading with one module's grant.
 */
"use strict";

const fs = require("fs");
const path = require("path");

const MODULES_DIR = path.resolve(__dirname, "../../modules");

function discoverProviderFiles(dir = MODULES_DIR, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) discoverProviderFiles(p, out);
    else if (e.name.endsWith(".search.js")) out.push(p);
  }
  return out.sort();
}

let cached = null;

/**
 * Throws unless `p` is a provider: a type, a search, and who may see it
 * declared one way or the other, never left out. Either a `module` whose `view`
 * grant gates the whole group (every record provider), or `module: null` with a
 * `gate` that answers per reader, for a provider that filters itself below any
 * one module (the Help Center, whose sections are cut screen by screen and step
 * by step; doc/HELP_CENTER.md §10).
 */
function checkProvider(p, where) {
  if (!p || typeof p.search !== "function" || !p.type) {
    throw new Error(`search provider in ${where} is malformed (needs type, search, and a module or a gate)`);
  }
  const gated = typeof p.gate === "function";
  if (!p.module && !gated) {
    throw new Error(`search provider "${p.type}" in ${where} declares neither a module nor a gate: nobody would decide who sees it`);
  }
  if (p.module && gated) {
    throw new Error(`search provider "${p.type}" in ${where} declares both a module and a gate: one of them decides`);
  }
}

/** Every provider, in a stable order (by file path, then declaration). */
function providers() {
  if (cached) return cached;
  const all = [];
  const seen = new Map();
  for (const file of discoverProviderFiles()) {
    // dynamic require: discovered under src/modules (trusted, local)
    const exported = require(file);
    const where = path.relative(MODULES_DIR, file);
    for (const p of Array.isArray(exported) ? exported : [exported]) {
      checkProvider(p, where);
      if (seen.has(p.type)) {
        throw new Error(`search type "${p.type}" is declared twice: ${seen.get(p.type)} and ${where}`);
      }
      seen.set(p.type, where);
      all.push({ ...p, file: where.split(path.sep).join("/") });
    }
  }
  cached = all;
  return all;
}

/** For tests: forget the cache. */
function reset() {
  cached = null;
}

module.exports = { providers, checkProvider, discoverProviderFiles, reset, MODULES_DIR };
