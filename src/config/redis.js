/**
 * Redis client.
 *
 * Used for:
 *   - Identity cache — per-request user / tenant-config / permission-grant
 *     lookups with event-driven invalidation (shared/cache/identity-cache.js)
 *   - Sessions (refresh tokens, password-reset tokens, revocation)
 *   - Pub/Sub coordination across Socket.io workers (redis adapter)
 *   - BullMQ job queues (workers and scheduled jobs)
 *   - Rate limiting (express-rate-limit Redis store)
 */

"use strict";

const IORedis = require("ioredis");
const { config } = require("./env");
const { logger } = require("./logger");

let client = null;
let publisher = null;
let subscriber = null;

/**
 * This previously read config.REDIS_HOST/PORT/PASSWORD/DB, none of which
 * exist in src/config/env.js's Zod schema (only REDIS_URL does) — flagged
 * as dead config drift in doc/RBAC_SECURITY_KICKOFF.md and left alone at
 * the time. Now fixed for real: ioredis takes a connection string directly,
 * and REDIS_URL already carries host/port/password/db (redis://[:pass@]
 * host:port[/db]) — no need to hand-parse it into separate fields.
 */
function buildOptions() {
  return {
    maxRetriesPerRequest: null, // BullMQ requires null
    enableReadyCheck: true,
    reconnectOnError(err) {
      logger.warn({ err }, "redis reconnecting");
      return true;
    },
  };
}

/**
 * A DEDICATED connection, tracked so closeRedis can shut it down.
 *
 * PERF S11. All 13 BullMQ workers were handed `getClient()` — the single shared
 * ioredis client. BullMQ workers issue BLOCKING commands (BZPOPMIN,
 * BRPOPLPUSH); each one needs a connection of its own. Sharing one socket
 * serialised the workers against each other, and — worse — that same connection
 * also serves the identity cache and the rate limiter, so ordinary requests
 * queued behind a blocking job read.
 *
 * ioredis will not multiplex around a blocking command; it cannot. The only fix
 * is more sockets.
 */
const extras = new Set();

/**
 * A Redis connection error. Logged, and counted on Faults at notice (audit
 * 08/12: it was a log line only). ioredis reconnects by itself and emits on
 * every attempt, so this can fire many times a minute: the reporter folds the
 * repeats into one fault with a count, and notice never emails. Boot without
 * Redis is already reported as fatal by server.js.
 */
function redisError(err, conn) {
  logger.error({ err, conn }, "redis error");
  try {
    require("../shared/observability/capture").capture(err, { severity: "notice", route: `redis/${conn}` });
  } catch {
    /* @silent:teardown — counting the error must not turn it into a crash */
  }
}

function createConnection(label) {
  const c = new IORedis(config.REDIS_URL, buildOptions());
  c.on("error", (err) => redisError(err, label));
  c.on("connect", () => logger.debug({ conn: label }, "redis connected"));
  extras.add(c);
  return c;
}

async function initRedis() {
  client = new IORedis(config.REDIS_URL, buildOptions());
  publisher = new IORedis(config.REDIS_URL, buildOptions());
  subscriber = new IORedis(config.REDIS_URL, buildOptions());

  for (const [name, c] of [
    ["main", client],
    ["publisher", publisher],
    ["subscriber", subscriber],
  ]) {
    c.on("error", (err) => redisError(err, name));
    c.on("connect", () => logger.debug({ conn: name }, "redis connected"));
  }

  await client.ping();
  return client;
}

function getClient() {
  if (!client) throw new Error("redis not initialised");
  return client;
}

function getPublisher() {
  if (!publisher) throw new Error("redis publisher not initialised");
  return publisher;
}

function getSubscriber() {
  if (!subscriber) throw new Error("redis subscriber not initialised");
  return subscriber;
}

async function closeRedis() {
  await Promise.allSettled([
    client?.quit(),
    publisher?.quit(),
    subscriber?.quit(),
    ...[...extras].map((c) => c.quit()),
  ]);
  extras.clear();
  client = publisher = subscriber = null;
}

module.exports = {
  initRedis,
  createConnection,
  getClient,
  getPublisher,
  getSubscriber,
  closeRedis,
};
