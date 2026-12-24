/**
 * Migration file applier — reusable core shared by the CLI scripts and the
 * platform API. Plain `pg` (no ORM); each file runs inside one transaction, one
 * statement at a time (runFileSql says why).
 * Idempotent via a per-database ledger public.schema_migration(scope, filename),
 * so migrate/provision re-run safely and existing tenants can be upgraded.
 */
"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { Client } = require("pg");
const { config } = require("../../config/env");
const { logger } = require("../../config/logger");
const { guardClient } = require("../../shared/db/db-outage");
const { split, UnsplittableSql } = require("./standby/sql-split");

const MIGRATIONS = path.resolve(__dirname, "../../../migrations");

const sorted = (dir, filter = () => true) =>
  fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".sql") && filter(f))
    .sort()
    .map((f) => path.join(dir, f));

const files = {
  platform: () => sorted(path.join(MIGRATIONS, "platform")),
  tenantBootstrap: () => [path.join(MIGRATIONS, "tenant", "0001_extensions.sql")],
  tenantSchema: () =>
    sorted(path.join(MIGRATIONS, "tenant"), (f) => !f.startsWith("0001_")),
  tenantSeeds: () => sorted(path.join(MIGRATIONS, "seeds"), (f) => /^90/.test(f)),
  platformSeeds: () =>
    sorted(path.join(MIGRATIONS, "seeds"), (f) => /^91/.test(f)),
};

/**
 * `opts.host` / `opts.port` override the default server.
 *
 * WHY THE OVERRIDE EXISTS
 *
 *   The registry records a host per tenant precisely so a tenant CAN be moved
 *   to a second Postgres server, and the backup path honours it. Everything
 *   here assumed the default, so the day a tenant moved, its restore rehearsal
 *   would have built the scratch copy on the wrong server and compared it
 *   against the wrong original — and still reported "passed". Defaults are
 *   unchanged, so every existing caller behaves exactly as before.
 */
function client(database, opts = {}) {
  const superuser = opts.superuser === true;
  return guardClient(new Client({
    host: opts.host || config.TENANT_DB_HOST_DEFAULT,
    port: opts.port || config.TENANT_DB_PORT_DEFAULT,
    database,
    user: superuser ? config.TENANT_DB_SUPERUSER : config.DB_USER,
    password: superuser
      ? config.TENANT_DB_SUPERUSER_PASSWORD
      : config.DB_PASSWORD,
    ssl: config.DB_SSL ? { rejectUnauthorized: false } : false,
  }));
}

async function ensureDatabase(dbName, at = {}) {
  const admin = client("postgres", { superuser: true, host: at.host, port: at.port });
  await admin.connect();
  try {
    const { rows } = await admin.query(
      "SELECT 1 FROM pg_database WHERE datname=$1",
      [dbName],
    );
    if (rows.length === 0) {
      await admin.query(`CREATE DATABASE "${dbName}"`);
      logger.info({ dbName }, "created database");
      return true;
    }
    return false;
  } finally {
    await admin.end();
  }
}

async function ensureLedger(cli) {
  await cli.query(
    "CREATE TABLE IF NOT EXISTS public.schema_migration (" +
      "scope text NOT NULL, filename text NOT NULL, " +
      "applied_at timestamptz NOT NULL DEFAULT now(), " +
      "PRIMARY KEY (scope, filename))",
  );
  // WS-S4 — content drift.
  //
  // The ledger keys on FILENAME, so a file edited after a tenant has already
  // run it never re-applies and nothing notices. `fleetSchemaStatus()` compares
  // file COUNTS, which is blind to it by construction: the count is identical
  // before and after the edit. That is the one drift class the existing check
  // cannot see, and it is the one that produces two tenants with the same
  // migration list and different schemas.
  //
  // Recording the hash at apply time makes it detectable — the applied hash and
  // the current file can simply be compared. Added here rather than in a
  // migration file because the ledger is created by this function, not by a
  // migration, and it must exist on every tenant DB including ones provisioned
  // before this change.
  await cli.query(
    "ALTER TABLE public.schema_migration ADD COLUMN IF NOT EXISTS sha256 text",
  );
}

/**
 * SHA-256 of a migration file's bytes.
 *
 * Line endings are normalised first. Without that, the same file checked out on
 * Windows and Linux hashes differently and every tenant looks drifted — a check
 * that cries wolf on a clean repository gets switched off, which is worse than
 * not having it.
 */
function hashFile(filePath) {
  const raw = fs.readFileSync(filePath, "utf8").replace(/\r\n/g, "\n");
  return crypto.createHash("sha256").update(raw, "utf8").digest("hex");
}

