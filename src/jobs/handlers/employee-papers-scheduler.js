/**
 * Worker job: employee papers fan-out (07:10). One job per tenant, LIVE only:
 * a reminder about a rehearsal request in Test would reach a real person
 * about papers nobody asked them for.
 */
"use strict";

const registry = require("../../services/tenant/registry.service");
const { enqueue } = require("../queue-producer");
const { logger } = require("../../config/logger");

module.exports = async function employeePapersScheduler() {
  const tenants = await registry.listActiveTenants();
  let enqueued = 0;
  for (const meta of tenants) {
    await enqueue(
      "employee-papers",
      "morning",
      { tenantMeta: meta, env: "live" },
      { jobId: `emppapers:${meta.db_name}:live`, attempts: 2, removeOnComplete: true, removeOnFail: true },
    );
    enqueued += 1;
  }
  logger.debug({ tenants: tenants.length, enqueued }, "[employees] papers scheduler tick");
  return { tenants: tenants.length, enqueued };
};
