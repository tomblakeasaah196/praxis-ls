/**
 * The standby agent: keeps the live copy on the ops server (doc/STANDBY.md).
 *
 * It runs beside the copy's Postgres and does, every ten seconds:
 *
 *   1. for each database the main server holds (the platform one and every
 *      tenant's): make sure a copy exists and is subscribed, building one the
 *      first time (roles, schema, then the first copy of every table);
 *   2. write a heartbeat on the main server and see how long it takes to reach
 *      the copy: that is the lag, measured end to end, the number the promise
 *      ("at most 1 minute of entered data at risk") is about;
 *   3. pick up tables a migration added (the copy starts receiving a new table
 *      only when told to) and schema changes that had to wait for their rows;
 *   4. write status.json for the watch service and the console, and email when
 *      a copy has been behind or stopped for three minutes, then an all clear.
 *
 * Every 15 minutes it fetches the main server's settings (encrypted to the
 * backup key) so the copy's app runs with exactly the main server's `.env`,
 * and it builds the copy's app image when a deploy brings new code.
 *
 * It also runs the switch (switch.js, with the rules in controller.js):
 * the two observers, the hold-off and its emails, the switch over and back,
 * Cloudflare, this server's web server route and certificate, and drills.
 *
 * Commands (docker exec praxis-standby-agent node agent.js <command>):
 *
 *   status           what the loop last saw
 *   verify           exact row counts of every table, main against copy
 *   switch-now       ask the loop to switch over now (as the console does)
 *   switch-back-now  ask the loop to switch back, once the main server holds
 *                    everything entered here
 *   drill            switch over and straight back, timed, report emailed
 *   drills on|off    the monthly drill (first Sunday, 02:00 Lagos)
 *   proxy on|off     the one-time cutover: the apex and wildcard records
 *                    through Cloudflare's proxy (or back to DNS only)
 *   release-main     hand the role note back to the main server after a
 *                    switch over that stopped before this server took over
 *   promote          take over: stop copying, set sequences, start the app
 *                    for real (switch-now also moves the addresses)
 *   reverse-sync     after a stand-in, rebuild the main server's databases as
 *                    copies of this one (the stale ones are kept aside)
 *   return           at a quiet moment: freeze, let the main server catch the
 *                    last rows, prove the counts equal, hand back, and become
 *                    the copy again without copying everything afresh
 *   resync <db>      throw one copy away and build it again
 *
 * Runs as root in its container with the Docker socket (it restarts the app it
 * looks after), on a server that is already ours. Nothing in it listens.
 */
"use strict";

const fs = require("fs");
const fsp = require("fs/promises");
const path = require("path");
const crypto = require("crypto");
const { spawn } = require("child_process");
const { Client } = require("pg");
const plan = require("./plan");

/** Beside this file in a bundle (bundle.sh copies them); in the repository, where they live. */
function sibling(name, repoPath) {
  for (const p of [`./${name}`, repoPath]) {
    try {
      return require(p);
    } catch (err) {
      if (err.code !== "MODULE_NOT_FOUND") throw err;
    }
  }
  return null;
}
const objects = sibling("objects", "../../../src/services/platform/standby/objects");
const roleNote = sibling("role", "../../../src/services/platform/standby/role");
const sqlSplit = sibling("sql-split", "../../../src/services/platform/standby/sql-split");
// Optional: without it the agent logs instead of emailing.
const mail = sibling("mail", "../../backup-agent/mail");

const ROOT = process.env.STANDBY_ROOT || "/opt/praxis-ops/standby";
const CFG = {
  root: ROOT,
  // Where GitHub publishes the app image (public; one multi-platform tag per commit).
  appImageRepo: process.env.STANDBY_APP_IMAGE || "ghcr.io/tomblakeasaah196/praxis-ls-runtime",
  // How long after a deploy to keep asking for that image before building here.
  appImageWaitMs: Number(process.env.STANDBY_APP_IMAGE_WAIT_MIN || 20) * 60_000,
  stateDir: path.join(ROOT, "state"),
  secretsDir: path.join(ROOT, "secrets"),
  srcDir: path.join(ROOT, "src"),
  composeFile: path.join(ROOT, "docker-compose.yml"),
  project: process.env.STANDBY_PROJECT || "praxis-standby",
  keyFile: process.env.KEY_FILE || "/backup.key",
  mailFile: process.env.MAIL_FILE || "/config/alerts.env",
  // The main server itself, never through Cloudflare (see ops-server/backup-agent/agent.js).
  mainUrl: (process.env.MAIN_URL || "https://main-server.praxisls.com").replace(/\/+$/, ""),
  mainDb: { host: process.env.MAIN_DB_HOST || "link", port: Number(process.env.MAIN_DB_PORT || 5432) },
  // Where the copy's own Postgres reaches the main server's. The same as the
  // agent's way in production (both on the compose network); a test runs the
  // agent outside that network.
  mainDbFromCopy: {
    host: process.env.MAIN_DB_HOST_FROM_COPY || process.env.MAIN_DB_HOST || "link",
    port: Number(process.env.MAIN_DB_PORT_FROM_COPY || process.env.MAIN_DB_PORT || 5432),
  },
  localDb: { host: process.env.LOCAL_DB_HOST || "postgres", port: Number(process.env.LOCAL_DB_PORT || 5432) },
  // Where the main server's Postgres reaches this one, on the way back.
  localDbFromMain: { host: process.env.LOCAL_DB_HOST_FROM_MAIN || "standby-link", port: Number(process.env.LOCAL_DB_PORT_FROM_MAIN || 5433) },
  apiUrl: process.env.STANDBY_API_URL || "http://api:8080",
  loopSeconds: Number(process.env.LOOP_SECONDS || 10),
  maxLagSeconds: Number(process.env.MAX_LAG_SECONDS || 60),
  sequenceMargin: 1_000_000,
};

/* ── small helpers ───────────────────────────────────────────────────────── */

// The loop logs to stdout (docker logs); a command prints its result there,
// so its progress goes to stderr.
const COMMAND_MODE = require.main === module && process.argv.length > 2;
function log(msg, extra) {
  (COMMAND_MODE ? process.stderr : process.stdout).write(JSON.stringify({ t: new Date().toISOString(), msg, ...(extra || {}) }) + "\n");
}

function ident(name) {
  return `"${String(name).replace(/"/g, '""')}"`;
}

function lit(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

async function readJson(file, fallback) {
  try {
    return JSON.parse(await fsp.readFile(file, "utf8"));
  } catch {
    return fallback;
  }
}

async function writeJson(file, value, mode = 0o640) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.partial`;
  await fsp.writeFile(tmp, JSON.stringify(value, null, 2), { mode });
  await fsp.rename(tmp, file);
}

async function writeSecret(file, text) {
  const tmp = `${file}.partial`;
  await fsp.writeFile(tmp, text, { mode: 0o600 });
  await fsp.rename(tmp, file);
}

function run(bin, args, { env = {}, input = null, timeoutMs = 0 } = {}) {
  return new Promise((resolve) => {
    const child = spawn(bin, args, { env: { ...process.env, ...env }, stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    let timer = null;
    if (timeoutMs) timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.stdout.on("data", (d) => (out = (out + d).slice(-2_000_000)));
    child.stderr.on("data", (d) => (err = (err + d).slice(-20_000)));
    child.on("error", (e) => resolve({ code: -1, out, err: String(e.message) }));
    child.on("close", (code) => {
      if (timer) clearTimeout(timer);
      resolve({ code, out, err });
    });
    if (input !== null) child.stdin.end(input);
    else child.stdin.end();
  });
}

function compose(args, opts) {
  return run("docker", ["compose", "-p", CFG.project, "-f", CFG.composeFile, ...args], opts);
}

/* ── settings: the main server's .env, and this server's own values ──────── */

function readIdentity() {
  try {
    const m = /AGE-SECRET-KEY-1[QPZRY9X8GF2TVDW0S3JN54KHCE6MUA7L]{58}/.exec(fs.readFileSync(CFG.keyFile, "utf8"));
    return m ? m[0] : null;
  } catch {
    return null;
  }
}

/** Same derivation as backup-crypto.agentToken on the main server. */
function agentToken(identity) {
  return crypto.createHmac("sha256", identity).update("praxis-backup-agent:v1").digest("hex");
}

function mainEnv() {
  try {
    return plan.parseEnv(fs.readFileSync(path.join(CFG.secretsDir, "main.env"), "utf8"));
  } catch {
    return null;
  }
}

/** This server's own values (.env beside the compose file, written at setup). */
function localEnv() {
  try {
    return plan.parseEnv(fs.readFileSync(path.join(CFG.root, ".env"), "utf8"));
  } catch {
    return {};
  }
}

/**
 * Fetch the main server's newest settings capture, open it with the backup
 * key and keep its `.env`. Returns { changed } or { error }.
 */
async function refreshSettings() {
  const identity = readIdentity();
  if (!identity) return { error: `no backup key at ${CFG.keyFile}` };
  let res;
  try {
    res = await fetch(`${CFG.mainUrl}/api/platform/backup-agent/host-settings`, {
      headers: { Authorization: `Bearer ${agentToken(identity)}` },
      signal: AbortSignal.timeout(30_000),
    });
  } catch (err) {
    return { error: `the main server did not answer for its settings: ${err.message}` };
  }
  if (res.status === 404) return { error: "the main server has not captured its settings with the current backup key yet (the next deploy does)" };
  if (!res.ok) return { error: `the main server refused the settings request (HTTP ${res.status})` };
  const sealed = Buffer.from(await res.arrayBuffer());
  const dir = await fsp.mkdtemp(path.join(CFG.secretsDir, ".settings-"));
  try {
    await fsp.writeFile(path.join(dir, "s.tar.age"), sealed, { mode: 0o600 });
    const opened = await run("sh", ["-c", 'age -d -i "$1" "$2" | tar -xO -f - .env', "sh", CFG.keyFile, path.join(dir, "s.tar.age")]);
    if (opened.code !== 0 || !opened.out.includes("DB_PASSWORD")) {
      return { error: `could not open the main server's settings: ${opened.err.trim().slice(0, 200) || "no .env inside"}` };
    }
    const file = path.join(CFG.secretsDir, "main.env");
    let before = "";
    try {
      before = await fsp.readFile(file, "utf8");
    } catch {
      /* first time */
    }
    if (before === opened.out) return { changed: false, capturedAt: res.headers.get("x-captured-at") };
    await writeSecret(file, opened.out);
    return { changed: true, capturedAt: res.headers.get("x-captured-at") };
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
}

