/**
 * The worker's healthcheck (audit of 08/12/2026, Infra 2: "The worker has no
 * healthcheck").
 *
 * A worker whose event loop is stuck (a synchronous loop, a deadlock in a
 * job) still looks "running" to Docker and to everyone else. It now touches a
 * file every 30 seconds from a timer, and the compose healthcheck fails when
 * the file is older than two minutes: Docker then reports the container
 * unhealthy, which the host collector reads and the worker's own monitoring
 * job turns into a fault (edge-watch.service.js), from whichever process is
 * still able to.
 *
 * Started before the standby gate, so a worker that is dormant on purpose (the
 * other server is in charge) is alive, not unhealthy.
 */

"use strict";

const fs = require("fs");

const FILE = "/tmp/praxis-alive";
const EVERY_MS = 30_000;

function touch(file) {
  try {
    const now = new Date();
    fs.utimesSync(file, now, now);
  } catch {
    try {
      fs.writeFileSync(file, "");
    } catch {
      // @silent:storage — no writable /tmp: the healthcheck then says so, which is the point.
    }
  }
}

/** Touch `file` now and every `every` ms. Returns the timer. */
function start(file = process.env.ALIVE_FILE || FILE, every = EVERY_MS) {
  touch(file);
  const t = setInterval(() => touch(file), every);
  if (typeof t.unref === "function") t.unref();
  return t;
}

module.exports = { start, touch, FILE, EVERY_MS };
