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
 */
async function encryptChildToFile(start, recipient, destFile) {
  await fs.mkdir(path.dirname(destFile), { recursive: true });
  const tmp = `${destFile}.partial`;
  // `start` spawns the producer HERE, after every await, and its output is
  // piped in the same tick. Spawning it first and awaiting anything before the
  // pipe is attached lost the whole output of a fast producer: the dry run on
  // 3 Dec 2026 wrote an encrypted EMPTY settings archive, because tar had
  // finished and its stdout was gone before the pipe existed.
  const { child, exited: childExited } = start();
  const enc = keys.encryptStream(recipient);
  const tap = new Tap();
  try {
    await Promise.all([
      pipeline(child.stdout, enc.input),
      pipeline(enc.output, tap, fsSync.createWriteStream(tmp, { mode: 0o600 })),
      childExited,
      enc.exited,
    ]);
    const counted = tap.result();
    const st = await fs.stat(tmp);
    if (st.size !== counted.bytes) {
      throw new Error(`short write: ${counted.bytes} bytes streamed, ${st.size} on disk`);
    }
    await fs.rename(tmp, destFile);
    return counted;
  } catch (err) {
    try {
      child.kill("SIGKILL");
    } catch {
      /* @silent:teardown — the producer may already have exited; the error that
         matters is `err`, rethrown below. */
    }
    await fs.unlink(tmp).catch(() => {});
    throw err;
  }
}

/** Spawn a binary, keeping the tail of stderr for the error it fails with. */
function run(bin, args, env = {}) {
  const child = spawn(bin, args, {
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", (d) => {
    stderr = (stderr + d.toString()).slice(-3000);
  });
  const exited = new Promise((resolve, reject) => {
    child.on("error", (err) => {
      reject(err.code === "ENOENT" ? new Error(`${bin} not found on this server`) : err);
    });
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${path.basename(bin)} exited ${code}: ${stderr.trim() || "no stderr"}`));
    });
  });
  // The caller awaits `exited`; this only stops an early rejection from being
  // reported as unhandled while the other half of the pipeline is set up.
  exited.catch(() => {});
  return { child, exited };
}

/* ── one database ────────────────────────────────────────────────────────── */

/**
 * Dump one database, with exact row counts from the same snapshot.
 *
 * `conn` is `{ host, port, user, password, database }`, connecting DIRECTLY
 * (never through the pooler: a transaction pooler cannot hold the exporting
 * transaction open for pg_dump).
 */
async function dumpDatabase(conn, recipient, destFile) {
  const { Client } = require("pg");
  const client = new Client({
    host: conn.host,
    port: conn.port,
    user: conn.user,
    password: conn.password,
    database: conn.database,
    ssl: config.DB_SSL ? { rejectUnauthorized: false } : false,
    application_name: "praxis-backup-set",
  });
  await client.connect();
  let open = false;
  try {
    // The exporting session sits idle while pg_dump runs. A server-side idle
    // timeout would end it, and pg_dump would lose the snapshot mid-dump.
    await client.query("SET idle_in_transaction_session_timeout = 0");
    await client.query("SET statement_timeout = 0");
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
    const counts = {};
    let rowsTotal = 0;
    for (const t of tables) {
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
        `--snapshot=${snapshot}`,
        `--host=${conn.host}`,
        `--port=${conn.port}`,
        `--username=${conn.user}`,
        conn.database,
      ],
      { PGPASSWORD: conn.password },
    );
    const written = await encryptChildToFile(start, recipient, destFile);
    return { ...written, tables: counts, table_count: tables.length, rows: rowsTotal };
  } finally {
    if (open) await client.query("COMMIT").catch(() => {});
    await client.end().catch(() => {});
  }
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
 * platform vault cannot be read), and the compose files. docker-compose.yml
 * mounts them read-only into the worker at BACKUP_SETTINGS_PATH.
 */
async function writeSettings(recipient, destFile) {
  const dir = config.BACKUP_SETTINGS_PATH;
  let entries = [];
  try {
    entries = await fs.readdir(dir);
  } catch {
    return { missing: `server settings are not mounted at ${dir}` };
  }
  if (!entries.includes(".env")) {
    return { missing: `no .env under ${dir}: the server settings were not backed up` };
  }
  return encryptChildToFile(() => run("tar", ["-c", "-f", "-", "-C", dir, "."]), recipient, destFile);
}

/** Postgres roles and their password hashes, so a stand-in can recreate them. */
async function writeGlobals(recipient, destFile) {
  const c = platformConn();
  const start = () => run(
    config.PG_DUMPALL_BIN,
    ["--globals-only", `--host=${c.host}`, `--port=${c.port}`, `--username=${c.user}`, `--database=${c.database}`],
    { PGPASSWORD: c.password },
  );
  return encryptChildToFile(start, recipient, destFile);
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

async function writeDocumentsChunk(setId, recipient) {
  if (config.STORAGE_DRIVER !== "local") {
    return { skipped: "documents live in a bucket (STORAGE_DRIVER=s3), not on this server's disk" };
  }
  const root = path.resolve(config.STORAGE_LOCAL_PATH);
  const files = await walkDocuments(root);
  const { rows } = await platformDb.query(
    "SELECT storage_path, bytes, mtime_ms FROM platform.backup_document",
  );
  const known = new Map(rows.map((r) => [r.storage_path, r]));
  const capBytes = Number(config.BACKUP_DOCUMENTS_CHUNK_MB) * 1024 * 1024;
  const { take, bytes, pending } = pickChanged(files, known, capBytes);
  if (!take.length) return { chunk: null, pending: 0, total_files: files.length };

  const chunkId = `docs-${setId}`;
  const rel = `documents/${chunkId}.tar.age`;
  const listDir = await fs.mkdtemp(path.join(os.tmpdir(), "praxis-docs-"));
  const listFile = path.join(listDir, "files.txt");
  try {
    await fs.writeFile(listFile, take.map((f) => f.storage_path).join("\n") + "\n");
    const written = await encryptChildToFile(
      () => run("tar", ["-c", "-f", "-", "-C", root, "-T", listFile]),
      recipient,
      await store.localFile(rel),
    );
    return {
      chunk: { chunk_id: chunkId, path: rel, files: take.length, source_bytes: bytes, ...written },
      taken: take,
      pending,
      total_files: files.length,
    };
  } finally {
    await fs.rm(listDir, { recursive: true, force: true }).catch(() => {});
  }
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
       SET status = EXCLUDED.status, bytes = EXCLUDED.bytes, error = EXCLUDED.error, updated_at = now()`,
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
 */
async function copyPendingToCloud() {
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
    `SELECT d.chunk_id, d.path, d.bytes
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
        const src = fsSync.createReadStream(await store.localFile(f.path));
        const put = await store.cloud.putStream(src, f.path);
        if (f.sha256 && put.checksum !== f.sha256) {
          throw new Error(`${f.path}: the cloud copy's checksum does not match the local file`);
        }
        bytes += put.bytes;
      }
      await recordCopy(itemId, "cloud", "OK", { bytes });
      copied++;
    } catch (err) {
      failed++;
      errors.push(`${itemId}: ${err.message}`);
      await recordCopy(itemId, "cloud", "FAILED", { error: err.message }).catch(() => {});
      logger.error({ err, item: itemId }, "cloud backup copy failed");
    }
  };

  for (const s of sets) await upload(s.set_id, s.files || []);
  for (const c of chunks) await upload(c.chunk_id, [{ path: c.path, sha256: null }]);
  return { configured: true, copied, failed, errors };
}