/**
 * The copy's Postgres starts with the main server's superuser name and
 * password, so the app's settings work here unchanged. Used on first start
 * only (Postgres ignores it once its data exists; syncRoles keeps the
 * password in step after that).
 */
async function writeDbEnv() {
  const e = mainEnv();
  if (!e) return false;
  const text = `POSTGRES_USER=${e.TENANT_DB_SUPERUSER || e.DB_USER}
POSTGRES_PASSWORD=${e.TENANT_DB_SUPERUSER_PASSWORD || e.DB_PASSWORD}
POSTGRES_DB=postgres
`;
  const file = path.join(CFG.secretsDir, "db.env");
  if ((await fsp.readFile(file, "utf8").catch(() => "")) === text) return false;
  await writeSecret(file, text);
  return true;
}

/** Start whatever of the copy's services is not running (cheap when all are). */
async function servicesUp(role) {
  // No --build: install.sh builds the images; rebuilding here every 5 minutes
  // recreated the tunnel each time and cut every copy for a moment.
  const r = await compose(["up", "-d", "postgres", "link", "redis", "turn"]);
  if (r.code !== 0) log("could not start the copy's services", { err: r.err.trim().slice(-300) });
  const img = await run("docker", ["image", "inspect", "praxis-standby-app:current", "--format", "{{.Id}}"]);
  if (img.code === 0) {
    await compose(["up", "-d", "api"]);
    if (role === "active") await compose(["--profile", "active", "up", "-d", "worker"]);
  }
  return r.code === 0;
}

/** Write app.env for the copy's app. True when it changed. */
async function writeAppEnv({ active }) {
  const env = await fsp.readFile(path.join(CFG.secretsDir, "main.env"), "utf8").catch(() => null);
  if (!env) return false;
  const text = plan.buildAppEnv(env, localEnv(), { active });
  const file = path.join(CFG.root, "app.env");
  const before = await fsp.readFile(file, "utf8").catch(() => "");
  if (before === text) return false;
  await writeSecret(file, text);
  return true;
}

/* ── database connections ────────────────────────────────────────────────── */

function creds() {
  const e = mainEnv();
  if (!e) throw new Error("the main server's settings have not been fetched yet");
  return {
    user: e.TENANT_DB_SUPERUSER || e.DB_USER,
    password: e.TENANT_DB_SUPERUSER_PASSWORD || e.DB_PASSWORD,
    platformDb: e.DB_NAME || "praxislsdata",
    replPassword: e.STANDBY_REPL_PASSWORD || "",
  };
}

/**
 * A schema dump, loaded in batches of statements, one round trip each. psql
 * sends a dump one statement at a time, and the way back crosses the Atlantic:
 * on the first drill (4 Dec 2026) tenant_acme's 13,492 statements went at 7 a
 * second, and the 15-minute limit cut the load half way. Each batch is its own
 * transaction, on one session, so the dump's SET lines hold for all of them.
 */
async function loadSchema(target, db, text, { batch = 250 } = {}) {
  // pg_dump 16.10+ brackets the dump in psql meta-commands (\restrict).
  const sql = text.split("\n").filter((l) => !/^\\/.test(l)).join("\n");
  let statements;
  try {
    statements = sqlSplit.split(sql);
  } catch (err) {
    if (!(err instanceof sqlSplit.UnsplittableSql)) throw err;
    statements = [sql.replace(/;\s*$/, "")]; // one batch, one round trip
  }
  const cli = await connect(target, db, { queryTimeoutMs: 10 * 60_000, options: "-c praxis.no_capture=on" });
  try {
    for (let i = 0; i < statements.length; i += batch) {
      const part = statements.slice(i, i + batch);
      try {
        await cli.query(part.map((s) => `${s};`).join("\n"));
      } catch (err) {
        throw new Error(`schema load failed in statements ${i + 1} to ${i + part.length} of ${statements.length}: ${err.message}`);
      }
    }
  } finally {
    await cli.end().catch(() => {});
  }
  return statements.length;
}

async function connect(where, database, extra = {}) {
  const c = creds();
  const cli = new Client({
    host: where.host,
    port: where.port,
    database,
    user: c.user,
    password: c.password,
    connectionTimeoutMillis: 10_000,
    query_timeout: extra.queryTimeoutMs || 120_000,
    application_name: "praxis-standby-agent",
    options: extra.options,
  });
  cli.on("error", () => {});
  await cli.connect();
  return cli;
}

async function withDb(where, database, fn, extra) {
  const cli = await connect(where, database, extra);
  try {
    return await fn(cli);
  } finally {
    await cli.end().catch(() => {});
  }
}

const onMain = (db, fn, extra) => withDb(CFG.mainDb, db, fn, extra);
const onLocal = (db, fn, extra) => withDb(CFG.localDb, db, fn, extra);

/** The databases the main server holds and has prepared to be copied. */
async function mainDatabases() {
  const c = creds();
  return onMain(c.platformDb, async (cli) => {
    const { rows } = await cli.query(
      "SELECT DISTINCT db_name FROM platform.tenant_database WHERE coalesce(is_active, true) ORDER BY db_name",
    );
    const names = [c.platformDb, ...rows.map((r) => r.db_name).filter((d) => d !== c.platformDb)];
    return names.filter(plan.plainIdent);
  });
}

/* ── roles: the main server's, with their passwords ──────────────────────── */

const ROLE_FLAGS = [
  ["rolcanlogin", "LOGIN", "NOLOGIN"],
  ["rolreplication", "REPLICATION", "NOREPLICATION"],
  ["rolcreatedb", "CREATEDB", "NOCREATEDB"],
  ["rolcreaterole", "CREATEROLE", "NOCREATEROLE"],
  ["rolinherit", "INHERIT", "NOINHERIT"],
  // Past the company wall's row rules (migration 16500). The replicator has it:
  // it reads each table's first copy, on the way back as well as on the way
  // here, and without it a walled table would arrive empty. The app's own
  // logins must never have it, on either server.
  ["rolbypassrls", "BYPASSRLS", "NOBYPASSRLS"],
];

/** Copy every role from `fromDb`'s server to `toDb`'s, passwords included. */
async function syncRoles(from = CFG.mainDb, to = CFG.localDb) {
  const c = creds();
  const roles = await withDb(from, "postgres", async (cli) => (await cli.query(
    `SELECT rolname, rolpassword, rolcanlogin, rolreplication, rolcreatedb, rolcreaterole, rolinherit, rolbypassrls, rolsuper, rolconnlimit
       FROM pg_authid WHERE rolname NOT LIKE 'pg\\_%' ORDER BY rolname`,
  )).rows);
  const members = await withDb(from, "postgres", async (cli) => (await cli.query(
    `SELECT r.rolname AS role, m.rolname AS member FROM pg_auth_members a
       JOIN pg_roles r ON r.oid = a.roleid JOIN pg_roles m ON m.oid = a.member
      WHERE m.rolname NOT LIKE 'pg\\_%'`,
  )).rows);
  await withDb(to, "postgres", async (cli) => {
    await cli.query("SET praxis.no_capture = 'on'");
    const have = new Set((await cli.query("SELECT rolname FROM pg_roles")).rows.map((r) => r.rolname));
    for (const r of roles) {
      const pw = r.rolpassword ? `PASSWORD ${lit(r.rolpassword)}` : "PASSWORD NULL";
      if (r.rolname === c.user) {
        // The superuser both servers sign in with: its password only.
        await cli.query(`ALTER ROLE ${ident(r.rolname)} ${pw}`);
        continue;
      }
      if (!have.has(r.rolname)) await cli.query(`CREATE ROLE ${ident(r.rolname)}`);
      const flags = ROLE_FLAGS.map(([k, yes, no]) => (r[k] ? yes : no)).join(" ");
      await cli.query(`ALTER ROLE ${ident(r.rolname)} ${flags} ${r.rolsuper ? "SUPERUSER" : "NOSUPERUSER"} CONNECTION LIMIT ${Number(r.rolconnlimit)} ${pw}`);
    }
    for (const m of members) {
      await cli.query(`GRANT ${ident(m.role)} TO ${ident(m.member)}`).catch(() => {});
    }
  });
  return roles.length;
}

/**
 * Where the replicator would read a walled table as if it held nobody: it is
 * not past the row rules on that server, and one of these databases has rules
 * awake. One sentence for each server; none when all is well.
 */
