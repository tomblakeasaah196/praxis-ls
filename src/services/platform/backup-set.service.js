/**
 * Backup sets (doc/OPS_PLATFORM_PLAN.md, PR 1, decisions 1 to 6).
 *
 * Every 6 hours (02:00, 08:00, 14:00 and 20:00 Lagos) the worker makes ONE set:
 *
 *   sets/<tier>/<id>/platform.dump.age        the platform database
 *   sets/<tier>/<id>/tenants/<slug>.dump.age  every tenant database
 *   sets/<tier>/<id>/globals.sql.age          Postgres roles (best effort)
 *   sets/<tier>/<id>/settings.tar.age         .env, ENCRYPTION_KEY, compose files
 *   sets/<tier>/<id>/manifest.json.age        what is in the set, and the
 *                                             row count of every table
 *   documents/docs-<id>.tar.age               new or changed documents only
 *
 * Each database file is a complete `pg_dump -Fc`, so a restore needs one set
 * and nothing else. Documents are different: a document is copied ONCE, in the
 * chunk of the set that first saw it, and never again unless it changes. The
 * chunks are therefore never laddered away; a restore of documents replays
 * every chunk in order.
 *
 * WHERE A SET GOES
 *
 *   main   this server's disk, the last 2 nights only (a quick undo)
 *   cloud  Cloudflare R2, the whole ladder, uploaded here as soon as the set
 *          is made
 *   ops    the ops server PULLS from this server (agent routes) and reports
 *          what it holds; it keeps the whole ladder and tests a restore weekly
 *   drive  the ops server copies on to Google Drive and reports that too
 *
 * THE ROW COUNTS ARE EXACT, NOT ESTIMATES
 *
 *   Each database is counted inside a transaction whose snapshot `pg_dump` then
 *   imports (`--snapshot`). The counts and the dump therefore describe the
 *   same instant, so the weekly restore test can demand EQUAL counts rather
 *   than "roughly the same". A test that tolerates a difference cannot tell a
 *   busy table from a truncated one.
 *
 * CONTINUE ON FAILURE, like the fleet backup before it: one tenant that cannot
 * be dumped makes the set PARTIAL and raises `backup.failed`; it never costs
 * the other tenants their backup.
 */
"use strict";

const fs = require("fs/promises");
const fsSync = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { spawn } = require("child_process");
const { pipeline } = require("stream/promises");
const { Transform } = require("stream");

const _db = require("./db");
const platformDb = { query: (t, p) => (_db.opsQuery || _db.query)(t, p) };
const store = require("./backup-storage.service");
const keys = require("./backup-crypto.service");
const ladder = require("./backup-ladder");
const backupRuns = require("./backup.service");
const restoreMemory = require("./restore-memory");
const stop = require("./backup-stop");
const dbCredentials = require("../tenant/db-credential.service");
const { config } = require("../../config/env");
const { logger } = require("../../config/logger");

const FORMAT = "praxis-backup-set/1";

/* ── small helpers ───────────────────────────────────────────────────────── */

/** Count and hash bytes as they pass; see backup-storage's HashingCounter. */
class Tap extends Transform {
  constructor() {
    super();
    this.hash = crypto.createHash("sha256");
    this.bytes = 0;
  }
  _transform(chunk, _enc, cb) {
    this.bytes += chunk.length;
    this.hash.update(chunk);
    cb(null, chunk);
  }
  result() {
    return { bytes: this.bytes, sha256: this.hash.digest("hex") };
  }
}

function quoteIdent(name) {
  return `"${String(name).replace(/"/g, '""')}"`;
}

/**
 * Run a child process whose stdout is the plaintext of one file in the set,
 * encrypt it with age and write it to `destFile`, atomically.
 *
 * Every party must finish cleanly: the producer exiting 0, age exiting 0, and
 * the bytes on disk matching the bytes that passed. A producer that fails
 * half-way still closes its stdout, and age then writes a perfectly valid
 * encryption of half a dump, so the exit code is what tells the two apart.
 *
 * `signal` ends it early (backup-stop.js): the producer is ended, the partial
 * file is removed, and BackupInterrupted is thrown.
 */
async function encryptChildToFile(start, recipient, destFile, signal) {
  await fs.mkdir(path.dirname(destFile), { recursive: true });
  stop.check(signal);
  const tmp = `${destFile}.partial`;
  // `start` spawns the producer HERE, after every await, and its output is
  // piped in the same tick. Spawning it first and awaiting anything before the
  // pipe is attached lost the whole output of a fast producer: the dry run on
  // 3 Dec 2026 wrote an encrypted EMPTY settings archive, because tar had
  // finished and its stdout was gone before the pipe existed.
  const { child, exited: childExited } = start();
  const enc = keys.encryptStream(recipient);
  const tap = new Tap();
  const parts = [
    pipeline(child.stdout, enc.input, { signal }),
    pipeline(enc.output, tap, fsSync.createWriteStream(tmp, { mode: 0o600 }), { signal }),
    childExited,
    enc.exited,
  ];
  const stopWatching = stop.endOnStop(signal, child);
  try {
    await Promise.all(parts);
    const counted = tap.result();
    const st = await fs.stat(tmp);
    if (st.size !== counted.bytes) {
      throw new Error(`short write: ${counted.bytes} bytes streamed, ${st.size} on disk`);
    }
    await fs.rename(tmp, destFile);
    return counted;
  } catch (err) {
    if (stop.stopAsked(signal)) {
      // Both processes have ended before the file is removed, so nothing can
      // write it again, and none is left behind when the worker exits.
      await Promise.allSettled(parts);
      await fs.unlink(tmp).catch(() => {});
      throw new stop.BackupInterrupted();
    }
    try {
      child.kill("SIGKILL");
    } catch {
      /* @silent:teardown — the producer may already have exited; the error that
         matters is `err`, rethrown below. */
    }
    await fs.unlink(tmp).catch(() => {});
    throw err;
  } finally {
    stopWatching();
  }
}

