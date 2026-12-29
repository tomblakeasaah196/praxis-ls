/**
 * Graceful stop for the API (audit of 08/12/2026, Infra 1: "502s during a
 * normal deploy").
 *
 * A deploy stops the primary with SIGTERM while nginx sends its traffic to the
 * standby. The old shutdown called `server.close()` at once. From that moment
 * Docker's port proxy still accepted connections and reset them, so nginx sent
 * a request, lost the connection and could not tell whether the request had
 * run: it retried a GET on the standby, and answered a POST with 502.
 *
 * Now the process stops in this order:
 *
 *   1. DRAINING. It keeps listening. Requests already running finish. A NEW
 *      request is answered 503 RESTARTING with `Connection: close` before any
 *      of our code runs, so nothing was done and nginx may safely send it to
 *      the standby (`proxy_next_upstream http_503 non_idempotent`, the snippet
 *      in ops/nginx). /api/health/ready answers 503 too.
 *   2. When nothing is running (or after DRAIN_MAX_MS), this process's own
 *      live connections are closed under the pages (`io.engine.close()`), and
 *      the listener closes. A page sees "transport close", which socket.io
 *      answers by connecting again after about a second; that is a GET, which
 *      nginx sends to the standby.
 *
 *      NEVER `io.disconnectSockets()`. It is a message, not a closed line: the
 *      page is told "io server disconnect", and socket.io does not reconnect
 *      after that, ever. And it travels through the Redis adapter, so one
 *      server stopping said it to the pages of the OTHER server as well. Every
 *      update cut every page in the company until somebody reloaded: no rings,
 *      no live chat, no `call:ended` (field note FN-3, 29/12/2026).
 *      `io.local.disconnectSockets()` keeps it to this server and is still the
 *      message nothing reconnects after.
 *   3. Faults and request stats still buffered are written, then exit.
 *
 * Docker gives the container `stop_grace_period` (20 s in docker-compose.yml)
 * before it kills it; the deadlines here add up to well under that.
 */

"use strict";

const DRAIN_MAX_MS = 10_000;
const CLOSE_MAX_MS = 3_000;
const FLUSH_MAX_MS = 3_000;

let draining = false;
let inFlight = 0;

const isDraining = () => draining;
const running = () => inFlight;

const RESTARTING = {
  error: {
    code: "RESTARTING",
    message: "The server is restarting. Please try again in a moment.",
    details: { retryable: true },
  },
};

/** First middleware: counts running requests, and refuses new ones while draining. */
function drainGate(req, res, next) {
  if (draining) {
    res.set({ Connection: "close", "Retry-After": "1" });
    return res.status(503).json({ ...RESTARTING, request_id: req.request_id || null });
  }
  inFlight += 1;
  let counted = true;
  const done = () => {
    if (!counted) return;
    counted = false;
    inFlight -= 1;
  };
  res.on("finish", done);
  res.on("close", done);
  return next();
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms).unref());

/**
 * Stop the process in the order above. Resolves when it is safe to exit; the
 * caller exits. Never rejects.
 *
 * @param {{ server: import("http").Server, io?: any, flush?: (ms:number)=>Promise<any>,
 *           drainMaxMs?: number, closeMaxMs?: number, flushMaxMs?: number, pollMs?: number }} opts
 */
async function drainAndClose({
  server,
  io = null,
  flush = null,
  drainMaxMs = DRAIN_MAX_MS,
  closeMaxMs = CLOSE_MAX_MS,
  flushMaxMs = FLUSH_MAX_MS,
  pollMs = 50,
}) {
  draining = true;
  // Keep-alive sockets with nothing running would otherwise carry the next
  // request into a process that is leaving.
  if (server && typeof server.closeIdleConnections === "function") server.closeIdleConnections();

  const until = Date.now() + drainMaxMs;
  while (inFlight > 0 && Date.now() < until) {
    await sleep(pollMs);
  }

  if (io) {
    try {
      io.engine.close();
    } catch {
      // @silent:teardown — the sockets are going with the process either way.
    }
  }

  if (server) {
    await Promise.race([new Promise((r) => server.close(() => r())), sleep(closeMaxMs)]);
    if (typeof server.closeAllConnections === "function") server.closeAllConnections();
  }

  if (flush) {
    try {
      await Promise.race([flush(flushMaxMs), sleep(flushMaxMs + 500)]);
    } catch {
      // @silent:teardown — the flush reports its own failures; exiting is all that is left.
    }
  }
}

function __reset() {
  draining = false;
  inFlight = 0;
}

module.exports = { drainGate, drainAndClose, isDraining, running, RESTARTING, DRAIN_MAX_MS, __reset };
