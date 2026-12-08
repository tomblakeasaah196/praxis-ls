/**
 * Crashes, restart loops and out-of-memory kills, read from the host (audit of
 * 08/12/2026, Infra 2: "Crash loops, OOM kills and restarts are invisible").
 *
 * The api reports a JavaScript throw before it exits, but not a process the
 * kernel killed for memory, a container Docker keeps restarting, or a worker
 * whose healthcheck fails. The host collector already reads each container's
 * cgroup and its config.v2.json for the service name; this reads, from the
 * same two places:
 *
 *   config.v2.json  RestartCount (restarts by the restart policy; a deploy
 *                   RECREATES a container, which starts a new one at 0, so a
 *                   deploy is never counted as a restart), State.Running,
 *                   State.OOMKilled, State.ExitCode, State.Health.Status
 *   memory.events   oom_kill: processes the kernel killed inside the container
 *
 * `track` keeps a quarter of an hour of readings in memory and turns them into
 * what the worker judges: restarts since the last minute and in the last 15
 * minutes, new OOM kills since the last minute, and the health status, per compose service.
 */

"use strict";

const fs = require("fs/promises");
const path = require("path");

const WINDOW_MS = 15 * 60_000;

async function text(file) {
  try {
    return await fs.readFile(file, "utf8");
  } catch {
    // @silent:storage — the container went away between the listing and the read.
    return null;
  }
}

/** One container's state from its config file and cgroup. Never throws. */
async function readOne({ id, dir }, dockerRoot) {
  const raw = await text(path.join(dockerRoot, "containers", id, "config.v2.json"));
  let c = null;
  try {
    c = raw ? JSON.parse(raw) : null;
  } catch {
    c = null; // @silent:parse a half-written config is read again next minute
  }
  const events = await text(path.join(dir, "memory.events"));
  const oom = events ? Number((/^oom_kill\s+(\d+)/m.exec(events) || [])[1]) || 0 : 0;
  const st = (c && c.State) || {};
  const labels = (c && c.Config && c.Config.Labels) || {};
  return {
    id,
    service: labels["com.docker.compose.service"] || (c && String(c.Name || "").replace(/^\//, "")) || null,
    restart_count: Number((c && c.RestartCount) || 0),
    running: Boolean(st.Running),
    oom_killed: Boolean(st.OOMKilled),
    exit_code: Number.isInteger(st.ExitCode) ? st.ExitCode : null,
    health: (st.Health && st.Health.Status) || null,
    oom_kills: oom,
  };
}

/**
 * Remembers recent readings and reports, per service, what changed.
 * @returns {{ add: (now: number, list: object[]) => object }}
 */
function tracker() {
  /** @type {{ at: number, byId: Map<string, object> }[]} */
  let history = [];
  return {
    add(now, list) {
      const byId = new Map(list.map((x) => [x.id, x]));
      const prev = history.length ? history[history.length - 1].byId : null;
      history.push({ at: now, byId });
      history = history.filter((h) => h.at >= now - WINDOW_MS);
      const oldest = history[0].byId;

      const out = {};
      for (const x of list) {
        if (!x.service) continue;
        const s = out[x.service] || { containers: 0, running: 0, restarts_new: 0, restarts_15m: 0, restart_count: 0, oom_new: 0, health: null, exit_code: null };
        s.containers += 1;
        if (x.running) s.running += 1;
        s.restart_count += x.restart_count;
        const then = oldest.get(x.id);
        s.restarts_15m += Math.max(0, x.restart_count - (then ? then.restart_count : x.restart_count));
        const before = prev && prev.get(x.id);
        if (before) s.restarts_new += Math.max(0, x.restart_count - before.restart_count);
        if (before) s.oom_new += Math.max(0, x.oom_kills - before.oom_kills) + (x.oom_killed && !before.oom_killed ? 1 : 0);
        if (x.health === "unhealthy" || (x.health && !s.health)) s.health = x.health;
        if (!x.running && x.exit_code) s.exit_code = x.exit_code;
        out[x.service] = s;
      }
      return out;
    },
  };
}

module.exports = { readOne, tracker, WINDOW_MS };