async function blindReplicator(dbs, servers = [["the main server", CFG.mainDb], ["this server", CFG.localDb]]) {
  const out = [];
  for (const [name, where] of servers) {
    const { rows } = await withDb(where, "postgres", (cli) => cli.query("SELECT rolbypassrls OR rolsuper AS ok FROM pg_roles WHERE rolname = $1", [objects.REPLICATOR]));
    if (rows[0] && rows[0].ok) continue;
    const present = (await withDb(where, "postgres", (cli) => cli.query("SELECT datname FROM pg_database WHERE datname = ANY($1) ORDER BY 1", [dbs]))).rows.map((r) => r.datname);
    const walled = [];
    for (const db of present) {
      const awake = await withDb(where, db, (cli) => cli.query("SELECT EXISTS (SELECT 1 FROM pg_class WHERE relrowsecurity) AS on"));
      if (awake.rows[0].on) walled.push(db);
    }
    if (walled.length) out.push(`${objects.REPLICATOR} on ${name} is behind the row rules of ${walled.join(", ")}: a new copy read from there would arrive without its rows. Do not switch back until this is gone.`);
  }
  return out;
}

/* ── one copy ────────────────────────────────────────────────────────────── */

/** Owned sequences of a database and the column each one feeds. */
const SEQUENCES_SQL = `
SELECT s.oid::regclass::text AS seq, c.oid::regclass::text AS rel, a.attname AS col
  FROM pg_class s
  JOIN pg_depend d ON d.objid = s.oid AND d.classid = 'pg_class'::regclass
                  AND d.refclassid = 'pg_class'::regclass AND d.deptype IN ('a', 'i')
  JOIN pg_class c ON c.oid = d.refobjid
  JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = d.refobjsubid
 WHERE s.relkind = 'S'
 ORDER BY 1`;

/** Set every owned sequence from its column: exactly past the top, or `margin` beyond it. */
async function setSequences(cli, { margin = 0 } = {}) {
  // One query for all of them (the main server may be 160 ms away): each
  // column's highest value read on the server, then the same rule as
  // plan.sequenceTarget: past the top (plus the margin), or 1 not yet used.
  const { rows } = await cli.query(
    `WITH s AS (${SEQUENCES_SQL.replace(/\s+ORDER BY 1\s*$/, "")}),
          m AS (SELECT seq, coalesce((xpath('/row/m/text()', query_to_xml(format('SELECT max(%I)::bigint AS m FROM %s', col, rel), false, true, '')))[1]::text::bigint, 0) AS mx FROM s)
     SELECT count(*)::int AS n FROM (
       SELECT setval(seq::regclass, CASE WHEN mx + $1::bigint > 0 THEN mx + $1::bigint ELSE 1 END, mx + $1::bigint > 0) FROM m) x`,
    [margin]);
  return rows[0].n;
}

/** Guards on every table that has none yet (objects.js). */
async function addGuards(cli) {
  // The backups' read access on the bookkeeping, for the tenant's own role,
  // here too: a switch back rebuilds the main server's databases from these,
  // grants included, and a stand-in's own backups dump them. The role comes
  // from this server's copy of the tenant registry; capture off, never replayed.
  const db = (await cli.query("SELECT current_database() AS d")).rows[0].d;
  const roles = await onLocal(creds().platformDb, async (p) => {
    const reg = await p.query("SELECT to_regclass('platform.tenant_database') IS NOT NULL AS ok");
    return reg.rows[0].ok ? (await p.query(objects.DUMP_ROLES_SQL, [db])).rows.map((r) => r.app_role) : [];
  });
  const read = objects.readGrantSql(roles);
  if (read) await cli.query(`BEGIN; SET LOCAL praxis.no_capture = 'on'; ${read} COMMIT;`);
  const { rows } = await cli.query(objects.UNGUARDED_TABLES_SQL);
  if (!rows.length) return 0;
  // One round trip for all of them: over the tunnel, four statements a table
  // for 840 tables took minutes. A transaction per table, and a table the
  // replay dropped meanwhile skipped (objects.guardsSql says why).
  try {
    await cli.query(objects.guardsSql(rows.map((r) => r.rel)));
  } catch (err) {
    // The rest of the batch was abandoned with the failed table's transaction.
    await cli.query("ROLLBACK").catch(() => {}); // @silent:teardown the error below is the one to report
    throw err;
  }
  return rows.length;
}

/**
 * Who may open the database, and per-role settings inside it, exactly as on
 * the source. pg_dump of one database carries neither. They matter: on the
 * main server CONNECT is revoked from PUBLIC so each tenant's role opens only
 * its own database (WS-S2), and each tenant role's search_path is set per
 * database. A copy without them would let a tenant's role into another
 * tenant's database while it stands in.
 */
async function copyDatabaseAccess(source, target, db) {
  const acl = await withDb(source, "postgres", async (cli) => (await cli.query(
    `SELECT pg_get_userbyid(d.datdba) AS owner, d.datacl IS NULL AS default_acl,
            CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END AS grantee,
            a.privilege_type, a.is_grantable
       FROM pg_database d LEFT JOIN LATERAL aclexplode(d.datacl) a ON true
      WHERE d.datname = $1`, [db])).rows);
  const settings = await withDb(source, "postgres", async (cli) => (await cli.query(
    `SELECT r.rolname, s.setconfig FROM pg_db_role_setting s
       JOIN pg_database d ON d.oid = s.setdatabase LEFT JOIN pg_roles r ON r.oid = s.setrole
      WHERE d.datname = $1`, [db])).rows);
  if (!acl.length) return;
  await withDb(target, "postgres", async (cli) => {
    await cli.query("SET praxis.no_capture = 'on'");
    const have = new Set((await cli.query("SELECT rolname FROM pg_roles")).rows.map((r) => r.rolname));
    if (have.has(acl[0].owner)) await cli.query(`ALTER DATABASE ${ident(db)} OWNER TO ${ident(acl[0].owner)}`);
    if (!acl[0].default_acl) {
      await cli.query(`REVOKE ALL ON DATABASE ${ident(db)} FROM PUBLIC`);
      for (const a of acl) {
        if (!a.grantee || (a.grantee !== "PUBLIC" && !have.has(a.grantee))) continue;
        const to = a.grantee === "PUBLIC" ? "PUBLIC" : ident(a.grantee);
        await cli.query(`GRANT ${a.privilege_type} ON DATABASE ${ident(db)} TO ${to}${a.is_grantable ? " WITH GRANT OPTION" : ""}`);
      }
    }
    for (const s of settings) {
      for (const kv of s.setconfig || []) {
        const i = kv.indexOf("=");
        const key = kv.slice(0, i);
        const value = kv.slice(i + 1);
        // This agent's own marker is set per copy, never carried across.
        if (!/^[a-z_][a-z0-9_.]*$/.test(key) || key.startsWith("praxis.")) continue;
        // search_path is a list (live, public), every other value one literal.
        const v = key === "search_path" ? value.split(",").map((p) => ident(p.trim().replace(/^"(.*)"$/, "$1"))).join(", ") : lit(value);
        if (s.rolname && have.has(s.rolname)) await cli.query(`ALTER ROLE ${ident(s.rolname)} IN DATABASE ${ident(db)} SET ${key} = ${v}`);
        else if (!s.rolname) await cli.query(`ALTER DATABASE ${ident(db)} SET ${key} = ${v}`);
      }
    }
  });
}

/**
 * Build the copy of `db` from nothing: database, schema (in one snapshot with
 * the last schema change it holds), guards, sequences far ahead, subscription.
 * The first copy of the rows then runs inside Postgres, table by table.
 * `source`/`target` are swapped by reverseSync to rebuild the main server.
 */
async function buildCopy(db, { source = CFG.mainDb, target = CFG.localDb, subName = plan.subName(db), conn } = {}) {
  if (!plan.plainIdent(db)) throw new Error(`not a database name this agent handles: ${db}`);
  const c = creds();
  log("building a copy", { db, subscription: subName });

  // A slot of the same name left on the source by an earlier attempt.
  await withDb(source, db, (cli) => cli.query(
    "SELECT pg_drop_replication_slot(slot_name) FROM pg_replication_slots WHERE slot_name = $1 AND NOT active",
    [subName],
  ));

  await withDb(target, "postgres", async (cli) => {
    await cli.query("SET praxis.no_capture = 'on'");
    const { rows } = await cli.query("SELECT 1 FROM pg_database WHERE datname = $1", [db]);
    if (rows.length) await cli.query(`DROP DATABASE ${ident(db)} WITH (FORCE)`);
    await cli.query(`CREATE DATABASE ${ident(db)}`);
  });

  // Schema, in the same snapshot as the number of the last change it holds.
  const snap = await connect(source, db);
  let replayAfter;
  try {
    await snap.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
    const { rows } = await snap.query(
      "SELECT pg_export_snapshot() AS s, (SELECT coalesce(max(id), 0) FROM praxis_standby.ddl_log) AS last",
    );
    replayAfter = String(rows[0].last);
    // Through a file, not a pipe: each side's exit code is then its own.
    const tmp = await fsp.mkdtemp(path.join(require("os").tmpdir(), "praxis-schema-"));
    const file = path.join(tmp, "schema.sql");
    try {
      const dump = await run("pg_dump", ["-h", source.host, "-p", String(source.port), "-U", c.user, "-d", db,
        `--snapshot=${rows[0].s}`, "--schema-only", "--no-subscriptions", "-f", file],
      { env: { PGPASSWORD: c.password }, timeoutMs: 15 * 60_000 });
      if (dump.code !== 0) throw new Error(`schema dump failed: ${dump.err.trim().slice(-400)}`);
      await loadSchema(target, db, await fsp.readFile(file, "utf8"));
    } finally {
      await fsp.rm(tmp, { recursive: true, force: true });
    }
    await snap.query("COMMIT");
  } finally {
    await snap.end().catch(() => {});
  }

  await copyDatabaseAccess(source, target, db);
  await withDb(target, "postgres", (cli) => cli.query(`ALTER DATABASE ${ident(db)} SET praxis.replay_after = ${lit(replayAfter)}`));
  await withDb(target, db, async (cli) => {
    await cli.query("SET praxis.no_capture = 'on'");
    // The copy's ddl_log and deferred list start empty: their rows arrive with
    // the first copy (ddl_log) or are this copy's own (deferred).
    await cli.query("TRUNCATE praxis_standby.ddl_log, praxis_standby.deferred");
    await addGuards(cli);
    await setSequences(cli, { margin: CFG.sequenceMargin });
    await cli.query(
      `CREATE SUBSCRIPTION ${ident(subName)} CONNECTION ${lit(conn || `host=${CFG.mainDbFromCopy.host} port=${CFG.mainDbFromCopy.port} dbname=${db} user=${objects.REPLICATOR} password=${c.replPassword} sslmode=disable`)}
         PUBLICATION ${objects.PUBLICATION}
         WITH (copy_data = true, origin = none, run_as_owner = true, streaming = on, slot_name = ${lit(subName)})`,
    );
  });
  return { replayAfter };
}

