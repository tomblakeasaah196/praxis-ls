#!/usr/bin/env node
/**
 * The watch service: what the ops server knows, for the console, when the
 * main server cannot answer (doc/OPS_PLATFORM_PLAN.md PR 3, doc/OPS_ADMIN_CONSOLE.md).
 *
 * The console's Status and Backups screens normally read the main server. When
 * it is down they read this instead, through the ops server's web server at
 * /watch/. It needs nothing from the main server: it reads three things the
 * ops server already writes, read-only.
 *
 *   /watcher/status.json     the outside watcher's last minute (PR 2)
 *   /backups/state/state.json the backup agent's notes: last restore test,
 *                             failed pulls, last report (PR 1)
 *   /backups/data/           the backup sets and document copies held here
 *
 * and a key derived from the backup key (/secrets/watch.key), only to check
 * passes with. Never the backup key itself.
 *
 *   GET  /watch/health     204 when the outside watcher is still checking,
 *                          503 when it has stopped. No body, no sign-in: the
 *                          GitHub probe calls it to check the checker.
 *   GET  /watch/overview   everything above, for a valid pass
 *   GET  /watch/performance?window=hour|day|week|month
 *                          this server's processor, memory, disk and network
 *                          (Monitoring · Performance, Ops Server), for a valid pass
 *   POST /watch/redeem     a one-time link in, a pass out (once per link)
 *
 * A pass comes from the main server after every sign-in (GET
 * /api/platform/ops/watch-pass), or from a one-time link printed here:
 *
 *   docker exec praxis-watch node watch.js --link "Name" [--hours 24]
 *
 * Nothing here can change anything. The Restore button is PR 4.
 *
 * Plain Node 20, no packages, for the same reason as the backup agent: the
 * less there is to install here, the less there is to break on the one
 * machine that must work when the other is gone.
 */
"use strict";

const http = require("http");
const fs = require("fs");
const fsp = require("fs/promises");
const path = require("path");
const crypto = require("crypto");

/** Beside this file once deployed; in the repo, where it lives. */
function besideOrRepo(name, repoPath) {
  for (const p of [`./${name}`, repoPath]) {
    try {
      return require(p);
    } catch (err) {
      if (err.code !== "MODULE_NOT_FOUND") throw err;
    }
  }
  throw new Error(`${name} not found beside watch.js`);
}
const passes = besideOrRepo("watch-pass.js", "../../src/services/platform/watch-pass.js");
const ladder = besideOrRepo("backup-ladder.js", "../../src/services/platform/backup-ladder.js");
// The Performance page's figures, shaped as the main server shapes its own.
const hostPerf = besideOrRepo("host-perf.js", "../../src/services/platform/host-perf.js");

const VERSION = "1.0.0";
const CFG = {
  port: Number(process.env.WATCH_PORT || 8090),
  watcherFile: process.env.WATCHER_STATUS || "/watcher/status.json",
  // Every outage the watcher saw, however short (watcher.js recordOutage).
  outagesFile: process.env.WATCHER_OUTAGES || "/watcher/outages.jsonl",
  agentState: process.env.AGENT_STATE || "/backups/state/state.json",
  // The live copy's standby agent (doc/STANDBY.md), every ten seconds, and
  // its signed note of which server is in charge.
  standbyStatus: process.env.STANDBY_STATUS || "/standby/status.json",
  standbyRole: process.env.STANDBY_ROLE || "/standby/role.json",
  // Where an accepted Switch Now / Switch Back Now is left for the agent.
  requestsDir: process.env.STANDBY_REQUESTS || "/requests",
  // This server's own processor, memory and disk (scripts/ops/host-collector.js).
  hostStats: process.env.HOST_STATS || "/hoststats/host-stats.json",
  hostHistory: process.env.HOST_HISTORY || "/hoststats/host-history.json",
  dataDir: process.env.BACKUP_DATA || "/backups/data",
  keyFile: process.env.KEY_FILE || "/secrets/watch.key",
  stateDir: process.env.WATCH_STATE_DIR || "/state",
  publicUrl: (process.env.WATCH_PUBLIC_URL || "https://admin.praxisls.com").replace(/\/+$/, ""),
};