/** Spawn a binary, keeping the tail of stderr for the error it fails with. */
function run(bin, args, env = {}) {
  const child = spawn(bin, args, {
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  // The beginning AND the end: pg_dump says what went wrong first and then
  // prints the query, which for a lock names every table of the database, so
  // the end alone was a list of tables without a reason.
  let head = "";
  let tail = "";
  child.stderr.on("data", (d) => {
    const text = d.toString();
    if (head.length < 1000) head = (head + text).slice(0, 1000);
    tail = (tail + text).slice(-3000);
  });
  const said = () => {
    const [first, last] = [head.trim(), tail.trim()];
    return last.startsWith(first) ? last : `${first} ... ${last}`;
  };
  const exited = new Promise((resolve, reject) => {
    child.on("error", (err) => {
      reject(err.code === "ENOENT" ? new Error(`${bin} not found on this server`) : err);
    });
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${path.basename(bin)} exited ${code}: ${said() || "no stderr"}`));
    });
  });
  // The caller awaits `exited`; this only stops an early rejection from being
  // reported as unhandled while the other half of the pipeline is set up.
  exited.catch(() => {});
  return { child, exited };
}

/* ── one database ────────────────────────────────────────────────────────── */

/**
 * A backup gives way too (26/12/2026; the whole story is in lock-patience.js).
 *
 * Its own session holds every table it counted until pg_dump ends, and pg_dump
 * takes a lock on each table again. Anyone who asks for one of those tables
 * alone in between waits for the session, and pg_dump then waits behind them:
 * nobody can go on, and Postgres cannot see it. So neither waits longer than
 * LOCK_WAIT_MS for a table. A try that met such a wait ends, its session lets
 * go of every table, whoever was waiting goes ahead, and the dump starts again
 * from a new snapshot.
 *
 * An update waits only 3 seconds at a time, so beside one the first try simply
 * passes. The tries are for a longer change: a TEST reset, or one made by hand.
 */
const LOCK_WAIT_MS = 60_000;
const DUMP_TRIES = 5;
const DUMP_PAUSE_MS = 20_000;

/**
 * Did this try fail only because somebody else was changing the database? A
 * table that was busy, or that was dropped after the snapshot was taken (a TEST
 * reset drops them all). pg_dump tells it in words, not with a code; it uses a
 * statement timeout for its lock wait.
 */
function metAChange(err) {
  if (["55P03", "40P01", "42P01"].includes(err && err.code)) return true;
  const said = String((err && err.message) || "");
  return (
    /canceling statement due to (?:lock|statement) timeout/i.test(said) ||
    /deadlock detected/i.test(said) ||
    /relation "[^"]*" does not exist/i.test(said) ||
    /could not open relation with OID/i.test(said)
  );
}

/** One database's dump, tried again when it met a change (above). */
async function dumpDatabase(conn, recipient, destFile, opts = {}) {
  const { tries = DUMP_TRIES, pauseMs = DUMP_PAUSE_MS, lockWaitMs = LOCK_WAIT_MS, signal } = opts;
  for (let n = 1; ; n += 1) {
    stop.check(signal);
    try {
      return await dumpOnce(conn, recipient, destFile, lockWaitMs, signal);
    } catch (err) {
      // Whatever ended this try, a stop is why it is not tried again now.
      stop.check(signal);
      if (!metAChange(err)) throw err;
      if (n >= tries) {
        const stopped = new Error(
          `another session was changing the database during all ${tries} tries, so it was not backed up. Last answer: ${String(err.message).slice(0, 600)}`,
        );
        stopped.cause = err;
        throw stopped;
      }
      logger.warn(
        { database: conn.database, tries: n, err: String(err.message).slice(0, 600) },
        "a backup met a change to the database: it let go and starts again",
      );
      await stop.pause(pauseMs, signal);
    }
  }
}

/**
 * Dump one database once, with exact row counts from the same snapshot.
 *
 * `conn` is `{ host, port, user, password, database }`, connecting DIRECTLY
 * (never through the pooler: a transaction pooler cannot hold the exporting
 * transaction open for pg_dump).
 */
async function dumpOnce(conn, recipient, destFile, lockWaitMs, signal) {
  const { Client } = require("pg");
  const { guardClient } = require("../../shared/db/db-outage");
  const client = guardClient(new Client({
    host: conn.host,
    port: conn.port,
    user: conn.user,
    password: conn.password,
    database: conn.database,
    ssl: config.DB_SSL ? { rejectUnauthorized: false } : false,
    application_name: "praxis-backup-set",
  }));
  await client.connect();
  let open = false;
  try {
    // The exporting session sits idle while pg_dump runs. A server-side idle
    // timeout would end it, and pg_dump would lose the snapshot mid-dump.
    await client.query("SET idle_in_transaction_session_timeout = 0");
    await client.query("SET statement_timeout = 0");
    await client.query(`SET lock_timeout = ${Math.round(lockWaitMs)}`);
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    open = true;
    const {
      rows: [{ snapshot }],
    } = await client.query("SELECT pg_export_snapshot() AS snapshot");

    // Every ordinary and partitioned table that pg_dump will carry data for.
    // Tables that belong to an extension are left out: pg_dump recreates them
    // through CREATE EXTENSION, not from data, so counting them would expect
    // rows the restore is not meant to contain.
    const { rows: tables } = await client.query(
      `SELECT n.nspname AS schema, c.relname AS name
         FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE c.relkind IN ('r','p')
          AND c.relpersistence <> 't'
          AND n.nspname NOT IN ('pg_catalog','information_schema')
          AND n.nspname NOT LIKE 'pg\\_toast%'
          AND n.nspname NOT LIKE 'pg\\_temp%'
          AND NOT EXISTS (SELECT 1 FROM pg_depend d
                           WHERE d.classid = 'pg_class'::regclass
                             AND d.objid = c.oid AND d.deptype = 'e')
        ORDER BY 1, 2`,
    );
    // The biggest index and the biggest table, from the same snapshot: what a
    // restore of this dump must have memory for (restore-memory.js).
    const largest = await measured(client, conn.database);

    const counts = {};
    let rowsTotal = 0;
    for (const t of tables) {
      stop.check(signal);
      const { rows } = await client.query(
        `SELECT count(*)::bigint AS n FROM ${quoteIdent(t.schema)}.${quoteIdent(t.name)}`,
      );
      const n = Number(rows[0].n);
      counts[`${t.schema}.${t.name}`] = n;
      rowsTotal += n;
    }

    const start = () => run(
      config.PG_DUMP_BIN,
      [
        "--format=custom",
        "--compress=6",
        "--no-owner",
        "--no-acl",
        `--lock-wait-timeout=${Math.round(lockWaitMs)}`,
        `--snapshot=${snapshot}`,
        `--host=${conn.host}`,
        `--port=${conn.port}`,
        `--username=${conn.user}`,
        conn.database,
      ],
      { PGPASSWORD: conn.password },
    );
    const written = await encryptChildToFile(start, recipient, destFile, signal);
    return { ...written, tables: counts, table_count: tables.length, rows: rowsTotal, largest };
  } finally {
    if (open) await client.query("COMMIT").catch(() => {});
    await client.end().catch(() => {});
  }
}

/**
 * largestRelations, inside the dump's own transaction. A failed read is not a
 * failed backup: the restore then sizes from the dump file. Any error in a
 * transaction refuses every statement after it, so the read has a savepoint to
 * go back to; without one, the first count after it failed instead. A table
 * that somebody is changing is not swallowed here: measuring waits for each
 * one like the dump does, so it is a reason to start again (dumpDatabase).
 */
async function measured(client, database) {
  await client.query("SAVEPOINT measuring");
  try {
    const largest = await largestRelations(client);
    await client.query("RELEASE SAVEPOINT measuring");
    return largest;
  } catch (err) {
    if (metAChange(err)) throw err;
    await client.query("ROLLBACK TO SAVEPOINT measuring");
    logger.warn({ err: err.message, database }, "could not measure the biggest index for the restore");
    return null;
  }
}

/**
 * The database's biggest index (and the table it is on) and biggest table, in
 * bytes on disk. Extension-owned relations are left out, as in the row counts.
 */
async function largestRelations(client) {
  const user = `n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg\\_toast%'
    AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e')`;
  const { rows: idx } = await client.query(
    `SELECT n.nspname || '.' || c.relname AS name, tn.nspname || '.' || t.relname AS on_table,
            pg_relation_size(c.oid)::bigint AS bytes
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       JOIN pg_index i ON i.indexrelid = c.oid
       JOIN pg_class t ON t.oid = i.indrelid
       JOIN pg_namespace tn ON tn.oid = t.relnamespace
      WHERE c.relkind = 'i' AND ${user}
      ORDER BY pg_relation_size(c.oid) DESC LIMIT 1`,
  );
  const { rows: tbl } = await client.query(
    `SELECT n.nspname || '.' || c.relname AS name, pg_relation_size(c.oid)::bigint AS bytes
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relkind = 'r' AND c.relpersistence <> 't' AND ${user}
      ORDER BY pg_relation_size(c.oid) DESC LIMIT 1`,
  );
  return {
    index: idx[0] ? { name: idx[0].name, table: idx[0].on_table, bytes: Number(idx[0].bytes) } : null,
    table: tbl[0] ? { name: tbl[0].name, bytes: Number(tbl[0].bytes) } : null,
  };
}

/**
 * What the manifest says about one database's restore memory, and the note
 * for the Backups screen and the alerts when it needs more than the cap.
 */
function restoreMemoryOf(database, largest) {
  if (!largest) return { entry: null, over: null };
  const s = restoreMemory.sizeFor(largest);
  return {
    entry: { mb: s.mb, need_mb: s.need_mb, largest },
    over: s.over ? { database, ...s.over } : null,
  };
}

/** Every tenant that has a database: LIVE, SUSPENDED and ARCHIVED alike. */
async function tenantDatabases() {
  const { rows } = await platformDb.query(
    `SELECT t.slug, t.tenant_id, t.status,
            td.db_host, td.db_port, td.db_name, td.app_role, td.secret_ref
       FROM platform.tenant t
       JOIN platform.tenant_database td ON td.tenant_id = t.tenant_id AND td.is_active
      WHERE t.status <> 'PROVISIONING'
      ORDER BY t.slug`,
  );
  return rows;
}

function platformConn() {
  return {
    host: config.DB_HOST,
    port: config.DB_PORT,
    user: config.DB_USER,
    password: config.DB_PASSWORD,
    database: config.DB_NAME,
  };
}

/* ── settings and roles ──────────────────────────────────────────────────── */

/**
 * The server settings: `.env` (which carries ENCRYPTION_KEY, without which the
 * platform vault cannot be read) and the compose files.
 *
 * CAPTURED BY THE DEPLOY, NOT READ HERE. scripts/deploy.sh runs as root on the
 * host; at every deploy it pipes those files through `age` inside the worker
 * container and only the ENCRYPTED archive is written, to
 * `<backup folder>/host-settings.tar.age`, with the public key it was
 * encrypted to beside it. So no container mounts `.env` and no host account
 * is granted read access to it. Each set copies the newest capture, byte for
 * byte. A capture made with an older key is not used: the set records the
 * settings as missing until the next deploy captures them again, and the
 * Backups screen says so.
 */
async function copySettings(recipient, destFile) {
  const root = await store.localRoot();
  let capturedFor;
  try {
    capturedFor = (await fs.readFile(path.join(root, "host-settings.recipient"), "utf8")).trim();
  } catch {
    return { missing: "the server settings have not been captured yet; the next deploy captures them" };
  }
  if (capturedFor !== recipient) {
    return { missing: "the server settings were captured with a different key; the next deploy captures them again" };
  }
  const src = path.join(root, "host-settings.tar.age");
  const st = await fs.stat(src);
  const start = () => ({ child: { stdout: fsSync.createReadStream(src), kill() {} }, exited: Promise.resolve() });
  const w = await copyToFile(start, destFile);
  return { ...w, captured_at: st.mtime.toISOString() };
}

/** Copy an already-encrypted stream to `destFile`, atomically, counting and hashing. */
async function copyToFile(start, destFile) {
  await fs.mkdir(path.dirname(destFile), { recursive: true });
  const tmp = `${destFile}.partial`;
  const { child } = start();
  const tap = new Tap();
  try {
    await pipeline(child.stdout, tap, fsSync.createWriteStream(tmp, { mode: 0o600 }));
    await fs.rename(tmp, destFile);
    return tap.result();
  } catch (err) {
    await fs.unlink(tmp).catch(() => {});
    throw err;
  }
}

/** Postgres roles and their password hashes, so a stand-in can recreate them. */
async function writeGlobals(recipient, destFile, signal) {
  const c = platformConn();
  const start = () => run(
    config.PG_DUMPALL_BIN,
    ["--globals-only", `--host=${c.host}`, `--port=${c.port}`, `--username=${c.user}`, `--database=${c.database}`],
    { PGPASSWORD: c.password },
  );
  return encryptChildToFile(start, recipient, destFile, signal);
}

/* ── documents: copied once ──────────────────────────────────────────────── */

/** Every file under the document store, with size and modified time. */
async function walkDocuments(root) {
  const out = [];
  async function walk(dir) {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch (err) {
      if (err.code === "ENOENT") return;
      throw err;
    }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) await walk(full);
      else if (e.isFile() && !e.name.endsWith(".partial") && !e.name.endsWith(".tmp")) {
        const st = await fs.stat(full).catch(() => null);
        if (!st) continue; // removed while we walked
        out.push({
          storage_path: path.relative(root, full).split(path.sep).join("/"),
          bytes: st.size,
          mtime_ms: Math.floor(st.mtimeMs),
        });
      }
    }
  }
  await walk(root);
  return out.sort((a, b) => (a.storage_path < b.storage_path ? -1 : 1));
}

/**
 * Pick the documents that are new or changed since they were last copied,
 * up to the chunk cap. Pure, so the "copied once" rule is testable.
 */
function pickChanged(files, known, capBytes) {
  const changed = files.filter((f) => {
    const k = known.get(f.storage_path);
    return !k || Number(k.bytes) !== f.bytes || Number(k.mtime_ms) !== f.mtime_ms;
  });
  const take = [];
  let bytes = 0;
  for (const f of changed) {
    // Always at least one, so a single document bigger than the cap still goes.
    if (take.length && bytes + f.bytes > capBytes) break;
    take.push(f);
    bytes += f.bytes;
  }
  return { take, bytes, pending: changed.length - take.length };
}

/** Free bytes on the filesystem that holds `dir`, or null when unknown. */
async function freeBytes(dir) {
  try {
    const st = await fs.statfs(dir);
    return Number(st.bavail) * Number(st.bsize);
  } catch {
    /* @silent:storage — an unmeasurable disk is reported as unknown, never as
       full: the floor then does not block a backup on a guess. */
    return null;
  }
}

function floorBytes() {
  return Number(config.BACKUP_MIN_FREE_GB) * 1024 ** 3;
}

function gb(n) {
  return (n / 1024 ** 3).toFixed(1);
}

/** A sentence when `dir`'s disk is below the floor, else null. */
async function belowFloor(dir) {
  const free = await freeBytes(dir);
  if (free === null || free >= floorBytes()) return null;
  return `stopped at the disk floor: ${gb(free)} GB free, backups stop below ${config.BACKUP_MIN_FREE_GB} GB`;
}

/**
 * Write one documents chunk: the listed files from `root`, tarred under their
 * own paths, encrypted. Refuses when writing it would take this disk below the
 * free-space floor (3 Dec 2026: the disk filled and took deploys down with it).
 */
async function writeChunk({ chunkId, root, take, bytes, recipient, signal }) {
  const rel = `documents/${chunkId}.tar.age`;
  const dest = await store.localFile(rel);
  const free = await freeBytes(await store.localRoot());
  if (free !== null && free - bytes < floorBytes()) {
    return {
      refused: `documents not copied: ${Math.ceil(bytes / 1024 ** 2)} MB would leave less than the ${config.BACKUP_MIN_FREE_GB} GB floor (${gb(free)} GB free)`,
    };
  }
  const listDir = await fs.mkdtemp(path.join(os.tmpdir(), "praxis-docs-"));
  const listFile = path.join(listDir, "files.txt");
  try {
    await fs.writeFile(listFile, take.map((f) => f.member).join("\n") + "\n");
    const written = await encryptChildToFile(
      () => run("tar", ["-c", "-f", "-", "-C", root, "-T", listFile]),
      recipient,
      dest,
      signal,
    );
    return { chunk: { chunk_id: chunkId, path: rel, files: take.length, source_bytes: bytes, ...written }, taken: take };
  } finally {
    await fs.rm(listDir, { recursive: true, force: true }).catch(() => {});
  }
}

/** Every object in the documents bucket, in the shape walkDocuments returns. */
async function listBucketDocuments() {
  const storage = require("../storage.service");
  const out = [];
  for await (const o of storage.bucket.list()) {
    out.push({ storage_path: o.key, bytes: o.size, mtime_ms: o.lastModified });
  }
  return out.sort((a, b) => (a.storage_path < b.storage_path ? -1 : 1));
}

/**
 * New or changed documents when they live in a bucket (STORAGE_DRIVER=s3,
 * doc/STANDBY.md): the same "copied once" chunks as for the disk, so the ops
 * server and Google Drive keep every document even if the bucket itself is
 * lost (an account suspended over a declined card, say). The chosen objects
 * are downloaded into a staging folder beside the backups, tarred and
 * encrypted exactly like local files, and the staging folder removed.
 * Downloads from the bucket cost nothing.
 */
async function writeBucketChunk(setId, recipient, signal) {
  const storage = require("../storage.service");
  const files = await listBucketDocuments();
  const { rows } = await platformDb.query("SELECT storage_path, bytes, mtime_ms FROM platform.backup_document");
  const known = new Map(rows.map((r) => [r.storage_path, r]));
  const capBytes = Number(config.BACKUP_DOCUMENTS_CHUNK_MB) * 1024 * 1024;
  const { take, bytes, pending } = pickChanged(files, known, capBytes);
  if (!take.length) return { chunk: null, pending: 0, total_files: files.length, cap_left: capBytes, known };
  const backupRoot = await store.localRoot();
  // Twice the bytes: the staged originals and the chunk exist together briefly.
  const free = await freeBytes(backupRoot);
  if (free !== null && free - 2 * bytes < floorBytes()) {
    return {
      refused: `documents not copied: staging ${Math.ceil(bytes / 1024 ** 2)} MB would leave less than the ${config.BACKUP_MIN_FREE_GB} GB floor (${gb(free)} GB free)`,
      pending: pending + take.length,
      total_files: files.length,
      cap_left: 0,
      known,
    };
  }
  const stage = await fs.mkdtemp(path.join(backupRoot, ".staging-docs-"));
  try {
    for (const f of take) {
      stop.check(signal);
      await storage.bucket.downloadTo(f.storage_path, path.join(stage, f.storage_path));
    }
    const w = await writeChunk({
      chunkId: `docs-${setId}`,
      root: stage,
      take: take.map((f) => ({ ...f, member: f.storage_path })),
      bytes,
      recipient,
      signal,
    });
    if (w.refused) return { refused: w.refused, pending: pending + take.length, total_files: files.length, cap_left: 0, known };
    return { ...w, pending, total_files: files.length, cap_left: Math.max(0, capBytes - bytes), known };
  } finally {
    await fs.rm(stage, { recursive: true, force: true }).catch(() => {});
  }
}

/** New or changed documents in the live store, up to the chunk cap. */
async function writeDocumentsChunk(setId, recipient, signal) {
  if (config.STORAGE_DRIVER === "s3") return writeBucketChunk(setId, recipient, signal);
  const root = path.resolve(config.STORAGE_LOCAL_PATH);
  const files = await walkDocuments(root);
  const { rows } = await platformDb.query("SELECT storage_path, bytes, mtime_ms FROM platform.backup_document");
  const known = new Map(rows.map((r) => [r.storage_path, r]));
  const capBytes = Number(config.BACKUP_DOCUMENTS_CHUNK_MB) * 1024 * 1024;
  const { take, bytes, pending } = pickChanged(files, known, capBytes);
  if (!take.length) return { chunk: null, pending: 0, total_files: files.length, cap_left: capBytes, known };
  const w = await writeChunk({
    chunkId: `docs-${setId}`,
    root,
    take: take.map((f) => ({ ...f, member: f.storage_path })),
    bytes,
    recipient,
    signal,
  });
  if (w.refused) return { refused: w.refused, pending: pending + take.length, total_files: files.length, cap_left: 0, known };
  return { ...w, pending, total_files: files.length, cap_left: Math.max(0, capBytes - bytes), known };
}

/**
 * The OLD layout's document copies: `objects/` under the backup folder.
 *
 * Never deleted automatically. A copy there may be the last one of a document
 * since deleted from the vault (what `restoreTenantObjects` exists to bring
 * back), and the new chunks only carry documents still in the vault. So
 * anything in `objects/` that no chunk holds is archived, a slice per set, into
 * an encrypted LEGACY chunk (`docs-<id>-legacy`) that leaves the server like
 * any other. It is indexed as `legacy:objects/<path>`, so it never collides
 * with a live document. Removing `objects/` afterwards is a person's decision;
 * the Backups screen says when every file in it is held off the server.
 */
async function writeLegacyChunk(setId, recipient, known, capLeft, signal) {
  const root = path.join(await store.localRoot(), "objects");
  const files = await walkDocuments(root);
  if (!files.length) return { chunk: null, pending: 0, total: 0 };
  const candidates = files
    .filter((f) => !known.has(f.storage_path) && !known.has(`legacy:objects/${f.storage_path}`))
    .map((f) => ({ ...f, member: f.storage_path, storage_path: `legacy:objects/${f.storage_path}` }));
  if (!candidates.length || capLeft <= 0) return { chunk: null, pending: candidates.length, total: files.length };
  const { take, bytes, pending } = pickChanged(candidates, new Map(), capLeft);
  const w = await writeChunk({ chunkId: `docs-${setId}-legacy`, root, take, bytes, recipient, signal }).catch((err) => {
    // The set itself is nearly made, so a stop here only leaves this slice to
    // the next one, like a slice that found no room.
    if (stop.isInterrupted(err)) return { left: true };
    throw err;
  });
  if (w.left) return { chunk: null, pending: candidates.length, total: files.length };
  if (w.refused) return { refused: w.refused, pending: candidates.length, total: files.length };
  return { ...w, pending, total: files.length };
}

/** Record a written chunk and the documents it now holds, in one transaction. */
async function recordChunk(setId, written) {
  const pool = _db.getOpsPool ? _db.getOpsPool() : null;
  const cli = pool ? await pool.connect() : null;
  const q = cli ? (t, p) => cli.query(t, p) : platformDb.query;
  try {
    await q("BEGIN");
    const c = written.chunk;
    await q(
      `INSERT INTO platform.backup_document_chunk (chunk_id, set_id, path, files, source_bytes, bytes, sha256)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [c.chunk_id, setId, c.path, c.files, c.source_bytes, c.bytes, c.sha256],
    );
    await q(
      `INSERT INTO platform.backup_document (storage_path, bytes, mtime_ms, chunk_id)
       SELECT * FROM unnest($1::text[], $2::bigint[], $3::bigint[], $4::text[])
       ON CONFLICT (storage_path) DO UPDATE
         SET bytes = EXCLUDED.bytes, mtime_ms = EXCLUDED.mtime_ms,
             chunk_id = EXCLUDED.chunk_id, copied_at = now()`,
      [
        written.taken.map((f) => f.storage_path),
        written.taken.map((f) => f.bytes),
        written.taken.map((f) => f.mtime_ms),
        written.taken.map(() => c.chunk_id),
      ],
    );
    await q("COMMIT");
  } catch (err) {
    await q("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    if (cli) cli.release();
  }
}

/* ── copies ──────────────────────────────────────────────────────────────── */

async function recordCopy(itemId, place, status, { bytes = null, error = null } = {}) {
  await platformDb.query(
    `INSERT INTO platform.backup_copy (item_id, place, status, bytes, error, updated_at)
     VALUES ($1,$2,$3,$4,$5, now())
     ON CONFLICT (item_id, place) DO UPDATE
       SET status = EXCLUDED.status, bytes = EXCLUDED.bytes, error = EXCLUDED.error, misses = 0, updated_at = now()`,
    [itemId, place, status, bytes, error ? String(error).slice(0, 1000) : null],
  );
}

/**
 * Upload every local set and chunk that the cloud does not have yet.
 *
 * Runs after each set, so a night the bucket was unreachable is caught up by
 * the next run rather than left as a gap. Files are uploaded straight from
 * disk; nothing is re-encrypted, so the cloud copy is byte-for-byte the local
 * one and the recorded sha256 holds in both places.
 *
 * A stop (`signal`) ends it between two files or inside one, and writes no
 * FAILED row: what the cloud does not have yet is still pending.
 */
async function copyPendingToCloud({ signal } = {}) {
  if (!(await store.cloud.configured())) return { configured: false, copied: 0, failed: 0 };

  const { rows: sets } = await platformDb.query(
    `SELECT s.set_id, s.tier, s.files
       FROM platform.backup_set s
      WHERE s.status IN ('OK','PARTIAL') AND s.removed_local_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM platform.backup_copy c
                         WHERE c.item_id = s.set_id AND c.place = 'cloud' AND c.status = 'OK')
      ORDER BY s.set_id`,
  );
  const { rows: chunks } = await platformDb.query(
    `SELECT d.chunk_id, d.path, d.bytes, d.sha256
       FROM platform.backup_document_chunk d
      WHERE d.removed_local_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM platform.backup_copy c
                         WHERE c.item_id = d.chunk_id AND c.place = 'cloud' AND c.status = 'OK')
      ORDER BY d.chunk_id`,
  );

  let copied = 0;
  let failed = 0;
  const errors = [];
  const upload = async (itemId, files) => {
    try {
      let bytes = 0;
      for (const f of files) {
        stop.check(signal);
        bytes += await copyFileToCloud(f, signal);
      }
      await recordCopy(itemId, "cloud", "OK", { bytes });
      copied++;
    } catch (err) {
      if (stop.isInterrupted(err)) throw err;
      failed++;
      errors.push(`${itemId}: ${err.message}`);
      await recordCopy(itemId, "cloud", "FAILED", { error: err.message }).catch(() => {});
      logger.error({ err, item: itemId }, "cloud backup copy failed");
    }
  };

  for (const s of sets) await upload(s.set_id, s.files || []);
  for (const c of chunks) await upload(c.chunk_id, [{ path: c.path, sha256: c.sha256 || null, bytes: c.bytes }]);
  return { configured: true, copied, failed, errors };
}

/** Attempts per file, and the wait before the 2nd and 3rd (a test seam). */
const CLOUD_ATTEMPTS = 3;
const cloudRetry = { delayMs: 20_000 };

/**
 * Put one local file in the bucket, and return its size once the bucket
 * holds it.
 *
 * The bucket's lock rules refuse to overwrite a key, so an upload must never
 * be sent blind: an attempt that LANDED but whose answer was lost (a timeout,
 * a dropped connection) leaves the key taken, and every later upload of it is
 * refused, for 90 days on a daily set and for ever on a document chunk. So the
 * bucket is asked first, and again after any failed attempt. When it already
 * holds the key, the copy counts only if it is provably this file
 * (`sameAsOurs`); a different file under our name is raised, never accepted.
 */
async function copyFileToCloud(f, signal) {
  const there = await store.cloud.head(f.path);
  if (there) return sameAsOurs(f, there, signal);

  let lastErr = null;
  for (let attempt = 1; attempt <= CLOUD_ATTEMPTS; attempt++) {
    try {
      const src = fsSync.createReadStream(await store.localFile(f.path));
      const put = await store.cloud.putStream(src, f.path, { sha256: f.sha256 || null, signal });
      if (f.sha256 && put.checksum !== f.sha256) {
        throw new Error(`${f.path}: the cloud copy's checksum does not match the local file`);
      }
      return put.bytes;
    } catch (err) {
      stop.check(signal);
      lastErr = err;
      logger.warn({ err, key: f.path, attempt }, "cloud backup upload attempt failed");
      const landed = await store.cloud.head(f.path).catch(() => null);
      if (landed) return sameAsOurs(f, landed, signal);
      if (attempt < CLOUD_ATTEMPTS) await stop.pause(cloudRetry.delayMs * attempt, signal);
      stop.check(signal);
    }
  }
  throw lastErr;
}

