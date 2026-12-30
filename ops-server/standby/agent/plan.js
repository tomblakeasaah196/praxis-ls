/**
 * The standby agent's decisions, without any I/O, so the tests can pin them
 * (tests/unit/standby-agent.test.js). agent.js does the talking to databases,
 * Docker and mail; everything it DECIDES comes from here.
 */
"use strict";

/** Lagos is UTC+1 all year (no daylight saving). */
const LAGOS_OFFSET_MIN = 60;

function lagosParts(date = new Date()) {
  const t = new Date(date.getTime() + LAGOS_OFFSET_MIN * 60_000);
  return { hour: t.getUTCHours(), minute: t.getUTCMinutes(), weekday: t.getUTCDay(), iso: t.toISOString().slice(0, 16).replace("T", " ") };
}

/** KEY=VALUE lines into an object. Comments and blanks are skipped, quotes removed. */
function parseEnv(text) {
  const out = {};
  for (const raw of String(text || "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const m = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let v = m[2];
    // An unquoted value may carry a trailing "# comment" (the main .env does).
    if (/^(['"]).*\1$/.test(v)) v = v.slice(1, -1);
    else v = v.replace(/\s+#.*$/, "").trim();
    out[m[1]] = v;
  }
  return out;
}

/**
 * Does the call server for group calls run on the main server itself, as its
 * own container (doc/GROUP_CALLS_SERVER_SETUP.md)? Then it is lost with it.
 */
function ownCallServer(main) {
  return !main.SFU_INTERNAL_URL || /^https?:\/\/(sfu|localhost|127\.0\.0\.1)([:/]|$)/i.test(main.SFU_INTERNAL_URL);
}

/**
 * The settings the copy's app runs with: the main server's `.env`, with the
 * handful of values that must differ on this server put last (a later line
 * wins in an env file). `local` is this server's own file (its address, its
 * relay's name), never committed.
 *
 *   active=false  the copy: read-only, no jobs (STANDBY_MODE=true)
 *   active=true   standing in: a normal server
 */
function buildAppEnv(mainEnvText, local = {}, { active = false } = {}) {
  const main = parseEnv(mainEnvText);
  const overrides = {
    NODE_ENV: "production",
    // This server's own Postgres and Redis, by their compose service names
    // (the tenant registry already names the database host "postgres").
    DB_HOST: "postgres",
    TENANT_DB_HOST_DEFAULT: "postgres",
    REDIS_URL: `redis://:${main.REDIS_PASSWORD || ""}@redis:6379`,
    STANDBY_MODE: active ? "false" : "true",
    // The copy's own connections cannot write: a stray write would collide
    // with the rows replication brings. node-postgres reads PGOPTIONS for
    // every pool. Cleared when this server takes over.
    PGOPTIONS: active ? "" : "-c default_transaction_read_only=on",
    // Only the main server prepares databases to be copied; the way back is
    // set up by the agent itself (reverseSync).
    STANDBY_PUBLISH: "false",
    // The role note is for the MAIN server's processes. The copy's app must
    // never read it: it would take itself for the main server and stand down
    // the moment this server takes over (first drill, 4 Dec 2026, 5 minutes of
    // "dormant" for every user). The agent decides this app's role.
    STANDBY_ROLE_URL: "",
    // This server's relay first while it stands in; the main server's relay as
    // the TCP fallback (smartcomm.turn.service.js).
    TURN_HOST_OVERRIDE: local.STANDBY_TURN_HOST || "",
    TURN_HOST_BACKUP: local.MAIN_TURN_HOST || "",
    TURN_REALM: local.STANDBY_TURN_HOST || "",
    TURN_EXTERNAL_IP: local.OPS_PUBLIC_IP && local.OPS_PRIVATE_IP ? `${local.OPS_PUBLIC_IP}/${local.OPS_PRIVATE_IP}` : "",
    TURN_LISTENING_IP: "",
    TURN_TLS_PORT: "0",
    TURN_SECRET_SOURCE: "env",
    // A narrower relay range than the main server's: each port is a firewall
    // rule on this server's cloud network.
    TURN_MIN_PORT: local.STANDBY_TURN_MIN_PORT || "49152",
    TURN_MAX_PORT: local.STANDBY_TURN_MAX_PORT || "50151",
    // Group calls. The main server's own call server is lost with it, and none
    // runs here, so a stand-in offers one-to-one calls only. One that runs on
    // a machine of its own answers from here too, and keeps its keys.
    ...(ownCallServer(main) ? { SFU_API_KEY: "", SFU_API_SECRET: "" } : {}),
    // The probes and collectors of the main server have no twin here.
    UPTIME_PROBE_IN_PROCESS: "false",
    MONITOR_EXPECT_COLLECTOR: "false",
  };
  // Main's own line for a key set below is left out, so each key has ONE value
  // here rather than depending on which duplicate a reader keeps.
  const ours = new Set(Object.keys(overrides));
  const mainLines = String(mainEnvText || "").replace(/\r\n/g, "\n").split("\n")
    .filter((l) => {
      const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(l);
      return !(m && ours.has(m[1]));
    });
  const lines = [
    "# Written by the standby agent from the main server's settings. Do not edit:",
    "# it is rewritten whenever the main server's settings change (doc/STANDBY.md).",
    mainLines.join("\n").trimEnd(),
    "",
    "# ── this server's own values (standby agent) ──",
    ...Object.entries(overrides).map(([k, v]) => `${k}=${v}`),
    "",
  ];
  return lines.join("\n");
}

/** Published tables the copy is not receiving yet, and ones it lacks entirely. */
function tableGaps(published, subscribed, localTables) {
  const sub = new Set(subscribed);
  const have = new Set(localTables);
  const missing = published.filter((t) => !sub.has(t));
  return {
    toAdd: missing.filter((t) => have.has(t)),
    absent: missing.filter((t) => !have.has(t)),
  };
}

/**
 * One database's health, from what the agent measured:
 *   { subscribed, running, tablesTotal, tablesReady, lagSeconds, deferred, error }
 */
function dbHealth(m, { maxLagSeconds = 60 } = {}) {
  if (!m.exists) return { level: "copying", says: "being set up" };
  if (!m.subscribed) return { level: "broken", says: "not receiving changes (no subscription)" };
  if (m.tablesReady < m.tablesTotal) {
    return { level: "copying", says: `first copy: ${m.tablesReady} of ${m.tablesTotal} tables` };
  }
  if (!m.running) return { level: "broken", says: m.error ? `stopped: ${m.error}` : "stopped" };
  if (m.lagSeconds === null || m.lagSeconds === undefined) return { level: "behind", says: "lag not measured yet" };
  if (m.lagSeconds > maxLagSeconds) return { level: "behind", says: `${Math.round(m.lagSeconds)} s behind` };
  if (m.deferred > 0) return { level: "ok", says: `${m.deferred} schema change(s) waiting for their rows` };
  return { level: "ok", says: m.lagSeconds < 2 ? "up to the second" : `${Math.round(m.lagSeconds)} s behind` };
}

/**
 * Should the agent email? `prev` is its saved alert record, `bad` the list of
 * databases now not ok (copying does not count: a first copy is expected).
 * Mails once when a problem has lasted `afterMinutes`, again at most once a
 * day (`repeatMinutes`; owner, 8 Dec 2026: hourly reminders flooded the inbox),
 * and an all clear when it ends.
 */
function alertStep(prev = {}, bad = [], now = Date.now(), { afterMinutes = 3, repeatMinutes = 24 * 60 - 5 } = {}) {
  const since = prev.since ? Date.parse(prev.since) : null;
  if (!bad.length) {
    if (prev.mailed) return { send: "clear", next: {} };
    return { send: null, next: {} };
  }
  const start = since || now;
  const next = { since: new Date(start).toISOString(), mailed: prev.mailed || null, bad };
  if (now - start < afterMinutes * 60_000) return { send: null, next };
  const last = prev.mailed ? Date.parse(prev.mailed) : 0;
  if (!last || now - last >= repeatMinutes * 60_000) {
    return { send: last ? "repeat" : "first", next: { ...next, mailed: new Date(now).toISOString() } };
  }
  return { send: null, next };
}

/**
 * What is wrong with the standby ITSELF (audit of 08/12/2026, Infra 4): the
 * agent's own failures, which went to stdout only, and states shown only in
 * status.json. Each line is a sentence for the alert email; none is a fault in
 * the copy (alertStep's `bad` for the copy covers that).
 *
 * @returns {string[]} empty when the standby is well
 */
function healthProblems(state = {}, status = null, now = Date.now(), { switchErrorMinutes = 60 } = {}) {
  const out = [];
  if (state.cycleError) out.push(`The standby agent's check is failing: ${state.cycleError.error}`);
  if (state.switchError) out.push(`The automatic switch check is failing: ${state.switchError.error}`);
  const sw = state.switch || {};
  if (sw.lastError && now - Date.parse(sw.lastError.at) < switchErrorMinutes * 60_000) {
    out.push(`A switch step failed (${sw.lastError.action}): ${sw.lastError.error}`);
  }
  if (sw.armed && sw.armed.armed === false) {
    out.push(`Automatic switching is not armed: ${sw.armed.why || "the addresses do not go through Cloudflare to the two servers"}`);
  }
  const b = state.build || {};
  if (b.failed && b.failed !== b.built) out.push(`The standby app could not be built for ${String(b.failed).slice(0, 8)} (state/build.log)`);
  if (status && status.app && status.app.up === false) out.push(`The standby app is not answering${status.app.error ? `: ${status.app.error}` : ""}`);
  return out;
}

/**
 * Where each sequence must be set. On the copy, far ahead of anything used
 * (a replayed change's temporary rows must never collide with real ones);
 * when taking over, exactly past the highest value in its column.
 */
function sequenceTarget(maxInColumn, { margin = 0 } = {}) {
  const max = maxInColumn === null || maxInColumn === undefined ? 0 : Number(maxInColumn);
  if (max <= 0 && margin === 0) return { value: 1, isCalled: false };
  return { value: max + margin, isCalled: true };
}

/** Row counts that differ between two sides: [{ table, a, b }]. */
function countDiff(a, b) {
  const tables = new Set([...Object.keys(a), ...Object.keys(b)]);
  const out = [];
  for (const t of [...tables].sort()) {
    if (Number(a[t]) !== Number(b[t])) out.push({ table: t, a: a[t] ?? null, b: b[t] ?? null });
  }
  return out;
}

/** Safe as an unquoted Postgres identifier here (database, slot, subscription names). */
function plainIdent(s) {
  return typeof s === "string" && /^[a-z_][a-z0-9_]{0,62}$/.test(s);
}

function subName(db) {
  return `praxis_standby_${db}`.slice(0, 63);
}

/** The subscription on the MAIN server while it catches up from this one. */
function backName(db) {
  return `praxis_back_${db}`.slice(0, 63);
}

/**
 * The published app image for a commit (GitHub builds linux/arm64 beside the
 * main server's amd64 one, one tag per FULL commit id, since #706). Null when
 * the deploy did not say which full commit it is, or the two ids disagree:
 * then the agent builds from source as before.
 */
function appImageRef(repo, fullCommit, shortCommit) {
  const full = String(fullCommit || "").trim();
  const short = String(shortCommit || "").trim();
  if (!/^[0-9a-f]{40}$/.test(full) || !/^[0-9a-f]{7,40}$/.test(short) || !full.startsWith(short)) return null;
  if (!/^[a-z0-9][a-z0-9._/-]*[a-z0-9]$/.test(String(repo || ""))) return null;
  return `${repo}:${full}`;
}

/**
 * Is a pulled image the one asked for? `inspect` is `<revision label> <architecture>`.
 * A tag that exists only for amd64 (its arm64 build failed) is refused, never run
 * under emulation, and so is an image whose label names another commit.
 */
function pulledImageOk(inspect, fullCommit) {
  return String(inspect || "").trim() === `${fullCommit} arm64`;
}

module.exports = {
  appImageRef,
  pulledImageOk,
  lagosParts,
  parseEnv,
  buildAppEnv,
  tableGaps,
  dbHealth,
  alertStep,
  healthProblems,
  sequenceTarget,
  countDiff,
  plainIdent,
  subName,
  backName,
};
