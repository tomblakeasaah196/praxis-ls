/**
 * Worker job: approval reminder fan-out (owner, 10/12/2026: remind at 24
 * hours, the CEO at 48). One job per tenant environment.
 *
 * Sandbox included. An approval waiting in TEST is a rehearsal of the one
 * people are about to wait on for real, and its reminder goes to the TEST bell
 * only: nothing from TEST pushes or emails anyone (push.service, email.service).
 *
 * Job data: none.
 */
"use strict";

const registry = require("../../services/tenant/registry.service");
const { enqueue } = require("../queue-producer");
const { logger } = require("../../config/logger");

module.exports = async function approvalReminderScheduler() {
  const tenants = await registry.listActiveTenants();
  let enqueued = 0;
  for (const meta of tenants) {
    const envs = meta.sandbox_schema ? ["live", "sandbox"] : ["live"];
    for (const env of envs) {
      await enqueue(
        "approval-reminder",
        "sweep",
        { tenantMeta: meta, env },
        // One id per tenant environment, so an overlapping tick cannot stack a
        // second sweep. No colon: BullMQ refuses a custom id with one unless it
        // has exactly three parts.
        { jobId: `apprreminder-${meta.db_name}-${env}`, attempts: 1, removeOnComplete: true, removeOnFail: true },
      );
      enqueued += 1;
    }
  }
  logger.debug({ tenants: tenants.length, enqueued }, "[approvals] reminder scheduler tick");
  return { tenants: tenants.length, enqueued };
};
