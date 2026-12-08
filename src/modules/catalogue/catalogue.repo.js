/**
 * Data access for the module catalogue. Reads from the PLATFORM db
 * (platform.module_catalogue — tenant-agnostic reference data) via the platform
 * pool rather than a tenant client. SQL lives here per CONVENTIONS.md.
 *
 * THE NAMES COME FROM @praxis/shared, NOT THE ROW (08/12/2026). The row keeps
 * the family, the order and whether a module is core. What a module is CALLED,
 * and the one line on what it opens, is `moduleNames` in the shared package,
 * which the access editor also reads: the permissions list names each row
 * exactly as the menu does, in English and French. A key the shared list does
 * not know keeps the row's own name, and a unit test fails the build on it.
 */
"use strict";

const { moduleNames } = require("@praxis/shared");
const platformDb = require("../../services/platform/db");

/** Lay the shared screen name and ⓘ text over one catalogue row. */
function named(row) {
  const text = moduleNames.moduleText(row.module_key);
  if (!text) return { ...row, name_fr: row.name, about: null, about_fr: null, levels: {} };
  return { ...row, ...text };
}

async function listModules() {
  const { rows } = await platformDb.query(
    `SELECT module_key, group_key, name, sort_order
       FROM platform.module_catalogue
      ORDER BY sort_order, module_key`,
  );
  return rows.map(named);
}

module.exports = { listModules, named };
