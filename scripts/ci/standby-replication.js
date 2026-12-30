#!/usr/bin/env node
/**
 * The live copy against EVERY real migration (doc/STANDBY.md). CI job
 * `standby-replication`; also runnable by hand against two scratch servers.
 *
 * Logical replication carries rows, not schema. Schema changes reach the copy
 * only through praxis_standby.ddl_log, replayed in the stream at the place
 * each one happened (src/services/platform/standby/objects.js). This proves
 * that path with the migrations that will actually run in production:
 *
 *   1. the main server's platform database is migrated, and a tenant database
 *      is created with only its bootstrap (extensions); both are prepared to be
 *      copied (the publisher, as `migrate` does in production);
 *   2. the standby agent builds the copies (its own code, as on the ops server)
 *      from those nearly empty schemas;
 *   3. EVERY tenant migration and seed, in both schemas, runs on the main
 *      server through the real migrator, one statement at a time. Each schema
 *      change reaches the copy only by being replayed;
 *   4. the agent picks up the tables those migrations made and applies any
 *      change that waited for rows, until the copy is in step;
 *   5. the schemas must be identical (a pg_dump of each, the copy's own guard
 *      triggers aside) and every table must hold the same number of rows;
 *   6. taking over: the copies stop, every sequence is set exactly past its
 *      column, and a row can then be written on the copy;
 *   7. going home with the company wall on: the main server is rebuilt from the
 *      copy and handed back, every walled table with the same rows.
 *
 * Environment: the app's DB_* and TENANT_DB_* for the main server (logical
 * replication on), COPY_DB_HOST/COPY_DB_PORT for the copy, and
 * MAIN_DB_HOST_FROM_COPY/MAIN_DB_PORT_FROM_COPY for how the copy's Postgres
 * reaches the main one, LOCAL_DB_HOST_FROM_MAIN/LOCAL_DB_PORT_FROM_MAIN for
 * the other way. Needs pg_dump and psql 16 on the PATH.
 */
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

const env = process.env;
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "standby-ci-"));
fs.mkdirSync(path.join(ROOT, "secrets"));
fs.mkdirSync(path.join(ROOT, "state"));
env.STANDBY_PUBLISH = "true";
env.STANDBY_REPL_PASSWORD = env.STANDBY_REPL_PASSWORD || "ci-only-repl";
fs.writeFileSync(
  path.join(ROOT, "secrets", "main.env"),
  [
    `DB_USER=${env.TENANT_DB_SUPERUSER || env.DB_USER}`,
    `DB_PASSWORD=${env.TENANT_DB_SUPERUSER_PASSWORD || env.DB_PASSWORD}`,
    `DB_NAME=${env.DB_NAME}`,
    `STANDBY_REPL_PASSWORD=${env.STANDBY_REPL_PASSWORD}`,
    `ENCRYPTION_KEY=${"0".repeat(64)}`, // giveBack signs who is in charge; nothing real reads it
  ].join("\n") + "\n",
);
env.STANDBY_ROOT = ROOT;
env.MAIN_DB_HOST = env.MAIN_DB_HOST || env.DB_HOST;
env.MAIN_DB_PORT = env.MAIN_DB_PORT || env.DB_PORT || "5432";
env.LOCAL_DB_HOST = env.COPY_DB_HOST || "localhost";
env.LOCAL_DB_PORT = env.COPY_DB_PORT || "5433";

const { config } = require("../../src/config/env");
const m = require("../../src/services/platform/migrator");
const prov = require("../../src/services/platform/provisioning.service");
const publisher = require("../../src/services/platform/standby/publisher");
const agent = require("../../ops-server/standby/agent/agent");

const TENANT_DB = "tenant_standbycheck";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (msg) => console.warn(`[standby-ci] ${msg}`);

