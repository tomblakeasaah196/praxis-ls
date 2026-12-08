#!/usr/bin/env node
/**
 * Praxis LS backup agent: the ops server's half of the backups
 * (doc/OPS_PLATFORM_PLAN.md, PR 1, decisions 1 to 6).
 *
 * Runs in its own container on the ops server (ops-server/backup-agent/
 * docker-compose.yml). Every 30 minutes it:
 *
 *   1. PULLS every backup set and document chunk the main server still has,
 *      over HTTPS, verifying each file's sha256 before it counts;
 *   2. applies the LADDER to what it holds (6-hourly for 7 days, daily for
 *      90, monthly forever), with the same rules file the main server uses;
 *   3. copies on to GOOGLE DRIVE with rclone, and applies the ladder there;
 *   4. REPORTS to the main server what it and Drive hold, and the latest
 *      restore test, so the Backups screen and the alerts can see it.
 *
 * Every Sunday from 04:00 Lagos it restores the newest set into a scratch
 * Postgres, counts every table, and compares each count with the count taken
 * when the set was made (exactly; see backup-set.service.js for why exact).
 *
 * It never deletes on the main server and holds no credential for it beyond
 * the agent token, which is derived from the backup key it already has.
 *
 * Plain Node 20, no packages: the less there is to install here, the less
 * there is to break on the one machine that must work when the other is gone.
 */
"use strict";

const fs = require("fs");
const fsp = require("fs/promises");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { spawn } = require("child_process");
const { pipeline } = require("stream/promises");
const { Readable, Transform } = require("stream");

// The ladder rules, copied beside this file from src/services/platform/ so
// both servers apply the same ones. In the repo it is two directories up.
const ladder = (() => {
  for (const p of ["./backup-ladder.js", "../../src/services/platform/backup-ladder.js"]) {
    try {
      return require(p);
    } catch {
      /* try the next location */
    }
  }
  throw new Error("backup-ladder.js not found beside the agent");
})();

const mail = require("./mail.js");

const VERSION = "1.8.0";

// A document chunk: `docs-<set id>` (new documents) or `docs-<set id>-legacy`
// (the old layout's copies, archived on the main server).
const CHUNK_FILE = /^docs-\d{8}T\d{4}Z(-legacy)?\.tar\.age$/;

const CFG = {
  // The main server ITSELF, by a DNS-only name the standby switch never moves:
  // praxisls.com goes through Cloudflare's proxy (4 Dec 2026), so it would carry
  // every backup set through Cloudflare and, during a switch, point at this
  // server. main-server.praxisls.com is a grey-cloud A record to the main
  // server, which serves every *.praxisls.com name with its own certificate.
  mainUrl: (process.env.MAIN_URL || "https://main-server.praxisls.com").replace(/\/+$/, ""),
  dataDir: process.env.DATA_DIR || "/data",
  stateDir: process.env.STATE_DIR || "/state",
  keyFile: process.env.KEY_FILE || "/secrets/backup.key",
  // Google Drive. The secret rclone.conf is read-only, so rclone could never
  // keep the Google token it refreshes (it said so on every call: "Failed to
  // save config ... read-only file system"). It works on a private copy it may
  // write, seeded from the secret, and seeded again when the secret changes (a
  // new Drive sign-in). Never printed.
  rcloneSeed: process.env.RCLONE_CONFIG || "/secrets/rclone.conf",
  rcloneConf: process.env.RCLONE_WORKING_CONFIG || path.join(process.env.STATE_DIR || "/state", "rclone", "rclone.conf"),
  driveRemote: process.env.DRIVE_REMOTE || "gdrive:Praxis LS backups",
  // The ONE mail file for every ops-server component (/opt/praxis-ops/alerts.env).
  mailFile: process.env.MAIL_FILE || "/config/alerts.env",
  pullMinutes: Number(process.env.PULL_MINUTES || 30),
  testWeekday: Number(process.env.TEST_WEEKDAY ?? 0), // Sunday, Lagos
  testHour: Number(process.env.TEST_HOUR ?? 4), // 04:00 Lagos
  scratch: {
    host: process.env.SCRATCH_HOST || "scratch-db",
    port: Number(process.env.SCRATCH_PORT || 5432),
    user: process.env.SCRATCH_USER || "postgres",
    password: process.env.SCRATCH_PASSWORD || "",
  },
  // Memory for the index builds pg_restore runs (see restoreSessionOptions):
  // the FLOOR. Each database gets what its manifest says it needs, between
  // this and the cap (restoreMemoryFor).
  restoreMaintenanceWorkMem: process.env.RESTORE_MAINTENANCE_WORK_MEM || "512MB",
  // The most one restore may take, so the live copy beside it on this server
  // is never starved (owner, 8 Dec 2026: floor 512 MB, cap 4 GB).
  restoreMemoryCapMb: Number(process.env.RESTORE_MEMORY_CAP_MB) || 4096,
};

/**
 * The restore's own session settings, passed to pg_restore through PGOPTIONS.
 *
 * WHY (6 Dec 2026). Every restore test from set 20261206T0100Z failed with
 * "memory required is 65 MB, maintenance_work_mem is 64 MB": rebuilding a
 * pgvector IVFFlat index on SmartLS's embeddings, which refuses to build in
 * less memory than its lists need. The scratch database runs Postgres's
 * default of 64 MB. The backup was fine; the test could not prove it. A real
 * recovery would have hit the same wall at the same index, so the setting
 * belongs to the restore, not to the server: it is per session and is gone
 * when pg_restore exits.
 *
 * A value Postgres would refuse is replaced by the default rather than passed
 * through, so a typo in the environment cannot fail every test.
 *
 * Index builds run without parallel workers. A parallel build (pgvector's HNSW
 * among them) shares its memory through /dev/shm, which is 64 MB in a Docker
 * container, so a larger maintenance_work_mem would trade one failure for
 * "could not resize shared memory segment". One process, its own memory.
 */
function restoreSessionOptions(value = CFG.restoreMaintenanceWorkMem) {
  const mem = /^[0-9]{1,6}(kB|MB|GB)$/.test(String(value)) ? value : "512MB";
  return `-c maintenance_work_mem=${mem} -c max_parallel_maintenance_workers=0`;
}

/** "512MB", "1GB", "262144kB" as megabytes; null when it is not one of those. */
function megabytes(value) {
  const m = /^([0-9]{1,6})(kB|MB|GB)$/.exec(String(value));
  if (!m) return null;
  const n = Number(m[1]);
  return m[2] === "GB" ? n * 1024 : m[2] === "kB" ? Math.ceil(n / 1024) : n;
}

/**
 * How much memory one database's restore gets (owner, 8 Dec 2026: "size
 * itself"). The main server measured the database's biggest index and table
 * when it made the backup and wrote the answer into the manifest
 * (src/services/platform/restore-memory.js); this only keeps it between the
 * floor and the cap. A set made before that has no figure, so the size of
 * its dump stands in for it.
 * @returns {{ mb: number, why: string }}
 */
function restoreMemoryFor(db, dumpBytes = 0, { floorMb = megabytes(CFG.restoreMaintenanceWorkMem) || 512, capMb = CFG.restoreMemoryCapMb } = {}) {
  const clamp = (n) => Math.min(capMb, Math.max(floorMb, Math.ceil(Number(n) || 0)));
  const r = db && db.restore_memory;
  if (r && Number(r.mb) > 0) {
    const idx = r.largest && r.largest.index;
    const why = idx && idx.name
      ? `sized from its biggest index, ${idx.name} on ${idx.table} (${Math.ceil(Number(idx.bytes) / 1048576)} MB)`
      : "sized from the backup";
    return { mb: clamp(r.mb), why };
  }
  return { mb: clamp(Number(dumpBytes) / 1048576), why: "sized from its dump, an older backup with no measurement" };
}

/**
 * What Postgres said it needed, from an "out of memory for this index" error:
 * "memory required is 65 MB, maintenance_work_mem is 64 MB". Null otherwise.
 */
function memoryRequiredMb(problems) {
  for (const p of problems || []) {
    const m = /memory required is (\d+) MB/i.exec(p.error || p);
    if (m) return Number(m[1]);
  }
  return null;
}

/* ── small helpers ───────────────────────────────────────────────────────── */

function log(msg, extra) {
  const line = { t: new Date().toISOString(), msg, ...(extra || {}) };
  process.stdout.write(JSON.stringify(line) + "\n");
}

function readKey() {
  let text;
  try {
    text = fs.readFileSync(CFG.keyFile, "utf8");
  } catch {
    return null;
  }
  const m = /AGE-SECRET-KEY-1[QPZRY9X8GF2TVDW0S3JN54KHCE6MUA7L]{58}/.exec(text);
  return m ? m[0] : null;
}

/** The same derivation as backup-crypto.agentToken on the main server. */
function agentToken(identity) {
  return crypto.createHmac("sha256", identity).update("praxis-backup-agent:v1").digest("hex");
}

