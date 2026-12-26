/**
 * Worker job: extra-charge warnings fan-out (07:10). One job per tenant, LIVE
 * only: a warning about a rehearsal file in Test would reach a real person about
 * a container that does not exist.
 */
"use strict";

const registry = require("../../services/tenant/registry.service");
const { enqueue } = require("../queue-producer");
const { logger } = require("../../config/logger");

module.exports = async function extraChargeWarningsScheduler() {
  const tenants = await registry.listActiveTenants();
  let enqueued = 0;
  for (const meta of tenants) {
    await enqueue(
      "extra-charge-warnings",
      "warn",
      { tenantMeta: meta, env: "live" },
      { jobId: `extracharges:${meta.db_name}:live`, attempts: 2, removeOnComplete: true, removeOnFail: true },
    );
    enqueued += 1;
  }
  logger.debug({ tenants: tenants.length, enqueued }, "[extra_charges] warnings scheduler tick");
  return { tenants: tenants.length, enqueued };
};