async function waitInStep(dbs, { minutes = 15, quiet = false } = {}) {
  const until = Date.now() + minutes * 60_000;
  for (;;) {
    const states = [];
    const absent = [];
    let allGood = true;
    for (const db of dbs) {
      const s = await agent.measure(db);
      // New tables are picked up only once the copy has replayed everything
      // the main server did: the heartbeat measure() just wrote has come
      // through, and the main server runs nothing else meanwhile. Picked up
      // while the replay was still running the last migrations, the agent
      // raced it: a table it had listed was dropped by a later migration
      // before its guard went on ("relation sandbox.qes_envelope does not
      // exist"), or the two took the same tables' locks in opposite orders
      // ("deadlock detected"). That failed about one run in eighteen, on main
      // too (15 and 16 Dec 2026). The agent now survives both (one table per
      // transaction, a dropped table skipped), but this test waits on the
      // condition rather than counting on that, so it has no timing in it.
      if (!s.caughtUp) allGood = false;
      if (s.subscribed && s.tablesReady === s.tablesTotal && s.caughtUp) {
        const gaps = await agent.pickUpNewTables(db);
        // A table published on main and not on the copy, once the stream has
        // caught up, can still be one made by a change that waits among the
        // deferred ones (applied below). So it is a failure only if it is still
        // missing when the step's time runs out.
        if (gaps.absent.length) {
          allGood = false;
          absent.push(`${db}: ${gaps.absent.join(", ")}`);
        }
        if (gaps.toAdd.length) allGood = false;
        if (s.deferred) {
          const d = await agent.applyDeferred(db);
          if (d.pending) allGood = false;
        }
      }
      const ok = s.subscribed && s.running && s.tablesReady === s.tablesTotal && s.lagSeconds !== null && s.lagSeconds < 5;
      if (!ok) allGood = false;
      states.push(`${db}: ${s.tablesReady}/${s.tablesTotal} tables, lag ${s.lagSeconds === null ? "?" : s.lagSeconds.toFixed(1)} s, running ${s.running}, apply errors ${s.applyErrors}`);
    }
    if (!quiet) say(states.join("; "));
    if (allGood) return;
    if (Date.now() > until) {
      if (absent.length) throw new Error(`tables missing on the copy after ${minutes} minutes: ${absent.join("; ")}`);
      throw new Error(`the copy did not reach step within ${minutes} minutes: ${states.join("; ")}`);
    }
    await sleep(5000);
  }
}

function dumpSchema(host, port, db) {
  const out = execFileSync("pg_dump", ["-h", host, "-p", String(port), "-U", config.TENANT_DB_SUPERUSER, "-d", db, "--schema-only", "--no-subscriptions", "--no-publications"], {
    env: { ...env, PGPASSWORD: config.TENANT_DB_SUPERUSER_PASSWORD },
    maxBuffer: 256 * 1024 * 1024,
  }).toString();
  return out
    .split("\n")
    .filter((l) => l.trim() && !l.startsWith("--") && !/^\\(un)?restrict /.test(l))
    // The copy's own guards (and the ALTER that enables them) exist only there.
    .filter((l) => !/praxis_standby_guard/.test(l))
    .join("\n");
}

