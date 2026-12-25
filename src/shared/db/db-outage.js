/**
 * The database going away for a moment, handled in one place.
 *
 * WHY THIS EXISTS (faults 5 to 12 of 24/12/2026). At 01:47 UTC Postgres was
 * restarted and was back within seconds. In those seconds the api crashed, the
 * worker threw three times, every open screen got "Something went wrong", nginx
 * answered 502, and eight faults were filed for one event that had already
 * healed.
 *
 * THE CRASH. pg-pool listens for `error` on a client only while the client is
 * IDLE. While a request holds it nobody listens, and Node turns an `error`
 * event with no listener into an uncaught exception, on which server.js exits
 * by design. `guardPool` keeps one listener on every client for its whole life.
 *
 * THE ANSWER. Every failure that only means "the database is not there" is
 * recognised here (`kindOf`), so the error handler can say so honestly.
 *
 * THE FAULT. The owner's decision (24/12/2026): nothing is listed when the
 * database is back within a minute. A longer outage is ONE fault,
 * `DatabaseDown`, whoever noticed it and however many requests failed. A
 * database that CRASHED is recorded however fast it came back
 * (`DatabaseCrashed`): that is a problem to look into, not a restart.
 *
 * What is NOT the database being away: a pool with every connection in use
 * ("timeout exceeded when trying to connect", which has its own fault), a wrong
 * password, too many connections. The database answered, or was never asked.
 *
 * NOR IS THIS PROCESS BEING FROZEN (fault 0e40f52c, 25/12/2026). One piece of
 * work held the worker's only thread for five seconds, just after a deploy. The
 * database had answered at once and nobody was there to hear it: the first thing
 * to run afterwards was pg-pool's own clock, and eight jobs were told the
 * connection had timed out. `patiently` asks once more when the wait was ours.
 */

"use strict";

const { performance } = require("node:perf_hooks");
const pg = require("pg");
const { config } = require("../../config/env");
const { logger } = require("../../config/logger");
const requestContext = require("../../config/request-context");

/** An outage shorter than this is not listed on Faults (owner's decision, 24/12/2026). */
const FILE_AFTER_MS = 60_000;
/** While it goes on, the same fault is counted again this often. */
const FILE_AGAIN_MS = 5 * 60_000;
/** How often a database that is away is asked whether it is back. */
const PROBE_EVERY_MS = 2_000;
const PROBE_TIMEOUT_MS = 3_000;

/** On an error: which server it came from. Not enumerable, so no log or report carries it. */
const FROM = Symbol.for("praxis.db.from");

/** Our own refusal while an outage is known (guardPool). */
const AWAY_CODE = "DATABASE_AWAY";
/** One of its processes crashed, and Postgres is restarting itself. It says so in a NOTICE, then hangs up. */
const CRASHED = "57P02";
/** The server says it is stopping, or not yet started. */
const RESTARTING = new Set(["57P01", CRASHED, "57P03"]);
/** Nothing is listening at that address. */
const NOBODY_THERE = new Set(["ECONNREFUSED", "EHOSTUNREACH", "ENETUNREACH", "ENOTFOUND", "EAI_AGAIN"]);
/** The line went dead: a restart, or one connection dropped by the network. */
const LINE_DROPPED = new Set(["ECONNRESET", "EPIPE", "ETIMEDOUT"]);
/** pg's own words for the same, which carry no code. */
const DROPPED_WORDS = new Set([
  "Connection terminated unexpectedly",
  "Connection terminated due to connection timeout",
  "Client has encountered a connection error and is not queryable",
  "timeout expired",
]);

/** pg-pool's clock ran out: on a new connection, and on waiting for one in use. */
const OUT_OF_TIME = new Set(["Connection terminated due to connection timeout", "timeout exceeded when trying to connect"]);
/** Held for less than this, the thread was only at work. */
const FROZEN_MS = 200;

/**
 * What an error says about the database, or null when it says nothing.
 *
 *   "away"     it is stopping, starting, or nobody answers
 *   "dropped"  the connection died, which alone does not say why (isOutageNoise)
 *
 * A bare network code counts only on an error a guarded pool or client raised:
 * a mail server refusing a connection is ECONNREFUSED too.
 */
function kindOf(err) {
  if (!err || typeof err !== "object") return null;
  const code = typeof err.code === "string" ? err.code : "";
  if (RESTARTING.has(code)) return "away";
  if (DROPPED_WORDS.has(err.message)) return "dropped";
  if (err[FROM]) return NOBODY_THERE.has(code) || code === AWAY_CODE ? "away" : "dropped";
  return null;
}

const says = (err) =>
  !!err && typeof err === "object" &&
  (RESTARTING.has(err.code) || NOBODY_THERE.has(err.code) || LINE_DROPPED.has(err.code) || DROPPED_WORDS.has(err.message));

function awayError(key) {
  const err = new Error("The database is not answering");
  err.name = "DatabaseAway";
  err.code = AWAY_CODE;
  return mark(err, key);
}

