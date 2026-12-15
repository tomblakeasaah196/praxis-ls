"use strict";
/**
 * ONE WEBSITE (owner decision D9, Settings & Admin audit 15/12/2026, WP-01).
 *
 * The public site reads only LIVE (site_public, `req.tenantDbIn("live", …)`),
 * but every website editor followed `X-Praxis-Env`. An edit made in TEST was
 * stored in a TEST copy no visitor ever saw, and nothing said so: the owner's
 * phone screenshot was exactly that.
 *
 * So the website editors read and write the one LIVE website from TEST and
 * LIVE alike, and the screens say "Same in Test and Live". Publish, not the
 * environment chip, decides what a visitor sees. The TEST copies were removed
 * by tenant migration 15295.
 *
 * Unlike attendance (`oneClock`), TEST is not read-only here: the owner chose
 * one website edited from either mode. Audit and events follow on their own:
 * they run on the same pinned connection.
 *
 * `follows(req)` names the requests that stay in the request's environment
 * because their rows are not website rows: an entity's Public Story lives on
 * `corporate_entity` and a role's careers photograph on `vacancy`, both
 * business records with a TEST copy of their own.
 */

const registry = require("../../services/tenant/registry.service");
const siteSwitches = require("./site_settings/site_switches");

/**
 * Router middleware. Runs after auth, so `req.tenantDbIn` exists. Named so the
 * route-contract scripts read the stack entry as what it is.
 */
function oneWebsite({ follows = () => false } = {}) {
  return function oneWebsitePin(req, _res, next) {
    if (typeof req.tenantDbIn === "function" && !follows(req)) {
      req.tenantDb = (fn) => req.tenantDbIn("live", fn);
    }
    return next();
  };
}

/** The media slots whose owner row is a business record, not a website row. */
const ENV_SLOTS = new Set(["entity-cover", "vacancy-cover"]);

/**
 * site_settings: the entity Public Story, the service catalogue behind its
 * focus picker, and the two business-record media slots follow the request.
 * Everything else under /site-settings is the website.
 */
function settingsFollowsEnv(req) {
  const path = req.path || "";
  if (/^\/entities\//.test(path) || /^\/service-types\/?$/.test(path)) return true;
  if (/^\/media(\/|$)/.test(path)) {
    const fromPath = path.split("/")[2];
    const slot = (req.body && req.body.slot) || fromPath;
    return ENV_SLOTS.has(slot);
  }
  return false;
}

/** A schema name we are willing to put into SQL. */
const SAFE_SCHEMA = /^[a-z_][a-z0-9_]*$/;

const inSandbox = (client) => Boolean(client) && client[registry.ENV] === "sandbox";

/** The tenant's live schema, from the registry (cached there for a minute). */
async function liveSchemaOf(client) {
  const meta = await registry.resolveById(registry.tenantIdOf(client));
  const live = (meta && meta.live_schema) || "live";
  if (!SAFE_SCHEMA.test(live)) throw new Error(`Unsafe live schema name: ${live}`);
  return live;
}

/**
 * Run `fn` on the LIVE website from a connection that may be pinned to TEST.
 *
 * For callers that are handed a client instead of a request: the Praxis AI
 * manifests (the assistant holds one connection in the session's environment
 * for a whole answer). Same rule as `oneWebsite`: the AI in TEST reads and
 * writes the one site the screens show. The pin is put back afterwards; if the
 * transaction was aborted the restore cannot run, and the rollback that
 * follows puts the search_path back on its own (SET is transactional).
 *
 * Not for code that runs other queries on the same client concurrently: the
 * switch is connection-wide while it lasts. The AI runs one tool at a time.
 */
async function inLiveWebsite(client, fn) {
  if (!inSandbox(client)) return fn(client);
  const live = await liveSchemaOf(client);
  const { rows } = await client.query("SHOW search_path");
  const prior = rows[0] && rows[0].search_path;
  const priorSchema = client[registry.SCHEMA];
  await client.query(`SET search_path = ${live}, public`);
  client[registry.SCHEMA] = live;
  client[registry.ENV] = "live";
  try {
    return await fn(client);
  } finally {
    client[registry.SCHEMA] = priorSchema;
    client[registry.ENV] = "sandbox";
    try {
      if (prior) await client.query(`SET search_path = ${prior}`);
    } catch {
      /* @silent:teardown — the transaction is aborted; its rollback restores the search_path, and the original error is the useful one. */
    }
  }
}

/**
 * The live website's switches from any connection, as one schema-qualified
 * read. No search_path switch, so it is safe beside concurrent queries on the
 * same client: a service type's web profile is a business record that stays in
 * its environment, and the site's switches are the one live website's.
 */
async function liveSiteSwitches(client) {
  if (!inSandbox(client)) return siteSwitches.load(client);
  return siteSwitches.load(client, { schema: await liveSchemaOf(client) });
}

module.exports = { oneWebsite, settingsFollowsEnv, ENV_SLOTS, inLiveWebsite, liveSiteSwitches };
