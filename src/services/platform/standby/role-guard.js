/**
 * Keeps the main server dormant while the standby is in charge (role.js).
 *
 * Off unless STANDBY_ROLE_URL is set (the main server only; the standby's app
 * is started and stopped by its own agent). Each process calls `gate(kind)`
 * before it opens a database connection:
 *
 *   this server active    the process starts as usual, and checks the note
 *                         every 15 seconds; if the standby takes over (a
 *                         newer note says so), it exits, and Docker starts it
 *                         again, dormant
 *   standby active        the process stays DORMANT: no database connection, no
 *                         Redis, no jobs. The API answers /api/health (alive,
 *                         dormant) and 503 to everything else; every 5 seconds
 *                         it checks the note again and, once this server is
 *                         active again, exits so Docker starts it normally
 *
 * The last note that verified is kept on disk (STANDBY_ROLE_CACHE), so a main
 * server that boots while it cannot reach the ops server still knows the
 * standby took over. With no note at all, this server is active: the ops
 * server being unreachable is far likelier than a switch nobody recorded.
 */
"use strict";

const fs = require("fs");
const path = require("path");
const http = require("http");
const { config } = require("../../../config/env");
const { logger } = require("../../../config/logger");
const role = require("./role");

const ACTIVE_POLL_MS = 15_000;
const DORMANT_POLL_MS = 5_000;

function readCache() {
  try {
    return role.verify(config.ENCRYPTION_KEY, JSON.parse(fs.readFileSync(config.STANDBY_ROLE_CACHE, "utf8")));
  } catch {
    /* @silent:parse — no cache yet, or an unreadable one: the fetched note decides. */
    return null;
  }
}

function writeCache(note, raw) {
  try {
    fs.mkdirSync(path.dirname(config.STANDBY_ROLE_CACHE), { recursive: true });
    fs.writeFileSync(`${config.STANDBY_ROLE_CACHE}.partial`, JSON.stringify(raw));
    fs.renameSync(`${config.STANDBY_ROLE_CACHE}.partial`, config.STANDBY_ROLE_CACHE);
  } catch (err) {
    logger.warn({ err: err.message, note }, "standby role: could not keep the note on disk");
  }
}

/** The note from the ops server, verified, or null (with why). */
async function fetchNote() {
  try {
    const res = await fetch(config.STANDBY_ROLE_URL, { signal: AbortSignal.timeout(5000), headers: { "Cache-Control": "no-cache" } });
    if (!res.ok) return { note: null, why: `HTTP ${res.status}` };
    const raw = await res.json();
    const note = role.verify(config.ENCRYPTION_KEY, raw);
    if (!note) return { note: null, why: "the note did not verify" };
    return { note, raw };
  } catch (err) {
    return { note: null, why: err.message };
  }
}

/** The role to act on now: the newest verified note, fetched or kept. */
async function current() {
  const cached = readCache();
  const got = await fetchNote();
  if (got.note && (!cached || got.note.epoch >= cached.epoch)) {
    if (!cached || got.note.epoch !== cached.epoch || got.note.active !== cached.active) writeCache(got.note, got.raw);
    return { ...got.note, source: "ops server" };
  }
  if (cached) return { ...cached, source: `kept on disk (${got.why || "older note fetched"})` };
  return { active: "main", epoch: 0, source: `default (${got.why})` };
}

/** A tiny server for a dormant API: alive on /api/health, 503 for the rest. */
function dormantServer(note) {
  const message = "Praxis LS is running on its standby server. Reload the page in a minute.";
  const server = http.createServer((req, res) => {
    if (req.url === "/api/health" || req.url.startsWith("/api/health?")) {
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      return res.end(JSON.stringify({ ok: true, status: "dormant", dormant: true, standby_epoch: note.epoch }));
    }
    res.writeHead(503, { "Content-Type": "application/json", "Retry-After": "60", "Cache-Control": "no-store" });
    return res.end(JSON.stringify({ error: { code: "STANDBY_ACTIVE", message } }));
  });
  server.listen(config.PORT);
  return server;
}

/**
 * Resolves when this process may start normally; never resolves while the
 * standby is in charge (the process exits instead once that changes).
 */
async function gate(kind) {
  if (!config.STANDBY_ROLE_URL) return { active: "main", source: "off" };
  const r = await current();
  if (r.active !== "standby") {
    const bootEpoch = r.epoch;
    const timer = setInterval(async () => {
      const got = await fetchNote();
      if (got.note && got.note.epoch > bootEpoch && got.note.active === "standby") {
        writeCache(got.note, got.raw);
        logger.warn({ kind, epoch: got.note.epoch }, "standby role: the standby server has taken over; stopping so this process starts dormant");
        process.exit(0);
      }
    }, ACTIVE_POLL_MS);
    timer.unref();
    return r;
  }
  logger.warn({ kind, epoch: r.epoch, source: r.source }, "standby role: the standby server is in charge; this process stays dormant");
  if (kind === "api") dormantServer(r);
  return new Promise(() => {
    setInterval(async () => {
      const got = await fetchNote();
      if (got.note && got.note.epoch > r.epoch && got.note.active === "main") {
        writeCache(got.note, got.raw);
        logger.warn({ kind, epoch: got.note.epoch }, "standby role: this server is active again; restarting to start normally");
        process.exit(0);
      }
    }, DORMANT_POLL_MS);
  });
}

module.exports = { gate, current, fetchNote, ACTIVE_POLL_MS, DORMANT_POLL_MS };
