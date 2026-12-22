/**
 * Worker job: nightly attendance-reconcile fan-out (0697). One job per tenant,
 * on its own connection.
 *
 * LIVE ONLY, since 22 Dec 2026 (TIM-24). Attendance is the same set of punches
 * in Live and Test (attendance.env), kept in the Live copy, so nobody can clock
 * in on the Test one. Settling the Test copy every night therefore wrote the
 * whole company Absent on it, and a payroll tried in Test then read a month
 * nobody had worked.
 */
"use strict";

const registry = require("../../services/tenant/registry.service");
const { enqueue } = require("../queue-producer");
const { logger } = require("../../config/logger");

module.exports = async function attendanceReconcileScheduler() {
  const tenants = await registry.listActiveTenants();
  let enqueued = 0;
  for (const meta of tenants) {
    await enqueue(
      "attendance-reconcile",
      "reconcile",
      { tenantMeta: meta, env: "live" },
      { jobId: `attreconcile:${meta.db_name}:live`, attempts: 2, removeOnComplete: true, removeOnFail: true },
    );
    enqueued += 1;
  }
  logger.debug({ tenants: tenants.length, enqueued }, "[attendance] reconcile scheduler tick");
  return { tenants: tenants.length, enqueued };
};