/**
 * Whether the object the bucket already holds under `f.path` is our file:
 * the same size, and the same sha256, read from the object's metadata when
 * it carries one, otherwise by reading the object back and hashing it. Returns
 * its size when it is; throws, naming both, when it is not.
 */
async function sameAsOurs(f, there, signal) {
  const localPath = await store.localFile(f.path);
  const ourBytes = f.bytes !== null && f.bytes !== undefined ? Number(f.bytes) : (await fs.stat(localPath)).size;
  if (Number(there.bytes) !== ourBytes) {
    throw new Error(
      `${f.path}: the bucket already holds a different file under this name (${there.bytes} bytes, ours ${ourBytes}), and its lock keeps it`,
    );
  }
  const ourSha = f.sha256 || (await sha256Of(fsSync.createReadStream(localPath), signal));
  const theirSha = there.sha256 || (await sha256Of(await store.cloud.openStream(f.path), signal));
  if (theirSha !== ourSha) {
    throw new Error(`${f.path}: the bucket already holds a different file under this name (same size, different contents), and its lock keeps it`);
  }
  logger.info({ key: f.path }, "the bucket already held this file, and it is ours");
  return ourBytes;
}

async function sha256Of(readable, signal) {
  const hash = crypto.createHash("sha256");
  for await (const chunk of readable) {
    stop.check(signal);
    hash.update(chunk);
  }
  return hash.digest("hex");
}

