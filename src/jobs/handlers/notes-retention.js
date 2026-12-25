/**
 * Worker job: My Notes past their time, each night, across every tenant.
 *
 * A note its owner deleted goes after 30 days, and a leaver's notes 90 days
 * after their account closed (owner decision, migration 15820; the rule is in
 * notes.repo.js). One job walks the tenants, as session-retention does: it is a
 * few bounded statements each, and one that fails does not stop the rest.
 * Notes are identity data, so only the live schema has any.
 *
 * It logs how many went. Never a title, never a word.
 */
"use strict";

const registry = require("../../services/tenant/registry.service");
const notes = require("../../modules/dashboard/notes/notes.service");
const { atomically } = require("../../shared/db/tx");
const { logger } = require("../../config/logger");
const { captureIfOurs } = require("../../shared/observability/capture");

module.exports = async function notesRetention() {
  const tenants = await registry.listActiveTenants();
  const out = { tenants: tenants.length, trash: 0, left: 0, failed: 0 };
  for (const tenantMeta of tenants) {
    try {
      const gone = await registry.withTenantConnection(tenantMeta, "live", (c) => atomically(c, () => notes.nightly(c)));
      out.trash += gone.trash;
      out.left += gone.left;
      if (gone.trash || gone.left) logger.info({ tenant: tenantMeta.slug, ...gone }, "[notes] retention applied");
    } catch (err) {
      out.failed += 1;
      logger.error({ err, tenant: tenantMeta.slug }, "[notes] retention failed for a tenant");
      captureIfOurs(err, { origin: "worker", route: "job/notes-retention", tenant: tenantMeta.slug });
    }
  }
  return out;
};