function mark(err, key) {
  try {
    if (!err[FROM]) Object.defineProperty(err, FROM, { value: key, enumerable: false });
  } catch {
    /* @silent:teardown — a frozen error keeps its code or its words, which kindOf reads too */
  }
  return err;
}

/**
 * key ("host:port") -> { since, confirmed, filedAt, first: Promise }
 *
 * One list for the process, even where this file is loaded twice: an outage is
 * the database's, and one that is taken off the list stops being followed.
 */
const LIST = Symbol.for("praxis.db.outages");
const outages = (globalThis[LIST] ??= new Map());
/** When the last confirmed outage ended, for callers judging the minute just gone. */
let endedAt = 0;

/** Ask the server one question on a connection of our own, so a full pool cannot look like an outage. */
async function answers({ host, port, database, user, password, ssl }) {
  if (typeof pg.Client !== "function") return true;
  const client = new pg.Client({ host, port, database, user, password, ssl, connectionTimeoutMillis: PROBE_TIMEOUT_MS, query_timeout: PROBE_TIMEOUT_MS });
  if (typeof client.on === "function") client.on("error", () => {});
  try {
    await client.connect();
    await client.query("SELECT 1");
    return true;
  } catch (err) {
    // A refused password or "too many clients" is an answer: it is there.
    return !says(err) && err.message !== "Query read timeout";
  } finally {
    Promise.resolve(client.end()).catch(() => {});
  }
}
let ask = answers;

/** Something failed as if the database were away: find out, and follow it until it is back. */
function suspect(key, options) {
  const open = outages.get(key);
  if (open) return open.first;
  const o = { since: Date.now(), confirmed: false, filedAt: 0, first: null };
  outages.set(key, o);
  try {
    // Outside the request that noticed it: an outage belongs to no organisation.
    o.first = requestContext.run({}, () => follow(key, o, options));
  } catch (err) {
    // Whoever lost the connection still gets their own error, not this one.
    outages.delete(key);
    logger.warn({ err }, "could not follow the database being away");
  }
  return o.first;
}

async function follow(key, o, options) {
  let up = false;
  try {
    up = await ask(options);
  } catch (err) {
    logger.warn({ err }, "could not ask the database whether it is back");
  }
  if (outages.get(key) !== o) return;
  const now = Date.now();
  const ms = now - o.since;
  if (o.confirmed && ms >= FILE_AFTER_MS && now - o.filedAt >= FILE_AGAIN_MS) {
    o.filedAt = now;
    file("DatabaseDown", "The database did not answer for more than a minute", { since: new Date(o.since).toISOString() });
  }
  if (up) {
    outages.delete(key);
    if (o.confirmed) {
      endedAt = Date.now();
      logger.warn({ database: key, away_ms: ms }, `the database is answering again after ${Math.round(ms / 1000)} s`);
    }
    return;
  }
  if (!o.confirmed) logger.error({ database: key }, "the database is not answering");
  o.confirmed = true;
  const timer = setTimeout(() => follow(key, o, options), PROBE_EVERY_MS);
  if (timer.unref) timer.unref();
}

/**
 * Fixed words, a fixed frame and no organisation, so whichever process says it,
 * it is one fault. Called from a timer and from a connection's own events, where
 * anything thrown would be an uncaught exception: it never throws.
 */
function file(name, message, extra) {
  const err = new Error(message);
  err.name = name;
  err.stack = `${name}: ${message}\n    at database outage`;
  try {
    requestContext.run({}, () =>
      require("../observability/capture").capture(err, { severity: "error", route: "db/outage", extra }),
    );
  } catch (cause) {
    logger.error({ err, cause }, "could not record a database outage");
  }
}

let crashedAt = 0;
/** Every connection hears of one crash: say it once. */
function crashed() {
  if (Date.now() - crashedAt < FILE_AFTER_MS) return;
  crashedAt = Date.now();
  file("DatabaseCrashed", "A database process crashed and the database restarted itself");
}

const known = (key) => {
  const o = outages.get(key);
  return !!o && o.confirmed;
};

/**
 * Is the platform's own database, which every request needs, known to be away?
 * Memory only: it asks nothing, so /api/health can say it.
 */
const isMainAway = () => known(`${config.DB_HOST}:${config.DB_PORT}`);

/** Was any database away at some moment of the last `ms`, as far as this process saw? */
const wasAwayWithin = (ms) => [...outages.keys()].some(known) || Date.now() - endedAt < ms;

/**
 * Should this failure be left off the Faults list, because it is the database
 * being away and the outage itself is what gets recorded (or not) above?
 *
 * "dropped" waits for the question already being asked: a restart, or one
 * connection lost while the database went on answering, which is recorded as
 * before.
 */
async function isOutageNoise(err) {
  const kind = kindOf(err);
  if (kind === "away") return true;
  if (kind !== "dropped") return false;
  await Promise.all([...outages.values()].map((o) => o.first));
  return wasAwayWithin(FILE_AFTER_MS);
}