/* ── making a set ────────────────────────────────────────────────────────── */

/**
 * The good sets in the 40 days before this one (enough to see its Lagos month
 * and day). Measured from the set's own time, not the clock, so a set made
 * for a given moment gets the tier that moment deserves.
 *
 * Only COMPLETE sets count. A PARTIAL set (one where every tenant may have
 * failed) must not take the day's or the month's slot: the next complete set
 * then finds the slot empty and takes it, and is kept 90 days or forever.
 */
async function priorOkSetIds(beforeId, at) {
  const since = ladder.setIdFor(new Date(new Date(at).getTime() - 40 * 86_400_000));
  const { rows } = await platformDb.query(
    `SELECT set_id FROM platform.backup_set
      WHERE status = 'OK' AND set_id < $1 AND set_id >= $2`,
    [beforeId, since],
  );
  return rows.map((r) => r.set_id);
}

/**
 * A worker killed mid-set (out of memory, a crash; a release asks first, see
 * abandonSet) leaves its row RUNNING for ever, so nothing would prune its files.
 * Anything RUNNING for longer than a set can take is called FAILED here, and
 * its half-written files and unrecorded chunk are removed.
 */
async function closeInterruptedSets() {
  const { rows } = await platformDb.query(
    `UPDATE platform.backup_set
        SET status = 'FAILED', finished_at = now(),
            error = 'interrupted: the worker stopped while this set was being made'
      WHERE status = 'RUNNING' AND started_at < now() - interval '3 hours'
      RETURNING set_id, tier`,
  );
  const root = await store.localRoot();
  for (const s of rows) {
    await fs.rm(path.join(root, ...ladder.cloudSetPrefix(s.set_id, s.tier).split("/")), { recursive: true, force: true });
    await platformDb.query("UPDATE platform.backup_set SET removed_local_at = now() WHERE set_id = $1", [s.set_id]);
    for (const suffix of ["", "-legacy"]) {
      const chunkId = `docs-${s.set_id}${suffix}`;
      const { rows: known } = await platformDb.query(
        "SELECT 1 FROM platform.backup_document_chunk WHERE chunk_id = $1",
        [chunkId],
      );
      if (!known.length) {
        const f = await store.localFile(`documents/${chunkId}.tar.age`);
        await fs.rm(f, { force: true });
        await fs.rm(`${f}.partial`, { force: true });
      }
    }
    logger.warn({ set: s.set_id }, "an interrupted backup set was closed and its files removed");
  }
  return rows.map((r) => r.set_id);
}