function run(bin, args, { input = null, env = {}, capture = true } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, {
      env: { ...process.env, ...env },
      stdio: [input ? "pipe" : "ignore", capture ? "pipe" : "ignore", "pipe"],
    });
    let out = "";
    let err = "";
    if (capture) child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err = (err + d).slice(-20000)));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, out, err }));
    if (input) {
      input.on("error", reject);
      input.pipe(child.stdin);
    }
  });
}

async function sha256File(file) {
  const h = crypto.createHash("sha256");
  await pipeline(fs.createReadStream(file), h);
  return h.digest("hex");
}

async function exists(p) {
  try {
    await fsp.access(p);
    return true;
  } catch {
    return false;
  }
}

async function readState() {
  try {
    return JSON.parse(await fsp.readFile(path.join(CFG.stateDir, "state.json"), "utf8"));
  } catch {
    return {};
  }
}

async function writeState(state) {
  await fsp.mkdir(CFG.stateDir, { recursive: true });
  const tmp = path.join(CFG.stateDir, "state.json.partial");
  await fsp.writeFile(tmp, JSON.stringify(state, null, 2));
  await fsp.rename(tmp, path.join(CFG.stateDir, "state.json"));
}

async function api(method, route, token, body) {
  const res = await fetch(`${CFG.mainUrl}/api/platform/backup-agent${route}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`${method} ${route}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  return (await res.json()).data;
}

/* ── 1. pull ─────────────────────────────────────────────────────────────── */

/* Large downloads (3 Dec 2026: a 2 GB chunk was cut off at 96% when a deploy
 * restarted the main server's API mid-stream).
 *
 *   - A STALL timeout, not a total one: a 2 GB file may rightly take an hour,
 *     but two minutes with no bytes at all means the connection is dead.
 *   - Retries inside one pull, each resuming from the .partial file with a
 *     Range request, after 15 s, 1 min and 3 min.
 *   - A full answer (200) to a Range request truncates the file and starts it
 *     again; a 206 that does not start where the file ends does the same. Bytes
 *     are only ever appended where the server said they belong, so the sha256
 *     check is the last guard, not the only one.
 */
const STALL_MS = Number(process.env.DOWNLOAD_STALL_MS || 120_000);
const RETRY_WAITS_MS = String(process.env.DOWNLOAD_RETRY_WAITS_MS || "15000,60000,180000")
  .split(",")
  .map(Number);

function downloadError(message, { retry = true } = {}) {
  const e = new Error(message);
  e.retry = retry;
  return e;
}

/** What went wrong, in words the Backups screen can show. */
function plainReason(err) {
  const m = String((err && (err.message || err.cause?.message)) || err || "");
  if (/stalled/i.test(m)) return `no data arrived for ${Math.round(STALL_MS / 60_000)} minutes`;
  if (/terminated|ECONNRESET|socket hang up|other side closed|aborted|ended early/i.test(m)) {
    return "the connection was cut part-way";
  }
  if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ETIMEDOUT|fetch failed/i.test(m)) return "the main server could not be reached";
  return m.slice(0, 200);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** One attempt. Resolves { restart: true } when the file must start again. */
async function fetchOnce(token, rel, part) {
  let have = 0;
  try {
    have = (await fsp.stat(part)).size;
  } catch {
    have = 0;
  }
  const ac = new AbortController();
  let timer = null;
  const arm = () => {
    clearTimeout(timer);
    timer = setTimeout(() => ac.abort(new Error("stalled")), STALL_MS);
  };
  arm();
  try {
    const res = await fetch(`${CFG.mainUrl}/api/platform/backup-agent/file?path=${encodeURIComponent(rel)}`, {
      headers: { Authorization: `Bearer ${token}`, ...(have ? { Range: `bytes=${have}-` } : {}) },
      signal: ac.signal,
    });
    if (!res.ok) {
      // Nothing more is read from an answer that is not the file: let the
      // connection go now rather than when the body is garbage-collected.
      await res.body?.cancel().catch(() => {});
    }
    if (res.status === 416) {
      // A partial file exactly as long as the file is the whole file: a run
      // stopped between the last byte and the checksum. Keep it.
      const total = /^bytes \*\/(\d+)$/.exec(res.headers.get("content-range") || "");
      if (total && Number(total[1]) === have) return { restart: false };
      // Otherwise our partial file is longer than the file itself: start again.
      await fsp.rm(part, { force: true });
      return { restart: true };
    }
    if (res.status === 404) throw downloadError("no longer offered by the main server", { retry: false });
    if (res.status === 401 || res.status === 403) throw downloadError("the main server refused the backup key", { retry: false });
    if (!res.ok) throw downloadError(`the main server answered ${res.status}`);

    let flags = "w";
    if (res.status === 206) {
      const m = /^bytes (\d+)-/.exec(res.headers.get("content-range") || "");
      if (!m || Number(m[1]) !== have) {
        await res.body.cancel().catch(() => {});
        await fsp.rm(part, { force: true });
        return { restart: true };
      }
      flags = "a";
    } else if (have) {
      log("the main server sent the whole file; starting it again", { file: rel, had_bytes: have });
    }

    const expected = Number(res.headers.get("content-length"));
    let got = 0;
    const tap = new Transform({
      transform(chunk, _enc, cb) {
        arm();
        got += chunk.length;
        cb(null, chunk);
      },
    });
    await pipeline(Readable.fromWeb(res.body), tap, fs.createWriteStream(part, { flags, mode: 0o600 }));
    if (Number.isFinite(expected) && expected > 0 && got !== expected) {
      throw downloadError("the download ended early");
    }
    return { restart: false };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Download one file, resuming a partial download, and keep it only if its
 * sha256 matches what the main server recorded. A file that does not match is
 * deleted and fetched again next time; it is never counted as held.
 */
async function fetchFile(token, rel, sha256) {
  const dest = path.join(CFG.dataDir, ...rel.split("/"));
  if (await exists(dest)) return { rel, fetched: false };
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  const part = `${dest}.partial`;

  let restarts = 0;
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await fetchOnce(token, rel, part);
      if (r.restart) {
        if (++restarts > 2) throw downloadError("the file kept changing size on the main server", { retry: false });
        attempt--;
        continue;
      }
      break;
    } catch (err) {
      const reason = plainReason(err);
      if (err.retry === false || attempt >= RETRY_WAITS_MS.length) {
        let have = 0;
        try {
          have = (await fsp.stat(part)).size;
        } catch {
          have = 0;
        }
        const kept = have ? `; ${(have / 1024 ** 3).toFixed(2)} GB kept, the next pull resumes from there` : "";
        throw new Error(`${reason}${err.retry === false ? "" : ` (${attempt + 1} tries)`}${kept}`);
      }
      log("download interrupted, resuming", { file: rel, reason, wait_s: RETRY_WAITS_MS[attempt] / 1000 });
      await sleep(RETRY_WAITS_MS[attempt]);
    }
  }

  if (sha256) {
    const got = await sha256File(part);
    if (got !== sha256) {
      await fsp.rm(part, { force: true });
      throw new Error("the downloaded file did not match its checksum and was discarded; it is fetched again");
    }
  }
  await fsp.rename(part, dest);
  return { rel, fetched: true };
}

/* ── one run at a time ───────────────────────────────────────────────────── */

/**
 * Two runs at once (the container's 30-minute cycle and a hand-started
 * `--once`, 3 Dec 2026) wrote the same .partial file from two connections,
 * each truncating what the other had. A lock file in the state folder now lets
 * only one run work.
 *
 * The holder proves it is alive by touching the file every minute; a lock
 * untouched for 5 minutes belongs to a run that has gone and is taken over.
 * (The first version asked "is that process id alive?", and in a container
 * the answer is always yes: every run is process 1 of its own container, so a
 * run killed by a deploy left a lock that blocked every run for 12 hours.)
 * Each lock carries a random token, and a run removes or touches only its own.
 */
const LOCK_FILE = () => path.join(CFG.stateDir, "agent.lock");
const LOCK_STALE_MS = Number(process.env.AGENT_LOCK_STALE_MS || 5 * 60_000);
const LOCK_BEAT_MS = Number(process.env.AGENT_LOCK_BEAT_MS || 60_000);

let heldLock = null; // { token, timer } while this process holds the lock

function lockToken(text) {
  try {
    return JSON.parse(text).token || null;
  } catch {
    return null; // an empty or half-written lock has no owner to compare
  }
}

async function lockIsStale() {
  try {
    return Date.now() - (await fsp.stat(LOCK_FILE())).mtimeMs > LOCK_STALE_MS;
  } catch (err) {
    if (err.code === "ENOENT") return true;
    throw err;
  }
}

async function touchLock() {
  if (!heldLock) return;
  const text = await fsp.readFile(LOCK_FILE(), "utf8").catch(() => "");
  if (lockToken(text) !== heldLock.token) return;
  const now = new Date();
  await fsp.utimes(LOCK_FILE(), now, now).catch(() => {});
}

async function acquireLock() {
  await fsp.mkdir(CFG.stateDir, { recursive: true });
  const token = crypto.randomBytes(12).toString("hex");
  const body = JSON.stringify({ token, host: os.hostname(), pid: process.pid, at: new Date().toISOString() });
  for (let i = 0; i < 3; i++) {
    try {
      await fsp.writeFile(LOCK_FILE(), body, { flag: "wx", mode: 0o600 });
      const timer = setInterval(() => touchLock().catch(() => {}), LOCK_BEAT_MS);
      timer.unref();
      heldLock = { token, timer };
      return true;
    } catch (err) {
      if (err.code !== "EEXIST") throw err;
      const seen = await fsp.readFile(LOCK_FILE(), "utf8").catch(() => "");
      if (!(await lockIsStale())) return false;
      // Take the stale lock over by moving it aside: of two runs doing this at
      // once only one rename finds the file. If what was moved is not the
      // stale lock we read, another run took it over first: put theirs back.
      const aside = `${LOCK_FILE()}.stale-${token}`;
      try {
        await fsp.rename(LOCK_FILE(), aside);
      } catch (e) {
        if (e.code === "ENOENT") continue;
        throw e;
      }
      const moved = await fsp.readFile(aside, "utf8").catch(() => "");
      if (moved !== seen) {
        await fsp.link(aside, LOCK_FILE()).catch(() => {});
        await fsp.rm(aside, { force: true });
        return false;
      }
      log("took over a lock left by a run that stopped", { left_by: lockToken(seen) ? JSON.parse(seen).host : "unknown" });
      await fsp.rm(aside, { force: true });
    }
  }
  return false;
}

async function releaseLock() {
  if (!heldLock) return;
  const { token, timer } = heldLock;
  clearInterval(timer);
  heldLock = null;
  const text = await fsp.readFile(LOCK_FILE(), "utf8").catch(() => "");
  if (lockToken(text) === token) await fsp.rm(LOCK_FILE(), { force: true });
}

/** On `docker stop` (every deploy): give the lock back before going. */
function releaseLockSync() {
  if (!heldLock) return;
  try {
    if (lockToken(fs.readFileSync(LOCK_FILE(), "utf8")) === heldLock.token) fs.rmSync(LOCK_FILE(), { force: true });
  } catch {
    /* already gone: nothing to give back */
  }
  heldLock = null;
}

/** Resolves true when this run did the cycle, false when another run held the lock. */
async function lockedCycle(opts) {
  if (!(await acquireLock())) {
    log("another run of the agent is working; this one does nothing");
    return false;
  }
  try {
    await cycle(opts);
  } finally {
    await releaseLock();
  }
  return true;
}


// What the main server offered on the last pull, so the clean-up below never
// removes a half-downloaded set that can still be finished.
const state_ = { offered: null };

async function pull(token) {
  const cat = await api("GET", "/catalogue", token);
  let fetched = 0;
  const errors = [];
  // A set the ladder would remove the moment it landed is not fetched at all.
  // Without this, every pull downloaded the main server's older sets again,
  // and the ladder deleted them again, every 30 minutes (dry run, 3 Dec 2026).
  const expired = new Set(
    ladder.applyLadder(cat.sets.map((s) => ({ id: s.set_id, tier: s.tier }))).remove.map((s) => s.id),
  );
  for (const s of cat.sets) {
    if (expired.has(s.set_id)) continue;
    const dir = path.join(CFG.dataDir, "sets", s.tier, s.set_id);
    if (await exists(path.join(dir, ".complete"))) continue;
    try {
      for (const f of s.files) {
        const r = await fetchFile(token, f.path, f.sha256);
        if (r.fetched) fetched++;
      }
      await fsp.writeFile(
        path.join(dir, ".complete"),
        JSON.stringify({ set_id: s.set_id, tier: s.tier, status: s.status, files: s.files, received_at: new Date().toISOString() }),
      );
      log("set received", { set: s.set_id, tier: s.tier, files: s.files.length });
    } catch (err) {
      errors.push(`${s.set_id}: ${err.message}`);
      log("set download failed", { set: s.set_id, error: err.message });
    }
  }
  state_.offered = cat.sets.map((s) => s.set_id).concat(cat.documents.map((c) => c.chunk_id));
  for (const c of cat.documents) {
    try {
      const r = await fetchFile(token, c.path, c.sha256);
      if (r.fetched) {
        fetched++;
        log("documents received", { chunk: c.chunk_id, files: c.files });
      }
    } catch (err) {
      errors.push(`${c.chunk_id}: ${err.message}`);
      log("documents download failed", { chunk: c.chunk_id, reason: err.message });
    }
  }
  return { fetched, errors };
}

/* ── 2. the ladder here ──────────────────────────────────────────────────── */

/**
 * The complete sets on this disk. A tier folder that does not exist yet holds
 * nothing; any OTHER read error throws, because an unreadable disk reported as
 * "holds nothing" would tell the main server every copy here was lost.
 */
async function heldSets() {
  const out = [];
  for (const tier of ladder.TIERS) {
    let ids = [];
    try {
      ids = await fsp.readdir(path.join(CFG.dataDir, "sets", tier));
    } catch (err) {
      if (err.code === "ENOENT") continue;
      throw err;
    }
    for (const id of ids) {
      const dir = path.join(CFG.dataDir, "sets", tier, id);
      if (!ladder.isSetId(id)) continue;
      let marker = null;
      try {
        marker = JSON.parse(await fsp.readFile(path.join(dir, ".complete"), "utf8"));
      } catch {
        continue; // not complete
      }
      // Sets received before status was recorded were complete sets.
      out.push({ id, tier, dir, status: marker.status || "OK" });
    }
  }
  return out.sort((a, b) => (a.id < b.id ? -1 : 1));
}

/** The document chunks on this disk; throws on a read error (see heldSets). */
async function heldChunks() {
  try {
    return (await fsp.readdir(path.join(CFG.dataDir, "documents")))
      .filter((f) => CHUNK_FILE.test(f))
      .map((f) => f.replace(/\.tar\.age$/, ""))
      .sort();
  } catch (err) {
    if (err.code === "ENOENT") return [];
    throw err;
  }
}

/** A list, or null with the reason recorded, when it cannot be read. */
async function listOrNull(fn, what, errors) {
  try {
    return await fn();
  } catch (err) {
    errors.push(`could not list ${what}: ${err.message}`);
    return null;
  }
}

async function pruneHere(now = new Date()) {
  const { remove } = ladder.applyLadder(await heldSets(), { now });
  for (const s of remove) {
    await fsp.rm(s.dir, { recursive: true, force: true });
    log("set removed by the ladder", { set: s.id, tier: s.tier });
  }
  await cleanHalfDownloads(now);
  return remove.map((s) => s.id);
}

/**
 * A set the main server let go of before every file arrived can never be
 * finished. Once it is 2 days old and no longer on offer, its partial
 * directory goes, and so does any partial document chunk. Never while the
 * main server still offers it (the next pull may finish it), and never when
 * this pull could not see what is on offer.
 */
async function cleanHalfDownloads(now = new Date()) {
  if (!state_.offered) return;
  const offered = new Set(state_.offered);
  const old = (id) => {
    const at = ladder.setIdToDate(id.replace(/^docs-/, "").replace(/-legacy$/, ""));
    return at && now.getTime() - at.getTime() > 2 * 86_400_000;
  };
  for (const tier of ladder.TIERS) {
    let ids = [];
    try {
      ids = await fsp.readdir(path.join(CFG.dataDir, "sets", tier));
    } catch {
      continue;
    }
    for (const id of ids) {
      const dir = path.join(CFG.dataDir, "sets", tier, id);
      if ((await exists(path.join(dir, ".complete"))) || offered.has(id) || !old(id)) continue;
      await fsp.rm(dir, { recursive: true, force: true });
      log("half-downloaded set removed", { set: id });
    }
  }
  let files = [];
  try {
    files = await fsp.readdir(path.join(CFG.dataDir, "documents"));
  } catch {
    return;
  }
  for (const f of files) {
    if (!f.endsWith(".partial")) continue;
    const id = f.replace(/\.tar\.age\.partial$/, "");
    if (offered.has(id) || !old(id)) continue;
    await fsp.rm(path.join(CFG.dataDir, "documents", f), { force: true });
    log("half-downloaded documents removed", { chunk: id });
  }
}

async function duBytes(dir) {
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
      else if (e.isFile()) n += (await fsp.stat(full)).size;
    }
  }
  await walk(dir);
  return n;
}