/** What one copy looks like now (no writes, except the heartbeat on the source). */
async function measure(db, { source = CFG.mainDb, target = CFG.localDb, subName = plan.subName(db) } = {}) {
  const out = { db, exists: false, subscribed: false, running: false, tablesTotal: 0, tablesReady: 0, lagSeconds: null, lagBytes: null, caughtUp: false, deferred: 0, error: null };
  const present = await withDb(target, "postgres", async (cli) => (await cli.query("SELECT 1 FROM pg_database WHERE datname = $1", [db])).rows.length > 0);
  if (!present) return out;
  out.exists = true;
  await withDb(target, db, async (cli) => {
    const sub = (await cli.query(
      `SELECT s.subenabled, st.pid, st.last_msg_receipt_time, ss.apply_error_count, ss.sync_error_count
         FROM pg_subscription s LEFT JOIN pg_stat_subscription st ON st.subid = s.oid AND st.relid IS NULL
         LEFT JOIN pg_stat_subscription_stats ss ON ss.subid = s.oid
        WHERE s.subname = $1`, [subName])).rows[0];
    if (!sub) return;
    out.subscribed = true;
    out.enabled = sub.subenabled;
    out.running = Boolean(sub.pid);
    out.applyErrors = Number(sub.apply_error_count || 0);
    out.syncErrors = Number(sub.sync_error_count || 0);
    const rel = (await cli.query(
      `SELECT count(*)::int AS total, count(*) FILTER (WHERE r.srsubstate = 'r')::int AS ready
         FROM pg_subscription_rel r JOIN pg_subscription s ON s.oid = r.srsubid WHERE s.subname = $1`, [subName])).rows[0];
    out.tablesTotal = rel.total;
    out.tablesReady = rel.ready;
    out.deferred = (await cli.query("SELECT count(*)::int AS n FROM praxis_standby.deferred WHERE done_at IS NULL")).rows[0].n;
  });
  if (!out.subscribed) return out;
  // The heartbeat: written on the source, timed until it shows on the copy.
  const wrote = await withDb(source, db, async (cli) => {
    const slot = (await cli.query(
      "SELECT pg_wal_lsn_diff(pg_current_wal_lsn(), confirmed_flush_lsn)::bigint AS behind FROM pg_replication_slots WHERE slot_name = $1",
      [subName])).rows[0];
    out.lagBytes = slot ? Number(slot.behind) : null;
    return (await cli.query(
      `INSERT INTO praxis_standby.beat (id, beat_at, origin) VALUES (1, clock_timestamp(), 'source')
       ON CONFLICT (id) DO UPDATE SET beat_at = EXCLUDED.beat_at RETURNING beat_at`)).rows[0].beat_at;
  });
  const deadline = Date.now() + 3000;
  await withDb(target, db, async (cli) => {
    for (;;) {
      const r = (await cli.query("SELECT beat_at, clock_timestamp() AS now FROM praxis_standby.beat WHERE id = 1")).rows[0];
      if (r && r.beat_at >= wrote) {
        // Everything the source committed before this beat has now been
        // applied here, schema changes included.
        out.caughtUp = true;
        out.lagSeconds = Math.max(0, (Date.now() - wrote.getTime()) / 1000);
        return;
      }
      if (Date.now() > deadline) {
        out.lagSeconds = r ? Math.max(0, (Date.now() - r.beat_at.getTime()) / 1000) : null;
        return;
      }
      await new Promise((r2) => setTimeout(r2, 200));
    }
  });
  return out;
}

/**
 * Tables a migration added: the copy receives a new table only once told to
 * (REFRESH PUBLICATION). Its rows on the copy so far can only be ones a
 * replayed statement put there, so they are cleared first and the table is
 * then copied whole from the source.
 */
async function pickUpNewTables(db, { source = CFG.mainDb, target = CFG.localDb, subName = plan.subName(db) } = {}) {
  const published = await withDb(source, db, async (cli) => (await cli.query(
    "SELECT format('%I.%I', schemaname, tablename) AS t FROM pg_publication_tables WHERE pubname = $1", [objects.PUBLICATION],
  )).rows.map((r) => r.t));
  return withDb(target, db, async (cli) => {
    const subscribed = (await cli.query(
      `SELECT r.srrelid::regclass::text AS t FROM pg_subscription_rel r JOIN pg_subscription s ON s.oid = r.srsubid WHERE s.subname = $1`,
      [subName])).rows.map((r) => r.t);
    const local = (await cli.query(
      `SELECT c.oid::regclass::text AS t FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE c.relkind = 'r' AND n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname NOT LIKE 'pg\\_%'`,
    )).rows.map((r) => r.t);
    // regclass text is schema-qualified only when outside the search_path;
    // compare in one form.
    const norm = (t) => (t.includes(".") ? t : `public.${t}`);
    const gaps = plan.tableGaps(published.map(norm), subscribed.map(norm), local.map(norm));
    // REFRESH looks up every published table on the copy and fails outright
    // ("relation ... does not exist") while one has not arrived yet: a table
    // absent here is still on its way down the stream, so wait for it.
    if (gaps.toAdd.length && !gaps.absent.length) {
      await addGuards(cli);
      // Each table cleared in a transaction of its own, for the reasons
      // objects.guardsSql gives: a table the replay has dropped since it was
      // listed has nothing to clear, and one lock at a time never deadlocks.
      for (const t of gaps.toAdd) {
        await cli.query("BEGIN");
        try {
          await cli.query("SET LOCAL session_replication_role = replica");
          await cli.query(`DELETE FROM ${t}`);
          await cli.query("COMMIT");
        } catch (err) {
          await cli.query("ROLLBACK");
          if (err.code !== "42P01") throw err; // undefined_table: dropped by the replay, nothing to clear
        }
      }
      await cli.query(`ALTER SUBSCRIPTION ${ident(subName)} REFRESH PUBLICATION WITH (copy_data = true)`);
      log("new tables picked up", { db, tables: gaps.toAdd });
    }
    return gaps;
  });
}

/** Schema changes that waited for rows the copy did not have yet (objects.js). */
async function applyDeferred(db, { target = CFG.localDb, since = null } = {}) {
  return withDb(target, db, async (cli) => {
    const { rows } = await cli.query(
      `SELECT id, query, search_path, run_as FROM praxis_standby.deferred
        WHERE done_at IS NULL AND ($1::timestamptz IS NULL OR deferred_at >= $1) ORDER BY ddl_id, id`, [since]);
    let done = 0;
    for (const d of rows) {
      try {
        await cli.query("BEGIN");
        await cli.query("SET LOCAL session_replication_role = replica");
        await cli.query("SELECT praxis_standby.apply_change($1, $2, $3)", [d.query, d.search_path, d.run_as]);
        await cli.query("UPDATE praxis_standby.deferred SET done_at = now(), attempts = attempts + 1 WHERE id = $1", [d.id]);
        await cli.query("COMMIT");
        done += 1;
      } catch (err) {
        await cli.query("ROLLBACK").catch(() => {});
        await cli.query("UPDATE praxis_standby.deferred SET attempts = attempts + 1, last_error = $2 WHERE id = $1", [d.id, err.message]);
        break; // keep their order: a later one may depend on this one
      }
    }
    return { pending: rows.length - done, done };
  });
}

/** Exact row counts of every table, in one snapshot. */
async function countRows(where, db) {
  return withDb(where, db, async (cli) => {
    await cli.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    // Every table counted inside ONE query (query_to_xml runs each count on the
    // server): the main server is 160 ms away, and a round trip per table took
    // 8 minutes for 1,741 tables on 4 Dec 2026. One query takes under a second,
    // which is what lets the switch back's "saving" pause stay near a minute.
    const { rows } = await cli.query(
      `SELECT format('%I.%I', n.nspname, c.relname) AS t,
              (xpath('/row/n/text()', query_to_xml(format('SELECT count(*) AS n FROM %I.%I', n.nspname, c.relname), false, true, '')))[1]::text::bigint AS n
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE c.relkind = 'r' AND n.nspname NOT IN ('pg_catalog', 'information_schema', 'praxis_standby') AND n.nspname NOT LIKE 'pg\\_%'
        ORDER BY 1`);
    const out = {};
    for (const r of rows) out[r.t] = Number(r.n);
    await cli.query("COMMIT");
    return out;
  }, { queryTimeoutMs: 600_000 });
}