/**
 * Leave nothing of a set that was asked to stop: its files, its half-written
 * documents chunk, the per-tenant records of dumps that went with it (a later
 * restore would look for a file that is gone), and last the set's own row. It
 * is not a FAILED set, because it did not fail: a new one is made after the
 * restart. If this is itself cut short, the row stays RUNNING and
 * closeInterruptedSets ends it later, as before.
 *
 * Only ever called before the set's documents chunk is recorded: a recorded
 * chunk is a finished copy that other sets rely on.
 */
async function abandonSet(setId, prefix, runIds) {
  const root = await store.localRoot();
  await fs.rm(path.join(root, ...prefix.split("/")), { recursive: true, force: true });
  for (const chunkId of [`docs-${setId}`, `docs-${setId}-legacy`]) {
    const f = await store.localFile(`documents/${chunkId}.tar.age`);
    await fs.rm(f, { force: true });
    await fs.rm(`${f}.partial`, { force: true });
  }
  await backupRuns.forgetRuns(runIds);
  await platformDb.query("DELETE FROM platform.backup_set WHERE set_id = $1 AND status = 'RUNNING'", [setId]);
  logger.info({ set: setId }, "a backup set was stopped for a restart: nothing of it is kept, and it is made again");
}

/**
 * Say a set or a copy went wrong, at once. The alert is a stored condition
 * (backup-alerts.service.js): `id` says which one, "set-failed" while the
 * newest finished set is FAILED or PARTIAL, "cloud-copy-failed" while the
 * cloud refuses a set. The condition ends, with an All Clear, when the facts
 * it is derived from change (backup-overview.problems), not when this
 * function is next called. Never throws.
 */
async function raiseFailure(subject, detail, id = "set-failed") {
  await require("./backup-alerts.service").reportFailure({ id, subject, detail });
}

/**
 * Make one set. Never throws for a backup failure: the set row says FAILED or
 * PARTIAL, `backup.failed` is raised, and the result says why. Throws only for
 * a programming error, when a set with this id already exists, or
 * BackupInterrupted when `signal` asked it to stop (nothing of it is kept).
 */