/* ── 3. Google Drive ─────────────────────────────────────────────────────── */

/**
 * The copy of rclone.conf rclone may write (CFG.rcloneConf), from the secret
 * (CFG.rcloneSeed): made on the first run, and made again only when the secret
 * itself changes, so the token rclone refreshes survives restarts. Private:
 * the folder 700, the file 600. False when Drive is not set up here.
 */
async function ensureRcloneConf() {
  let seed;
  try {
    seed = await fsp.readFile(CFG.rcloneSeed);
  } catch (err) {
    if (err.code === "ENOENT") return false;
    throw err;
  }
  const dir = path.dirname(CFG.rcloneConf);
  await fsp.mkdir(dir, { recursive: true, mode: 0o700 });
  await fsp.chmod(dir, 0o700);
  const seedHash = crypto.createHash("sha256").update(seed).digest("hex");
  const markFile = path.join(dir, "seeded-from.sha256");
  const mark = await fsp.readFile(markFile, "utf8").then((t) => t.trim(), (err) => {
    if (err.code === "ENOENT") return "";
    throw err;
  });
  const have = await fsp.access(CFG.rcloneConf).then(() => true, () => false);
  if (!have || mark !== seedHash) {
    await fsp.writeFile(`${CFG.rcloneConf}.partial`, seed, { mode: 0o600 });
    await fsp.rename(`${CFG.rcloneConf}.partial`, CFG.rcloneConf);
    await fsp.writeFile(markFile, `${seedHash}\n`, { mode: 0o600 });
    log("Google Drive settings copied for rclone", { why: have ? "the secret changed (a new sign-in)" : "first run" });
  }
  await fsp.chmod(CFG.rcloneConf, 0o600);
  return true;
}

