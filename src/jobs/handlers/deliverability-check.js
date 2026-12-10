/**
 * Daily per-tenant mail housekeeping: domain health, then retention.
 *
 * The send-window sweep rides along here rather than getting a queue of its own
 * because this is already the daily per-tenant mail slot, and `email_send_window`
 * needs exactly one visit a day. `mailbox.repo.sweepSendWindows` was written for
 * it — "counters are not a log; email_send_log is" — and then called by nothing,
 * so the throttle counters accumulated a row per mailbox per window forever, in
 * a table whose only readers ask about the last hour and the last day.
 *
 * Retention runs even when the health check throws: a DNS lookup failing is a
 * normal Tuesday, and it is not a reason to stop pruning.
 *
 * WHO HEARS ABOUT A FALL (SET-04, owner decision 10/12/2026): Praxis, and only
 * Praxis. A record that went from PASS to FAIL is a notice in Praxis's morning
 * summary (deliverability-monitor.reportRegressions), and the admin console's
 * Email Deliverability page shows the rows. The tenant receives nothing.
 */
"use strict";

const registry = require("../../services/tenant/registry.service");
const service = require("../../modules/mail/deliverability/deliverability.service");
const monitor = require("../../services/platform/deliverability-monitor.service");
const mailboxRepo = require("../../modules/mail/mail/mailbox.repo");
const { logger } = require("../../config/logger");
const { captureIfOurs } = require("../../shared/observability/capture");

module.exports = async function deliverabilityCheck(job) {
  const { tenantMeta, env = "live" } = job.data || {};
  if (!tenantMeta) throw new Error("deliverability-check job needs tenantMeta");

  const out = await registry.withTenantConnection(tenantMeta, env, async (client) => {
    let health = null;
    let error = null;
    try {
      health = await service.checkAll(client);
    } catch (err) {
      error = err.message;
      logger.warn({ err, tenant: tenantMeta.db_name }, "[mail] deliverability check failed");
    }

    let sweptWindows = 0;
    try {
      const r = await mailboxRepo.sweepSendWindows(client);
      sweptWindows = (r && r.rowCount) || 0;
    } catch (err) {
      logger.warn({ err, tenant: tenantMeta.db_name }, "[mail] send-window sweep skipped");
      captureIfOurs(err, { origin: "worker", route: "job/deliverability-check/send-windows" });
    }

    // The health check's failure is re-thrown AFTER retention, so BullMQ still
    // sees a failed job and the operator still sees the reason.
    if (error) throw new Error(error);
    return { ...health, swept_send_windows: sweptWindows };
  });

  // After the connection is back in the pool: the notice writes to the
  // platform database, and holding a tenant connection for it buys nothing.
  // It never throws.
  await monitor.reportRegressions(tenantMeta, out);
  return out;
};