async function main() {
  say("1. main server: platform database, and a tenant database with only its bootstrap");
  await prov.migratePlatform();
  await m.ensureDatabase(TENANT_DB);
  const boot = m.client(TENANT_DB, { superuser: true });
  await boot.connect();
  await m.applyTracked(boot, m.files.tenantBootstrap(), { scope: "db" });
  await boot.end();
  await publisher.ensureReplicator();
  await publisher.ensureDatabase(config.DB_NAME);
  await publisher.ensureDatabase(TENANT_DB);

  say("2. the standby agent builds the copies");
  await agent.syncRoles();
  await agent.buildCopy(config.DB_NAME);
  await agent.buildCopy(TENANT_DB);
  await waitInStep([config.DB_NAME, TENANT_DB], { minutes: 5 });

  say("3. every tenant migration and seed, both schemas, on the main server (statement by statement)");
  // Exactly what provisioning's migrateTenantDb runs.
  const t0 = Date.now();
  const cli = m.client(TENANT_DB, { superuser: true });
  await cli.connect();
  let applied = 0;
  try {
    for (const schema of ["live", "sandbox"]) {
      applied += await m.applyTracked(cli, m.files.tenantSchema(), { searchPath: `${schema},public`, scope: schema });
      applied += await m.applyTracked(cli, m.files.tenantSeeds(), { searchPath: `${schema},public`, scope: `${schema}-seed` });
    }
  } finally {
    await cli.end();
  }
  say(`   ${applied} migration files applied in ${Math.round((Date.now() - t0) / 1000)} s`);

  say("4. the copy catches up through the stream");
  await waitInStep([config.DB_NAME, TENANT_DB], { minutes: 20 });

  say("5. schemas and row counts, main against copy");
  await compareAll();

  say("5a. the 6-hour backup's dump, as the tenant's own role, with the standby objects present");
  await backupDumpAsTenantRole();

  say("5b. the nightly sandbox reset (TEST rebuilt from scratch on a database being copied)");
  // Exactly the core of provisioning's wipeSandbox: one transaction that drops
  // the schema and replays every migration and seed into it.
  const wipe = m.client(TENANT_DB, { superuser: true });
  await wipe.connect();
  try {
    await wipe.query("BEGIN");
    await wipe.query("DROP SCHEMA IF EXISTS sandbox CASCADE");
    await wipe.query("CREATE SCHEMA sandbox");
    await wipe.query("DELETE FROM public.schema_migration WHERE scope IN ('sandbox','sandbox-seed')");
    await m.applyTracked(wipe, m.files.tenantSchema(), { searchPath: "sandbox,public", scope: "sandbox", wrapTransaction: false });
    await m.applyTracked(wipe, m.files.tenantSeeds(), { searchPath: "sandbox,public", scope: "sandbox-seed", wrapTransaction: false });
    await wipe.query("COMMIT");
  } catch (err) {
    await wipe.query("ROLLBACK").catch(() => {});
    throw new Error(`the sandbox reset failed on the main side: ${err.message}`);
  } finally {
    await wipe.end();
  }
  await waitInStep([config.DB_NAME, TENANT_DB], { minutes: 20 });
  await compareAll();

  say("5c. the company wall turned on and off (ACC-09): its row rules reach the copy, and hold back no row from it or from the backup");
  await companyWallReachesTheCopy();

  say("5d. who is past the row rules, on both servers");
  await rowRuleRights();

  say("6. taking over with the wall on: copies stopped, every sequence exactly past its column");
  await turnWall("on");
  await waitInStep([config.DB_NAME, TENANT_DB], { minutes: 10, quiet: true });
  await takeOver();

  say("7. going home with the wall on: the main server rebuilt from the copy, then handed back");
  await goHome();
}

/**
 * The backup dumps each tenant database as the tenant's own role
 * (backup-set.service.js dumpDatabase), not the superuser. On 4 Dec 2026 both
 * tenant dumps failed with "permission denied for schema praxis_standby"
 * until the publisher granted read access. A role that can read the tenant's
 * own schemas, and nothing granted on praxis_standby by hand, must dump it.
 */
