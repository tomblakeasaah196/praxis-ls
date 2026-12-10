/**
 * Worker job: the clock reminders and the automatic clock-out for one tenant
 * (TIM-01, TIM-02, TIM-03). The work is `attendance.reminders.sweep`; this is
 * the connection and the logging around it.
 *
 * `attempts: 1` on purpose. A sweep that failed is not retried: the next one is
 * a minute away and re-decides from the table, and a retry of a half-done sweep
 * is how a person gets the same push twice. Each reminder is claimed in the
 * database before it is sent, so running again is harmless either way.
 *
 * Job data: { tenantMeta }.
 */
"use strict";

const registry = require("../../services/tenant/registry.service");
const reminders = require("../../modules/hr/attendance/attendance.reminders");
const { logger } = require("../../config/logger");

module.exports = async function attendanceReminder(job) {
  const { tenantMeta } = job.data || {};
  if (!tenantMeta) throw new Error("attendance-reminder job needs tenantMeta");
  const out = await registry.withTenantConnection(tenantMeta, "live", (c) => reminders.sweep(c));
  if (out.clock_in || out.clock_out || out.resent || out.auto_closed) {
    logger.info({ tenant: tenantMeta.slug, ...out }, "[attendance] clock reminders sent");
  }
  return out;
};