/* ── the app on this server ──────────────────────────────────────────────── */

async function appHealth() {
  try {
    const res = await fetch(`${CFG.apiUrl}/api/health`, { signal: AbortSignal.timeout(5000) });
    const body = await res.json().catch(() => ({}));
    return { up: res.ok, commit: body && body.build ? body.build.commit : null, standby: body ? body.standby : null };
  } catch (err) {
    return { up: false, error: err.message };
  }
}

/**
 * The app image for the commit a deploy brought, in the background. Pulled
 * from GitHub's registry when that commit was published for ARM (#706): the
 * same image the main server runs, in a minute instead of a 1.9 GB build
 * here for every commit. Built from the source when it was not.
 */
let building = null;
// The background's last word. Each loop reads its state afresh and saves it
// before an update finishes, so the result is carried into the next loop here;
// without it the next loop forgot the update was done and ran it again.
let buildResult = null;
async function maybeBuild(state) {
  if (buildResult) {
    state.build = buildResult;
    buildResult = null;
  }
  if (building) return;
  const wanted = (await fsp.readFile(path.join(CFG.srcDir, "wanted"), "utf8").catch(() => "")).trim();
  if (!wanted || !/^[0-9a-f]{7,40}$/.test(wanted) || state.build?.built === wanted) return;
  if (state.build?.failed === wanted && Date.now() - Date.parse(state.build.failedAt || 0) < 3600_000) return;
  const dir = path.join(CFG.srcDir, wanted);
  if (!fs.existsSync(path.join(dir, "Dockerfile"))) return;
  const full = (await fsp.readFile(path.join(dir, "COMMIT"), "utf8").catch(() => "")).trim();
  if (state.build?.waiting !== wanted) log("updating the app image", { commit: wanted });
  state.build = { ...(state.build || {}), building: wanted, startedAt: new Date().toISOString() };
  building = (async () => {
    const logFile = path.join(CFG.stateDir, "build.log");
    let how = null;
    const ref = plan.appImageRef(CFG.appImageRepo, full, wanted);
    if (ref) {
      const p = await run("docker", ["pull", "--platform", "linux/arm64", ref], { timeoutMs: 30 * 60_000 });
      const inspect = p.code === 0
        ? await run("docker", ["image", "inspect", ref, "--format", '{{index .Config.Labels "org.opencontainers.image.revision"}} {{.Architecture}}'])
        : null;
      if (inspect && inspect.code === 0 && plan.pulledImageOk(inspect.out, full)) {
        await run("docker", ["tag", ref, `praxis-standby-app:${wanted}`]);
        await run("docker", ["rmi", ref]); // the tag only; the image stays as praxis-standby-app:<commit>
        how = "pulled";
      } else {
        if (p.code === 0) await run("docker", ["rmi", ref]);
        const why = p.code !== 0 ? (p.err || "").trim().split("\n").pop() : (inspect && inspect.out.trim()) || "inspect failed";
        // GitHub finishes the ARM half 6 to 7 minutes after main's CI, about
        // when a deploy brings the source here: wait for it (the loop asks
        // again each minute) before spending a 1.9 GB build on this server.
        const since = await fsp.stat(path.join(CFG.srcDir, "wanted")).then((st) => st.mtimeMs).catch(() => 0);
        if (Date.now() - since < CFG.appImageWaitMs) {
          if (state.build?.waiting !== wanted) log("waiting for GitHub's ARM image", { commit: wanted, why });
          state.build = buildResult = { ...(state.build || {}), building: null, waiting: wanted };
          return;
        }
        log("no ARM image published for this commit, building it here", { commit: wanted, why });
      }
    }
    if (!how) {
      const r = await run("sh", ["-c",
        'docker build --target runtime --build-arg BUILD_SHA="$1" --build-arg BUILD_TIME="$(date -u +%FT%TZ)" -t praxis-standby-app:"$1" "$2" > "$3" 2>&1',
        "sh", wanted, dir, logFile], { timeoutMs: 90 * 60_000 });
      if (r.code === 0) how = "built";
    }
    if (how) {
      await run("docker", ["tag", `praxis-standby-app:${wanted}`, "praxis-standby-app:current"]);
      state.build = buildResult = { built: wanted, builtAt: new Date().toISOString(), how };
      log("app image ready", { commit: wanted, how });
      await compose(["up", "-d", "api"]);
      if ((await readRole()) === "active") await compose(["--profile", "active", "up", "-d", "worker"]);
      await tidyImages(wanted);
    } else {
      state.build = buildResult = { ...(state.build || {}), building: null, failed: wanted, failedAt: new Date().toISOString(), error: "see state/build.log" };
      log("app image build failed", { commit: wanted });
    }
  })().finally(() => {
    building = null;
  });
}

/**
 * Keep the image in use and the one before it (a quick way back); drop older
 * ones, then the layers and build cache nothing refers to any more. Volumes are
 * NEVER pruned here: the copy's data is in one.
 */
async function tidyImages(wanted) {
  await run("sh", ["-c", "docker images praxis-standby-app --format '{{.Tag}}' | grep -E '^[0-9a-f]{7,40}$' | grep -v \"$1\" | tail -n +2 | xargs -r -I{} docker rmi praxis-standby-app:{}", "sh", wanted]);
  await run("docker", ["image", "prune", "--force"]);
  await run("docker", ["builder", "prune", "--force", "--filter", "until=72h"]);
}

async function readRole() {
  return (await fsp.readFile(path.join(CFG.stateDir, "role"), "utf8").catch(() => "standby")).trim() || "standby";
}

async function writeRole(role) {
  await fsp.writeFile(path.join(CFG.stateDir, "role"), `${role}\n`, { mode: 0o644 });
}

/**
 * Which server is in charge, as the signed note the main server reads
 * (src/services/platform/standby/role.js, served at /watch/role). Written
 * BEFORE this server takes over, so a main server that still runs goes
 * dormant within seconds, and AFTER it hands back, so the main server starts
 * serving only once this one has stopped. The epoch only grows.
 */
const ROLE_NOTE = () => path.join(CFG.stateDir, "role.json");

async function inCharge() {
  const e = mainEnv();
  const n = await readJson(ROLE_NOTE(), null);
  return e && n ? roleNote.verify(e.ENCRYPTION_KEY, n) : null;
}

async function setInCharge(active) {
  const e = mainEnv();
  if (!e || !e.ENCRYPTION_KEY) throw new Error("the main server's ENCRYPTION_KEY is not here, so the role note cannot be signed");
  const cur = await inCharge();
  if (cur && cur.active === active) return cur;
  const note = roleNote.sign(e.ENCRYPTION_KEY, { active, epoch: (cur ? cur.epoch : 0) + 1 });
  await writeJson(ROLE_NOTE(), note, 0o644);
  log("role note written", { active, epoch: note.epoch });
  return note;
}

/* ── a lock, so a command and the loop never act at once ─────────────────── */

const LOCK = () => path.join(CFG.stateDir, "command.lock");