/** The watcher rewrites its file every minute; three missed minutes is a stop. */
const WATCHER_FRESH_MS = 3 * 60_000;
/** The agent works every 30 minutes; a long first download can run past one. */
const AGENT_FRESH_MS = 75 * 60_000;
const LINK_HOURS = 24;
const LINK_PASS_DAYS = 7;
const DU_EVERY_MS = 15 * 60_000;

function log(msg, extra) {
  process.stdout.write(`${new Date().toISOString()} ${msg}${extra ? ` ${JSON.stringify(extra)}` : ""}\n`);
}

/* ── Reading what the ops server knows ──────────────────────────────────── */

/**
 * The pass key: 32 bytes as hex, derived from the backup key at deploy time
 * (install-all.sh). This service never holds the backup key itself: it is
 * reachable from the internet, and a pass key opens nothing but these screens.
 */
function readKey() {
  let text;
  try {
    text = fs.readFileSync(CFG.keyFile, "utf8").trim();
  } catch {
    return null;
  }
  return /^[0-9a-f]{64}$/.test(text) ? Buffer.from(text, "hex") : null;
}

/** JSON and its age, or null when the file is not there or not JSON. */
async function readJson(file) {
  try {
    const [text, st] = await Promise.all([fsp.readFile(file, "utf8"), fsp.stat(file)]);
    return { doc: JSON.parse(text), mtimeMs: st.mtimeMs };
  } catch {
    return null;
  }
}

