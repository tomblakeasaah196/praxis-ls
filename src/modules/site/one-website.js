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

module.exports = { oneWebsite, settingsFollowsEnv, ENV_SLOTS };
