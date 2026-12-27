/**
 * The languages a company's papers may be in, set by us in the admin console
 * (LAN-01; owner decision D6: "set per company in the admin console, for four
 * families").
 *
 * Stored in the company's own database, in LIVE (migration 15960), because the
 * app reads it every time it prints a paper. Who changed what is written to
 * platform_audit in the same call; nothing in the company's app can change it.
 *
 * A family with no row allows both languages, so a company nobody has set up
 * prints exactly as it did.
 */
"use strict";

const { paperLanguages } = require("@praxis/shared");
const { logger } = require("../../config/logger");
const { AppError } = require("../../utils/errors");
const m = require("./migrator");
const tenants = require("./tenants.service");

const { PAPER_FAMILIES, PAPER_LANGUAGES, allowedLanguages } = paperLanguages;

/** Run against the company's own database, and always give the connection back. */
async function inTenant(slug, fn) {
  const cli = m.client(m.tenantDbName(slug), { superuser: true });
  await cli.connect();
  try {
    return await fn(cli);
  } catch (err) {
    // The table comes with a release; a database that has not had it yet is
    // brought up to date from the same page.
    if (err && err.code === "42P01") {
      throw new AppError("NOT_MIGRATED", "This organisation's database is not up to date. Choose Actions, Run Migrations, then try again.", 409);
    }
    throw err;
  } finally {
    await cli.end();
  }
}

async function read(cli) {
  const { rows } = await cli.query("SELECT family, languages, updated_at FROM live.paper_language");
  const by = new Map(rows.map((r) => [r.family, r]));
  return {
    papers: PAPER_FAMILIES.map((family) => {
      const row = by.get(family);
      return {
        family,
        languages: row ? allowedLanguages(row.languages) : [...PAPER_LANGUAGES],
        updated_at: row ? row.updated_at : null,
      };
    }),
  };
}

/** What each family allows today. */
async function get(slug) {
  await tenants.withPlatform((pf) => tenants.tenantIdOf(pf, slug));
  return inTenant(slug, read);
}

/** Change the families sent, and leave the others as they are. */
async function set(slug, { papers }, actorId) {
  const wanted = PAPER_FAMILIES.filter((f) => papers[f]).map((f) => [f, allowedLanguages(papers[f])]);
  return tenants.withPlatform(async (pf) => {
    const id = await tenants.tenantIdOf(pf, slug);
    const { before, after } = await inTenant(slug, async (cli) => {
      const was = await read(cli);
      await cli.query("BEGIN");
      try {
        for (const [family, languages] of wanted) {
          await cli.query(
            `INSERT INTO live.paper_language (family, languages) VALUES ($1, $2::text[])
             ON CONFLICT (family) DO UPDATE SET languages = EXCLUDED.languages, updated_at = now()`,
            [family, languages],
          );
        }
        await cli.query("COMMIT");
      } catch (err) {
        await cli.query("ROLLBACK");
        throw err;
      }
      return { before: was, after: await read(cli) };
    });
    const was = Object.fromEntries(before.papers.map((p) => [p.family, p.languages]));
    await tenants.audit(pf, actorId, id, "tenant.languages_set", slug, {
      papers: Object.fromEntries(wanted.map(([f, languages]) => [f, { from: was[f], to: languages }])),
    });
    logger.info({ slug, families: wanted.map(([f]) => f) }, "tenant paper languages changed");
    return after;
  });
}

module.exports = { get, set };
