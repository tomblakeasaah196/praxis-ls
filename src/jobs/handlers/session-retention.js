/**
 * Worker job: the daily sign-in history retention, across every tenant.
 *
 * `user_session` keeps a row for every sign-in, and nothing ever removed one:
 * about seven a day for one person. The My Security list reads only the last
 * RETENTION_MONTHS months (session.repo.listForUser), and this deletes what is
 * older so the table stays bounded. A live session is never touched: only a row
 * that was revoked, or that has been idle past the day-long ceiling.
 *
 * One job that walks the tenants itself rather than a scheduler fanning out one
 * job each: it is one bounded DELETE per tenant, and a tenant that fails is
 * logged and skipped so it cannot stop the rest. Sessions are identity data,
 * which lives in the live schema whichever environment a person was working in.
 */
"use strict";

const registry = require("../../services/tenant/registry.service");
const sessionRepo = require("../../modules/security/session/session.repo");
const { logger } = require("../../config/logger");
const { captureIfOurs } = require("../../shared/observability/capture");

module.exports = async function sessionRetention() {
  const tenants = await registry.listActiveTenants();
  let deleted = 0;
  let failed = 0;
  for (const tenantMeta of tenants) {
    try {
      const result = await registry.withTenantConnection(tenantMeta, "live", (c) =>
        sessionRepo.purgeExpired(c),
      );
      deleted += result.deleted;
      if (result.deleted) {
        logger.info({ tenant: tenantMeta.slug, deleted: result.deleted }, "session history retention applied");
      }
    } catch (err) {
      failed += 1;
      logger.error({ err, tenant: tenantMeta.slug }, "session history retention failed for a tenant");
      captureIfOurs(err, { origin: "worker", route: "job/session-retention", tenant: tenantMeta.slug });
    }
  }
  return { tenants: tenants.length, deleted, failed };
};