async function driveConfigured() {
  if (!(await ensureRcloneConf())) return false;
  const conf = await fsp.readFile(CFG.rcloneConf, "utf8");
  const remote = CFG.driveRemote.split(":")[0];
  return conf.includes(`[${remote}]`) && /token\s*=/.test(conf);
}

function rclone(args) {
  return run("rclone", ["--config", CFG.rcloneConf, ...args]);
}

/**
 * What Drive answered, from rclone's output: the reason a file failed, never
 * rclone's own notices, and never a count. On 4 Dec 2026 the last line was
 * "Failed to save config" and hid "The user's Drive storage quota has been
 * exceeded" for hours.
 */
function driveAnswer(stderr) {
  const lines = String(stderr || "")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !/Failed to save config/i.test(l));
  const failed = lines.filter((l) => /Failed to copy:/i.test(l)).pop();
  const pick = failed || lines.filter((l) => /\bERROR\b/.test(l)).pop() || lines.pop() || "rclone failed without saying why";
  return pick
    .replace(/^.*?Failed to copy:\s*/i, "")
    .replace(/^\d{4}\/\d\d\/\d\d \d\d:\d\d:\d\d\s+\w+\s*:\s*/, "")
    .slice(0, 300);
}

/** Drive refuses for lack of space on its Google account. */
function isDriveFull(text) {
  return /storageQuotaExceeded|storage quota has been exceeded|quota.*exceeded/i.test(String(text || ""));
}

/** `rclone about` as { total, used, free, trashed }, the words it printed. */
function parseAbout(text) {
  const out = {};
  for (const line of String(text || "").split("\n")) {
    const m = /^\s*(Total|Used|Free|Trashed):\s*(.+?)\s*$/.exec(line);
    if (m) out[m[1].toLowerCase()] = m[2];
  }
  return out;
}

/**
 * The two uploads, every cycle: the WHOLE sets and documents folders, by
 * "copy", which sends whatever Drive lacks or holds at another size and never
 * deletes. So when Drive takes uploads again (space freed, a subscription
 * renewed) the next cycle catches up on every set and document chunk this
 * server still holds, without anyone touching it, and finishes a set left
 * half-copied. No age filter, ever: that would leave a gap after an outage.
 */
function driveCopyArgs(dataDir, remote, skipSets = []) {
  return ["sets", "documents"].map((sub) => [
    "copy",
    path.join(dataDir, sub),
    `${remote}/${sub}`,
    "--exclude",
    "*.partial",
    "--exclude",
    ".complete",
    // Sets this server still holds that Drive's retention does not keep (a
    // daily older than 30 days, a monthly older than 12 months), named one by
    // one: otherwise each cycle would upload again what retention removed.
    ...(sub === "sets" ? skipSets.flatMap((s) => ["--exclude", `/${s.tier}/${s.id}/**`]) : []),
    "--transfers",
    "2",
  ]);
}

/** Sets held here that Drive's retention would not keep, judged with what Drive holds. */
function setsDriveDoesNotKeep(local, onDrive, now = new Date()) {
  const all = new Map();
  for (const s of [...(onDrive || []), ...local]) all.set(s.id, { id: s.id, tier: s.tier });
  const plan = driveRetentionPlan([...all.values()], [], { now, maxShare: 1 });
  if (plan.stopped) return [];
  const keep = new Set(plan.keep.map((s) => s.id));
  return local.filter((s) => !keep.has(s.id)).map((s) => ({ id: s.id, tier: s.tier }));
}

/* ── Drive retention (owner, 4 Dec 2026) ────────────────────────────────── */

/**
 * WHAT DRIVE KEEPS: every set of the last 30 days, plus one set a month for 12
 * months (the month's monthly set, or its first set when it has none). Drive
 * only: the ops server's ladder and R2 are never touched from here.
 *
 * Documents are chunks shared between sets, and a restore of any set replays
 * every chunk up to it, in order (backup-set.service.js). So a chunk is needed
 * by every kept set made at or after it, and goes only when no kept set is.
 */
const DRIVE_KEEP_DAYS = 30;
const DRIVE_KEEP_MONTHS = 12;
// The plan stops, and says so, instead of removing more than this share of the
// sets on Drive in one go: a clock gone wrong, or a listing that read badly,
// must never empty Drive.
const DRIVE_MAX_REMOVE_SHARE = Number(process.env.DRIVE_MAX_REMOVE_SHARE || 0.5);

const DRIVE_SET_DIR = /^sets\/(6h|daily|monthly)\/\d{8}T\d{4}Z(\/[A-Za-z0-9_.-]+)*$/;
const DRIVE_CHUNK = /^documents\/docs-\d{8}T\d{4}Z(-legacy)?\.tar\.age$/;