/* ── making a set ────────────────────────────────────────────────────────── */

/**
 * The good sets in the 40 days before this one (enough to see its Lagos month
 * and day). Measured from the set's own time, not the clock, so a set made
 * for a given moment gets the tier that moment deserves.
 */
async function priorOkSetIds(beforeId, at) {
  const since = ladder.setIdFor(new Date(new Date(at).getTime() - 40 * 86_400_000));
  const { rows } = await platformDb.query(
    `SELECT set_id FROM platform.backup_set
      WHERE status IN ('OK','PARTIAL') AND set_id < $1 AND set_id >= $2`,
    [beforeId, since],
  );
  return rows.map((r) => r.set_id);
}

async function raiseFailure(subject, detail) {
  try {
    const alerts = require("./alert-routing.service");
    await alerts.raise({ event: "backup.failed", subject, detail });
  } catch (err) {
    logger.error({ err }, "could not raise backup.failed");
  }
}

/**
 * Make one set. Never throws for a backup failure: the set row says FAILED or
 * PARTIAL, `backup.failed` is raised, and the result says why. Throws only for
 * a programming error, or when a set with this id already exists.
 */
async function makeSet({ at = new Date(), tenants = null } = {}) {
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

  const finish = async (status, error) => {
    const bytes = files.reduce((n, f) => n + f.bytes, 0);
    await platformDb.query(
      `UPDATE platform.backup_set
          SET status=$2, finished_at=now(), bytes=$3, files=$4, databases_ok=$5,
              databases_failed=$6, warnings=$7, error=$8, documents_pending=$9
        WHERE set_id=$1`,
      [setId, status, bytes, JSON.stringify(files), dbOk, dbFailed, JSON.stringify(warnings), error || null, documentsPending],
    );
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
  const fileOf = (name) => path.join(root, ...`${prefix}${name}`.split("/"));
  const push = (name, w) => files.push({ path: `${prefix}${name}`, bytes: w.bytes, sha256: w.sha256 });

  // 1. The platform database. Without it a restore has tenants and no registry
  // to find them by, so its failure fails the set outright.
  try {
    const w = await dumpDatabase(platformConn(), key.recipient, fileOf("platform.dump.age"));
    push("platform.dump.age", w);
    manifest.databases.push({ name: "platform", file: "platform.dump.age", bytes: w.bytes, sha256: w.sha256, tables: w.tables, rows: w.rows });
    dbOk++;
  } catch (err) {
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
  for (const meta of tenants || (await tenantDatabases())) {
    const name = `tenants/${meta.slug}.dump.age`;
    const runId = await backupRuns.startRun({ tenantId: meta.tenant_id, slug: meta.slug, kind: "PG_DUMP" });
    try {
      const cred = await dbCredentials.resolveCredential(meta);
      const w = await dumpDatabase(
        { host: meta.db_host, port: meta.db_port, user: cred.user, password: cred.password, database: meta.db_name },
        key.recipient,
        fileOf(name),
      );
      push(name, w);
      manifest.databases.push({ name: meta.slug, file: name, bytes: w.bytes, sha256: w.sha256, tables: w.tables, rows: w.rows });
      await backupRuns.finishRun(runId, { status: "OK", bytes: w.bytes, location: `local:${prefix}${name}`, checksum: w.sha256 });
      dbOk++;
    } catch (err) {
      dbFailed++;
      failedSlugs.push(meta.slug);
      await backupRuns.finishRun(runId, { status: "FAILED", error: err.message }).catch(() => {});
      logger.error({ err, slug: meta.slug, set: setId }, "tenant database backup failed");
    }
  }
  if (failedSlugs.length) warnings.push(`tenant databases not backed up: ${failedSlugs.join(", ")}`);

  // 3. Server settings and roles.
  try {
    const w = await writeSettings(key.recipient, fileOf("settings.tar.age"));
    if (w.missing) warnings.push(w.missing);
    else {
      push("settings.tar.age", w);
      manifest.settings = { file: "settings.tar.age", bytes: w.bytes, sha256: w.sha256 };
    }
  } catch (err) {
    warnings.push(`server settings: ${err.message}`);
  }
  try {
    const w = await writeGlobals(key.recipient, fileOf("globals.sql.age"));
    push("globals.sql.age", w);
    manifest.globals = { file: "globals.sql.age", bytes: w.bytes, sha256: w.sha256 };
  } catch (err) {
    // Best effort: roles can be recreated by provisioning, and a non-superuser
    // deployment cannot read them at all. Recorded, not alerted on its own.
    manifest.globals = { error: err.message };
  }

  // 4. Documents, new or changed since the last set.
  try {
    const d = await writeDocumentsChunk(setId, key.recipient);
    if (d.skipped) manifest.documents = { skipped: d.skipped };
    else {
      if (d.chunk) await recordChunk(setId, d);
      documentsPending = d.pending;
      manifest.documents = {
        chunk: d.chunk ? { chunk_id: d.chunk.chunk_id, path: d.chunk.path, files: d.chunk.files, bytes: d.chunk.bytes, sha256: d.chunk.sha256 } : null,
        pending: d.pending,
        total_files: d.total_files,
      };
    }
  } catch (err) {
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
 * them (ops or cloud); a set nobody else has is kept up to 7 days, by which
 * time `backup.stale` has been raising for days, and then goes too so a dead
 * ops server cannot fill this disk again. Document chunks are never removed
 * here until another place holds them: a chunk is the only copy of the
 * documents in it that ever leaves this server.
 */
async function pruneLocal({ now = new Date() } = {}) {
  const root = await store.localRoot();
  const removed = [];
  const { rows: sets } = await platformDb.query(
    `SELECT s.set_id, s.tier, s.status,
            EXISTS (SELECT 1 FROM platform.backup_copy c
                     WHERE c.item_id = s.set_id AND c.place IN ('ops','cloud') AND c.status = 'OK') AS elsewhere
       FROM platform.backup_set s
      WHERE s.removed_local_at IS NULL AND s.status <> 'RUNNING'`,
  );
  const { remove } = ladder.applyLadder(
    sets.map((s) => ({ id: s.set_id, tier: s.tier, s })),
    { now, keepHours: Number(config.BACKUP_MAIN_KEEP_HOURS) },
  );
  for (const item of remove) {
    const s = item.s;
    const ageDays = (new Date(now) - ladder.setIdToDate(s.set_id)) / 86_400_000;
    if (s.status !== "FAILED" && !s.elsewhere && ageDays < 7) continue;
    await fs.rm(path.join(root, ...ladder.cloudSetPrefix(s.set_id, s.tier).split("/")), { recursive: true, force: true });
    await platformDb.query("UPDATE platform.backup_set SET removed_local_at = now() WHERE set_id = $1", [s.set_id]);
    await recordCopy(s.set_id, "main", "REMOVED");
    removed.push(s.set_id);
  }

  const { rows: chunks } = await platformDb.query(
    `SELECT d.chunk_id, d.path, d.created_at
       FROM platform.backup_document_chunk d
      WHERE d.removed_local_at IS NULL
        AND d.created_at < $1
        AND EXISTS (SELECT 1 FROM platform.backup_copy c
                     WHERE c.item_id = d.chunk_id AND c.place IN ('ops','cloud') AND c.status = 'OK')`,
    [new Date(new Date(now).getTime() - Number(config.BACKUP_MAIN_KEEP_HOURS) * 3_600_000)],
  );
  for (const c of chunks) {
    await fs.rm(await store.localFile(c.path), { force: true });
    await platformDb.query("UPDATE platform.backup_document_chunk SET removed_local_at = now() WHERE chunk_id = $1", [c.chunk_id]);
    await recordCopy(c.chunk_id, "main", "REMOVED");
    removed.push(c.chunk_id);
  }

  const legacy = await pruneLegacyLocal(root);
  return { removed, legacy };
}

/**
 * The old layout under the local backup directory: unencrypted per-tenant
 * dumps in `pg/` and a full second copy of every document in `objects/`. Both
 * sat on the disk they were meant to protect, and `objects/` was never pruned,
 * which is the "./data/backups grows without limit" finding.
 *
 * They are removed only once the new sets have taken over: a set copied off
 * this server exists, and every document has been put in a chunk that is
 * itself copied off. Until then they stay, because until then they may be the
 * only copy anybody has.
 */
async function pruneLegacyLocal(root) {
  const { rows } = await platformDb.query(
    `SELECT
       EXISTS (SELECT 1 FROM platform.backup_copy c JOIN platform.backup_set s ON s.set_id = c.item_id
                WHERE c.place IN ('ops','cloud') AND c.status = 'OK') AS set_elsewhere,
       NOT EXISTS (SELECT 1 FROM platform.backup_document_chunk d
                    WHERE NOT EXISTS (SELECT 1 FROM platform.backup_copy c
                                       WHERE c.item_id = d.chunk_id AND c.place IN ('ops','cloud') AND c.status = 'OK'))
         AS chunks_elsewhere,
       (SELECT s.documents_pending FROM platform.backup_set s
         WHERE s.status IN ('OK','PARTIAL') ORDER BY s.set_id DESC LIMIT 1) AS pending`,
  );
  const r = rows[0] || {};
  if (!r.set_elsewhere || !r.chunks_elsewhere || r.pending !== 0) {
    return { removed: false, reason: "waiting until a set and every document are copied off this server" };
  }
  const gone = [];
  for (const dir of ["pg", "objects"]) {
    const full = path.join(root, dir);
    if (fsSync.existsSync(full)) {
      await fs.rm(full, { recursive: true, force: true });
      gone.push(dir);
    }
  }
  if (gone.length) logger.info({ gone }, "old unencrypted backups removed from this server");
  return { removed: gone.length > 0, dirs: gone };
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
 */
async function runCycle(opts = {}) {
  const set = await makeSet(opts);
  let cloud = { configured: false };
  try {
    cloud = await copyPendingToCloud();
    if (cloud.failed) {
      await raiseFailure(
        `Backup ${set.set_id} was not copied to the cloud`,
        cloud.errors.slice(0, 10).join("\n"),
      );
    }
  } catch (err) {
    cloud = { configured: true, error: err.message };
    await raiseFailure(`Backup ${set.set_id} was not copied to the cloud`, err.message);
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
  await platformDb.query(
    `INSERT INTO platform.backup_place (place, configured, last_report_at, sets_held, bytes_held, free_bytes, error, detail)
     VALUES ('main', true, now(), $1, $2, $3, NULL, $4)
     ON CONFLICT (place) DO UPDATE SET configured = true, last_report_at = now(), sets_held = $1,
       bytes_held = $2, free_bytes = $3, error = NULL, detail = $4`,
    [rows[0].n, rows[0].bytes, free, JSON.stringify({ documents_pending: pending })],
  );
}

module.exports = {
  FORMAT,
  makeSet,
  runCycle,
  copyPendingToCloud,
  pruneLocal,
  pruneCloud,
  recordCopy,
  tenantDatabases,
  // exported for tests
  _internal: { pickChanged, walkDocuments, dumpDatabase, encryptChildToFile },
};