/** `20261203T1400Z` as an ISO time. */
function setTime(id) {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})Z$/.exec(String(id || ""));
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00.000Z` : null;
}

async function heldSets() {
  const out = [];
  for (const tier of ladder.TIERS) {
    let ids;
    try {
      ids = await fsp.readdir(path.join(CFG.dataDir, "sets", tier));
    } catch (err) {
      if (err.code === "ENOENT") continue;
      throw err;
    }
    for (const id of ids) {
      if (!ladder.isSetId(id)) continue;
      const marker = await readJson(path.join(CFG.dataDir, "sets", tier, id, ".complete"));
      if (!marker) continue; // still arriving
      out.push({ id, tier, status: marker.doc.status || "OK", at: setTime(id) });
    }
  }
  return out.sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
}

async function heldDocuments() {
  try {
    return (await fsp.readdir(path.join(CFG.dataDir, "documents")))
      .filter((f) => /^docs-\d{8}T\d{4}Z(-legacy)?\.tar\.age$/.test(f))
      .map((f) => f.replace(/\.tar\.age$/, ""))
      .sort();
  } catch (err) {
    if (err.code === "ENOENT") return [];
    throw err;
  }
}

/** Bytes held, measured in the background: walking 36 GB per request is not free. */
const du = { bytes: null, at: null, running: false };
async function measure() {
  if (du.running) return;
  du.running = true;
  let n = 0;
  async function walk(d) {
    let entries;
    try {
      entries = await fsp.readdir(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) await walk(full);
      else if (e.isFile()) n += (await fsp.stat(full).catch(() => ({ size: 0 }))).size;
    }
  }
  try {
    await walk(CFG.dataDir);
    du.bytes = n;
    du.at = new Date().toISOString();
  } finally {
    du.running = false;
  }
}

async function freeBytes() {
  try {
    const st = await fsp.statfs(CFG.dataDir);
    return Number(st.bavail) * Number(st.bsize);
  } catch {
    return null;
  }
}

/** The restore test, without the noise a screen does not need. */
function testSummary(t) {
  if (!t) return null;
  return {
    set_id: t.set_id,
    ok: !!t.ok,
    started_at: t.started_at || null,
    finished_at: t.finished_at || null,
    databases: t.databases || 0,
    tables: t.tables || 0,
    rows_checked: t.rows_checked || 0,
    mismatches: Array.isArray(t.mismatches) ? t.mismatches.length : 0,
    restore_errors: Array.isArray(t.restore_errors) ? t.restore_errors.length : 0,
    error: t.error ? String(t.error).slice(0, 500) : null,
  };
}

/** The standby agent's status is fresh while it is under two minutes old. */
const STANDBY_FRESH_MS = 2 * 60_000;

/**
 * Is the standby well? Its agent's status must be fresh and carry no health
 * problem (plan.healthProblems, written as `health`). Reasons are the agent's
 * own sentences, never a setting or an address.
 */
function standbyVerdict(standby, now = Date.now()) {
  if (!standby || !standby.doc) return { ok: false, checking: false, problems: ["The standby agent has not written its status."] };
  const problems = [];
  const checking = now - standby.mtimeMs < STANDBY_FRESH_MS;
  if (!checking) problems.push("The standby agent has not checked in for over two minutes.");
  for (const h of Array.isArray(standby.doc.health) ? standby.doc.health : []) problems.push(String(h).slice(0, 300));
  return { ok: problems.length === 0, checking, problems: problems.slice(0, 10) };
}

/**
 * The live copy, as the console shows it (doc/STANDBY.md): which server is
 * active, each database's copy and its lag, the app's build, and the last
 * switches. Only what the console needs; never a setting or an address.
 */
function standbyShape(standby, now = Date.now()) {
  const s = standby && standby.doc;
  if (!s) return null;
  const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  return {
    at: s.at || null,
    fresh: now - standby.mtimeMs < STANDBY_FRESH_MS,
    role: s.role === "active" ? "active" : "standby",
    main_reachable: s.main ? s.main.reachable !== false : null,
    databases: (s.databases || []).map((d) => ({
      db: String(d.db || ""),
      level: ["ok", "behind", "broken", "copying"].includes(d.level) ? d.level : "broken",
      says: String(d.says || ""),
      lag_seconds: num(d.lagSeconds),
      lag_bytes: num(d.lagBytes),
      tables_total: num(d.tablesTotal),
      tables_ready: num(d.tablesReady),
      deferred: num(d.deferred) || 0,
      stale: !!d.stale,
    })),
    app: s.app ? { up: !!s.app.up, commit: s.app.commit ? String(s.app.commit).slice(0, 12) : null, standby: s.app.standby === true } : null,
    build: s.build ? { built: s.build.built || null, building: s.build.building || null, failed: s.build.failed || null } : null,
    settings_error: s.settings && s.settings.error ? String(s.settings.error) : null,
    problems: (s.problems || []).map(String).slice(0, 10),
    history: (s.history || []).slice(-10).map((h) => ({ at: h.at || null, event: String(h.event || ""), ms: num(h.ms), reason: h.reason ? String(h.reason) : null })),
    switch: switchShape(s.switch),
  };
}

const VERDICTS = ["up", "down", "unknown"];

/** The switch's state (doc/STANDBY_RUNBOOK.md), for the console's Switch Over card. */
function switchShape(w) {
  if (!w || typeof w !== "object") return null;
  const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const str = (v) => (typeof v === "string" ? v : null);
  return {
    phase: ["normal", "holdoff", "standing_in"].includes(w.phase) ? w.phase : "normal",
    armed: w.armed === true,
    armed_why: str(w.armedWhy),
    incident: w.incident ? { deadline: str(w.incident.deadline), hold_minutes: num(w.incident.holdMinutes), down_since: str(w.incident.downSince) } : null,
    stand_in: w.standIn ? { since: str(w.standIn.since), reason: str(w.standIn.reason), return_at: str(w.standIn.returnAt), drill: w.standIn.drill === true } : null,
    reverse: ["none", "building", "in_step", "behind"].includes(w.reverse) ? w.reverse : null,
    observers: {
      watcher: VERDICTS.includes(w.observers && w.observers.watcher) ? w.observers.watcher : "unknown",
      edge: VERDICTS.includes(w.observers && w.observers.edge) ? w.observers.edge : "unknown",
    },
    last_drill: w.lastDrill ? { at: str(w.lastDrill.at), over_ms: num(w.lastDrill.overMs), back_ms: num(w.lastDrill.backMs) } : null,
    drills: { enabled: !!(w.drills && w.drills.enabled), next: w.drills ? str(w.drills.next) : null },
    last_error: w.lastError ? { at: str(w.lastError.at), action: str(w.lastError.action), error: String(w.lastError.error || "").slice(0, 300) } : null,
  };
}

/**
 * What the console shows. Pure apart from the reads above, so the shape is
 * the same in the tests as on the server.
 */
/** The last `n` outages from the watcher's file, newest first. Never throws. */
async function recentOutages(file = CFG.outagesFile, n = 20) {
  try {
    const fh = await fsp.open(file, "r");
    try {
      const { size } = await fh.stat();
      const len = Math.min(size, 64 * 1024);
      const buf = Buffer.alloc(len);
      await fh.read(buf, 0, len, size - len);
      const out = [];
      for (const l of buf.toString("utf8").split(String.fromCharCode(10)).reverse()) {
        if (out.length >= n) break;
        try {
          const o = JSON.parse(l);
          out.push({ key: String(o.key || ""), name: String(o.name || ""), from: o.from || null, to: o.to || null, fails: Number(o.fails) || 0, announced: !!o.announced, detail: o.detail ? String(o.detail).slice(0, 200) : null });
        } catch {
          // @silent:parse — the first line of the window may be cut in half.
        }
      }
      return out;
    } finally {
      await fh.close();
    }
  } catch {
    // @silent:storage — no outage recorded yet.
    return [];
  }
}

function shape({ watcher, agent, sets, documents, free, standby = null, outages = [], now = Date.now() }) {
  const w = watcher && watcher.doc;
  const a = agent && agent.doc;
  // The newer of the two: the test reported to the main server, or the one
  // waiting to be (pending_test is set when the main server could not be told).
  const tests = [a && a.pending_test, a && a.last_test].filter(Boolean);
  tests.sort((x, y) => String(y.finished_at || "").localeCompare(String(x.finished_at || "")));
  return {
    checked_at: new Date(now).toISOString(),
    main: w
      ? {
          checked_at: w.checked_at || null,
          fresh: now - watcher.mtimeMs < WATCHER_FRESH_MS,
          targets: (w.targets || []).map((t) => ({
            key: t.key,
            name: t.name,
            ok: !!t.ok,
            ms: typeof t.ms === "number" ? t.ms : null,
            detail: t.detail || null,
            down_since: t.down_since || null,
          })),
          // Audit 08/12, Infra 6: short outages and the watcher's own mail failure.
          recent_outages: outages,
          mail_error: w.mail_error ? { at: w.mail_error.at || null, alert: String(w.mail_error.alert || ""), error: String(w.mail_error.error || "").slice(0, 300) } : null,
        }
      : null,
    backups: {
      sets: sets === null ? null : sets.slice(0, 200),
      set_count: sets === null ? null : sets.length,
      latest: sets && sets.length ? sets.find((s) => s.status === "OK") || sets[0] : null,
      documents: documents === null ? null : documents.length,
      latest_document: documents && documents.length ? documents[documents.length - 1] : null,
      bytes_held: du.bytes,
      measured_at: du.at,
      free_bytes: free,
      agent: a
        ? {
            last_cycle_at: new Date(agent.mtimeMs).toISOString(),
            fresh: now - agent.mtimeMs < AGENT_FRESH_MS,
            last_report_at: a.last_report_at || null,
            pull_failures: a.pull_failures || 0,
            pull_failing_since: a.pull_failing_since || null,
          }
        : null,
    },
    restore_test: testSummary(tests[0]),
    standby: standbyShape(standby, now),
    // The switch buttons come with the controller (doc/STANDBY.md, PR 2).
    restore: { available: false },
  };
}

async function overview() {
  const [watcher, agent, standby, outages] = await Promise.all([readJson(CFG.watcherFile), readJson(CFG.agentState), readJson(CFG.standbyStatus), recentOutages()]);
  const sets = await heldSets().catch(() => null);
  const documents = await heldDocuments().catch(() => null);
  return shape({ watcher, agent, sets, documents, standby, outages, free: await freeBytes() });
}

/**
 * Monitoring · Performance, Ops Server: this server's processor, memory, disk
 * and network, judged by the levels the outside watcher last read from the
 * main server's Edit Targets (the defaults until it has).
 */
async function performanceView(window, now = Date.now()) {
  const [stats, history, watcher] = await Promise.all([readJson(CFG.hostStats), readJson(CFG.hostHistory), readJson(CFG.watcherFile)]);
  return hostPerf.fileServerView({
    stats,
    history: history && history.doc,
    targets: (watcher && watcher.doc && watcher.doc.server_targets) || null,
    window,
    now,
  });
}

/* ── Passes and one-time links ──────────────────────────────────────────── */

const USED_FILE = () => path.join(CFG.stateDir, "used-links.json");

async function usedLinks() {
  try {
    return JSON.parse(await fsp.readFile(USED_FILE(), "utf8"));
  } catch {
    return {};
  }
}

async function markUsed(jti, exp) {
  const used = await usedLinks();
  const now = Date.now() / 1000;
  for (const [k, e] of Object.entries(used)) if (e < now) delete used[k]; // expired links cannot be replayed anyway
  used[jti] = exp;
  await fsp.mkdir(CFG.stateDir, { recursive: true });
  const tmp = `${USED_FILE()}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(used));
  await fsp.rename(tmp, USED_FILE());
}