/** `YYYY-MM`, `n` Lagos months before `month`. */
function monthsBefore(month, n) {
  const [y, m] = month.split("-").map(Number);
  const total = y * 12 + (m - 1) - n;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}`;
}

/**
 * The plan, from what Drive holds: { keep, remove, removeChunks, stopped }.
 * Pure. Anything it cannot read (a name that is not a set id or a chunk) is
 * kept: removing what we could not read is the one mistake retention must
 * never make.
 */
function driveRetentionPlan(sets, chunks, { now = new Date(), maxShare = DRIVE_MAX_REMOVE_SHARE } = {}) {
  const nowMs = new Date(now).getTime();
  const oldestMonth = monthsBefore(ladder.lagosMonth(now), DRIVE_KEEP_MONTHS - 1);
  const keep = new Map();
  const readable = [];
  for (const s of sets) {
    const at = ladder.setIdToDate(s.id);
    if (!at) keep.set(s.id, s);
    else readable.push({ ...s, at });
  }
  // The last 30 days, whole.
  for (const s of readable) if (nowMs - s.at.getTime() <= DRIVE_KEEP_DAYS * 86_400_000) keep.set(s.id, s);
  // One a month for 12 months: the monthly set, else the month's first set.
  const byMonth = new Map();
  for (const s of readable) {
    const month = ladder.lagosMonth(s.at);
    if (month < oldestMonth) continue;
    if (!byMonth.has(month)) byMonth.set(month, []);
    byMonth.get(month).push(s);
  }
  for (const list of byMonth.values()) {
    list.sort((a, b) => a.id.localeCompare(b.id));
    const pick = list.find((s) => s.tier === "monthly") || list[0];
    keep.set(pick.id, pick);
  }
  const plain = (s) => ({ id: s.id, tier: s.tier });
  const remove = readable.filter((s) => !keep.has(s.id)).map(plain);
  const keptIds = [...keep.keys()].filter((id) => ladder.isSetId(id)).sort();
  const removeChunks = (chunks || []).filter((c) => {
    const m = /^docs-(\d{8}T\d{4}Z)(-legacy)?$/.exec(c);
    if (!m) return false; // not a chunk name we can read: kept
    // Needed by every kept set made at or after it; a chunk newer than every
    // kept set belongs to a set still on its way, and is kept too.
    return keptIds.length > 0 && !keptIds.some((id) => id >= m[1]) && m[1] < keptIds[0];
  });
  const plan = { keep: [...keep.values()].map(plain), remove, removeChunks, stopped: null };
  if (!keep.size && sets.length) plan.stopped = "it would remove every set on Drive";
  else if (sets.length && remove.length > maxShare * sets.length) {
    plan.stopped = `it would remove ${remove.length} of the ${sets.length} sets on Drive, more than ${Math.round(maxShare * 100)}%`;
  }
  if (plan.stopped) {
    plan.remove = [];
    plan.removeChunks = [];
  }
  return plan;
}

/**
 * The ONE way anything on Drive is removed: a path inside the backup folder
 * (CFG.driveRemote, which must name a folder, never the account's top), and
 * only a set's own files and folders or a document chunk. The account holds
 * the owner's own files too; nothing else can ever be named here.
 */
function drivePath(rel, kind) {
  const remote = String(CFG.driveRemote || "");
  const colon = remote.indexOf(":");
  const folder = colon > 0 ? remote.slice(colon + 1).replace(/^\/+|\/+$/g, "") : "";
  if (!folder) throw new Error(`refusing to remove anything: DRIVE_REMOTE "${remote}" names no backup folder`);
  const p = String(rel || "");
  if (p.split("/").some((seg) => !seg || seg === "." || seg === "..")) throw new Error(`refusing to remove ${p}: not a plain path`);
  const ok = kind === "chunk" ? DRIVE_CHUNK.test(p) : DRIVE_SET_DIR.test(p);
  if (!ok) throw new Error(`refusing to remove ${p}: not a backup set or document chunk`);
  return `${remote.replace(/\/+$/, "")}/${p}`;
}

/** Remove one set from Drive: each of its files by name, then its empty folders. No purge. */
async function removeSetFromDrive(tier, id) {
  const dir = `sets/${tier}/${id}`;
  const base = drivePath(dir, "set");
  const files = await rclone(["lsf", "-R", "--files-only", base]);
  if (files.code !== 0) throw new Error(`list ${dir}: ${driveAnswer(files.err)}`);
  for (const f of files.out.split("\n").map((l) => l.trim()).filter(Boolean)) {
    const r = await rclone(["deletefile", drivePath(`${dir}/${f}`, "set")]);
    if (r.code !== 0) throw new Error(`remove ${dir}/${f}: ${driveAnswer(r.err)}`);
  }
  const dirs = await rclone(["lsf", "-R", "--dirs-only", base]);
  const sub = dirs.code === 0 ? dirs.out.split("\n").map((l) => l.trim().replace(/\/+$/, "")).filter(Boolean) : [];
  for (const d of sub.sort((a, b) => b.split("/").length - a.split("/").length)) {
    await rclone(["rmdir", drivePath(`${dir}/${d}`, "set")]);
  }
  const r = await rclone(["rmdir", base]);
  if (r.code !== 0) throw new Error(`remove the folder ${dir}: ${driveAnswer(r.err)}`);
}

/**
 * What Drive holds: complete sets (every file the set should have is there),
 * half-copied ones, and the document chunks. `sets` and `documents` are null
 * when the listing failed: Drive unreadable for a minute is not Drive empty.
 */
async function driveHoldings(errors = []) {
  const remote = CFG.driveRemote;
  const listing = await rclone(["lsf", "-R", "--files-only", `${remote}/sets`]);
  const onDrive = new Map();
  if (listing.code === 0) {
    for (const line of listing.out.split("\n")) {
      const m = /^(6h|daily|monthly)\/(\d{8}T\d{4}Z)\/(.+)$/.exec(line.trim());
      if (!m) continue;
      const k = `${m[1]}/${m[2]}`;
      if (!onDrive.has(k)) onDrive.set(k, new Set());
      onDrive.get(k).add(m[3]);
    }
  } else if (!/directory not found/i.test(listing.err)) errors.push(`list sets: ${driveAnswer(listing.err)}`);
  const complete = [];
  const half = [];
  for (const [k, names] of onDrive) {
    const [tier, id] = k.split("/");
    let want = null;
    try {
      const marker = JSON.parse(await fsp.readFile(path.join(CFG.dataDir, "sets", tier, id, ".complete"), "utf8"));
      want = marker.files.map((f) => f.path.split("/").slice(3).join("/"));
    } catch {
      want = null; // aged out here already; judge by the manifest alone
    }
    const ok = want ? want.every((n) => names.has(n)) : names.has("manifest.json.age");
    (ok ? complete : half).push({ id, tier, finishable: Boolean(want) });
  }
  const docs = await rclone(["lsf", "--files-only", `${remote}/documents`]);
  let documents = null;
  if (docs.code === 0) {
    documents = docs.out.split("\n").map((l) => l.trim()).filter((l) => CHUNK_FILE.test(l)).map((l) => l.replace(/\.tar\.age$/, ""));
  } else if (/directory not found/i.test(docs.err)) {
    documents = []; // nothing copied there yet
  } else {
    errors.push(`list documents: ${driveAnswer(docs.err)}`);
  }
  const setsListed = listing.code === 0 || /directory not found/i.test(listing.err);
  return {
    sets: setsListed ? complete.map(({ id, tier }) => ({ id, tier })) : null,
    half: setsListed ? half : [],
    documents,
  };
}

/**
 * Apply the retention to Drive: plan, say exactly what goes, then remove it.
 * With `dryRun`, the plan only. Returns what the daily report shows.
 */
async function applyDriveRetention({ dryRun = false, now = new Date() } = {}) {
  const at = now.toISOString();
  if (!(await driveConfigured())) return { at, configured: false };
  const errors = [];
  const held = await driveHoldings(errors);
  if (!held.sets || !held.documents) {
    return { at, kept: null, removed: [], chunks_removed: [], stopped: `Drive could not be listed: ${errors.join("; ")}`, errors };
  }
  const plan = driveRetentionPlan(held.sets, held.documents, { now });
  log(dryRun ? "drive retention plan (dry run)" : "drive retention plan", {
    sets: held.sets.length,
    keep: plan.keep.length,
    remove: plan.remove.map((s) => `${s.tier}/${s.id}`),
    chunks: plan.removeChunks,
    stopped: plan.stopped,
  });
  const result = { at, dry_run: dryRun, kept: plan.keep.length, removed: [], chunks_removed: [], stopped: plan.stopped, errors };
  if (dryRun || plan.stopped) {
    result.would_remove = plan.remove.map((s) => s.id);
    result.would_remove_chunks = plan.removeChunks;
    return result;
  }
  for (const s of plan.remove) {
    try {
      await removeSetFromDrive(s.tier, s.id);
      result.removed.push(s.id);
    } catch (err) {
      errors.push(err.message);
    }
  }
  for (const c of plan.removeChunks) {
    const r = await rclone(["deletefile", drivePath(`documents/${c}.tar.age`, "chunk")]);
    if (r.code === 0) result.chunks_removed.push(c);
    else errors.push(`remove documents/${c}: ${driveAnswer(r.err)}`);
  }
  log("drive retention done", { removed: result.removed, chunks_removed: result.chunks_removed, errors });
  return result;
}

/** The retention result as the main server accepts it (ops.validator agentReport). */
function retentionReport(r) {
  return {
    at: String(r.at || ""),
    kept: Number.isInteger(r.kept) ? r.kept : 0,
    removed: (r.removed || []).filter((id) => ladder.isSetId(id)),
    chunks_removed: (r.chunks_removed || []).filter((c) => /^docs-\d{8}T\d{4}Z(-legacy)?$/.test(c)),
    stopped: r.stopped ? String(r.stopped).slice(0, 500) : null,
    errors: (r.errors || []).map((e) => String(e).slice(0, 500)).slice(0, 20),
  };
}

/**
 * Once a Lagos day, from the cycle: the retention, its result kept for the
 * report, and an alert when it stopped instead of removing.
 */
async function dailyDriveRetention(state, now = new Date()) {
  const day = ladder.lagosDay(now);
  if (state.drive_retention_day === day) return;
  const r = await applyDriveRetention({ now });
  if (r.configured === false) return;
  state.drive_retention = r;
  state.drive_retention_day = day;
  if (r.stopped) {
    await notify(state, {
      event: "backup.drive",
      head: "Urgent",
      subject: "Google Drive clean-up stopped: nothing was removed",
      lead: [`It stopped because ${r.stopped}.`, "Every backup on Drive is still there. Nothing else changes."],
      facts: [["Would Remove", (r.would_remove || []).join(", ") || "nothing"]],
    });
  }
}

/**
 * Copy what Drive lacks (never a sync: a sync from an emptied disk would
 * delete Drive's copies). What Drive keeps is decided once a day by the
 * retention above, never here.
 */
async function toDrive(now = new Date()) {
  if (!(await driveConfigured())) return { configured: false, sets: [], documents: [] };
  const remote = CFG.driveRemote;
  const errors = [];
  const uploadErrors = [];
  const local = await heldSets().catch(() => []);
  const before = await driveHoldings([]);
  const skip = setsDriveDoesNotKeep(local, before.sets, now);
  for (const args of driveCopyArgs(CFG.dataDir, remote, skip)) {
    const sub = path.basename(args[1]);
    const r = await rclone(args);
    if (r.code !== 0) {
      const answer = driveAnswer(r.err);
      uploadErrors.push(answer);
      errors.push(`copy ${sub}: ${answer}`);
    }
  }
  // When Drive refuses, how full it is (for the alert), in rclone's own words.
  let about = null;
  if (uploadErrors.length) {
    const a = await rclone(["about", `${remote.split(":")[0]}:`]);
    about = a.code === 0 ? parseAbout(a.out) : null;
  }

  // What Drive holds: a set counts only when every file it should have is there.
  const held = await driveHoldings(errors);
  for (const h of held.half) {
    if (h.finishable || now.getTime() - ladder.setIdToDate(h.id).getTime() <= 2 * 86_400_000) continue;
    // Half-copied, more than 2 days old, and no complete copy here to finish
    // it from: it can never be completed, so it goes (file by file, guarded).
    try {
      await removeSetFromDrive(h.tier, h.id);
      log("half-copied set removed from Drive", { set: h.id });
    } catch (err) {
      errors.push(`remove half-copied ${h.id}: ${err.message}`);
    }
  }

  // A listing that failed is reported as null, never as an empty list: Drive
  // being unreadable for a minute is not Drive having lost everything.
  return {
    configured: true,
    sets: held.sets ? held.sets.map((s) => s.id).sort() : null,
    documents: held.documents ? held.documents.sort() : null,
    error: errors.length ? errors.join("; ").slice(0, 1900) : null,
    uploadError: uploadErrors.length ? uploadErrors[0] : null,
    full: uploadErrors.some(isDriveFull),
    about,
  };
}

/* ── 4. the weekly restore test ──────────────────────────────────────────── */

async function decryptToFile(identity, src, dest) {
  const keyFile = path.join(CFG.stateDir, `.key-${process.pid}`);
  await fsp.writeFile(keyFile, identity + "\n", { mode: 0o600 });
  try {
    const r = await run("age", ["--decrypt", "--identity", keyFile, "--output", dest, src]);
    if (r.code !== 0) throw new Error(`age: ${r.err.trim()}`);
  } finally {
    await fsp.rm(keyFile, { force: true });
  }
}

function psql(db, sql) {
  const s = CFG.scratch;
  return run(
    "psql",
    ["-X", "-q", "-t", "-A", "-v", "ON_ERROR_STOP=1", "-h", s.host, "-p", String(s.port), "-U", s.user, "-d", db, "-c", sql],
    { env: { PGPASSWORD: s.password } },
  );
}

function qi(name) {
  return `"${String(name).replace(/"/g, '""')}"`;
}