/**
 * The ledger key for a migration file — ALWAYS with forward slashes.
 *
 * ── WHY THIS IS NOT JUST path.relative ──────────────────────────────────────
 *
 * `path.relative` returns the host separator, so the same file is
 * `tenant/0120_events_workflow.sql` on Linux and
 * `tenant\0120_events_workflow.sql` on Windows. That string is the ledger's
 * PRIMARY KEY (`public.schema_migration(scope, filename)`) and the value
 * `appliedSet` compares against to decide what has already run.
 *
 * So a database migrated from a Windows workstation and then migrated again
 * from Linux — CI, Docker, the deploy host — finds NO row it recognises and
 * re-applies every migration from 0001. The reverse is equally true. Nothing
 * errors; the run just reports several hundred files applied to a database that
 * already had them.
 *
 * Most migrations survive that, because they are written `IF NOT EXISTS`. Not
 * all of them do: `check-migration-idempotency.js` reports 49 files carrying a
 * known idempotency backlog, and those are the ones that would do damage.
 *
 * Normalising here rather than at the comparison because the key must be
 * host-independent at WRITE time too — otherwise every Windows run keeps
 * seeding rows nothing else can read.
 *
 * A database whose ledger already holds backslash rows will re-apply once, on
 * the first run after this change, and be consistent from then on. That is the
 * same exposure it has had all along, taken deliberately and once.
 */
function ledgerKey(absPath) {
  return path.relative(MIGRATIONS, absPath).split(path.sep).join("/");
}

async function appliedSet(cli, scope) {
  const { rows } = await cli.query(
    "SELECT filename FROM public.schema_migration WHERE scope=$1",
    [scope],
  );
  // Both forms are accepted on READ, so a ledger written by an older Windows
  // run still counts as applied and the one-off re-apply above is avoided
  // wherever it can be. Only the normalised form is ever WRITTEN.
  const set = new Set();
  for (const r of rows) {
    set.add(r.filename);
    if (typeof r.filename === "string" && r.filename.includes("\\")) {
      set.add(r.filename.split("\\").join("/"));
    }
  }
  return set;
}

/**
 * Run one migration file's SQL on `cli`, ONE STATEMENT AT A TIME, after its
 * `SET search_path`.
 *
 * The live copy on the ops server replays each schema change at the exact
 * place in the stream where it happened, and it can only do that when every
 * change is its own statement (standby/sql-split.js says why). The file still
 * runs inside the caller's transaction, so it is exactly as atomic as before.
 *
 * A file the splitter cannot split safely (it refuses rather than guesses)
 * is sent whole, as it always was; the live copy then replays it as one.
 */
async function runFileSql(cli, sql, searchPath) {
  let statements;
  try {
    statements = split(sql);
  } catch (err) {
    if (!(err instanceof UnsplittableSql)) throw err;
    logger.warn({ reason: err.message }, "migration sent whole: it could not be split into statements");
    statements = null;
  }
  if (searchPath) await cli.query(`SET search_path = ${searchPath}`);
  if (!statements) {
    await cli.query(sql);
    return;
  }
  for (let i = 0; i < statements.length; i += 1) {
    try {
      await cli.query(statements[i]);
    } catch (err) {
      // Name the statement, so the error points at the line to look at.
      const first = statements[i]
        .split("\n")
        .map((l) => l.trim())
        .find((l) => l && !l.startsWith("--"));
      err.message = `${err.message} (statement ${i + 1} of ${statements.length}: ${String(first || "").slice(0, 120)})`;
      throw err;
    }
  }
}