async function backupDumpAsTenantRole() {
  const role = "ci_tenant_app";
  const password = "ci-only-tenant";
  const { Client } = require("pg");
  // The main server, and the copy: a switch back rebuilds the main server's
  // databases from the copy, grants included, so the copy must carry it too.
  const servers = [
    { label: "main", host: config.DB_HOST, port: Number(config.DB_PORT) },
    { label: "copy", host: env.LOCAL_DB_HOST, port: Number(env.LOCAL_DB_PORT) },
  ];
  const superuser = (srv, database = TENANT_DB) =>
    new Client({ host: srv.host, port: srv.port, database, user: config.TENANT_DB_SUPERUSER, password: config.TENANT_DB_SUPERUSER_PASSWORD });

  // The tenant registry names the role each tenant database is dumped as; the
  // publisher and the agent grant read access on praxis_standby to it alone.
  const plat = superuser(servers[0], config.DB_NAME);
  await plat.connect();
  try {
    const t = await plat.query(
      "INSERT INTO platform.tenant (slug, legal_name, display_name) VALUES ('standbycheck', 'Standby check', 'Standby check') ON CONFLICT (slug) DO UPDATE SET display_name = EXCLUDED.display_name RETURNING tenant_id",
    );
    await plat.query(
      "INSERT INTO platform.tenant_database (tenant_id, db_host, db_name, app_role, secret_ref) VALUES ($1, 'localhost', $2, $3, 'ci') ON CONFLICT DO NOTHING",
      [t.rows[0].tenant_id, TENANT_DB, role],
    );
  } finally {
    await plat.end();
  }

  for (const srv of servers) {
    const su = superuser(srv);
    await su.connect();
    try {
      // Test scaffolding, not a schema change: kept out of the copy's replay,
      // where this role would not exist (the agent syncs roles in production).
      await su.query("SET praxis.no_capture = 'on'");
      await su.query(`DROP ROLE IF EXISTS ${role}`).catch(() => {});
      await su.query(`CREATE ROLE ${role} LOGIN PASSWORD '${password}'`);
      await su.query(`GRANT CONNECT ON DATABASE ${TENANT_DB} TO ${role}`);
      // Every schema the tenant's role owns in production, except the
      // standby's, whose access must come from the publisher and the agent.
      const { rows } = await su.query(
        "SELECT quote_ident(nspname) AS s FROM pg_namespace WHERE nspname NOT IN ('pg_catalog', 'information_schema', 'praxis_standby') AND left(nspname, 3) <> 'pg_'",
      );
      for (const { s: schema } of rows) {
        await su.query(`GRANT USAGE ON SCHEMA ${schema} TO ${role}`);
        await su.query(`GRANT SELECT ON ALL TABLES IN SCHEMA ${schema} TO ${role}`);
        await su.query(`GRANT SELECT ON ALL SEQUENCES IN SCHEMA ${schema} TO ${role}`);
      }
    } finally {
      await su.end();
    }
  }

  // The real paths: the publisher on the main server (every deploy runs it),
  // the agent's addGuards on the copy (every loop), once the registry row has
  // reached the copy.
  await publisher.ensureDatabase(TENANT_DB);
  await waitInStep([config.DB_NAME], { minutes: 2, quiet: true });
  const copy = superuser(servers[1]);
  await copy.connect();
  try {
    await agent.addGuards(copy);
  } finally {
    await copy.end();
  }

  for (const srv of servers) {
    const out = path.join(ROOT, `tenant-${srv.label}.dump`);
    try {
      execFileSync("pg_dump", ["--format=custom", "--no-owner", "--no-acl", "-h", srv.host, "-p", String(srv.port), "-U", role, "-f", out, TENANT_DB], {
        env: { ...env, PGPASSWORD: password },
        stdio: ["ignore", "ignore", "pipe"],
      });
    } catch (err) {
      throw new Error(`the backup's dump of a tenant database failed as the tenant's role on the ${srv.label}: ${String(err.stderr || err.message).trim().slice(-400)}`);
    }
    say(`   dumped ${TENANT_DB} on the ${srv.label} as ${role}: ${fs.statSync(out).size} bytes`);
  }
}

/**
 * A rule that has been through a second dump and restore is the same rule, with
 * fewer brackets around its ANDs. Only after going home, and only in a CHECK.
 */
const oneBracketing = (sql) => sql.replace(/^.* CHECK .*$/gm, (line) => line.replace(/[()]/g, ""));