async function makeSet({ at = new Date(), tenants = null, signal } = {}) {
  stop.check(signal);
  await closeInterruptedSets().catch((err) => logger.error({ err }, "could not close interrupted backup sets"));
  const setId = ladder.setIdFor(at);
  const key = await keys.resolveKey();
  const tier = ladder.tierFor(at, await priorOkSetIds(setId, at));

  await platformDb.query(
    `INSERT INTO platform.backup_set (set_id, tier, status, started_at, key_recipient)
     VALUES ($1,$2,'RUNNING', now(), $3)`,
    [setId, tier, key ? key.recipient : null],
  );

  const started = Date.now();
  const prefix = ladder.cloudSetPrefix(setId, tier);
  const runIds = [];
  // A stop ends the set here; any other error goes on to where it is recorded.
  const endIfStopped = async (err) => {
    if (!stop.isInterrupted(err)) return;
    await abandonSet(setId, prefix, runIds).catch((e) =>
      logger.error({ err: e, set: setId }, "could not clear a stopped backup set; it is closed later"));
    throw err;
  };
  const files = [];
  const warnings = [];
  const manifest = {
    format: FORMAT,
    set_id: setId,
    tier,
    created_at: new Date(at).toISOString(),
    key_recipient: key ? key.recipient : null,
    databases: [],
    settings: null,
    globals: null,
    documents: null,
  };
  let dbOk = 0;
  let dbFailed = 0;
  let documentsPending = null;
  // Databases whose biggest index needs more restore memory than the cap
  // (restore-memory.js): told before the restore test meets them.
  const restoreOver = [];

  const finish = async (status, error) => {
    const bytes = files.reduce((n, f) => n + f.bytes, 0);
    // Only a set still RUNNING is finished. One already closed as interrupted
    // (and its files removed) must never come back as OK.
    const upd = await platformDb.query(
      `UPDATE platform.backup_set
          SET status=$2, finished_at=now(), bytes=$3, files=$4, databases_ok=$5,
              databases_failed=$6, warnings=$7, error=$8, documents_pending=$9
        WHERE set_id=$1 AND status='RUNNING'`,
      [setId, status, bytes, JSON.stringify(files), dbOk, dbFailed, JSON.stringify(warnings), error || null, documentsPending],
    );
    const closedElsewhere = upd && upd.rowCount === 0;
    if (closedElsewhere) {
      status = "FAILED";
      error = "this set was closed as interrupted while it was being made";
    }
    if (status === "OK" || status === "PARTIAL") await recordCopy(setId, "main", "OK", { bytes });
    return {
      set_id: setId,
      tier,
      status,
      bytes,
      files: files.length,
      databases_ok: dbOk,
      databases_failed: dbFailed,
      documents_pending: documentsPending,
      warnings,
      error: error || null,
      duration_ms: Date.now() - started,
      // Only known for a set that dumped its databases; null leaves the last
      // set's finding standing (recordMainPlace).
      restore_over: dbOk > 0 ? restoreOver : null,
    };
  };

  if (!key) {
    const r = await finish(
      "FAILED",
      "no backup encryption key is set (Integrations → Backup storage → Encryption key). Nothing was written unencrypted.",
    );
    await raiseFailure("Backup did not run: no encryption key is set", r.error);
    return r;
  }

  const root = await store.localRoot();

  // The free-space floor (3 Dec 2026: this disk filled and every deploy died).
  // A backup that would fill the disk takes the live database down with it, so
  // below the floor no set is started and backup.failed says why.
  await fs.mkdir(root, { recursive: true });
  const free = await freeBytes(root);
  if (free !== null && free < floorBytes()) {
    const r = await finish(
      "FAILED",
      `only ${gb(free)} GB free on this server; backups stop below ${config.BACKUP_MIN_FREE_GB} GB so they cannot fill the disk`,
    );
    await raiseFailure("Backup did not run: this server's disk is nearly full", r.error);
    return r;
  }

  const fileOf = (name) => path.join(root, ...`${prefix}${name}`.split("/"));
  const push = (name, w) => files.push({ path: `${prefix}${name}`, bytes: w.bytes, sha256: w.sha256 });

  // 1. The platform database. Without it a restore has tenants and no registry
  // to find them by, so its failure fails the set outright.
  try {
    const w = await dumpDatabase(platformConn(), key.recipient, fileOf("platform.dump.age"), { signal });
    push("platform.dump.age", w);
    const m = restoreMemoryOf("platform", w.largest);
    if (m.over) restoreOver.push(m.over);
    manifest.databases.push({ name: "platform", file: "platform.dump.age", bytes: w.bytes, sha256: w.sha256, tables: w.tables, rows: w.rows, restore_memory: m.entry });
    dbOk++;
  } catch (err) {
    await endIfStopped(err);
    dbFailed++;
    logger.error({ err, set: setId }, "platform database backup failed");
    const r = await finish("FAILED", `platform database: ${err.message}`);
    await raiseFailure("Backup failed: the platform database could not be dumped", r.error);
    return r;
  }

  // 2. Every tenant database, one at a time (sequential on purpose; see the
  // header of backup.service.js), each one recorded in backup_run as before so
  // per-tenant freshness and the restore paths keep working.
  const failedSlugs = [];
  // Why, in the alert itself: the console and the email say which company has
  // no copy in this set and what stopped it, not only its name.
  const failedWhy = [];
  let diskStop = null;
  for (const meta of tenants || (await tenantDatabases())) {
    const name = `tenants/${meta.slug}.dump.age`;
    const runId = await backupRuns.startRun({ tenantId: meta.tenant_id, slug: meta.slug, kind: "PG_DUMP" });
    runIds.push(runId);
    // The floor again before EVERY dump, not only at the start: a run of large
    // tenants can otherwise walk the disk below it one dump at a time.
    diskStop = diskStop || (await belowFloor(root));
    if (diskStop) {
      dbFailed++;
      failedSlugs.push(meta.slug);
      await backupRuns.finishRun(runId, { status: "FAILED", error: diskStop }).catch(() => {});
      continue;
    }
    try {
      const cred = await dbCredentials.resolveCredential(meta);
      const w = await dumpDatabase(
        { host: meta.db_host, port: meta.db_port, user: cred.user, password: cred.password, database: meta.db_name },
        key.recipient,
        fileOf(name),
        { signal },
      );
      push(name, w);
      const m = restoreMemoryOf(meta.slug, w.largest);
      if (m.over) restoreOver.push(m.over);
      manifest.databases.push({ name: meta.slug, file: name, bytes: w.bytes, sha256: w.sha256, tables: w.tables, rows: w.rows, restore_memory: m.entry });
      await backupRuns.finishRun(runId, { status: "OK", bytes: w.bytes, location: `local:${prefix}${name}`, checksum: w.sha256 });
      dbOk++;
    } catch (err) {
      await endIfStopped(err);
      dbFailed++;
      failedSlugs.push(meta.slug);
      failedWhy.push(`${meta.slug}: ${String(err.message).slice(0, 300)}`);
      await backupRuns.finishRun(runId, { status: "FAILED", error: err.message }).catch(() => {});
      logger.error({ err, slug: meta.slug, set: setId }, "tenant database backup failed");
    }
  }
  if (failedSlugs.length) warnings.push(`tenant databases not backed up: ${failedSlugs.join(", ")}`, ...failedWhy);
  if (diskStop) warnings.push(diskStop);

  // 3. Server settings and roles.
  // Missing settings do not make the set PARTIAL: they are captured at deploy
  // time, the first sets after this ships have none until the next deploy,
  // and the Backups screen shows the state. A capture that exists but cannot
  // be copied IS a failure of this set.
  try {
    const w = await copySettings(key.recipient, fileOf("settings.tar.age"));
    if (w.missing) manifest.settings = { missing: w.missing };
    else {
      push("settings.tar.age", w);
      manifest.settings = { file: "settings.tar.age", bytes: w.bytes, sha256: w.sha256, captured_at: w.captured_at };
    }
  } catch (err) {
    warnings.push(`server settings: ${err.message}`);
  }
  try {
    const w = await writeGlobals(key.recipient, fileOf("globals.sql.age"), signal);
    push("globals.sql.age", w);
    manifest.globals = { file: "globals.sql.age", bytes: w.bytes, sha256: w.sha256 };
  } catch (err) {
    await endIfStopped(err);
    // Best effort: roles can be recreated by provisioning, and a non-superuser
    // deployment cannot read them at all. Recorded, not alerted on its own.
    manifest.globals = { error: err.message };
  }

  // 4. Documents, new or changed since the last set. The last step a stop may
  // undo: once their chunk is recorded the set is finished instead, which
  // takes a moment.
  const chunkSummary = (c) =>
    c ? { chunk_id: c.chunk_id, path: c.path, files: c.files, bytes: c.bytes, sha256: c.sha256 } : null;
  try {
    const d = await writeDocumentsChunk(setId, key.recipient, signal);
    if (d.skipped) manifest.documents = { skipped: d.skipped };
    else {
      if (d.refused) warnings.push(d.refused);
      if (d.chunk) await recordChunk(setId, d);
      documentsPending = d.pending;
      manifest.documents = { chunk: chunkSummary(d.chunk), pending: d.pending, total_files: d.total_files };

      // 4b. The old layout's document copies, archived a slice at a time in
      // whatever room this set's chunk left (see writeLegacyChunk).
      if (!d.refused) {
        const l = await writeLegacyChunk(setId, key.recipient, d.known, d.cap_left, signal);
        if (l.refused) warnings.push(l.refused);
        if (l.chunk) await recordChunk(setId, l);
        manifest.documents.legacy = { chunk: chunkSummary(l.chunk), pending: l.pending, total_files: l.total };
      }
    }
  } catch (err) {
    await endIfStopped(err);
    warnings.push(`documents: ${err.message}`);
  }

  // 5. The manifest, encrypted like everything else.
  try {
    const { Readable } = require("stream");
    const body = Buffer.from(JSON.stringify({ ...manifest, warnings }, null, 2));
    const w = await encryptChildToFile(
      () => ({ child: { stdout: Readable.from([body]), kill() {} }, exited: Promise.resolve() }),
      key.recipient,
      fileOf("manifest.json.age"),
    );
    push("manifest.json.age", w);
  } catch (err) {
    const r = await finish("FAILED", `manifest: ${err.message}`);
    await raiseFailure("Backup failed: the set's manifest could not be written", r.error);
    return r;
  }

  const status = warnings.length ? "PARTIAL" : "OK";
  const result = await finish(status, null);
  if (status === "PARTIAL") {
    await raiseFailure(`Backup ${setId} is incomplete`, warnings.join("\n"));
  }
  logger[status === "OK" ? "info" : "warn"](result, "backup set made");
  return result;
}