/**
 * Withdrawn passes. A pass cannot be recalled from a device, so the ops server
 * refuses passes ISSUED BEFORE a time it holds: per person (their id or their
 * email) or for everyone. Set from the ops server, since the main server may
 * be the thing that is down:
 *
 *   docker exec praxis-watch node watch.js --revoke owner@example.com
 *   docker exec praxis-watch node watch.js --revoke all
 *
 * The person signs in again (while the main server is up) for a new pass.
 */
const REVOKED_FILE = () => path.join(CFG.stateDir, "revoked.json");

async function revocations() {
  try {
    const r = JSON.parse(await fsp.readFile(REVOKED_FILE(), "utf8"));
    return { all: Number(r.all) || 0, subjects: r.subjects && typeof r.subjects === "object" ? r.subjects : {} };
  } catch {
    return { all: 0, subjects: {} };
  }
}

/** True when this pass was issued before a revocation that covers it. */
function revoked(payload, r) {
  const iat = Number(payload.iat) || 0;
  const cut = Math.max(r.all || 0, Number(r.subjects[payload.sub]) || 0, payload.email ? Number(r.subjects[String(payload.email).toLowerCase()]) || 0 : 0);
  return iat < cut;
}

async function revoke(who, now = Date.now()) {
  const r = await revocations();
  const at = Math.ceil(now / 1000);
  if (who === "all") r.all = at;
  else r.subjects[String(who).toLowerCase().includes("@") ? String(who).toLowerCase() : String(who)] = at;
  await fsp.mkdir(CFG.stateDir, { recursive: true });
  const tmp = `${REVOKED_FILE()}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(r));
  await fsp.rename(tmp, REVOKED_FILE());
  return r;
}

/** One redeem at a time, so two requests carrying one link cannot both pass the "unused" check. */
let redeemQueue = Promise.resolve();
function oneAtATime(fn) {
  const run = redeemQueue.then(fn, fn);
  redeemQueue = run.catch(() => {});
  return run;
}

/** A link: a pass of kind "link", short-lived and good for one redeem. */
function makeLink(identity, name, hours = LINK_HOURS) {
  const jti = crypto.randomBytes(12).toString("base64url");
  const { pass, expires_at } = passes.sign(identity, {
    sub: `link:${jti}`,
    name: name || "Emergency link",
    kind: "link",
    caps: ["ops.read"],
    ms: hours * 3_600_000,
  });
  return { url: `${CFG.publicUrl}/#/ops/server?link=${pass}`, expires_at };
}

