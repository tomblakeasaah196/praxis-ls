/**
 * Monitoring (doc/OPS_PLATFORM_PLAN.md PR 2). One queue, four jobs:
 *
 *   sample   every minute: the performance sample, then the urgent alerts
 *   rollup   every 5 minutes: faults that are spiking
 *   digest   08:00 Africa/Lagos: the morning summary
 *   purge    02:00 UTC: retention
 *
 * `sample` never throws, for the same reason health-collect does not: its rows
 * ARE the record of whether the platform was up, and a job that dies quietly
 * would read as an outage that never happened. `digest` does throw when nothing
 * could be sent, so BullMQ retries it; the digest's own row stops a second send.
 */
"use strict";

const { logger } = require("../../config/logger");
const { capture } = require("../../shared/observability/capture");

module.exports = async function monitoring(job) {
  const kind = job.name || "sample";

  if (kind === "sample") {
    const performance = require("../../services/platform/monitoring-performance.service");
    const alerts = require("../../services/platform/monitoring-alerts.service");
    const edgeWatch = require("../../services/platform/edge-watch.service");
    let result = null;
    try {
      // One reading for both: the minute's sample, and the faults for what
      // only the host sees (nginx 502s, crashes, OOM kills; audit 08/12).
      const stats = await performance.readHostStats();
      const planned = await edgeWatch.plannedNow();
      result = await performance.sample({ stats, planned: planned.planned });
      result.host_faults = await edgeWatch.check(stats, planned);
    } catch (err) {
      logger.error({ err: err.message }, "[monitoring] sample failed");
      // Audit 08/12: swallowed, so the job read as successful while nothing
      // was sampled. Recorded as a fault.
      capture(err, { origin: "worker", route: "job/monitoring/sample" });
    }
    // Paid services (service-health.service.js): re-test the paused ones that
    // are due, redo their safe work once they answer, and move their alerts.
    // Never throws.
    const services = await require("../../services/platform/service-health.service").sweep();
    try {
      const sent = await alerts.evaluate({ sample: result });
      return { ...(result || {}), alerts: sent.length + services.alerts.length };
    } catch (err) {
      logger.error({ err: err.message }, "[monitoring] alerts not evaluated");
      // Broken alerting must not be invisible (audit 08/12).
      capture(err, { origin: "worker", route: "job/monitoring/alerts" });
      return result;
    }
  }

  if (kind === "rollup") {
    const faults = require("../../services/platform/monitoring-faults.service");
    const spiking = await faults.markSpikes();
    if (spiking.length) logger.warn({ spiking: spiking.map((s) => s.id) }, "[monitoring] faults spiking");
    return { spiking: spiking.length };
  }

  if (kind === "digest") {
    return require("../../services/platform/monitoring-alerts.service").digest();
  }

  if (kind === "purge") {
    const performance = require("../../services/platform/monitoring-performance.service");
    const faults = require("../../services/platform/monitoring-faults.service");
    const alerts = require("../../services/platform/monitoring-alerts.service");
    const beats = require("../../shared/observability/process-beat");
    const out = {
      performance: await performance.purge(),
      fault_hours: await faults.purge(),
      alerts: await alerts.purge(),
      processes: await beats.purge(),
      capture_tests: await require("../../shared/observability/capture-self-test").purge(),
      // Bell lines one problem's repeats left behind (one line per problem).
      bell: await require("../../services/platform/notifications.service")
        .mergeAlertRepeats()
        .catch((err) => ({ error: err.message })),
    };
    logger.info(out, "[monitoring] retention purge complete");
    return out;
  }

  logger.warn({ kind }, "[monitoring] unknown job");
  return null;
};