/* ── the ladder in each place this server manages ───────────────────────── */

/**
 * This server keeps the last 2 nights. Older sets go once another place holds
 * them (ops or cloud). A set nobody else has is kept up to 7 days, by which
 * time `backup.stale` has been raising for days, and then goes too so a dead
 * ops server cannot fill this disk again; except that the NEWEST complete set
 * is never removed here, whatever its age, so this server is never left with
 * nothing to restore from.
 *
 * A document chunk goes the moment another place holds it: the live vault is
 * this server's quick undo for documents, and the chunk exists only to leave.
 * Until then it stays, because it is the only copy that ever leaves.
 *
 * The OLD layout (`pg/`, `objects/`) is not touched here. `pg/` ages out under
 * its own retention (the `prune` job, 30 daily and 12 weekly), by which time
 * this ladder reaches as far back; `objects/` is archived into legacy chunks
 * and left for a person to remove (see writeLegacyChunk).
 */
async function pruneLocal({ now = new Date() } = {}) {
  const root = await store.localRoot();
  const removed = [];
  // "Held elsewhere" means held by the CLOUD when a bucket is set up. Holding
  // it on the ops server alone was enough before, and that is how a document
  // chunk the cloud refused on 09/12/2026 left this disk an hour later with no
  // way to reach the bucket again. Only after a week (the age guards below) may
  // something the cloud still lacks go, so a long bucket outage cannot fill
  // the disk.
  const cloudOn = await store.cloud.configured().catch(() => false);
  const places = cloudOn ? "('cloud')" : "('ops','cloud')";
  const { rows: sets } = await platformDb.query(
    `SELECT s.set_id, s.tier, s.status,
            EXISTS (SELECT 1 FROM platform.backup_copy c
                     WHERE c.item_id = s.set_id AND c.place IN ${places} AND c.status = 'OK') AS elsewhere
       FROM platform.backup_set s
      WHERE s.removed_local_at IS NULL AND s.status <> 'RUNNING'`,
  );
  const newestOk = sets.filter((s) => s.status === "OK").map((s) => s.set_id).sort().pop() || null;
  const { remove } = ladder.applyLadder(
    sets.map((s) => ({ id: s.set_id, tier: s.tier, s })),
    { now, keepHours: Number(config.BACKUP_MAIN_KEEP_HOURS) },
  );
  for (const item of remove) {
    const s = item.s;
    if (s.set_id === newestOk) continue;
    const ageDays = (new Date(now) - ladder.setIdToDate(s.set_id)) / 86_400_000;
    if (s.status !== "FAILED" && !s.elsewhere && ageDays < 7) continue;
    await fs.rm(path.join(root, ...ladder.cloudSetPrefix(s.set_id, s.tier).split("/")), { recursive: true, force: true });
    await platformDb.query("UPDATE platform.backup_set SET removed_local_at = now() WHERE set_id = $1", [s.set_id]);
    await recordCopy(s.set_id, "main", "REMOVED");
    removed.push(s.set_id);
  }

  const { rows: chunks } = await platformDb.query(
    `SELECT d.chunk_id, d.path
       FROM platform.backup_document_chunk d
      WHERE d.removed_local_at IS NULL
        AND (EXISTS (SELECT 1 FROM platform.backup_copy c
                      WHERE c.item_id = d.chunk_id AND c.place IN ${places} AND c.status = 'OK')
             OR (d.created_at < now() - interval '7 days'
                 AND EXISTS (SELECT 1 FROM platform.backup_copy c
                              WHERE c.item_id = d.chunk_id AND c.place = 'ops' AND c.status = 'OK')))`,
  );
  for (const c of chunks) {
    await fs.rm(await store.localFile(c.path), { force: true });
    await platformDb.query("UPDATE platform.backup_document_chunk SET removed_local_at = now() WHERE chunk_id = $1", [c.chunk_id]);
    await recordCopy(c.chunk_id, "main", "REMOVED");
    removed.push(c.chunk_id);
  }

  // The old-layout figures (legacyStatus) walk all of `objects/` and read every
  // held document row, so they are worked out once per 6-hourly run, in
  // recordMainPlace, not here: this also runs after every ops report.
  return { removed };
}

/**
 * Where the old layout stands, for the Backups screen: how many files are
 * still in `objects/`, and whether every one of them is in a legacy chunk held
 * off this server (then, and only then, a person may delete the folder).
 */
async function legacyStatus(root) {
  const files = await walkDocuments(path.join(root, "objects"));
  if (!files.length) return { objects_files: 0, objects_bytes: 0, objects_safe_to_remove: null };
  const { rows } = await platformDb.query(
    `SELECT d.storage_path
       FROM platform.backup_document d
      WHERE EXISTS (SELECT 1 FROM platform.backup_copy c
                     WHERE c.item_id = d.chunk_id AND c.place IN ('ops','cloud') AND c.status = 'OK')`,
  );
  const held = new Set(rows.map((r) => r.storage_path));
  const covered = files.filter((f) => held.has(`legacy:objects/${f.storage_path}`) || held.has(f.storage_path));
  return {
    objects_files: files.length,
    objects_bytes: files.reduce((n, f) => n + f.bytes, 0),
    objects_safe_to_remove: covered.length === files.length,
  };
}

/**
 * Apply the ladder to the cloud copy. Keys carry the tier
 * (`sets/<tier>/<id>/…`), so this is the same rule the ops server and Drive
 * apply. A delete the bucket refuses (a bucket lock still holds it) is logged
 * and retried next time; that is the lock doing its job, not a failure.
 */
