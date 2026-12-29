#!/usr/bin/env node
/**
 * In an emergency: turn the company wall off for one organisation, now, without
 * the console (doc/COMPANY_WALL.md). On the server, where the app runs:
 *
 *   node scripts/db/company-wall-off.js --slug=<organisation>
 *
 * Everybody sees everybody from the first statement on. Then every rule is put
 * to sleep, what the app remembered about who sees whom is cleared, and the
 * console's own switch is set to off, so that no deploy turns the wall on again.
 * It deletes nothing and is safe to run twice. Turning it on again is the
 * console's: it checks first that nobody would be left out.
 */
"use strict";

const m = require("../../src/services/platform/migrator");
const companyWall = require("../../src/services/tenant/company-wall.service");

const say = (msg) => console.warn(`[company-wall] ${msg}`);

/** Resolves to false when the console's switch could not be set, so the next deploy would undo this. */
async function off(slug) {
  const cli = m.client(m.tenantDbName(slug), { superuser: true });
  await cli.connect();
  try {
    const out = await companyWall.openNow(cli);
    if (!out.installed) {
      say(`${slug}: this database has no company wall`);
      return true;
    }
    const awake = (await companyWall.tables(cli)).filter((t) => t.awake).length;
    if (awake) throw new Error(`${awake} table(s) still have their rule awake`);
    say(`${slug}: OFF. ${out.changed} table(s) put to sleep`);
  } finally {
    await cli.end();
  }
  await companyWall.forget(slug);
  try {
    await require("../../src/services/platform/tenants.service").setFeature(slug, companyWall.FEATURE_KEY, "off", null);
    return true;
  } catch (err) {
    say(`${slug}: the console still says on (${err.message}). Turn Keep Companies Apart off there too, or the next deploy turns the wall on again`);
    return false;
  }
}

if (require.main === module) {
  const slug = (process.argv.find((a) => a.startsWith("--slug=")) || "").slice(7);
  if (!slug) {
    console.error("Say which organisation: node scripts/db/company-wall-off.js --slug=<organisation>");
    process.exit(2);
  }
  off(slug).then(
    (whole) => process.exit(whole ? 0 : 1),
    (err) => {
      console.error(`[company-wall] FAILED: ${err.message}. Run it again.`);
      process.exit(1);
    },
  );
}

module.exports = { off };
