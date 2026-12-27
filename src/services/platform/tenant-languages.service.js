/**
 * The languages a company's papers may be in, and its website with its client
 * portal, set by us in the admin console (LAN-01, LAN-03; owner decisions D6:
 * "set per company in the admin console, for four families", and D7: "the
 * website and the client portal have a switch of their own").
 *
 * Stored in the company's own database, in LIVE (migration 15960), because the
 * app reads it every time it prints a paper. Who changed what is written to
 * platform_audit in the same call; nothing in the company's app can change it.
 *
 * A family with no row allows both languages, so a company nobody has set up
 * prints exactly as it did. The website's limit is a column on its own switches
 * (15961), both by default: the company's own choice in Settings then decides.
 */
"use strict";

const { paperLanguages, siteLanguages } = require("@praxis/shared");
const { logger } = require("../../config/logger");
const { AppError } = require("../../utils/errors");
const m = require("./migrator");
const tenants = require("./tenants.service");
const publicHead = require("../../shared/http/public-head");

const { PAPER_FAMILIES, PAPER_LANGUAGES, allowedLanguages } = paperLanguages;

/** Run against the company's own database, and always give the connection back. */
async function inTenant(slug, fn) {
  const cli = m.client(m.tenantDbName(slug), { superuser: true });
  await cli.connect();
  try {
    return await fn(cli);
  } catch (err) {
    // The table and the column come with a release; a database that has not had it yet is
    // brought up to date from the same page.
    if (err && (err.code === "42P01" || err.code === "42703")) {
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
  const site = await cli.query("SELECT allowed_languages FROM live.site_switches LIMIT 1");
  return {
    website: { languages: siteLanguages.allowedLanguages(site.rows[0] && site.rows[0].allowed_languages) },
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

/**
 * The website's pages are kept ready for five minutes with their language in
 * them. Forget this company's, so the next visitor gets the new one at once.
 */
async function forgetPages(pf, tenantId) {
  const { rows } = await pf.query("SELECT host FROM platform.subdomain WHERE tenant_id = $1", [tenantId]);
  for (const { host } of rows) publicHead.invalidateHost(String(host).toLowerCase());
}

/** What each family allows today. */
async function get(slug) {
  await tenants.withPlatform((pf) => tenants.tenantIdOf(pf, slug));
  return inTenant(slug, read);
}

/** Change the families sent, and leave the others as they are. */
async function set(slug, { papers = {}, website = null }, actorId) {
  const site = website ? siteLanguages.allowedLanguages(website) : null;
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
        if (site) {
          await cli.query(
            `INSERT INTO live.site_switches (singleton, allowed_languages) VALUES (true, $1::text[])
             ON CONFLICT (singleton) DO UPDATE SET allowed_languages = EXCLUDED.allowed_languages, updated_at = now()`,
            [site],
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
      ...(site ? { website: { from: before.website.languages, to: site } } : {}),
    });
    if (site) await forgetPages(pf, id);
    logger.info({ slug, families: wanted.map(([f]) => f), website: Boolean(site) }, "tenant languages changed");
    return after;
  });
}

module.exports = { get, set };