async function pruneCloud({ now = new Date() } = {}) {
  if (!(await store.cloud.configured())) return { configured: false, removed: [] };
  const objects = await store.cloud.list("sets/");
  const bySet = new Map();
  for (const o of objects) {
    const m = /^sets\/(6h|daily|monthly)\/([^/]+)\//.exec(o.key);
    if (!m) continue;
    if (!bySet.has(m[2])) bySet.set(m[2], { id: m[2], tier: m[1], keys: [] });
    bySet.get(m[2]).keys.push(o.key);
  }
  const { remove } = ladder.applyLadder([...bySet.values()], { now });
  const removed = [];
  const refused = [];
  for (const s of remove) {
    try {
      for (const k of s.keys) await store.cloud.remove(k);
      await recordCopy(s.id, "cloud", "REMOVED");
      removed.push(s.id);
    } catch (err) {
      refused.push({ set: s.id, error: err.message });
    }
  }
  if (refused.length) logger.warn({ refused: refused.length }, "cloud backup ladder: some removals were refused (bucket lock?)");
  return { configured: true, removed, refused };
}

/**
 * The whole 6-hourly job: make the set, copy it to the cloud, apply the
 * ladder here and in the cloud, and record this server's state.
 *
 * `signal` stops it early (backup-stop.js) by throwing BackupInterrupted. When
 * the set was already made and only its copying was cut, the error carries it
 * as `resume`, and the next run is given that as `opts.resume`: it carries on
 * with the copies instead of making a second set.
 */
async function runCycle(opts = {}) {
  // One cycle at a time across every process. Two at once (a second worker,
  // or Back Up Now during the 6-hourly run) could have one close the other's
  // set as "interrupted" and remove its files while it was still writing.
  // The lock is a session lock, so it is held on one dedicated connection and
  // let go when the cycle ends or the connection dies.
  const pool = _db.getOpsPool ? _db.getOpsPool() : null;
  const lockClient = pool ? await pool.connect() : null;
  try {
    if (lockClient) {
      const { rows } = await lockClient.query("SELECT pg_try_advisory_lock(hashtext('praxis-backup-set')) AS got");
      if (!rows[0].got) {
        logger.warn("a backup cycle is already running; this one is skipped");
        return { skipped: "another backup cycle is running", set: null, cloud: {}, prune: {} };
      }
    }
    return await cycleBody(opts);
  } finally {
    if (lockClient) {
      await lockClient.query("SELECT pg_advisory_unlock(hashtext('praxis-backup-set'))").catch(() => {});
      lockClient.release();
    }
  }
}

/**
 * A document chunk the cloud refused, which this server has since let go of,
 * can never reach the bucket: the only copies left are on the ops server and
 * in Google Drive, and nothing here can read those. Its documents are taken
 * off the "copied" list so this cycle's set copies the ones still in the vault
 * again, into a new chunk that does reach the bucket, and the refused copy is
 * no longer counted as lost. Run before the set is made, so the same cycle
 * picks them up. The old chunk stays where it is held.
 */
async function recopyCloudStranded() {
  if (!(await store.cloud.configured().catch(() => false))) return { chunks: [], documents: 0 };
  const { rows } = await platformDb.query(
    `SELECT k.chunk_id
       FROM platform.backup_document_chunk k
      WHERE k.removed_local_at IS NOT NULL
        AND EXISTS (SELECT 1 FROM platform.backup_copy c
                     WHERE c.item_id = k.chunk_id AND c.place = 'cloud' AND c.status = 'FAILED')
        AND NOT EXISTS (SELECT 1 FROM platform.backup_copy c
                         WHERE c.item_id = k.chunk_id AND c.place = 'cloud' AND c.status = 'OK')`,
  );
  let documents = 0;
  for (const { chunk_id } of rows) {
    const { rowCount } = await platformDb.query("DELETE FROM platform.backup_document WHERE chunk_id = $1", [chunk_id]);
    documents += rowCount || 0;
    await platformDb.query(
      "DELETE FROM platform.backup_copy WHERE item_id = $1 AND place = 'cloud' AND status = 'FAILED'",
      [chunk_id],
    );
  }
  const chunks = rows.map((r) => r.chunk_id);
  if (chunks.length) {
    logger.warn({ chunks, documents }, "document chunks the cloud never received are copied again in this set");
  }
  return { chunks, documents };
}

async function cycleBody(opts) {
  const done = opts.resume && opts.resume.set;
  if (!done) {
    await recopyCloudStranded().catch((err) => logger.error({ err }, "could not queue the cloud's missing document chunks again"));
  }
  const set = done || (await makeSet(opts));
  let cloud = { configured: false };
  try {
    cloud = await copyPendingToCloud({ signal: opts.signal });
    if (cloud.failed) {
      await raiseFailure(
        `Backup ${set.set_id} was not copied to the cloud`,
        cloud.errors.slice(0, 10).join("\n"),
        "cloud-copy-failed",
      );
    }
  } catch (err) {
    if (stop.isInterrupted(err)) {
      err.resume = { set };
      throw err;
    }
    cloud = { configured: true, error: err.message };
    // The cloud's copy rows are what the alert is derived from, so a cycle
    // that failed before it could write one writes the FAILED row itself;
    // otherwise the next sweep would call the trouble over. The next cycle
    // copies any set without an OK row, so this retries on its own.
    if (set.status === "OK" || set.status === "PARTIAL") {
      await recordCopy(set.set_id, "cloud", "FAILED", { error: err.message }).catch((e) =>
        logger.error({ err: e }, "could not record the failed cloud copy"),
      );
    }
    await raiseFailure(`Backup ${set.set_id} was not copied to the cloud`, err.message, "cloud-copy-failed");
  }

  const local = await pruneLocal().catch((err) => ({ error: err.message }));
  const cloudPrune = await pruneCloud().catch((err) => ({ error: err.message }));
  await recordMainPlace(set).catch((err) => logger.error({ err }, "could not record the main server's backup state"));
  return { set, cloud, prune: { local, cloud: cloudPrune } };
}

async function recordMainPlace(set) {
  const root = await store.localRoot();
  let free = null;
  try {
    const st = await fs.statfs(root);
    free = Number(st.bavail) * Number(st.bsize);
  } catch {
    /* @silent:storage — free space is a figure for the screen. A missing
       directory or an old Node without statfs leaves it blank, which the
       screen shows as unknown. */
  }
  const { rows } = await platformDb.query(
    `SELECT count(*)::int AS n, COALESCE(sum(bytes),0)::bigint AS bytes
       FROM platform.backup_set WHERE removed_local_at IS NULL AND status IN ('OK','PARTIAL')`,
  );
  const pending = set ? set.documents_pending : null;
  const legacy = await legacyStatus(root).catch(() => null);
  let settingsCapturedAt = null;
  try {
    settingsCapturedAt = (await fs.stat(path.join(root, "host-settings.tar.age"))).mtime.toISOString();
  } catch {
    /* @silent:storage — no capture yet; the screen says so. */
  }
  // Which databases need more restore memory than the cap, from the newest
  // set that dumped any; a set that did not keeps the last finding.
  let restoreOver = set && Array.isArray(set.restore_over) ? set.restore_over : null;
  if (restoreOver === null) {
    const { rows: prev } = await platformDb.query(
      `SELECT detail->'restore_memory_over' AS over FROM platform.backup_place WHERE place = 'main'`,
    );
    restoreOver = (prev[0] && Array.isArray(prev[0].over) && prev[0].over) || [];
  }
  await platformDb.query(
    `INSERT INTO platform.backup_place (place, configured, last_report_at, sets_held, bytes_held, free_bytes, error, detail)
     VALUES ('main', true, now(), $1, $2, $3, NULL, $4)
     ON CONFLICT (place) DO UPDATE SET configured = true, last_report_at = now(), sets_held = $1,
       bytes_held = $2, free_bytes = $3, error = NULL, detail = $4`,
    [
      rows[0].n,
      rows[0].bytes,
      free,
      JSON.stringify({ documents_pending: pending, legacy, settings_captured_at: settingsCapturedAt, restore_memory_over: restoreOver }),
    ],
  );
}

module.exports = {
  FORMAT,
  makeSet,
  restoreMemoryOf,
  largestRelations,
  runCycle,
  copyPendingToCloud,
  pruneLocal,
  pruneCloud,
  recordCopy,
  tenantDatabases,
  // exported for tests
  _internal: { pickChanged, walkDocuments, dumpDatabase, metAChange, run, encryptChildToFile, copyFileToCloud, cloudRetry, recopyCloudStranded },
};
