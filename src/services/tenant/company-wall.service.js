/**
 * The company wall (ACC-09): one switch per tenant that keeps the people of one
 * company out of the sight of the people of another company in the same
 * workspace. doc/COMPANY_WALL.md is the map.
 *
 * The rules themselves are row policies in the tenant's own database
 * (migration 16500), so every query is covered, those written next year
 * included. A policy is asleep until row security is enabled on its table.
 * This file wakes them when the switch is on and puts them back to sleep when
 * it is off: with the switch off, no query is planned any differently from
 * before the wall existed.
 *
 * `apply` runs wherever the switch or the tables can change: when the console
 * projects a tenant's features (which every deploy also does, after its
 * migrations), and inside a TEST wipe, which builds new, sleeping tables.
 */
"use strict";

const { logger } = require("../../config/logger");

const FEATURE_KEY = "company_wall";
const POLICY = "company_wall";
const SCHEMAS = ["live", "sandbox"];

/** Has migration 16500 reached this database? */
async function installed(cli) {
  const { rows } = await cli.query("SELECT to_regprocedure('live.company_wall_open()') IS NOT NULL AS ok");
  return Boolean(rows[0] && rows[0].ok === true);
}

/** Every table that has the rule, and whether the rule is awake on it. */
async function tables(cli) {
  const { rows } = await cli.query(
    `SELECT n.nspname AS schema, c.relname AS name, c.relrowsecurity AS awake
       FROM pg_policy p
       JOIN pg_class c ON c.oid = p.polrelid
       JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE p.polname = $1 AND n.nspname = ANY($2::text[])
      ORDER BY 1, 2`,
    [POLICY, SCHEMAS],
  );
  return rows;
}

const ident = (s) => `"${String(s).replace(/"/g, '""')}"`;

/** How long one table may be waited for, and how often it is tried again. */
const LOCK_MS = 2_000;
const TRIES = 15;

async function setAwake(cli, t, on, { inTransaction }) {
  const sql = `ALTER TABLE ${ident(t.schema)}.${ident(t.name)} ${on ? "ENABLE" : "DISABLE"} ROW LEVEL SECURITY`;
  if (inTransaction) return cli.query(sql);
  // The change needs the table alone for an instant. Waiting without a limit
  // would hold up everybody queued behind it, so: ask briefly, step back, ask
  // again.
  for (let i = 1; ; i += 1) {
    try {
      await cli.query(`SET lock_timeout = ${LOCK_MS}`);
      await cli.query(sql);
      return undefined;
    } catch (err) {
      if (err.code !== "55P03" || i >= TRIES) throw err;
      await new Promise((r) => setTimeout(r, 200 * i));
    } finally {
      await cli.query("SET lock_timeout = 0");
    }
  }
}

/**
 * Make the rules follow the switch. `cli` is a superuser connection to the
 * tenant database (the tables' owner). Safe to run again: only tables that are
 * not as they should be are touched.
 *
 * Throws when a table could not be changed. A wall with one table left open is
 * not on, and whoever turned it on must hear so.
 */
async function apply(cli, { inTransaction = false } = {}) {
  if (!(await installed(cli))) return { on: false, changed: 0, installed: false };
  const { rows } = await cli.query("SELECT live.company_wall_on() AS on");
  const on = rows[0].on === true;
  const wrong = (await tables(cli)).filter((t) => t.awake !== on);
  for (const t of wrong) await setAwake(cli, t, on, { inTransaction });
  if (wrong.length) logger.info({ on, tables: wrong.length }, "[company-wall] rules set to follow the switch");
  return { on, changed: wrong.length, installed: true };
}

module.exports = { FEATURE_KEY, POLICY, installed, tables, apply };
