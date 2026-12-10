/**
 * Worker job: the daily fan-out for next year's accounting months (PAY-02).
 * One `ledger-year` job per tenant environment, LIVE and TEST, because a TEST
 * payroll for January must post as surely as a LIVE one.
 */
"use strict";

const registry = require("../../services/tenant/registry.service");
const { enqueue } = require("../queue-producer");
const { logger } = require("../../config/logger");

module.exports = async function ledgerYearScheduler() {
  const tenants = await registry.listActiveTenants();
  let enqueued = 0;
  for (const meta of tenants) {
    const envs = meta.sandbox_schema ? ["live", "sandbox"] : ["live"];
    for (const env of envs) {
      await enqueue(
        "ledger-year",
        "open",
        { tenantMeta: meta, env },
        { jobId: `ledgeryear:${meta.db_name}:${env}`, attempts: 2, removeOnComplete: true, removeOnFail: true },
      );
      enqueued += 1;
    }
  }
  logger.debug({ tenants: tenants.length, enqueued }, "[ledger] year scheduler tick");
  return { tenants: tenants.length, enqueued };
};
