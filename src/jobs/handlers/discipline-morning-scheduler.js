/**
 * Worker job: the discipline morning fan-out. One job per tenant and per data
 * environment, so a suspension tried in TEST ends there too.
 */
"use strict";

const registry = require("../../services/tenant/registry.service");
const { enqueue } = require("../queue-producer");
const { logger } = require("../../config/logger");

module.exports = async function disciplineMorningScheduler() {
  const tenants = await registry.listActiveTenants();
  let enqueued = 0;
  for (const meta of tenants) {
    for (const env of meta.sandbox_schema ? ["live", "sandbox"] : ["live"]) {
      await enqueue(
        "discipline-morning",
        "morning",
        { tenantMeta: meta, env },
        { jobId: `disciplinemorning:${meta.db_name}:${env}`, attempts: 2, removeOnComplete: true, removeOnFail: true },
      );
      enqueued += 1;
    }
  }
  logger.debug({ tenants: tenants.length, enqueued }, "[discipline] morning scheduler tick");
  return { tenants: tenants.length, enqueued };
};