// This process, as distinct from an earlier one: after a container restart the
// agent is pid 1 again, so a pid alone cannot tell the two apart.
const INSTANCE = `${process.pid}-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === "EPERM";
  }
}

/** True when nobody holding this lock is still running (4 Dec 2026: a restart left one for two hours). */
function lockIsStale(held) {
  if (!held || !held.at) return true;
  if (Date.now() - Date.parse(held.at) > 2 * 3600_000) return true;
  if (held.pid === process.pid) return held.instance !== INSTANCE;
  return !alive(held.pid);
}

async function takeLock(name) {
  try {
    await fsp.writeFile(LOCK(), JSON.stringify({ name, pid: process.pid, instance: INSTANCE, at: new Date().toISOString() }), { flag: "wx" });
    return true;
  } catch {
    const held = await readJson(LOCK(), null);
    if (lockIsStale(held)) {
      log("removing a lock left by a process that is gone", { held });
      await fsp.rm(LOCK(), { force: true });
      return takeLock(name);
    }
    return false;
  }
}

const dropLock = () => fsp.rm(LOCK(), { force: true });

/* ── the loop ────────────────────────────────────────────────────────────── */

async function cycle(state) {
  const now = Date.now();
  const status = { at: new Date(now).toISOString(), role: await readRole(), databases: [], problems: [] };

  // Settings every 15 minutes, and at start.
  if (!state.settingsAt || now - Date.parse(state.settingsAt) > 15 * 60_000 || !mainEnv()) {
    const s = await refreshSettings();
    state.settingsAt = new Date(now).toISOString();
    state.settings = s.error ? { error: s.error, at: state.settingsAt } : { capturedAt: s.capturedAt, at: state.settingsAt };
    if (s.changed) log("main server settings updated");
    await writeDbEnv();
    if (await writeAppEnv({ active: status.role === "active" })) {
      log("app settings rewritten");
      if ((await appHealth()).up) await compose(["up", "-d", "api"]);
    }
  }
  // The services, at start and every 5 minutes (a no-op when all run).
  if (mainEnv() && (!state.servicesAt || now - Date.parse(state.servicesAt) > 5 * 60_000)) {
    await servicesUp(status.role);
    state.servicesAt = new Date(now).toISOString();
  }
  status.settings = state.settings;
  if (!mainEnv()) {
    status.problems.push(state.settings?.error || "the main server's settings are not here yet");
    return status;
  }

  // A role note from the start, so the main server's guard always has one.
  if (!(await inCharge())) await setInCharge(status.role === "active" ? "standby" : "main").catch((err) => log("role note not written", { err: err.message }));

  await maybeBuild(state);
  status.build = state.build || null;
  status.app = await appHealth();

  if (status.role !== "standby") {
    // Standing in: nothing to copy from the main server. The way back is
    // reverseSync's, run by a person or the controller.
    status.databases = state.lastDatabases || [];
    return status;
  }

  let dbs;
  try {
    dbs = await mainDatabases();
    status.main = { reachable: true };
  } catch (err) {
    status.main = { reachable: false, error: err.message };
    status.databases = (state.lastDatabases || []).map((d) => ({ ...d, stale: true }));
    status.problems.push(`the main server's databases cannot be reached: ${err.message}`);
    return status;
  }

  // Roles every 5 minutes.
  if (!state.rolesAt || now - Date.parse(state.rolesAt) > 5 * 60_000) {
    try {
      await syncRoles();
      state.rolesAt = new Date(now).toISOString();
    } catch (err) {
      status.problems.push(`roles: ${err.message}`);
    }
  }
  try {
    status.problems.push(...(await blindReplicator(dbs)));
  } catch (err) {
    status.problems.push(`row rules: ${err.message}`);
  }

  state.copies = state.copies || {};
  for (const db of dbs) {
    const copy = (state.copies[db] = state.copies[db] || {});
    let m;
    try {
      m = await measure(db);
      if (!m.exists || !m.subscribed) {
        if (!copy.buildFailedAt || now - Date.parse(copy.buildFailedAt) > 30 * 60_000) {
          // Noted BEFORE building: a schema change the copy defers during its
          // first copy is dated after this, and applyDeferred looks from here.
          const startedAt = new Date().toISOString();
          try {
            await buildCopy(db);
            copy.builtAt = startedAt;
            copy.buildError = null;
            copy.buildFailedAt = null;
          } catch (err) {
            copy.buildError = err.message;
            copy.buildFailedAt = new Date().toISOString();
            log("could not build a copy", { db, err: err.message });
          }
        }
        m = await measure(db);
      } else if (m.tablesReady === m.tablesTotal) {
        const gaps = await pickUpNewTables(db);
        if (gaps.absent.length) m.error = `tables missing on the copy: ${gaps.absent.join(", ")}`;
        if (m.deferred) {
          const d = await applyDeferred(db, { since: copy.builtAt || null });
          m.deferred = d.pending;
        }
        await withDb(CFG.localDb, db, (cli) => addGuards(cli));
        if (!copy.seqAt || now - Date.parse(copy.seqAt) > 10 * 60_000) {
          await withDb(CFG.localDb, db, (cli) => setSequences(cli, { margin: CFG.sequenceMargin }));
          copy.seqAt = new Date().toISOString();
        }
      }
    } catch (err) {
      m = m || { db, exists: true };
      m.error = err.message;
    }
    if (copy.buildError && !m.subscribed) m.error = copy.buildError;
    const h = plan.dbHealth(m, { maxLagSeconds: CFG.maxLagSeconds });
    status.databases.push({ ...m, level: h.level, says: h.says, builtAt: copy.builtAt || null });
  }
  state.lastDatabases = status.databases;
  return status;
}

/**
 * One email in the branded layout every platform email shares (alert-mail.js,
 * beside the backup agent's mail.js), with its plain text; plain text alone
 * when the layout is not there. Subject keeps "[Praxis LS] ..." for filters.
 */
function branded(subject, { tone = "notice", title, lead = [], items = [], itemsTitle = "Details", event = "standby" } = {}) {
  const text = [title, "", ...lead, ...(items.length ? ["", `${itemsTitle}:`, ...items.map((i) => `  - ${i}`)] : [])].join("\n");
  const message = { subject: `[Praxis LS] ${subject}`, text };
  const layout = mail && mail.layout;
  if (layout) {
    const r = layout.render({
      tone,
      title,
      lead,
      sections: items.length ? [{ title: itemsTitle, items }] : [],
      action: { label: "Open Ops Server", url: `${layout.DEFAULT_CONSOLE}/#/ops/server` },
      event,
      sender: "ops",
    });
    message.text = r.text;
    message.html = r.html;
  }
  return message;
}

async function alerts(state, status) {
  const bad = status.databases.filter((d) => d.level === "behind" || d.level === "broken").map((d) => `${d.db}: ${d.says}`);
  if (status.main && status.main.reachable === false) bad.push(`main server databases unreachable: ${status.main.error}`);
  const prev = state.alert || {};
  const step = plan.alertStep(prev, bad);
  state.alert = step.next;
  if (!step.send || !mail) return;
  const clear = step.send === "clear";
  const head = clear ? "All clear" : step.send === "repeat" ? "Still happening" : "Urgent";
  const title = clear ? "The live copy is back in step" : "The live copy is falling behind";
  const lead = clear
    ? ["The live copy on the ops server is receiving every change from the main server again."]
    : [
        "The live copy on the ops server has not been receiving changes for at least 3 minutes.",
        "If the main server fails now, up to that much entered data could be lost.",
        "You will get one reminder a day while it lasts, and an All clear when it is over.",
      ];
  const out = await mail.send(CFG.mailFile, state.mailBrake || {}, branded(`${head}: ${title}`, {
    tone: clear ? "clear" : step.send === "repeat" ? "still" : "urgent",
    title,
    lead,
    items: clear ? [] : bad,
    itemsTitle: "Databases",
    event: "standby.copy",
  }));
  state.mailBrake = out.brake;
  // An email that did not go is not counted as told: the next pass tries
  // again, rather than staying quiet for a day (or never sending the All Clear).
  if (!out.sent) state.alert = clear ? prev : { ...step.next, mailed: prev.mailed || null };
  log(out.sent ? "alert emailed" : "alert not emailed", { subject: `${head}: ${title}`, reason: out.reason || null });
}

/**
 * The standby's own health (audit of 08/12/2026, Infra 4). Its check, the
 * switch and the app build failed to stdout only; the app being down and
 * switching being disarmed showed only in status.json. Same rules as the
 * copy's alert: nothing for 3 minutes, then one email, one reminder a day,
 * and an All clear.
 */
async function healthAlerts(state, status) {
  const bad = plan.healthProblems(state, status);
  const prev = state.healthAlert || {};
  const step = plan.alertStep(prev, bad);
  state.healthAlert = step.next;
  if (!step.send || !mail) return;
  const clear = step.send === "clear";
  const head = clear ? "All clear" : step.send === "repeat" ? "Still happening" : "Urgent";
  const title = clear ? "The standby is working again" : "The standby needs attention";
  const lead = clear
    ? ["The standby agent on the ops server is checking, switching and serving normally again."]
    : [
        "Something on the standby (ops server) has not been working for at least 3 minutes.",
        "The live copy may still be in step, but if the main server failed now the switch might not happen as it should.",
        "You will get one reminder a day while it lasts, and an All clear when it is over.",
      ];
  const out = await mail.send(CFG.mailFile, state.mailBrake || {}, branded(`${head}: ${title}`, {
    tone: clear ? "clear" : step.send === "repeat" ? "still" : "urgent",
    title,
    lead,
    items: clear ? [] : bad,
    itemsTitle: "What is wrong",
    event: "standby.health",
  }));
  state.mailBrake = out.brake;
  if (!out.sent) state.healthAlert = clear ? prev : { ...step.next, mailed: prev.mailed || null };
  log(out.sent ? "health alert emailed" : "health alert not emailed", { subject: `${head}: ${title}`, reason: out.reason || null });
}

/* ── the switch (switch.js decides with controller.js; this gives it hands) ─ */

const passes = sibling("watch-pass", "../../../src/services/platform/watch-pass");
// Built on first use, once every helper below exists.
let swInstance = null;
const sw = {
  tick: (...a) => switchModule().tick(...a),
};
function switchModule() {
  if (!swInstance) {
    swInstance = require("./switch").createSwitch({
      CFG, log, run, compose, readJson, writeJson, writeSecret, mainEnv, localEnv, onLocal, onMain, mail, passes, branded,
      identity: readIdentity,
      lastStatus: () => readJson(path.join(CFG.stateDir, "status.json"), {}),
      record, readRole, promote, giveBack, reverseSync, returnReadiness, countRows, setInCharge,
    });
  }
  return swInstance;
}

