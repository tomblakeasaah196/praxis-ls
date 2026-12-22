/**
 * Worker job: the first-days-and-last-days fan-out (15640). One job per tenant
 * and per data environment, so somebody hired in TEST starts there too.
 */
"use strict";

const registry = require("../../services/tenant/registry.service");
const { enqueue } = require("../queue-producer");
const { logger } = require("../../config/logger");

module.exports = async function employeeLifecycleScheduler() {
  const tenants = await registry.listActiveTenants();
  let enqueued = 0;
  for (const meta of tenants) {
    for (const env of meta.sandbox_schema ? ["live", "sandbox"] : ["live"]) {
      await enqueue(
        "employee-lifecycle",
        "morning",
        { tenantMeta: meta, env },
        { jobId: `employeelifecycle:${meta.db_name}:${env}`, attempts: 2, removeOnComplete: true, removeOnFail: true },
      );
      enqueued += 1;
    }
  }
  logger.debug({ tenants: tenants.length, enqueued }, "[employees] lifecycle scheduler tick");
  return { tenants: tenants.length, enqueued };
};
