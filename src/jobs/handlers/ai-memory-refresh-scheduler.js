/**
 * Worker job: the company memory's fan-out tick (doc/AI_KNOWLEDGE.md §4).
 * Every fifteen minutes, one `ai-memory-refresh` job per company AND
 * environment: TEST's memory is built from TEST's records and LIVE's from
 * LIVE's, each in its own schema.
 *
 * The per-(company, environment) jobId means a pass that is still running (a
 * first fill of a large company) is not queued a second time; the id frees
 * when it finishes, so the next tick queues it again.
 */
"use strict";

const registry = require("../../services/tenant/registry.service");
const { enqueue } = require("../queue-producer");

const ENVS = ["live", "sandbox"];

module.exports = async function aiMemoryRefreshScheduler() {
  const tenants = await registry.listActiveTenants();
  let enqueued = 0;
  for (const tenantMeta of tenants) {
    for (const env of ENVS) {
      await enqueue("ai-memory-refresh", "refresh", { tenantMeta, env }, {
        jobId: `ai-memory:${tenantMeta.db_name}:${env}`, attempts: 1, removeOnComplete: true, removeOnFail: true,
      });
      enqueued += 1;
    }
  }
  return { tenants: tenants.length, enqueued };
};