/**
 * Restore every database in the set and compare every table's row count with
 * the manifest. Also proves the settings, the roles and the newest document
 * chunks open with the key. Returns the report shape the main server stores.
 */
async function restoreTest(identity, set, chunks) {
  const started = new Date();
  const work = path.join(CFG.stateDir, "restore-test");
  await fsp.rm(work, { recursive: true, force: true });
  await fsp.mkdir(work, { recursive: true, mode: 0o700 });
  const result = {
    set_id: set.id,
    ok: false,
    started_at: started.toISOString(),
    finished_at: null,
    databases: 0,
    tables: 0,
    rows_checked: 0,
    mismatches: [],
    restore_errors: [],
    error: null,
    detail: {},
  };
  try {
    const manifestFile = path.join(work, "manifest.json");
    await decryptToFile(identity, path.join(set.dir, "manifest.json.age"), manifestFile);
    const manifest = JSON.parse(await fsp.readFile(manifestFile, "utf8"));

    let n = 0;
    const memory = [];
    for (const db of manifest.databases) {
      const scratch = `praxis_restore_test_${++n}`;
      const dump = path.join(work, `${n}.dump`);
      await decryptToFile(identity, path.join(set.dir, ...db.file.split("/")), dump);
      const s = CFG.scratch;
      const size = restoreMemoryFor(db, db.bytes || (await fsp.stat(dump).catch(() => ({ size: 0 }))).size);
      let mb = size.mb;
      const restoreAt = async (megs) => {
        await psql("postgres", `DROP DATABASE IF EXISTS ${qi(scratch)}`);
        const created = await psql("postgres", `CREATE DATABASE ${qi(scratch)}`);
        if (created.code !== 0) throw new Error(`create ${scratch}: ${created.err.trim()}`);
        return run(
          "pg_restore",
          ["--no-owner", "--no-acl", "-h", s.host, "-p", String(s.port), "-U", s.user, "-d", scratch, dump],
          { env: { PGPASSWORD: s.password, PGOPTIONS: restoreSessionOptions(`${megs}MB`) } },
        );
      };
      let restored = await restoreAt(mb);
      // Postgres says how much an index needed when it refuses to build it.
      // Once, with twice that (within the cap), rather than failing a test the
      // memory figure alone made fail; a real recovery would do the same.
      const asked = memoryRequiredMb(restoreProblems(restored));
      if (asked && asked * 2 > mb && mb < CFG.restoreMemoryCapMb) {
        const more = Math.min(CFG.restoreMemoryCapMb, Math.max(asked * 2, mb * 2));
        log("restore needed more memory; trying once more", { database: db.name, had_mb: mb, asked_mb: asked, now_mb: more });
        mb = more;
        restored = await restoreAt(mb);
      }
      await fsp.rm(dump, { force: true });
      const still = memoryRequiredMb(restoreProblems(restored));
      memory.push(
        `${db.name}: ${mb} MB, ${size.why}` +
          (still ? `; Postgres asked for ${still} MB${still > CFG.restoreMemoryCapMb ? `, more than the ${CFG.restoreMemoryCapMb} MB cap` : ""}` : ""),
      );

      for (const [table, expected] of Object.entries(db.tables || {})) {
        const dot = table.indexOf(".");
        const q = await psql(scratch, `SELECT count(*) FROM ${qi(table.slice(0, dot))}.${qi(table.slice(dot + 1))}`);
        const actual = q.code === 0 ? Number(q.out.trim()) : null;
        result.tables++;
        if (actual !== null) result.rows_checked += actual;
        if (actual !== Number(expected)) {
          result.mismatches.push({ database: db.name, table, expected: Number(expected), actual });
        }
      }
      result.databases++;
      result.detail[db.name] = {
        tables: Object.keys(db.tables || {}).length,
        rows: db.rows,
        pg_restore_exit: restored.code,
        pg_restore_stderr: restored.code === 0 ? null : restored.err.slice(-300),
      };
      // Row counts alone would pass a restore that lost a function, a
      // trigger, an index or a constraint. pg_restore must exit cleanly, or
      // fail only on errors known to be harmless here.
      // Each one paired with the table it was working on, so the alert can say
      // which company, which table and why.
      for (const p of restoreProblems(restored)) result.restore_errors.push({ database: db.name, ...(p.table ? { table: p.table } : {}), error: p.error });
      result.detail[db.name] = { ...result.detail[db.name], memory_mb: mb };
      await psql("postgres", `DROP DATABASE IF EXISTS ${qi(scratch)}`);
    }
    result.detail.memory = memory.join("; ").slice(0, 1000);

    // The settings and roles must open too: a restore that cannot read .env
    // cannot read the platform vault either.
    for (const extra of ["settings.tar.age", "globals.sql.age"]) {
      const f = path.join(set.dir, extra);
      if (!(await exists(f))) {
        result.detail[extra] = "not in this set";
        continue;
      }
      const out = path.join(work, extra.replace(/\.age$/, ""));
      await decryptToFile(identity, f, out);
      if (extra.endsWith(".tar.age")) {
        const t = await run("tar", ["-t", "-f", out]);
        result.detail[extra] = t.code === 0 ? `${t.out.split("\n").filter(Boolean).length} files` : `tar: ${t.err.trim()}`;
        if (t.code !== 0) throw new Error(`settings archive does not open: ${t.err.trim()}`);
      } else result.detail[extra] = "opens";
      await fsp.rm(out, { force: true });
    }

    // Document chunks received since the last test (at least the newest one).
    let checkedChunks = 0;
    for (const c of chunks) {
      const f = path.join(CFG.dataDir, "documents", `${c}.tar.age`);
      const out = path.join(work, `${c}.tar`);
      await decryptToFile(identity, f, out);
      const t = await run("tar", ["-t", "-f", out]);
      await fsp.rm(out, { force: true });
      if (t.code !== 0) throw new Error(`document chunk ${c} does not open: ${t.err.trim()}`);
      checkedChunks++;
    }
    result.detail.document_chunks_checked = checkedChunks;

    result.ok =
      result.mismatches.length === 0 &&
      result.restore_errors.length === 0 &&
      result.databases === manifest.databases.length &&
      result.databases > 0;
    if (!result.ok && !result.error && result.mismatches.length) {
      result.error = `${result.mismatches.length} table(s) came back with a different row count`;
    }
    if (!result.ok && !result.error && result.restore_errors.length) {
      const first = result.restore_errors[0];
      result.error = `pg_restore reported ${result.restore_errors.length} error(s). First: database ${first.database}${first.table ? `, table ${first.table}` : ""}: ${first.error}`.slice(0, 3900);
    }
    result.detail.restore_errors = result.restore_errors.slice(0, 20);
  } catch (err) {
    result.error = err.message.slice(0, 3900);
  } finally {
    result.finished_at = new Date().toISOString();
    await fsp.rm(work, { recursive: true, force: true });
  }
  log("restore test finished", { set: result.set_id, ok: result.ok, tables: result.tables, error: result.error });
  return result;
}

/* ── email from here (see mail.js for what, and the brake) ───────────────── */

const UNREACHABLE_AFTER = 3; // failed pulls in a row, about 90 minutes
/**
 * Every reminder from here comes at most once a day (owner, 8 Dec 2026: one
 * email when a problem starts, one a day while it lasts, one All Clear). Five
 * minutes short of the day, so a cycle that starts early does not slip it.
 */