async function applyTracked(cli, fileList, opts) {
  const searchPath = opts.searchPath;
  const scope = opts.scope;
  // When the caller already holds an explicit transaction (wipeSandbox wraps the
  // whole DROP → CREATE → re-apply in one), the per-file BEGIN/COMMIT must be
  // SKIPPED. Postgres has no nested transactions: a `BEGIN` issued inside an open
  // transaction is only a warning, but the first `COMMIT` then commits the
  // CALLER's transaction too — so the "all-or-nothing" rebuild silently became
  // "committed through the first file, then each later file on its own". A
  // failure on file #2+ left the tenant with a partial schema (DROP committed,
  // re-apply abandoned) while the ledger and the log both claimed the previous
  // sandbox was preserved. With wrapTransaction=false the caller's COMMIT/ROLLBACK
  // provides the atomicity across every file and every ledger row.
  const wrap = opts.wrapTransaction !== false;
  await ensureLedger(cli);
  const done = await appliedSet(cli, scope);
  let applied = 0;
  for (const f of fileList) {
    const name = ledgerKey(f);
    if (done.has(name)) continue;
    const sql = fs.readFileSync(f, "utf8");
    // DATA 3.1: the DDL and the ledger row must commit together.
    //
    // These used to be two separate statements. A multi-statement simple query
    // is its own implicit transaction, so the FILE was atomic — but the INSERT
    // that records it was a second round-trip. Lose the connection, the pod, or
    // the deploy between the two and the schema change is applied while the
    // ledger says it is not. The next run re-applies it: fine for
    // `CREATE TABLE IF NOT EXISTS`, silently destructive for an `ALTER ... ADD
    // COLUMN` with a default backfill, an `UPDATE`, or a seed INSERT.
    //
    // One explicit transaction closes the window. Nothing is lost by wrapping:
    // the file was already running inside an implicit transaction block, so any
    // statement that cannot run in one (CREATE INDEX CONCURRENTLY, VACUUM,
    // CREATE DATABASE) could never have run here anyway — verified, none of the
    // 99 migration files in the repository uses one.
    //
    // The SET search_path is inside the transaction deliberately: it must not
    // leak to the next file, and ROLLBACK reverts it. The file's statements
    // then run one by one (runFileSql), still inside this one transaction.
    try {
      if (wrap) await cli.query("BEGIN");
      try {
        await runFileSql(cli, sql, searchPath);
        await cli.query(
          "INSERT INTO public.schema_migration(scope, filename, sha256) VALUES ($1,$2,$3)",
          [scope, name, hashFile(f)],
        );
        if (wrap) await cli.query("COMMIT");
      } catch (err) {
        // A failed ROLLBACK must never mask the error that caused it. When the
        // caller owns the transaction (wrap=false) there is nothing to roll back
        // here — the caller's own catch does it, once, for the whole rebuild.
        if (wrap) {
          try {
            await cli.query("ROLLBACK");
          } catch {
            /* @silent:teardown — connection already gone; the original error is the useful one */
          }
        }
        throw err;
      }
      applied += 1;
      logger.debug({ file: name, scope }, "applied migration");
    } catch (err) {
      throw new Error(`Failed applying ${name} [${scope}]: ${err.message}`);
    }
  }
  return applied;
}

async function applyFiles(cli, fileList, opts = {}) {
  const searchPath = opts.searchPath;
  for (const f of fileList) {
    const sql = fs.readFileSync(f, "utf8");
    await runFileSql(cli, sql, searchPath);
  }
}

const slugOk = (s) =>
  typeof s === "string" && /^[a-z][a-z0-9_]{1,40}$/.test(s);
const tenantDbName = (slug) => `tenant_${slug}`;

/**
 * WS-S4 — files whose CONTENT has changed since a database applied them.
 *
 * The ledger keys on filename, so an edited migration never re-applies and the
 * count-based drift check cannot see it: the count is identical before and
 * after the edit. Comparing the recorded hash against the file on disk is the
 * only way to catch it, and it is worth catching — it is precisely how two
 * tenants end up with the same migration list and different schemas.
 *
 * Rows recorded BEFORE this column existed have a null hash. Those are reported
 * separately as `unhashed` rather than as drift: "we cannot tell" is a
 * different claim from "this changed", and conflating them would flag every
 * pre-existing tenant as drifted on the day this ships, which is how a new
 * check gets ignored.
 */
async function contentDrift(cli, scope) {
  const { rows } = await cli.query(
    "SELECT filename, sha256 FROM public.schema_migration WHERE scope=$1",
    [scope],
  );

  const drifted = [];
  const unhashed = [];
  let checked = 0;

  for (const r of rows) {
    // Guard the filename before it reaches path.join. A row without a usable
    // one is not a drift finding, it is a row this check has nothing to say
    // about — and letting `path.join(dir, undefined)` throw would take the
    // WHOLE fleet status down with it, reporting every tenant as unreachable
    // over a secondary check. That is the "cries wolf" failure that gets a
    // check switched off, and it would block a deploy on a healthy fleet.
    if (!r.filename || typeof r.filename !== "string") continue;

    const abs = path.join(MIGRATIONS, r.filename);
    if (!fs.existsSync(abs)) continue; // a file deleted from the repo is a different problem
    if (!r.sha256) {
      unhashed.push(r.filename);
      continue;
    }
    checked += 1;
    const current = hashFile(abs);
    if (current !== r.sha256) {
      drifted.push({ filename: r.filename, applied_sha256: r.sha256, current_sha256: current });
    }
  }

  return { checked, drifted, unhashed };
}

module.exports = {
  files,
  client,
  ensureDatabase,
  ensureLedger,
  appliedSet,
  applyTracked,
  applyFiles,
  runFileSql,
  hashFile,
  contentDrift,
  slugOk,
  tenantDbName,
  MIGRATIONS,
};
