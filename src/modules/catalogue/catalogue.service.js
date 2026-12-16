/**
 * Read-only module catalogue for tenant-side screens (the permission
 * grant-matrix needs the full MOD-xx list with names + groups). SQL lives in
 * catalogue.repo (reads platform.module_catalogue via the platform pool).
 *
 * `listStatus` is the Module Catalogue screen's own read (decision D3): every
 * module with whether it is on for this company. Only Praxis switches a
 * module, in its console; the off set is the one the shell, ⌘K and Praxis AI
 * read (shared/http/feature-modules.js), so the screen cannot disagree with
 * them.
 */
"use strict";

const repo = require("./catalogue.repo");
const featureModules = require("../../shared/http/feature-modules");

async function listStatus(client) {
  const modules = await repo.listModules();
  const off = new Set(await featureModules.offModuleKeys(client));
  return modules
    .map((m) => ({
      module_key: m.module_key,
      group_key: m.group_key,
      name: m.name,
      name_fr: m.name_fr,
      about: m.about,
      about_fr: m.about_fr,
      state: off.has(String(m.module_key).toUpperCase()) ? "off" : "on",
      sort_order: m.sort_order,
    }))
    .sort(
      (a, b) =>
        String(a.group_key).localeCompare(String(b.group_key)) ||
        (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0) ||
        String(a.module_key).localeCompare(String(b.module_key)),
    )
    .map(({ sort_order: _order, ...row }) => row);
}

module.exports = { listModules: () => repo.listModules(), listStatus };
