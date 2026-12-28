/**
 * Worker job: the loans' tick (MOD-53). One `loan-day` job for each active
 * company and each of its two modes, so each runs on its own connection and one
 * that fails is retried alone. The job id keeps two ticks from stacking.
 *
 * TEST runs it too: interest and reminders nobody can see working in TEST are
 * found wrong in LIVE.
 *
 * Job data enqueued: { tenantMeta, env }.
 */
"use strict";

const registry = require("../../services/tenant/registry.service");
const { enqueue } = require("../queue-producer");
const { logger } = require("../../config/logger");

module.exports = async function loanDayScheduler() {
  const tenants = await registry.listActiveTenants();
  let enqueued = 0;
  for (const meta of tenants) {
    for (const env of meta.sandbox_schema ? ["live", "sandbox"] : ["live"]) {
      await enqueue("loan-day", "run", { tenantMeta: meta, env }, { jobId: `loanday:${meta.db_name}:${env}`, attempts: 2, removeOnComplete: true, removeOnFail: true });
      enqueued += 1;
    }
  }
  logger.debug({ tenants: tenants.length, enqueued }, "[loans] daily tick");
  return { tenants: tenants.length, enqueued };
};