async function loop() {
  log("standby agent started", { root: CFG.root });
  for (;;) {
    const started = Date.now();
    const state = await readJson(path.join(CFG.stateDir, "agent.json"), {});
    if (await takeLock("loop")) {
      let status = null;
      try {
        status = await cycle(state);
        state.cycleError = null;
        await alerts(state, status);
        if (mainEnv()) {
          await sw
            .tick(state, status)
            .then(() => {
              state.switchError = null;
            })
            .catch((err) => {
              log("switch tick failed", { err: err.message });
              state.switchError = { at: new Date().toISOString(), error: err.message };
            });
        }
        status.history = (await readJson(HISTORY(), [])).slice(-20);
        // What /watch/standby answers with (ops-server/watch/watch.js).
        status.health = plan.healthProblems(state, status);
        await writeJson(path.join(CFG.stateDir, "status.json"), status, 0o644);
      } catch (err) {
        log("cycle failed", { err: err.message });
        state.cycleError = { at: new Date().toISOString(), error: err.message };
      } finally {
        await healthAlerts(state, status).catch((err) => log("health alert failed", { err: err.message }));
        // Saved while the lock is still held, so a command waiting for it
        // reads this state, and its own change is not overwritten by ours.
        await writeJson(path.join(CFG.stateDir, "agent.json"), state, 0o600).catch(() => {});
        await dropLock();
      }
    }
    const wait = Math.max(1000, CFG.loopSeconds * 1000 - (Date.now() - started));
    await new Promise((r) => setTimeout(r, wait));
  }
}

/* ── commands ────────────────────────────────────────────────────────────── */

/** Switches and their timings, newest last (its own file: the loop rewrites agent.json). */
const HISTORY = () => path.join(CFG.stateDir, "history.json");
async function record(event) {
  const list = await readJson(HISTORY(), []);
  list.push({ at: new Date().toISOString(), ...event });
  await writeJson(HISTORY(), list.slice(-50), 0o644);
}

/**
 * Take over. Order matters:
 *   1. stop every subscription (the main server, if it still answers, can no
 *      longer change this copy) and keep what each had received;
 *   2. apply schema changes still waiting;
 *   3. set every sequence exactly past its column's highest value;
 *   4. mark this server active and restart its app as a normal server, with
 *      the worker.
 * Moving the addresses and fencing the main server are the controller's.
 */
/** The databases' part of taking over (promote, and the CI test of it). */
async function promoteDatabases(step = () => {}) {
  const dbs = await onLocal("postgres", async (cli) => (await cli.query(
    "SELECT d.datname FROM pg_subscription s JOIN pg_database d ON d.oid = s.subdbid WHERE s.subname LIKE 'praxis\\_standby\\_%' ORDER BY 1",
  )).rows.map((r) => r.datname));
  const received = {};
  for (const db of dbs) {
    await onLocal(db, async (cli) => {
      const sub = plan.subName(db);
      const r = (await cli.query(
        "SELECT st.latest_end_lsn::text AS lsn, (SELECT beat_at FROM praxis_standby.beat WHERE id = 1) AS beat FROM pg_subscription s LEFT JOIN pg_stat_subscription st ON st.subid = s.oid AND st.relid IS NULL WHERE s.subname = $1",
        [sub])).rows[0] || {};
      received[db] = { lsn: r.lsn || null, lastBeat: r.beat || null };
      await cli.query("SET praxis.no_capture = 'on'");
      await cli.query(`ALTER SUBSCRIPTION ${ident(sub)} DISABLE`);
      // Leave the slot on the main server alone: it may be unreachable now,
      // and reverseSync drops it when it is back.
      await cli.query(`ALTER SUBSCRIPTION ${ident(sub)} SET (slot_name = NONE)`);
      await cli.query(`DROP SUBSCRIPTION ${ident(sub)}`);
    });
  }
  step("copies stopped");
  for (const db of dbs) await applyDeferred(db);
  step("waiting schema changes applied");
  for (const db of dbs) await onLocal(db, (cli) => setSequences(cli, { margin: 0 }));
  step("sequences set");
  return { dbs, received };
}

async function promote({ reason = "by hand" } = {}) {
  const t0 = Date.now();
  const steps = [];
  const step = (name) => steps.push({ name, ms: Date.now() - t0 });
  if ((await readRole()) === "active") throw new Error("this server is already the active one");
  // First: the main server, if it still runs, goes dormant (role-guard.js).
  await setInCharge("standby");
  step("main server told to stand down");
  const { dbs, received } = await promoteDatabases(step);
  await writeRole("active");
  await writeAppEnv({ active: true });
  await compose(["up", "-d", "api"]);
  await compose(["--profile", "active", "up", "-d", "worker"]);
  for (let i = 0; i < 90; i += 1) {
    if ((await appHealth()).up) break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  const health = await appHealth();
  step(health.up ? "app answering as the active server" : "app NOT answering yet");
  const out = { event: "promote", reason, databases: dbs, received, steps, ms: Date.now() - t0, app: health };
  await record(out);
  return out;
}

/**
 * After a stand-in, rebuild each of the main server's databases as a copy of
 * this one. The main server's own (stale) databases are renamed aside, never
 * dropped: <db>__before_<time>. The main server's app must be stopped first
 * (the controller fences it); this refuses to start if it can see it running.
 * Uses the main server's own link (standby-link:5433) for its subscriptions.
 */
async function reverseSync() {
  if ((await readRole()) !== "active") throw new Error("this server is not the active one; nothing to sync back");
  const c = creds();
  const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 13);
  const dbs = await onLocal(c.platformDb, async (cli) => [c.platformDb, ...(await cli.query(
    "SELECT DISTINCT db_name FROM platform.tenant_database WHERE coalesce(is_active, true) ORDER BY db_name")).rows
    .map((r) => r.db_name).filter((d) => d !== c.platformDb)]);
  // The role note says this server is in charge, so the main server's API,
  // worker and probe are dormant (role-guard.js) and hold no connection. Give
  // a process that has not noticed yet a minute, then close what is left: the
  // databases are about to be renamed aside.
  const others = () => onMain("postgres", async (cli) => (await cli.query(
    "SELECT pid, datname, application_name FROM pg_stat_activity WHERE backend_type = 'client backend' AND application_name <> 'praxis-standby-agent' AND pid <> pg_backend_pid() AND datname = ANY($1)",
    [dbs])).rows);
  for (let i = 0; i < 60 && (await others()).length; i += 1) await new Promise((r) => setTimeout(r, 1000));
  const left = await others();
  if (left.length) {
    log("closing the main server's remaining connections", { connections: left.map((x) => `${x.datname}:${x.application_name || "?"}`) });
    await onMain("postgres", (cli) => cli.query("SELECT pg_terminate_backend(pid) FROM unnest($1::int[]) AS pid", [left.map((x) => x.pid)]));
  }
  // First of all, a copy read from behind the rules is no copy. Before the
  // logins too: they would take the missing right away from the main server.
  const blind = await blindReplicator(dbs, [["this server", CFG.localDb]]);
  if (blind.length) throw new Error(blind[0]);
  await syncRoles(CFG.localDb, CFG.mainDb);
  const done = [];
  for (const db of dbs.filter(plan.plainIdent)) {
    // A way back begun before (a retry, as on the first drill): its subscription
    // holds a connection to the database, which then cannot be set aside. It is
    // rebuilt below like the rest, so it goes, and its slot here with it.
    const back = plan.backName(db);
    const hadBack = await onMain("postgres", async (cli) => (await cli.query(
      "SELECT 1 FROM pg_subscription s JOIN pg_database d ON d.oid = s.subdbid WHERE s.subname = $1 AND d.datname = $2", [back, db])).rows.length > 0);
    if (hadBack) {
      await onMain(db, async (cli) => {
        await cli.query(`ALTER SUBSCRIPTION ${ident(back)} DISABLE`);
        await cli.query(`ALTER SUBSCRIPTION ${ident(back)} SET (slot_name = NONE)`);
        await cli.query(`DROP SUBSCRIPTION ${ident(back)}`);
      });
      await onLocal(db, (cli) => cli.query(
        "SELECT pg_drop_replication_slot(slot_name) FROM pg_replication_slots WHERE slot_name = $1 AND NOT active", [back])).catch(() => {});
      log("an earlier way back removed before rebuilding it", { db, subscription: back });
    }
    await onMain("postgres", async (cli) => {
      await cli.query("SET praxis.no_capture = 'on'");
      // The slot this server used to copy from, left behind at promotion.
      await cli.query("SELECT pg_drop_replication_slot(slot_name) FROM pg_replication_slots WHERE slot_name = $1 AND NOT active", [plan.subName(db)]);
      const { rows } = await cli.query("SELECT 1 FROM pg_database WHERE datname = $1", [db]);
      if (!rows.length) return;
      // The apply worker of a subscription just dropped takes a moment to leave.
      for (let i = 0; ; i += 1) {
        try {
          await cli.query(`ALTER DATABASE ${ident(db)} RENAME TO ${ident(`${db}__before_${stamp}`.slice(0, 63))}`);
          break;
        } catch (err) {
          if (err.code !== "55006" || i >= 30) throw err; // object_in_use
          await new Promise((r) => setTimeout(r, 1000));
        }
      }
    });
    await buildCopy(db, {
      source: CFG.localDb,
      target: CFG.mainDb,
      subName: plan.backName(db),
      conn: `host=${CFG.localDbFromMain.host} port=${CFG.localDbFromMain.port} dbname=${db} user=${objects.REPLICATOR} password=${c.replPassword} sslmode=disable`,
    });
    done.push(db);
  }
  const out = { event: "reverse-sync", databases: done, keptAside: `__before_${stamp}` };
  await record(out);
  return out;
}

/** How far each main-server database is from this one, while it catches up. */
async function returnReadiness() {
  const c = creds();
  const dbs = await onLocal(c.platformDb, async (cli) => [c.platformDb, ...(await cli.query(
    "SELECT DISTINCT db_name FROM platform.tenant_database WHERE coalesce(is_active, true)")).rows.map((r) => r.db_name).filter((d) => d !== c.platformDb)]);
  const out = [];
  for (const db of dbs) {
    const m = await measure(db, { source: CFG.localDb, target: CFG.mainDb, subName: plan.backName(db) });
    out.push({ ...m, ...plan.dbHealth(m) });
  }
  return out;
}