/** Schemas, row counts and database access, main against copy. */
async function compareAll({ home = false } = {}) {
  const failures = [];
  for (const db of [config.DB_NAME, TENANT_DB]) {
    const read = home ? oneBracketing : (sql) => sql;
    const a = read(dumpSchema(config.DB_HOST, config.DB_PORT, db));
    const b = read(dumpSchema(env.LOCAL_DB_HOST, env.LOCAL_DB_PORT, db));
    if (a !== b) {
      const al = a.split("\n");
      const bl = new Set(b.split("\n"));
      const onlyMain = al.filter((l) => !bl.has(l)).slice(0, 20);
      const am = new Set(al);
      const onlyCopy = b.split("\n").filter((l) => !am.has(l)).slice(0, 20);
      failures.push(`${db}: schemas differ\n  only on main: ${JSON.stringify(onlyMain)}\n  only on the copy: ${JSON.stringify(onlyCopy)}`);
    } else {
      say(`   ${db}: schema identical (${a.split("\n").length} lines)`);
    }
    const [ca, cb] = await Promise.all([agent.countRows(agent.CFG.mainDb, db), agent.countRows(agent.CFG.localDb, db)]);
    const tables = Object.keys(ca).length;
    const rows = Object.values(ca).reduce((x, y) => x + y, 0);
    const diff = Object.keys({ ...ca, ...cb }).filter((t) => ca[t] !== cb[t]);
    if (diff.length) failures.push(`${db}: row counts differ in ${diff.length} table(s): ${diff.slice(0, 10).map((t) => `${t} ${ca[t]} vs ${cb[t]}`).join(", ")}`);
    else say(`   ${db}: ${tables} tables, ${rows} rows, every count equal`);
  }
  // Who may open each database, and per-role settings in it: pg_dump of one
  // database carries neither, and they are what keeps tenants apart.
  const { Client: PgClient } = require("pg");
  const access = async (host, port) => {
    const cli = new PgClient({ host, port: Number(port), database: "postgres", user: config.TENANT_DB_SUPERUSER, password: config.TENANT_DB_SUPERUSER_PASSWORD });
    await cli.connect();
    const { rows } = await cli.query(
      `SELECT d.datname, pg_get_userbyid(d.datdba) AS owner,
              (SELECT array_agg(a::text ORDER BY a::text) FROM unnest(d.datacl) a) AS acl,
              (SELECT array_agg(coalesce(r.rolname, '*') || ':' || array_to_string(s.setconfig, ';') ORDER BY 1)
                 FROM pg_db_role_setting s LEFT JOIN pg_roles r ON r.oid = s.setrole
                WHERE s.setdatabase = d.oid AND NOT EXISTS (SELECT 1 FROM unnest(s.setconfig) c WHERE c LIKE 'praxis.%')) AS settings
         FROM pg_database d WHERE d.datname = ANY($1) ORDER BY 1`, [[config.DB_NAME, TENANT_DB]]);
    await cli.end();
    return JSON.stringify(rows);
  };
  const [accMain, accCopy] = await Promise.all([access(config.DB_HOST, config.DB_PORT), access(env.LOCAL_DB_HOST, env.LOCAL_DB_PORT)]);
  if (accMain !== accCopy) failures.push(`database access differs:\n  main: ${accMain}\n  copy: ${accCopy}`);
  else say("   database access and per-role settings identical");
  if (failures.length) throw new Error(failures.join("\n"));
}

/**
 * With the wall on, every ordinary login reads through row rules. The copy must
 * have the same rules awake (it may have to take over), every row must still
 * reach it, a table copied from scratch included, and the backup must still
 * hold everybody.
 */
async function companyWallReachesTheCopy() {
  const wall = require("../../src/services/tenant/company-wall.service");
  const { dumpLogin } = require("../../src/services/platform/dump-login");
  const cli = m.client(TENANT_DB, { superuser: true });
  await cli.connect();
  // As the app connects: the triggers on a company look for their tables here.
  await cli.query("SET search_path = live, public");
  const flip = async (state) => {
    await cli.query("INSERT INTO live.feature_state (feature_key, state, source) VALUES ('company_wall', $1, 'override') ON CONFLICT (feature_key) DO UPDATE SET state = EXCLUDED.state", [state]);
    const out = await wall.apply(cli);
    await waitInStep([TENANT_DB], { minutes: 10, quiet: true });
    await compareAll();
    return out;
  };
  try {
    await cli.query("INSERT INTO live.corporate_entity (code, legal_name, country_code) VALUES ('WN', 'Wall North', 'CM'), ('WS', 'Wall South', 'CM')");
    const on = await flip("on");
    if (!on.on || on.changed < 200) throw new Error(`the wall was not turned on: ${JSON.stringify(on)}`);
    await cli.query("INSERT INTO live.employee (full_name, entity_id) SELECT 'Wall ' || code, entity_id FROM live.corporate_entity WHERE code IN ('WN', 'WS')");

    // A new copy of a table reads it as the replicator's login, which must be
    // past the rules: behind them it would copy no staff and call that done.
    const repl = await cli.query("SELECT rolbypassrls AS ok FROM pg_roles WHERE rolname = 'praxis_replicator'");
    if (!repl.rows[0] || repl.rows[0].ok !== true) throw new Error("the replicator's login is behind the row rules");

    const meta = { slug: "standbycheck", db_host: config.DB_HOST, db_port: Number(config.DB_PORT), db_name: TENANT_DB, app_role: null, secret_ref: null };
    const login = await dumpLogin(meta);
    if (login.source !== "superuser") throw new Error(`the backup would dump a walled database as ${login.user}, from behind the wall`);
    const out = path.join(ROOT, "tenant-walled.sql");
    execFileSync("pg_dump", ["--data-only", "--table=live.employee", "-h", meta.db_host, "-p", String(meta.db_port), "-U", login.user, "-f", out, TENANT_DB], {
      env: { ...env, PGPASSWORD: login.password },
      stdio: ["ignore", "ignore", "pipe"],
    });
    const text = fs.readFileSync(out, "utf8");
    for (const name of ["Wall WN", "Wall WS"]) {
      if (!text.includes(name)) throw new Error(`the backup of a walled database is missing "${name}"`);
    }
    await flip("off");
    say(`   ${on.changed} tables ruled and released on both servers, nobody missing from the copy or the backup`);
  } finally {
    await cli.end();
  }
}