/* ── HTTP ───────────────────────────────────────────────────────────────── */

/** Failed sign-ins per address, so a guessing loop is slowed down. */
const failures = new Map();
const FAIL_WINDOW_MS = 15 * 60_000;
const FAIL_LIMIT = 20;

function clientIp(req) {
  // Caddy is the only way in and sets X-Forwarded-For to the address it saw.
  const xff = String(req.headers["x-forwarded-for"] || "").split(",").map((s) => s.trim()).filter(Boolean);
  return xff.length ? xff[xff.length - 1] : req.socket.remoteAddress;
}

function limited(ip, now = Date.now()) {
  const f = failures.get(ip);
  return !!f && now - f.since < FAIL_WINDOW_MS && f.n >= FAIL_LIMIT;
}

function failed(ip, now = Date.now()) {
  const f = failures.get(ip);
  if (!f || now - f.since >= FAIL_WINDOW_MS) failures.set(ip, { since: now, n: 1 });
  else f.n += 1;
  if (failures.size > 10_000) failures.clear();
}

function send(res, status, body) {
  const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
  if (body === undefined) {
    res.writeHead(status, headers);
    return res.end();
  }
  res.writeHead(status, { ...headers, "Content-Type": "application/json; charset=utf-8" });
  return res.end(JSON.stringify(body));
}