/**
 * Hand back to the main server (doc/STANDBY.md, "Switching back"):
 *   1. stop this server's worker and app: no more writes here;
 *   2. wait for one last heartbeat to reach every main-server database: every
 *      row before it is there;
 *   3. count every table on both sides and refuse to go on if one differs;
 *   4. on the main server: apply waiting schema changes, set sequences, stop
 *      its subscriptions;
 *   5. while nothing writes anywhere, open a slot on the main server for each
 *      database and subscribe this server to it with no first copy: both sides
 *      are identical at that instant, so the copy continues from there;
 *   6. this server becomes the copy again (read-only app, no worker).
 * Starting the main server's app and moving the addresses are the controller's.
 */
async function giveBack() {
  const t0 = Date.now();
  const steps = [];
  const step = (name, extra) => steps.push({ name, ms: Date.now() - t0, ...(extra || {}) });
  if ((await readRole()) !== "active") throw new Error("this server is not the active one");
  const ready = await returnReadiness();
  const notReady = ready.filter((d) => d.level !== "ok");
  if (notReady.length) throw new Error(`the main server has not caught up: ${notReady.map((d) => `${d.db} ${d.says}`).join("; ")}`);
  const c = creds();
  const dbs = ready.map((d) => d.db);

  await compose(["stop", "worker", "api"]);
  step("writes stopped here");

  for (const db of dbs) {
    const wrote = await onLocal(db, async (cli) => (await cli.query(
      `INSERT INTO praxis_standby.beat (id, beat_at, origin) VALUES (1, clock_timestamp(), 'final')
       ON CONFLICT (id) DO UPDATE SET beat_at = EXCLUDED.beat_at, origin = 'final' RETURNING beat_at`)).rows[0].beat_at);
    const deadline = Date.now() + 120_000;
    for (;;) {
      const got = await onMain(db, async (cli) => (await cli.query("SELECT beat_at FROM praxis_standby.beat WHERE id = 1")).rows[0]);
      if (got && got.beat_at >= wrote) break;
      if (Date.now() > deadline) throw new Error(`${db}: the last changes did not reach the main server within 2 minutes; this server's app stays stopped, nothing was switched`);
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  step("main server has every row");

  const differences = {};
  for (const db of dbs) {
    const [a, b] = await Promise.all([countRows(CFG.localDb, db), countRows(CFG.mainDb, db)]);
    const diff = plan.countDiff(a, b);
    if (diff.length) differences[db] = diff;
  }
  if (Object.keys(differences).length) {
    step("row counts differ", { differences });
    await record({ event: "return-refused", differences, steps });
    throw new Error(`row counts differ between the servers; nothing was switched: ${JSON.stringify(differences).slice(0, 500)}`);
  }
  const tables = (await Promise.all(dbs.map((db) => countRows(CFG.localDb, db)))).reduce((n, counts) => n + Object.keys(counts).length, 0);
  step(`row counts equal on all ${tables} tables`);

  for (const db of dbs) {
    await applyDeferred(db, { target: CFG.mainDb });
    await onMain(db, async (cli) => {
      await cli.query("SET praxis.no_capture = 'on'");
      const back = plan.backName(db);
      await cli.query(`ALTER SUBSCRIPTION ${ident(back)} DISABLE`);
      await cli.query(`ALTER SUBSCRIPTION ${ident(back)} SET (slot_name = NONE)`);
      await cli.query(`DROP SUBSCRIPTION ${ident(back)}`);
      await setSequences(cli, { margin: 0 });
      await cli.query("SELECT pg_create_logical_replication_slot($1, 'pgoutput')", [plan.subName(db)]);
    });
    await onLocal("postgres", (cli) => cli.query(
      "SELECT pg_drop_replication_slot(slot_name) FROM pg_replication_slots WHERE slot_name = $1 AND NOT active", [plan.backName(db)]));
    await onLocal(db, async (cli) => {
      await cli.query("SET praxis.no_capture = 'on'");
      await addGuards(cli);
      await setSequences(cli, { margin: CFG.sequenceMargin });
      await cli.query(
        `CREATE SUBSCRIPTION ${ident(plan.subName(db))} CONNECTION ${lit(`host=${CFG.mainDbFromCopy.host} port=${CFG.mainDbFromCopy.port} dbname=${db} user=${objects.REPLICATOR} password=${c.replPassword} sslmode=disable`)}
           PUBLICATION ${objects.PUBLICATION}
           WITH (create_slot = false, slot_name = ${lit(plan.subName(db))}, copy_data = false, origin = none, run_as_owner = true, streaming = on)`,
      );
    });
  }
  step("main server holds the data; this server copies it again");

  await writeRole("standby");
  await writeAppEnv({ active: false });
  await compose(["up", "-d", "api"]);
  step("this server is the copy again");
  // Last: the main server's dormant processes see this and start for real.
  await setInCharge("main");
  step("main server told to serve");
  const out = { event: "return", databases: dbs, steps, ms: Date.now() - t0, tables };
  await record(out);
  return out;
}

async function verify() {
  const dbs = await mainDatabases();
  const out = {};
  for (const db of dbs) {
    const [a, b] = await Promise.all([countRows(CFG.mainDb, db), countRows(CFG.localDb, db)]);
    out[db] = { tables: Object.keys(a).length, differences: plan.countDiff(a, b) };
  }
  return out;
}

async function command(name, args) {
  if (name === "status") return readJson(path.join(CFG.stateDir, "status.json"), {});
  if (name === "verify") return verify();
  // A request for the loop to act on within ten seconds, like the console's
  // buttons: it decides with the same rules (doc/STANDBY_RUNBOOK.md).
  if (["switch-now", "switch-back-now", "drill"].includes(name)) {
    const dir = path.join(CFG.root, "requests");
    await fsp.mkdir(dir, { recursive: true });
    const id = `${Date.now()}-${crypto.randomBytes(6).toString("hex")}`;
    await fsp.writeFile(path.join(dir, `${id}.json`), JSON.stringify({ action: name, by: args.join(" ") || "command line on the ops server", via: "command", at: new Date().toISOString() }));
    return { requested: name, note: "the agent acts on it within ten seconds; watch: docker logs -f praxis-standby-agent" };
  }
  // The loop holds the lock for a few seconds, or a few minutes while it
  // builds a copy; wait up to 10 minutes for it.
  const until = Date.now() + 10 * 60_000;
  while (!(await takeLock(name))) {
    if (Date.now() > until) throw new Error("another command has been running for over 10 minutes");
    await new Promise((r) => setTimeout(r, 1000));
  }
  try {
    if (name === "promote") return await promote({ reason: args.join(" ") || "by hand" });
    if (name === "reverse-sync") return await reverseSync();
    if (name === "return-status") return await returnReadiness();
    if (name === "return") return await giveBack();
    if (name === "proxy") {
      // The one-time cutover to Cloudflare's proxy (runbook section 9), on the
      // owner's OK; "proxy off" undoes it.
      if (!["on", "off"].includes(args[0])) throw new Error("proxy on|off");
      return await switchModule().proxy(args[0] === "on");
    }
    if (name === "release-main") {
      // A switch over that stopped before this server took over leaves the
      // note saying the standby is in charge, and the main server dormant.
      if ((await readRole()) === "active") throw new Error("this server has taken over; switch back instead (switch-back-now)");
      return await setInCharge("main");
    }
    if (name === "drills") {
      // Monthly drills (first Sunday, 02:00 Lagos), switched on only on the owner's go.
      const on = args[0] === "on";
      const file = path.join(CFG.stateDir, "agent.json");
      const state = await readJson(file, {});
      state.switch = state.switch || {};
      state.switch.drills = { enabled: on, next: on ? switchModule().nextDrill(new Date()).toISOString() : null };
      await writeJson(file, state, 0o600);
      return state.switch.drills;
    }
    if (name === "resync") {
      const db = args[0];
      if (!plan.plainIdent(db)) throw new Error("resync <database>");
      await onLocal(db, (cli) => cli.query(`ALTER SUBSCRIPTION ${ident(plan.subName(db))} DISABLE`)).catch(() => {});
      await onLocal(db, async (cli) => {
        await cli.query(`ALTER SUBSCRIPTION ${ident(plan.subName(db))} SET (slot_name = NONE)`);
        await cli.query(`DROP SUBSCRIPTION ${ident(plan.subName(db))}`);
      }).catch(() => {});
      return await buildCopy(db);
    }
    throw new Error(`unknown command: ${name}`);
  } finally {
    await dropLock();
  }
}

if (require.main === module) {
  const [name, ...args] = process.argv.slice(2);
  if (!name) {
    loop();
  } else {
    command(name, args).then(
      (out) => {
        process.stdout.write(JSON.stringify(out, null, 2) + "\n");
        process.exit(0);
      },
      (err) => {
        process.stderr.write(`${err.message}\n`);
        process.exit(1);
      },
    );
  }
}

module.exports = { CFG, alerts, branded, agentToken, addGuards, buildCopy, measure, pickUpNewTables, applyDeferred, setSequences, syncRoles, blindReplicator, countRows, promote, promoteDatabases, reverseSync, returnReadiness, giveBack, verify, inCharge, setInCharge };