/** Turn the wall on or off on the main server, as the console's switch does. */
async function turnWall(state) {
  const wall = require("../../src/services/tenant/company-wall.service");
  const cli = m.client(TENANT_DB, { superuser: true });
  await cli.connect();
  try {
    await cli.query("SET search_path = live, public");
    await cli.query("UPDATE live.feature_state SET state = $1 WHERE feature_key = 'company_wall'", [state]);
    return await wall.apply(cli);
  } finally {
    await cli.end();
  }
}

const superuserAt = async (where, database, fn) => {
  const { Client } = require("pg");
  const cli = new Client({ host: where.host, port: where.port, database, user: config.TENANT_DB_SUPERUSER, password: config.TENANT_DB_SUPERUSER_PASSWORD });
  await cli.connect();
  try {
    return await fn(cli);
  } finally {
    await cli.end();
  }
};
const SERVERS = [["main", agent.CFG.mainDb], ["copy", agent.CFG.localDb]];

/** The replicator past the row rules and the app's login behind them, on both servers. */
async function rightsAsTheyMustBe(when) {
  for (const [label, where] of SERVERS) {
    const { rows } = await superuserAt(where, "postgres", (c) => c.query(
      "SELECT rolname, rolbypassrls AS past FROM pg_roles WHERE rolname IN ('praxis_replicator', 'ci_tenant_app') ORDER BY 1"));
    const got = rows.map((r) => `${r.rolname}:${r.past}`).join(" ");
    if (got !== "ci_tenant_app:false praxis_replicator:true") throw new Error(`${when}, the rights on the ${label} are wrong: ${got}`);
  }
}

/** A copy whose logins have the wrong rights is put right by the agent, and says so until then. */
async function rowRuleRights() {
  // As the copy was before this right was carried across, and an app login that must never have it.
  await superuserAt(agent.CFG.localDb, "postgres", async (c) => {
    await c.query("SET praxis.no_capture = 'on'");
    await c.query("ALTER ROLE praxis_replicator NOBYPASSRLS");
    await c.query("ALTER ROLE ci_tenant_app BYPASSRLS");
  });
  const asleep = await agent.blindReplicator([config.DB_NAME, TENANT_DB]);
  if (asleep.length) throw new Error(`with every rule asleep nothing is wrong, yet the agent says: ${asleep.join(" ")}`);
  await turnWall("on");
  await waitInStep([TENANT_DB], { minutes: 10, quiet: true });
  const said = await agent.blindReplicator([config.DB_NAME, TENANT_DB]);
  if (said.length !== 1 || !said[0].includes("this server") || !said[0].includes(TENANT_DB)) throw new Error(`the agent did not say the copy's replicator is behind the rules: ${JSON.stringify(said)}`);
  await agent.syncRoles();
  await rightsAsTheyMustBe("after the agent copied the logins");
  const after = await agent.blindReplicator([config.DB_NAME, TENANT_DB]);
  if (after.length) throw new Error(`put right, yet the agent still says: ${after.join(" ")}`);
  await turnWall("off");
}

/** Tables with their rules awake, and how many rows each holds. */
async function walledRows(where) {
  const { rows } = await superuserAt(where, TENANT_DB, (c) => c.query(
    "SELECT format('%I.%I', n.nspname, c.relname) AS t FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relrowsecurity ORDER BY 1"));
  const counts = await agent.countRows(where, TENANT_DB);
  return Object.fromEntries(rows.map((r) => [r.t, counts[r.t]]));
}

