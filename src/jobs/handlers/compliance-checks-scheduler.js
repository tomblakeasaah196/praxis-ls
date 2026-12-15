/**
 * Worker job: the morning compliance run fan-out (07:20, after the employee
 * papers run). One job per tenant, LIVE only: Test is a rehearsal space whose
 * checks are run by hand with Run Checks, and a RED flag raises a high
 * priority event that would reach real people about rehearsal data.
 */
"use strict";

const registry = require("../../services/tenant/registry.service");
const { enqueue } = require("../queue-producer");
const { logger } = require("../../config/logger");

module.exports = async function complianceChecksScheduler() {
  const tenants = await registry.listActiveTenants();
  let enqueued = 0;
  for (const meta of tenants) {
    await enqueue(
      "compliance-checks",
      "morning",
      { tenantMeta: meta, env: "live" },
      { jobId: `compliance:${meta.db_name}:live`, attempts: 2, removeOnComplete: true, removeOnFail: true },
    );
    enqueued += 1;
  }
  logger.debug({ tenants: tenants.length, enqueued }, "[compliance] morning scheduler tick");
  return { tenants: tenants.length, enqueued };
};
