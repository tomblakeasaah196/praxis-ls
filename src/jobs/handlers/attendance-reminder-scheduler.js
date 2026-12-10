/**
 * Worker job: clock reminder fan-out (TIM-01, TIM-02, TIM-03). One job per
 * tenant, every minute.
 *
 * LIVE ONLY, unlike the reconciler and the workspace reminders. The clock's own
 * endpoints always run in LIVE (the owner's rule: a punch in Test would be a
 * second set of attendance nobody is reading), so a Test environment has no
 * open shifts to remind about or close, and a push about a rehearsal clock-in
 * would land on a real person's phone.
 *
 * A reminder is promised to a minute: "at your start time" cannot mean "at the
 * next slot of a schedule", so this is an interval and the sweep decides who is
 * due. The cost is one roster read and four batched reads per tenant per
 * minute, and the sweep is silent almost always.
 *
 * Job data: { tenantMeta }.
 */
"use strict";

const registry = require("../../services/tenant/registry.service");
const { enqueue } = require("../queue-producer");
const { logger } = require("../../config/logger");

module.exports = async function attendanceReminderScheduler() {
  const tenants = await registry.listActiveTenants();
  let enqueued = 0;
  for (const meta of tenants) {
    await enqueue(
      "attendance-reminder",
      "sweep",
      { tenantMeta: meta },
      // One job id per tenant so a tick that overlaps its predecessor cannot
      // stack two sweeps of the same people. BullMQ dedupes on it. No colon:
      // BullMQ refuses a custom id with one unless it has exactly three parts.
      { jobId: `attreminder-${meta.db_name}`, attempts: 1, removeOnComplete: true, removeOnFail: true },
    );
    enqueued += 1;
  }
  logger.debug({ tenants: tenants.length, enqueued }, "[attendance] reminder scheduler tick");
  return { tenants: tenants.length, enqueued };
};
