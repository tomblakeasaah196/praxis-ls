/**
 * What a process must write before it exits (audit 08/12/2026, Infra 5).
 *
 * The fault store buffers for up to 2 s and request stats for 60 s. SIGTERM
 * used to end the process with both buffers unwritten, so the minute around
 * every restart, which is exactly the minute anyone asks about, was lost.
 * Called by the API's and the worker's shutdown, and never throws.
 */

"use strict";

const { logger } = require("../../config/logger");

async function flushTelemetry(timeoutMs = 3000) {
  const errorStore = require("./error-store");
  const requestStats = require("./request-stats");
  const deadline = new Promise((resolve) => {
    const t = setTimeout(resolve, timeoutMs + 500);
    if (t.unref) t.unref();
  });
  const work = Promise.allSettled([errorStore.drain(timeoutMs), requestStats.flush()]).then((out) => {
    for (const r of out) if (r.status === "rejected") logger.warn({ err: r.reason }, "shutdown: telemetry flush failed");
  });
  await Promise.race([work, deadline]);
}

module.exports = { flushTelemetry };