const err = (code, message) => ({ error: { code, message } });

async function readBody(req, max = 8192) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > max) throw Object.assign(new Error("too large"), { status: 413 });
    chunks.push(c);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function handle(req, res) {
  const url = new URL(req.url, "http://watch");
  const p = url.pathname.replace(/\/+$/, "");

  if (p === "/watch/health" && (req.method === "GET" || req.method === "HEAD")) {
    const w = await readJson(CFG.watcherFile);
    return send(res, w && Date.now() - w.mtimeMs < WATCHER_FRESH_MS ? 204 : 503);
  }

  // The standby itself (audit of 08/12/2026, Infra 4):
  //   204  its agent checked in within two minutes and found nothing wrong
  //   200  it is checking, and lists what is wrong; the agent emails that
  //        itself (healthAlerts in agent.js), so the outside probe takes a
  //        200 as up and nobody gets the same news twice
  //   503  its agent has stopped checking in: the one thing it cannot email
  // Kept apart from /watch/health (the outside watcher), so neither hides the
  // other. The outside probe watches it (scripts/ops/outside-probe.js).
  if (p === "/watch/standby" && (req.method === "GET" || req.method === "HEAD")) {
    const v = standbyVerdict(await readJson(CFG.standbyStatus));
    if (v.ok) return send(res, 204);
    return send(res, v.checking ? 200 : 503, { ok: false, checking: v.checking, problems: v.problems });
  }

  // Which server is in charge (src/services/platform/standby/role.js): the
  // agent's signed note, passed on exactly as written. Public: it names no
  // address and means nothing without the key both servers hold. The main
  // server reads it every few seconds, so it costs one small file read.
  if (p === "/watch/role" && req.method === "GET") {
    const r = await readJson(CFG.standbyRole);
    if (!r) return send(res, 404, err("NO_ROLE", "The standby agent has not written a role note yet."));
    return send(res, 200, r.doc);
  }

  const ip = clientIp(req);
  if (limited(ip)) return send(res, 429, err("TOO_MANY_ATTEMPTS", "Too many failed attempts. Wait 15 minutes."));
  const identity = readKey();
  if (!identity) return send(res, 503, err("NO_KEY", "The ops server has no pass key yet, so it cannot check a pass."));

  if ((p === "/watch/overview" || p === "/watch/performance") && req.method === "GET") {
    const auth = String(req.headers.authorization || "");
    const presented = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
    if (!presented) return send(res, 401, err("PASS_REQUIRED", "Sign in to the console once while the main server is up, or use a link printed on the ops server."));
    const v = passes.verify(identity, presented);
    if (!v.ok || v.payload.kind !== "pass") {
      failed(ip);
      return send(res, 401, err("PASS_INVALID", v.reason === "expired" ? "This device's pass has expired." : "This pass is not valid on the ops server."));
    }
    if (revoked(v.payload, await revocations())) {
      return send(res, 401, err("PASS_INVALID", "This device's pass has been withdrawn. Sign in again while the main server is up."));
    }
    const data = p === "/watch/performance" ? await performanceView(url.searchParams.get("window") || "day") : await overview();
    data.pass = { name: v.payload.name, email: v.payload.email, expires_at: new Date(v.payload.exp * 1000).toISOString() };
    return send(res, 200, { data });
  }

  if (p === "/watch/redeem" && req.method === "POST") {
    let link = "";
    try {
      link = String(JSON.parse((await readBody(req)) || "{}").link || "");
    } catch (e) {
      return send(res, e.status || 400, err("BAD_REQUEST", "Send the link as JSON: { \"link\": \"...\" }."));
    }
    const v = passes.verify(identity, link);
    if (!v.ok || v.payload.kind !== "link") {
      failed(ip);
      return send(res, 401, err("LINK_INVALID", v.reason === "expired" ? "This link has expired. Ask for a new one." : "This link is not valid."));
    }
    if (revoked(v.payload, await revocations())) {
      return send(res, 401, err("LINK_INVALID", "This link has been withdrawn. Ask for a new one."));
    }
    const first = await oneAtATime(async () => {
      if ((await usedLinks())[v.payload.sub]) return false;
      await markUsed(v.payload.sub, v.payload.exp);
      return true;
    });
    if (!first) {
      failed(ip);
      return send(res, 401, err("LINK_USED", "This link has already been used. Ask for a new one."));
    }
    const issued = passes.sign(identity, {
      sub: v.payload.sub,
      name: v.payload.name,
      caps: v.payload.caps,
      ms: LINK_PASS_DAYS * passes.DAY_MS,
    });
    log("link redeemed", { name: v.payload.name, ip });
    return send(res, 200, { data: { pass: issued.pass, expires_at: issued.expires_at } });
  }

  if (p === "/watch/switch" && req.method === "POST") return switchRequest(req, res, identity, ip);

  return send(res, 404, err("NOT_FOUND", "Not found"));
}

