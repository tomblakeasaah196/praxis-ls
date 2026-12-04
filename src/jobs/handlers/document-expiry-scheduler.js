/**
 * Worker job: document expiry fan-out (07:00). One job per tenant, LIVE only:
 * a reminder about a rehearsal file in Test would reach a real person about a
 * document that does not exist.
 */
"use strict";

const registry = require("../../services/tenant/registry.service");
const { enqueue } = require("../queue-producer");
const { logger } = require("../../config/logger");

module.exports = async function documentExpiryScheduler() {
  const tenants = await registry.listActiveTenants();
  let enqueued = 0;
  for (const meta of tenants) {
    await enqueue(
      "document-expiry",
      "warn",
      { tenantMeta: meta, env: "live" },
      { jobId: `docexpiry:${meta.db_name}:live`, attempts: 2, removeOnComplete: true, removeOnFail: true },
    );
    enqueued += 1;
  }
  logger.debug({ tenants: tenants.length, enqueued }, "[document_vault] expiry scheduler tick");
  return { tenants: tenants.length, enqueued };
};
