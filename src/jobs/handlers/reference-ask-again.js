/**
 * Worker job: a new edition of a shared text was published, and our staff ticked
 * that whoever had to read the one before is to read it. Every company looks at whom
 * it asked, in LIVE and in TEST (src/modules/vault/reference/reference.asks.js).
 * Run again, it finds nobody left to ask; the nightly run does the same.
 */
"use strict";
const registry = require("../../services/tenant/registry.service");
const { logger } = require("../../config/logger");
const { capture } = require("../../shared/observability/capture");
const { followIncluded } = require("../../modules/vault/reference/reference.service");

module.exports = async function referenceAskAgain() {
  let again = 0;
  for (const meta of await registry.listActiveTenants()) {
    for (const env of meta.sandbox_schema ? ["live", "sandbox"] : ["live"]) {
      try {
        again += (await registry.withTenantConnection(meta, env, (c) => followIncluded(c))).again;
      } catch (err) {
        // One company that cannot be reached must not keep the others from being asked.
        logger.error({ err, tenant: meta.slug, env }, "[reference] a company's readers were not asked again; the nightly run does it");
        capture(err, { origin: "worker", route: "job/reference-ask-again" });
      }
    }
  }
  logger.info({ again }, "[reference] readers of a new edition asked again");
  return { again };
};
