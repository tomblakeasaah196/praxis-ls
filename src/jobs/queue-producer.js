/**
 * BullMQ queue producer — usable from ANY process (web or worker).
 *
 * The worker owns the consumers; this lets request-path code (e.g. smartcomm)
 * enqueue durable jobs onto the same queues without depending on the worker's
 * in-process queue map. Queue instances are lazily created on the shared Redis
 * connection and cached.
 */

"use strict";

const { Queue } = require("bullmq");
const { getClient } = require("../config/redis");
const requestContext = require("../config/request-context");
const { capture } = require("../shared/observability/capture");

const queues = new Map();

function getQueue(name) {
  if (!queues.has(name)) {
    queues.set(name, new Queue(name, { connection: getClient() }));
  }
  return queues.get(name);
}

/**
 * A job id BullMQ takes. It refuses one that holds ':' unless it splits into
 * exactly three parts, and the refusal is a throw: every email of an account
 * opening was lost to a four-part id until 26 Dec 2026 (POR-05, POR-13). An id
 * it accepts is left as it is, so the ones read back later still match.
 */
function safeJobId(id) {
  const s = String(id);
  return s.includes(":") && s.split(":").length !== 3 ? s.replace(/:/g, "-") : s;
}

/**
 * The job leaves, and the console hears of the id that had to be rewritten: the
 * code that built it needs correcting, and a repair nobody sees hides the next
 * one. Once per queue and job in this process; the values stay out of it.
 */
const told = new Set();
function tellRewritten(name, jobName, id) {
  const key = `${name}/${jobName}`;
  if (told.has(key)) return;
  told.add(key);
  capture(
    new Error(`The job "${jobName}" of the queue "${name}" has an id BullMQ refuses: ${String(id).split(":").length} parts joined by ":". It left under a corrected id.`),
    { route: `queue ${key}` },
  );
}

/**
 * Enqueue a job with sensible durability defaults (retry + exponential backoff,
 * trimmed history). Callers can override via `opts`.
 */
async function enqueue(name, jobName, data, options = {}) {
  const opts = options && options.jobId ? { ...options, jobId: safeJobId(options.jobId) } : options;
  if (opts && opts.jobId && opts.jobId !== String(options.jobId)) tellRewritten(name, jobName, options.jobId);
  // OBS-T3: stamp ambient context
  const ctx = requestContext.get();
  const withCtx = ctx
    ? { ...data, __ctx: { tenant: ctx.tenant || null, user_id: ctx.userId || null, request_id: ctx.requestId || null } }
    : data;

  const queue = getQueue(name);

  // If a static jobId is provided for in-flight deduplication:
  // Remove any existing job that is already finished (completed or failed)
  // so it doesn't block future scheduler ticks from being enqueued. Active
  // or waiting jobs are preserved so in-flight work is properly deduped.
  if (opts && opts.jobId) {
    try {
      const existing = await queue.getJob(opts.jobId);
      if (existing) {
        const state = await existing.getState();
        if (state === "completed" || state === "failed") {
          await existing.remove();
        }
      }
    } catch {
      /* @silent:teardown safe fallback when existing job lookup fails, proceed to add */
    }
  }

  return queue.add(jobName, withCtx, {
    attempts: 5,
    backoff: { type: "exponential", delay: 5000 },
    removeOnComplete: true,
    removeOnFail: true,
    ...opts,
  });
}

module.exports = { enqueue, getQueue, safeJobId };