/**
 * Switch Now / Switch Back Now (doc/STANDBY_RUNBOOK.md). Accepted only with:
 *
 *   a TOKEN   a ten-minute permission for exactly this action, issued to a
 *             person signed in with ops.restore by whichever server serves the
 *             console (POST /api/platform/ops/standby/token); or
 *   a LINK    the one-time "Switch now" link from a hold-off email (proof of the
 *             mailbox), together with this device's pass (proof of a sign-in);
 *             it can only switch over, and only until that hold-off ends.
 *
 * Either is good once. An accepted request is a file the standby agent picks up
 * within ten seconds; it decides again for itself (a switch back still needs the
 * main server to hold everything entered on the standby).
 */
async function switchRequest(req, res, identity, ip) {
  let b;
  try {
    b = JSON.parse((await readBody(req)) || "{}");
  } catch (e) {
    return send(res, e.status || 400, err("BAD_REQUEST", "Send JSON: { \"action\": \"switch-now\", \"token\": \"...\" }."));
  }
  const action = b.action;
  if (action !== "switch-now" && action !== "switch-back-now") return send(res, 400, err("BAD_ACTION", "The action must be switch-now or switch-back-now."));
  let who;
  let via;
  let once;
  let incident = null;
  if (b.token) {
    const v = passes.verify(identity, String(b.token));
    if (!v.ok || v.payload.kind !== "switch" || !(v.payload.caps || []).includes("ops.restore") || !(v.payload.caps || []).includes(`standby:${action}`)) {
      failed(ip);
      return send(res, 401, err("TOKEN_INVALID", v.reason === "expired" ? "This permission has expired. Press the button again." : "This permission does not allow that."));
    }
    who = v.payload.email || v.payload.name || v.payload.sub;
    via = "console";
    once = v.payload;
  } else if (b.link) {
    if (action !== "switch-now") return send(res, 400, err("BAD_ACTION", "A link from an email can only switch over."));
    const l = passes.verify(identity, String(b.link));
    if (!l.ok || l.payload.kind !== "switch-link") {
      failed(ip);
      return send(res, 401, err("LINK_INVALID", l.reason === "expired" ? "This link has expired: the hold-off it belonged to is over." : "This link is not valid."));
    }
    const auth = String(req.headers.authorization || "");
    const presented = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
    const v = passes.verify(identity, presented);
    if (!presented || !v.ok || v.payload.kind !== "pass" || revoked(v.payload, await revocations())) {
      failed(ip);
      return send(res, 401, err("PASS_REQUIRED", "Open the link on a device that has signed in to the console before (it holds a pass)."));
    }
    who = v.payload.email || v.payload.name || v.payload.sub;
    via = "email link";
    once = l.payload;
    incident = String(l.payload.sub).split(":")[2] || null;
  } else {
    return send(res, 401, err("TOKEN_REQUIRED", "A switch needs a permission from a signed-in session, or the link from the email."));
  }
  const first = await oneAtATime(async () => {
    if ((await usedLinks())[once.sub]) return false;
    await markUsed(once.sub, once.exp);
    return true;
  });
  if (!first) {
    failed(ip);
    return send(res, 401, err("ALREADY_USED", "This permission or link has already been used."));
  }
  const id = `${Date.now()}-${crypto.randomBytes(6).toString("hex")}`;
  await fsp.mkdir(CFG.requestsDir, { recursive: true });
  const tmp = path.join(CFG.requestsDir, `.${id}.tmp`);
  await fsp.writeFile(tmp, JSON.stringify({ action, by: who, via, incident, at: new Date().toISOString() }));
  await fsp.rename(tmp, path.join(CFG.requestsDir, `${id}.json`));
  log("switch requested", { action, by: who, via, ip });
  return send(res, 202, { data: { accepted: true, action, message: action === "switch-now" ? "Accepted. The standby server takes over within a minute." : "Accepted. The switch back starts within a minute, once the main server holds everything." } });
}