/** What every guarded client and pool does with a failure that may be the database being away. */
function watcher({ host, port, database, user, password, ssl }) {
  const options = { host, port, database, user, password, ssl };
  const key = `${host}:${port}`;
  return {
    key,
    note(err) {
      if (!says(err)) return;
      mark(err, key);
      suspect(key, options);
    },
    heard(notice) {
      if (notice && notice.code === CRASHED) crashed();
    },
  };
}

/** Run a `connect`, promise or callback style, telling `ok` or `failed` before the caller hears. */
function watchConnect(self, connect, cb, ok, failed) {
  if (typeof cb === "function") {
    return connect.call(self, (err, ...rest) => {
      if (err) failed(err);
      else ok();
      return cb(err, ...rest);
    });
  }
  return Promise.resolve(connect.call(self)).then(
    (value) => {
      ok();
      return value;
    },
    (err) => {
      failed(err);
      throw err;
    },
  );
}

/**
 * A pool's `connect` that asks once more when the time ran out because this
 * process was too busy to hear the answer: for more than half of the wait, and
 * for FROZEN_MS at least, its thread was held. Nothing had been sent yet, so asking again repeats nothing.
 * A second failure is the caller's, and a database that is slow while we sit
 * waiting is told at the first, as before.
 */
function patiently(connect) {
  return function connectPatiently(cb) {
    const from = performance.eventLoopUtilization();
    const wasFrozen = (err) => {
      if (!err || !OUT_OF_TIME.has(err.message)) return false;
      const { utilization, active } = performance.eventLoopUtilization(from);
      if (utilization <= 0.5 || active < FROZEN_MS) return false;
      logger.warn({ busy_ms: Math.round(active) }, "this process was too busy to hear the database answer: asking for the connection again");
      return true;
    };
    if (typeof cb === "function") {
      return connect.call(this, (err, ...rest) => (wasFrozen(err) ? connect.call(this, cb) : cb(err, ...rest)));
    }
    return Promise.resolve(connect.call(this)).catch((err) => {
      if (wasFrozen(err)) return connect.call(this);
      throw err;
    });
  };
}

/**
 * A one-off client (a backup, a restore, a migration) that survives losing its
 * connection: the caller's own query or connect gets the error.
 */
function guardClient(client) {
  if (!client || typeof client.on !== "function") return client;
  const { key, note, heard } = watcher(client);
  client.on("notice", heard);
  client.on("error", (err) => {
    note(err);
    logger.warn({ err, database: key }, "a database connection was lost");
  });
  const connect = client.connect;
  client.connect = function guardedConnect(cb) {
    return watchConnect(this, connect, cb, () => {}, note);
  };
  return client;
}

/**
 * Make a pool survive its database going away.
 *
 *   - every client has an `error` listener, idle or in use;
 *   - a connection that cannot be made is marked as the database's failure,
 *     after a second try when this process was the slow one (`patiently`);
 *   - while the database is KNOWN to be away, a request is refused at once
 *     rather than after the connection timeout (owner's decision, 24/12/2026:
 *     the connection screen straight away);
 *   - a request that is given a connection is noted (`dbUse`, tenant-context),
 *     so the error handler can tell "nothing was saved" from "it may have been".
 *
 * @param {import("pg").Pool} pool
 * @param {{ onDrop: (err: Error) => void }} opts  what to log and record for a lost connection
 */
function guardPool(pool, { onDrop }) {
  if (!pool || typeof pool.on !== "function") return pool;
  const { key, note, heard } = watcher(pool.options || {});

  const inUse = new WeakSet();
  pool.on("acquire", (client) => inUse.add(client));
  pool.on("release", (_err, client) => client && inUse.delete(client));
  // The pool's own event covers an idle client; the one below covers one in use.
  pool.on("error", (err) => {
    note(err);
    onDrop(err);
  });
  pool.on("connect", (client) => {
    if (!client || typeof client.on !== "function") return;
    client.on("notice", heard);
    client.on("error", (err) => {
      note(err);
      if (inUse.has(client)) onDrop(err);
    });
  });

  if (typeof pool.connect !== "function") return pool;
  const connect = patiently(pool.connect);
  pool.connect = function guardedConnect(cb) {
    const ctx = requestContext.get();
    const use = ctx && ctx.dbUse;
    if (known(key)) {
      const refused = awayError(key);
      if (typeof cb !== "function") return Promise.reject(refused);
      return void process.nextTick(cb, refused, undefined, () => {});
    }
    return watchConnect(this, connect, cb, () => use && (use.held = true), note);
  };
  return pool;
}

/** Test seam: forget every outage, and optionally answer the probe by hand. */
function __reset({ probe = null } = {}) {
  outages.clear();
  endedAt = 0;
  crashedAt = 0;
  ask = probe || answers;
}

module.exports = {
  guardPool, guardClient, kindOf, isMainAway, wasAwayWithin, isOutageNoise,
  FILE_AFTER_MS, PROBE_EVERY_MS, __reset,
};