const DAILY_MS = 24 * 3_600_000 - 5 * 60_000;
const UNREACHABLE_REPEAT_MS = DAILY_MS;

/**
 * A problem that ended before anyone was told: for the 8am summary (the main
 * server lists what the report carries in `recovered`), never an email.
 */
function noteRecovered(state, what, from, to = new Date()) {
  if (!from) return;
  state.recovered = [...(state.recovered || []), { what, from: new Date(from).toISOString(), to: new Date(to).toISOString() }].slice(-20);
}

/** A time as a person reads it here: day first, Lagos time. */
function lagosTime(at) {
  const d = new Date(at);
  if (!at || !Number.isFinite(d.getTime())) return String(at || "unknown");
  const t = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Lagos",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
  return `${t} Lagos time`;
}

/**
 * One alert from the ops server. The subject keeps the main server's shape
 * and its [event] tag, which people filter on; the body is the branded
 * layout every platform email shares (alert-mail.js beside mail.js), with a
 * plain-text body when that file is not here.
 */
async function notify(state, { event, head, subject, lead = [], facts = [], items = [], itemsTitle = "Details" }) {
  const sentBy = `Sent by the ops server, because ${CFG.mainUrl} could not send it.`;
  const text = [
    subject,
    "",
    ...lead,
    ...facts.map(([k, v]) => `${k}: ${v}`),
    ...(items.length ? ["", `${itemsTitle}:`, ...items.map((i) => `  ${i}`)] : []),
    "",
    sentBy,
  ].join("\n");
  const message = { subject: `[Praxis LS] ${head}: ${subject} [${event}]`, text };
  if (mail.layout) {
    const rendered = mail.layout.render({
      tone: head === "All clear" ? "clear" : head === "Still happening" ? "still" : "urgent",
      title: subject,
      lead,
      facts,
      sections: items.length ? [{ title: itemsTitle, items }] : [],
      action: { label: "Open Ops Server", url: `${mail.layout.DEFAULT_CONSOLE}/#/ops/server` },
      event,
      sender: "ops",
    });
    message.text = rendered.text;
    message.html = rendered.html;
  }
  const r = await mail.send(CFG.mailFile, state.mail_brake || {}, message);
  state.mail_brake = r.brake;
  log(r.sent ? "alert emailed" : "alert not emailed", { event, reason: r.reason || null });
  return r.sent;
}

/**
 * The main server cannot be reached, or refuses us: nothing new is being
 * collected. Told after 3 failed pulls in a row, again once a day while it
 * lasts (the monitoring watcher already reports the main server itself being
 * down), and an All Clear when collecting resumes. Fewer failed pulls than
 * that fixed themselves: the 8am summary, no email.
 */
async function mailAboutPull(state, failedReason) {
  if (failedReason) {
    state.pull_failures = (state.pull_failures || 0) + 1;
    state.pull_failing_since = state.pull_failing_since || new Date().toISOString();
    const due =
      state.pull_failures >= UNREACHABLE_AFTER &&
      (!state.unreachable_mailed_at || Date.now() - new Date(state.unreachable_mailed_at).getTime() >= UNREACHABLE_REPEAT_MS);
    if (due && (await notify(state, {
      event: "backup.stale",
      head: state.unreachable_mailed_at ? "Still happening" : "Urgent",
      subject: "The ops server cannot collect backups from the main server",
      lead: ["Backups already on the ops server, R2 and Google Drive are untouched."],
      facts: [
        ["Failing Since", `${lagosTime(state.pull_failing_since)} (${state.pull_failures} tries in a row)`],
        ["Last Answer", failedReason],
      ],
    }))) {
      state.unreachable_mailed_at = new Date().toISOString();
    }
    return;
  }
  if (state.unreachable_mailed_at) {
    await notify(state, {
      event: "backup.stale",
      head: "All clear",
      subject: "The ops server is collecting backups again",
      lead: [`It had been failing since ${lagosTime(state.pull_failing_since)}.`],
    });
  } else if (state.pull_failing_since) {
    noteRecovered(state, "collecting backups from the main server failed, then worked again", state.pull_failing_since);
  }
  state.pull_failures = 0;
  state.pull_failing_since = null;
  state.unreachable_mailed_at = null;
}

// Reminded once a day at most, full or not (owner, 8 Dec 2026). A full Drive
// is the owner's to fix on the Google account and is told at once; any other
// refusal (Google's own hiccups, a token being refreshed) is told only once
// uploads have failed for DRIVE_HOLD_MS, because Drive usually catches up on
// the next cycle, and one that does fixed itself: the 8am summary, no email.
const DRIVE_REPEAT_MS = DAILY_MS;
const DRIVE_FULL_REPEAT_MS = DAILY_MS;
const DRIVE_HOLD_MS = 6 * 3_600_000;

/**
 * The alert for uploads Drive refused, said as what it is. A full Drive names
 * itself and its space ("Google Drive is full: backups are not reaching it");
 * any other refusal quotes what Drive answered.
 */
function driveAlert(drive, since) {
  const untouched = "Backups on the ops server and in R2 are untouched: Drive is the third copy.";
  const facts = [["Drive Answered", drive.uploadError || "unknown"]];
  const a = drive.about || {};
  if (a.used || a.total) {
    const space = [`${a.used || "?"} used of ${a.total || "?"}`];
    if (a.free) space.push(`free: ${a.free}`);
    if (a.trashed) space.push(`${a.trashed} in the trash`);
    facts.push(["Space", space.join(", ")]);
  }
  facts.push(["Failing Since", lagosTime(since)]);
  if (drive.full) {
    return {
      event: "backup.drive",
      head: "Urgent",
      subject: "Google Drive is full: backups are not reaching it",
      lead: [
        "Google Drive refuses every upload because its Google account has no space left.",
        untouched,
        "To fix it, free space on that Google account (its trash counts too), add Google storage, or set the backups to another Drive.",
      ],
      facts,
    };
  }
  return {
    event: "backup.drive",
    head: "Urgent",
    subject: "Backups are not reaching Google Drive",
    lead: ["Google Drive refused the upload; its answer is below.", untouched],
    facts,
  };
}

/**
 * Uploads to Drive failing: a full Drive told at once, any other refusal once
 * it has lasted DRIVE_HOLD_MS; then once a day while it lasts, and an All
 * Clear when an upload succeeds again. One that ended inside its hold is
 * noted for the 8am summary instead. Drive being unreadable for a listing
 * alone is not an upload failure and changes nothing here.
 */
async function mailAboutDrive(state, drive, now = new Date()) {
  if (!drive || !drive.configured) return;
  if (drive.uploadError) {
    state.drive_failing_since = state.drive_failing_since || now.toISOString();
    const held = !drive.full && now.getTime() - new Date(state.drive_failing_since).getTime() < DRIVE_HOLD_MS;
    if (held && !state.drive_mailed_at) return;
    const every = drive.full ? DRIVE_FULL_REPEAT_MS : DRIVE_REPEAT_MS;
    const due = !state.drive_mailed_at || now.getTime() - new Date(state.drive_mailed_at).getTime() >= every;
    if (due && (await notify(state, { ...driveAlert(drive, state.drive_failing_since), head: state.drive_mailed_at ? "Still happening" : "Urgent" }))) {
      state.drive_mailed_at = now.toISOString();
    }
    return;
  }
  if (state.drive_mailed_at) {
    await notify(state, {
      event: "backup.drive",
      head: "All clear",
      subject: "Backups are reaching Google Drive again",
      lead: [`Uploads had been refused since ${lagosTime(state.drive_failing_since)}.`],
    });
  } else if (state.drive_failing_since) {
    noteRecovered(state, "Google Drive refused uploads, then took them again", state.drive_failing_since, now);
  }
  state.drive_failing_since = null;
  state.drive_mailed_at = null;
}

/**
 * pg_restore's errors that matter. Into an empty database, as the superuser,
 * with --no-owner --no-acl, a good dump restores with exit 0; the only errors
 * forgiven are ones that cannot cost data or behaviour on a fresh scratch
 * server. Anything else fails the test.
 */
const HARMLESS_RESTORE_ERRORS = [
  /schema "public" already exists/,
  /must be owner of extension/,
];
function restoreErrors(r) {
  return restoreProblems(r).map((p) => p.error);
}

/** The table a pg_restore command or message is about: "public.ai_chunk". */
function tableIn(text) {
  const s = String(text || "");
  const name = '((?:"[^"]+"|[\\w$]+)(?:\\.(?:"[^"]+"|[\\w$]+))?)';
  for (const re of [
    new RegExp(`^CREATE (?:UNIQUE )?INDEX\\b.*?\\bON\\s+(?:ONLY\\s+)?${name}`, "i"),
    new RegExp(`^(?:ALTER|CREATE) TABLE\\s+(?:ONLY\\s+|IF NOT EXISTS\\s+)?${name}`, "i"),
    new RegExp(`^CREATE (?:CONSTRAINT )?TRIGGER\\b.*?\\bON\\s+${name}`, "i"),
    new RegExp(`^COPY\\s+${name}`, "i"),
    /\btable "([^"]+)"/i,
  ]) {
    const m = re.exec(s.trim());
    if (m) return m[1].replace(/"/g, "");
  }
  return null;
}