/**
 * The way back, with the agent's own code. The main server's databases are set
 * aside and rebuilt from this side, each table's first copy read as the
 * replicator of the copy: behind the rules, every walled table would come home
 * empty. Nothing runs in Docker here, so the agent's calls to stop and start
 * the app do nothing.
 */
async function goHome() {
  const before = await walledRows(agent.CFG.localDb);
  const held = Object.values(before).reduce((a, b) => a + b, 0);
  if (Object.keys(before).length < 200 || !before["live.employee"]) throw new Error(`the wall is not up on the copy: ${Object.keys(before).length} tables, ${held} rows`);
  fs.writeFileSync(path.join(ROOT, "state", "role"), "active\n");
  // A copy that lost the right refuses before it touches anything: the main server keeps its own.
  const copyMay = (right) => superuserAt(agent.CFG.localDb, "postgres", async (c) => {
    await c.query("SET praxis.no_capture = 'on'");
    await c.query(`ALTER ROLE praxis_replicator ${right}`);
  });
  await copyMay("NOBYPASSRLS");
  const refused = await agent.reverseSync().then(() => null, (e) => e.message);
  if (!refused || !refused.includes("this server")) throw new Error(`a way back read from behind the rules was not refused: ${refused}`);
  await copyMay("BYPASSRLS");
  await rightsAsTheyMustBe("after a refused way back");
  await agent.reverseSync();
  const until = Date.now() + 15 * 60_000;
  for (;;) {
    const states = await agent.returnReadiness();
    if (states.every((d) => d.level === "ok" && d.tablesTotal > 0 && d.tablesReady === d.tablesTotal)) break;
    if (Date.now() > until) throw new Error(`the main server did not catch up: ${states.map((d) => `${d.db} ${d.says}`).join("; ")}`);
    await sleep(3000);
  }
  await agent.giveBack();
  const after = await walledRows(agent.CFG.mainDb);
  if (JSON.stringify(after) !== JSON.stringify(before)) throw new Error("a walled table came home with other rows than it left with");
  await rightsAsTheyMustBe("after going home");
  await waitInStep([config.DB_NAME, TENANT_DB], { minutes: 5, quiet: true });
  await compareAll({ home: true });
  say(`   ${Object.keys(before).length} walled tables home with their ${held} rows, and the copy follows again`);
  say("PASSED: every migration reached the copy; schemas, access and counts identical; take-over and the way back clean, wall on");
}

async function takeOver() {
  const p = await agent.promoteDatabases();
  if (p.dbs.length !== 2) throw new Error(`expected 2 copies to stop, stopped ${p.dbs.join(", ")}`);
  const { Client } = require("pg");
  const copy = new Client({
    host: env.LOCAL_DB_HOST,
    port: Number(env.LOCAL_DB_PORT),
    database: TENANT_DB,
    user: config.TENANT_DB_SUPERUSER,
    password: config.TENANT_DB_SUPERUSER_PASSWORD,
  });
  await copy.connect();
  const subs = (await copy.query("SELECT count(*)::int AS n FROM pg_subscription")).rows[0].n;
  if (subs !== 0) throw new Error(`${subs} subscription(s) left after taking over`);
  const { rows } = await copy.query(`
    SELECT s.oid::regclass::text AS seq, c.oid::regclass::text AS rel, a.attname AS col
      FROM pg_class s
      JOIN pg_depend d ON d.objid = s.oid AND d.classid = 'pg_class'::regclass AND d.refclassid = 'pg_class'::regclass AND d.deptype IN ('a','i')
      JOIN pg_class c ON c.oid = d.refobjid
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = d.refobjsubid
     WHERE s.relkind = 'S'`);
  for (const r of rows) {
    const max = (await copy.query(`SELECT coalesce(max("${r.col}"), 0)::bigint AS m FROM ${r.rel}`)).rows[0].m;
    const seq = (await copy.query(`SELECT last_value, is_called FROM ${r.seq}`)).rows[0];
    const next = seq.is_called ? Number(seq.last_value) + 1 : Number(seq.last_value);
    if (next !== Number(max) + 1) throw new Error(`${r.seq}: next value ${next}, but ${r.rel}.${r.col} tops out at ${max}`);
  }
  say(`   ${rows.length} sequences exactly past their columns`);
  await copy.end();
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(`[standby-ci] FAILED: ${err.stack || err.message}`);
    process.exit(1);
  },
);