function start() {
  const server = http.createServer((req, res) => {
    handle(req, res).catch((e) => {
      log("request failed", { error: e.message });
      if (!res.headersSent) send(res, 500, err("WATCH_FAILED", "The watch service could not read its files."));
    });
  });
  server.requestTimeout = 15_000;
  server.listen(CFG.port, () => log(`watch service ${VERSION} on :${CFG.port}`));
  measure().catch(() => {});
  setInterval(() => measure().catch(() => {}), DU_EVERY_MS).unref();
  return server;
}

async function main() {
  const args = process.argv.slice(2);
  const rv = args.indexOf("--revoke");
  if (rv !== -1) {
    const who = args[rv + 1];
    if (!who) throw new Error('say whose passes to withdraw: an email, a person id, or "all"');
    await revoke(who);
    process.stdout.write(`Passes issued before now are refused for: ${who}
`);
    return;
  }
  const at = args.indexOf("--link");
  if (at !== -1) {
    const identity = readKey();
    if (!identity) throw new Error(`no pass key at ${CFG.keyFile}`);
    const name = args[at + 1] && !args[at + 1].startsWith("--") ? args[at + 1] : "Emergency link";
    const h = args.indexOf("--hours");
    const hours = h !== -1 ? Math.min(Math.max(Number(args[h + 1]) || LINK_HOURS, 1), 72) : LINK_HOURS;
    const { url, expires_at } = makeLink(identity, name, hours);
    process.stdout.write(`One-time link for ${name}, good until ${expires_at} (UTC), once:\n${url}\n`);
    return;
  }
  start();
}

if (require.main === module) {
  main().catch((e) => {
    log("stopped", { error: e.message });
    process.exit(1);
  });
}

module.exports = { recentOutages, revoke, revoked, revocations, shape, standbyShape, standbyVerdict, switchRequest, performanceView, testSummary, setTime, makeLink, handle, clientIp, limited, failed, CFG, WATCHER_FRESH_MS, AGENT_FRESH_MS, STANDBY_FRESH_MS };