/**
 * The errors that matter, each with the table it was about when pg_restore
 * says (its "Command was:" line follows the error), and in plain words: the
 * "could not execute query: ERROR:" pg_restore puts in front is dropped.
 * @returns {Array<{ error: string, table: string|null }>}
 */
function restoreProblems({ code, err }) {
  if (code === 0) return [];
  const found = [];
  for (const raw of String(err || "").split("\n")) {
    const line = raw.trim();
    const e = /^pg_restore: error: (.*)$/.exec(line);
    if (e) {
      found.push({ error: e[1], table: tableIn(e[1]) });
      continue;
    }
    const c = /^Command was: (.*)$/.exec(line);
    if (c && found.length && !found[found.length - 1].table) found[found.length - 1].table = tableIn(c[1]);
  }
  if (!found.length) return [{ error: `pg_restore exited ${code}`, table: null }];
  return found
    .filter((p) => !HARMLESS_RESTORE_ERRORS.some((re) => re.test(p.error)))
    .map((p) => ({ error: p.error.replace(/^could not execute query:\s*ERROR:\s*/i, "").slice(0, 300), table: p.table }));
}

function lagosNow(now = new Date()) {
  const d = new Date(now.getTime() + 3_600_000);
  return { weekday: d.getUTCDay(), hour: d.getUTCHours(), day: d.toISOString().slice(0, 10) };
}

/* ── the loop ────────────────────────────────────────────────────────────── */

async function cycle({ forceTest = false } = {}) {
  const identity = readKey();
  if (!identity) {
    log("no backup key at " + CFG.keyFile + "; nothing to do");
    return;
  }
  const token = agentToken(identity);
  const state = await readState();
  const errors = [];

  let pullFailed = null;
  try {
    const r = await pull(token);
    errors.push(...r.errors);
  } catch (err) {
    pullFailed = err.message.slice(0, 300);
    errors.push(`pull: ${err.message}`);
    log("pull failed", { error: err.message });
  }
  await mailAboutPull(state, pullFailed).catch((err) => log("pull alert failed", { error: err.message }));
  await pruneHere().catch((err) => errors.push(`ladder: ${err.message}`));

  const L = lagosNow();
  const due = forceTest || (L.weekday === CFG.testWeekday && L.hour >= CFG.testHour && state.last_test_day !== L.day);
  if (due) {
    const sets = (await listOrNull(heldSets, "the sets for the restore test", errors)) || [];
    // The newest COMPLETE set: a PARTIAL one is missing databases, and testing
    // its manifest would prove less than it seems to.
    const latest = sets.filter((x) => x.status === "OK").pop();
    if (latest) {
      const allChunks = (await listOrNull(heldChunks, "the document copies for the restore test", errors)) || [];
      const newChunks = allChunks.filter((c) => !state.last_test_chunk || c > state.last_test_chunk);
      const chunks = newChunks.length ? newChunks : allChunks.slice(-1);
      const test = await restoreTest(identity, latest, chunks);
      state.pending_test = test;
      state.last_test_day = L.day;
      if (test.ok && allChunks.length) state.last_test_chunk = allChunks[allChunks.length - 1];
      await writeState(state);
    }
  }

  let drive = { configured: false, sets: [], documents: [] };
  try {
    drive = await toDrive();
  } catch (err) {
    drive = { configured: true, sets: null, documents: null, error: err.message };
  }
  await mailAboutDrive(state, drive).catch((err) => log("drive alert not sent", { error: err.message }));
  // What Drive keeps, once a day, after the copy (owner, 4 Dec 2026).
  if (drive.configured && drive.sets) {
    await dailyDriveRetention(state).catch((err) => {
      errors.push(`drive retention: ${err.message}`);
      log("drive retention failed", { error: err.message });
    });
  }

  const sets = await listOrNull(heldSets, "the backup sets on this server", errors);
  const chunksHeld = await listOrNull(heldChunks, "the document copies on this server", errors);
  let free = null;
  try {
    const st = await fsp.statfs(CFG.dataDir);
    free = Number(st.bavail) * Number(st.bsize);
  } catch {
    free = null;
  }
  const report = {
    agent_version: VERSION,
    ops: {
      sets: sets ? sets.map((s) => s.id) : null,
      documents: chunksHeld,
      bytes_held: await duBytes(CFG.dataDir),
      free_bytes: free,
      error: errors.length ? errors.join("; ").slice(0, 1900) : null,
    },
    drive: {
      configured: drive.configured,
      sets: drive.configured ? (drive.sets ?? null) : [],
      documents: drive.configured ? (drive.documents ?? null) : [],
      error: drive.error || null,
      // The last daily retention, for the morning summary: what it kept and removed.
      retention: drive.configured && state.drive_retention ? retentionReport(state.drive_retention) : null,
    },
    test: state.pending_test || null,
    // What went wrong here and came right before anyone was told: the main
    // server lists it in the 8am summary. Sent until a report is taken.
    recovered: (state.recovered || []).slice(-20),
  };
  try {
    await api("POST", "/report", token, report);
    if (state.pending_test) {
      state.last_test = state.pending_test;
      delete state.pending_test;
    }
    state.recovered = [];
    state.last_report_at = new Date().toISOString();
    log("reported", {
      sets: report.ops.sets ? report.ops.sets.length : "unreadable",
      drive: report.drive.configured ? (report.drive.sets ? report.drive.sets.length : "unreadable") : "not set up",
    });
  } catch (err) {
    log("report failed", { error: err.message });
    // The main server raises restore.test.failed when it hears of it. It has
    // not heard, so say it from here, once.
    const t = state.pending_test;
    if (t && !t.ok && !t.mailed) {
      const sent = await notify(state, {
        event: "restore.test.failed",
        head: "Urgent",
        subject: `The restore test of backup ${t.set_id} failed`,
        lead: [t.error || "Row counts did not match.", "The main server could not be told, so the ops server is telling you."],
        items: (t.mismatches || []).slice(0, 10).map((m) => `${m.database} ${m.table}: expected ${m.expected}, restored ${m.actual}`),
        itemsTitle: "Tables That Did Not Match",
      }).catch(() => false);
      if (sent) t.mailed = true;
    }
  }
  await writeState(state);
}

async function main() {
  const once = process.argv.includes("--once");
  const forceTest = process.argv.includes("--test-now");
  log("backup agent starting", { version: VERSION, main: CFG.mainUrl, once, forceTest });
  // Node as process 1 of a container ignores SIGTERM unless it listens for
  // it, so `docker stop` waited 10 seconds and then killed the run outright,
  // lock and all. A half-downloaded file is kept and resumed next time.
  for (const signal of ["SIGTERM", "SIGINT"]) {
    process.on(signal, () => {
      log("stopping", { signal });
      releaseLockSync();
      process.exit(0);
    });
  }
  if (once || forceTest) {
    await lockedCycle({ forceTest });
    return;
  }
  // By hand: `node agent.js --drive-retention --dry-run` prints the plan;
  // without --dry-run it applies it, as the daily run does.
  if (process.argv.includes("--drive-retention")) {
    const dryRun = process.argv.includes("--dry-run");
    if (!(await acquireLock())) {
      log("another run of the agent is working; try again in a few minutes");
      process.exitCode = 1;
      return;
    }
    try {
      const r = await applyDriveRetention({ dryRun });
      process.stdout.write(`${JSON.stringify(r, null, 2)}\n`);
      if (!dryRun && r.configured !== false) {
        const state = await readState();
        state.drive_retention = r;
        state.drive_retention_day = ladder.lagosDay(new Date());
        await writeState(state);
      }
    } finally {
      await releaseLock();
    }
    return;
  }
  let running = false;
  let retry = null;
  const tick = async () => {
    if (running) return;
    running = true;
    clearTimeout(retry);
    try {
      // Held by a run that may have just been killed: look again once its
      // lock would count as stale, rather than a whole cycle later.
      if (!(await lockedCycle())) retry = setTimeout(tick, LOCK_STALE_MS + 30_000);
    } catch (err) {
      log("cycle failed", { error: err.message });
    } finally {
      running = false;
    }
  };
  await tick();
  setInterval(tick, CFG.pullMinutes * 60_000);
}

if (require.main === module) {
  main().catch((err) => {
    log("agent stopped", { error: err.message });
    process.exit(1);
  });
}

module.exports = { agentToken, lagosNow, readKey, restoreErrors, restoreProblems, tableIn, restoreSessionOptions, restoreMemoryFor, memoryRequiredMb, megabytes, mailAboutPull, noteRecovered, DRIVE_HOLD_MS, DAILY_MS, fetchFile, plainReason, acquireLock, releaseLock, ensureRcloneConf, driveAnswer, isDriveFull, parseAbout, driveAlert, mailAboutDrive, driveCopyArgs, driveRetentionPlan, drivePath, setsDriveDoesNotKeep, retentionReport, monthsBefore, CFG };
