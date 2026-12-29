/**
 * Prepare this server's databases to be copied (doc/STANDBY.md).
 *
 * Run by `migrate` on every deploy when STANDBY_PUBLISH=true, and by
 * provisioning for a new tenant, so a database exists here only ever in the
 * "ready to be copied" state. Idempotent: every statement is CREATE IF NOT
 * EXISTS or CREATE OR REPLACE, so a re-run changes nothing.
 *
 * For each database (the platform one and every tenant's) it ensures the
 * `praxis_standby` objects and the publication (objects.js), and gives the
 * replication role what it needs there. Once per server it ensures that role.
 *
 * Nothing here starts copying: a publication costs nothing until the ops
 * server subscribes to it, and the ops server's standby agent does that.
 */
"use strict";

const m = require("../migrator");
const objects = require("./objects");
const { lockPatience, inPatientTransaction, ALLOWANCE } = require("../lock-patience");
const { config } = require("../../../config/env");
const { logger } = require("../../../config/logger");

/** A literal for a password in DDL, which cannot take a parameter. */
function literal(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

/**
 * The replication role, with the password from STANDBY_REPL_PASSWORD. It can
 * log in for replication and read every table (the first copy of each), and
 * nothing else: it cannot write anything but the heartbeat (GRANTS_SQL).
 */
async function ensureReplicator(password = config.STANDBY_REPL_PASSWORD) {
  if (!password) return { role: false, reason: "STANDBY_REPL_PASSWORD is not set" };
  const cli = m.client("postgres", { superuser: true });
  await cli.connect();
  try {
    await cli.query("BEGIN");
    await cli.query("SET LOCAL praxis.no_capture = 'on'");
    const { rows } = await cli.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [objects.REPLICATOR]);
    const verb = rows.length ? "ALTER" : "CREATE";
    // BYPASSRLS: the first copy of a table is read as this role, and with the
    // company wall on (migration 16500) a role behind it would copy no staff at
    // all and call the copy complete.
    await cli.query(`${verb} ROLE ${objects.REPLICATOR} LOGIN REPLICATION BYPASSRLS PASSWORD ${literal(password)}`);
    await cli.query(`GRANT pg_read_all_data TO ${objects.REPLICATOR}`);
    await cli.query("COMMIT");
    return { role: true };
  } catch (err) {
    await cli.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    await cli.end();
  }
}

/** The role each tenant database is dumped as, from the tenant registry. */
async function dumpRoles(dbName) {
  const cli = m.client(config.DB_NAME, { superuser: true });
  await cli.connect();
  try {
    const reg = await cli.query("SELECT to_regclass('platform.tenant_database') IS NOT NULL AS ok");
    if (!reg.rows[0].ok) return [];
    return (await cli.query(objects.DUMP_ROLES_SQL, [dbName])).rows.map((r) => r.app_role);
  } finally {
    await cli.end();
  }
}

/**
 * The objects and the publication in one database. Nothing in it takes a table
 * for itself when nothing has to change; when something has, it gives way to
 * whoever is using the table and tries again (lock-patience.js).
 */
async function ensureDatabase(dbName, { patience = lockPatience({ totalMs: ALLOWANCE.liveCopy }) } = {}) {
  const roles = await dumpRoles(dbName);
  const cli = m.client(dbName, { superuser: true });
  await cli.connect();
  try {
    await inPatientTransaction(cli, async () => {
      await cli.query(objects.COMMON_SQL);
      const { rows } = await cli.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [objects.REPLICATOR]);
      if (rows.length) {
        await cli.query(objects.GRANTS_SQL);
        // CONNECT is revoked from PUBLIC on these databases (each tenant role
        // may open only its own), so the replication role is let in by name.
        await cli.query(`GRANT CONNECT ON DATABASE "${String(dbName).replace(/"/g, '""')}" TO ${objects.REPLICATOR}`);
      }
      // The tenant's own role reads the bookkeeping, so its backup can dump the
      // database (objects.readGrantSql). Capture is off: never replayed.
      const read = objects.readGrantSql(roles);
      if (read) {
        await cli.query("SET LOCAL praxis.no_capture = 'on'");
        await cli.query(read);
      }
      // A month of recorded changes is plenty: the copy replays each one within
      // seconds of it being made, and a copy that falls further behind than the
      // server keeps change history for is rebuilt, not caught up.
      await cli.query("SET LOCAL praxis.no_capture = 'on'");
      await cli.query("SELECT praxis_standby.fix_identities()");
      await cli.query("DELETE FROM praxis_standby.ddl_log WHERE logged_at < now() - interval '30 days'");
    }, { patience, what: "The live copy's bookkeeping" });
  } finally {
    await cli.end();
  }
}

/** Every database this server holds: the platform one, then each tenant's. */
async function databases() {
  const cli = m.client(config.DB_NAME, { superuser: true });
  await cli.connect();
  try {
    const { rows } = await cli.query(
      "SELECT DISTINCT db_name FROM platform.tenant_database WHERE coalesce(is_active, true) ORDER BY db_name",
    );
    return [config.DB_NAME, ...rows.map((r) => r.db_name).filter((d) => d !== config.DB_NAME)];
  } finally {
    await cli.end();
  }
}

/** The whole server. Returns what was done, per database. */
async function ensureAll() {
  const role = await ensureReplicator();
  const results = [];
  // Shared by every database. The objects already there keep working, so one
  // that could not be prepared this time is prepared by the next deploy.
  const patience = lockPatience({ totalMs: ALLOWANCE.liveCopy });
  for (const db of await databases()) {
    try {
      await ensureDatabase(db, { patience });
      results.push({ db, ok: true });
    } catch (err) {
      // One database that cannot be prepared must not stop the others, and
      // must not fail the deploy: the copy of THAT database stops updating,
      // and the standby agent reports it.
      logger.error({ db, err: err.message }, "could not prepare a database for the live copy");
      results.push({ db, ok: false, error: err.message });
    }
  }
  return { role, results };
}

module.exports = { ensureReplicator, ensureDatabase, ensureAll, databases, literal };
