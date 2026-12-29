/**
 * Which login a tenant database is dumped as.
 *
 * The tenant's own, as always, until the company wall is on (ACC-09). From then
 * on that login is behind the wall: pg_dump refuses to run as it ("query would
 * be affected by row-level security policy"), and the backup's own row counts
 * would read zero. So a database whose rules are awake is dumped as the
 * superuser that migrations and restores already use, whom no rule stops. The
 * other way, telling pg_dump to read through the rules as the system, was not
 * taken: a mistake there gives a backup with people missing and calls it whole,
 * while a mistake here stops the backup and says so.
 */
"use strict";

const { config } = require("../../config/env");
const { logger } = require("../../config/logger");
const dbCredentials = require("../tenant/db-credential.service");
const { guardClient } = require("../../shared/db/db-outage");

/** Are any row rules awake in this database? They bind every ordinary login. */
async function rulesAwake(meta, cred) {
  const { Client } = require("pg");
  const client = guardClient(new Client({
    host: meta.db_host,
    port: meta.db_port,
    user: cred.user,
    password: cred.password,
    database: meta.db_name,
    ssl: config.DB_SSL ? { rejectUnauthorized: false } : false,
    application_name: "praxis-backup-login",
  }));
  try {
    await client.connect();
    const { rows } = await client.query("SELECT EXISTS (SELECT 1 FROM pg_class WHERE relrowsecurity) AS awake");
    return rows[0].awake === true;
  } catch (err) {
    // The dump that follows meets the same trouble and reports it as its own.
    logger.warn({ err, db: meta.db_name }, "could not ask a tenant database whether its row rules are awake");
    return false;
  } finally {
    await client.end().catch(() => {
      /* @silent:teardown the question is already answered */
    });
  }
}

/** `{ user, password }` to dump this tenant's database with, every row included. */
async function dumpLogin(meta) {
  const cred = await dbCredentials.resolveCredential(meta);
  if (!(await rulesAwake(meta, cred))) return cred;
  return { user: config.TENANT_DB_SUPERUSER, password: config.TENANT_DB_SUPERUSER_PASSWORD, source: "superuser" };
}

module.exports = { dumpLogin };
