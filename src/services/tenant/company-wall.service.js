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
const { afterCommit } = require("../../shared/db/tx");
const { asSystem } = require("../../shared/db/viewer");
const { AppError } = require("../../utils/errors");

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

/**
 * Forget what was remembered about who is who, for one tenant: the switch, a
 * role or somebody's company changed. The database already answers by the new
 * rule; these are the copies kept beside it (who a person chats with, who the
 * CEO is, who hears whom in an open conversation).
 */
async function forget(slug) {
  try {
    const redis = require("../../config/redis").getClient();
    const { scanDelete } = require("../../shared/cache/identity-cache");
    await scanDelete(redis, `identity:${slug}:auth:*`);
    await scanDelete(redis, `presence:contacts:${slug}:*`);
    await require("../../realtime/mail-bus").publishWallChanged(slug);
  } catch (err) {
    logger.warn({ err, slug }, "[company-wall] remembered contacts could not be cleared; they expire within five minutes");
  }
}

/**
 * The company a new staff record goes in, behind a wall. A person with none
 * would be seen by nobody but a CEO, so the reader's own stands in for one left
 * empty, and a CEO, who sees both, is asked. With the wall off: as it was sent.
 */
async function companyFor(client, wanted) {
  const { rows } = await client.query("SELECT live.company_wall_on() AS walled, live.company_wall_open() AS both, live.company_wall_company() AS mine");
  const now = rows && rows[0];
  if (!now || !now.walled) return wanted;
  if (wanted && (now.both || wanted === now.mine)) return wanted;
  if (wanted) throw new AppError("CEO_ONLY", CEO_MOVES, 403);
  if (!now.both && now.mine) return now.mine;
  throw new AppError("COMPANY_NEEDED", "Choose the company this person works for: your companies are kept apart.", 422, { entity_id: ["Choose a company"] });
}
const CEO_MOVES = "Only somebody with the CEO role can put a person in another company while your companies are kept apart.";

/**
 * The company a new department belongs to, behind a wall: the one asked for, or
 * the one it sits under, or the adder's own. A CEO may leave it to everybody
 * (16502 then goes by who is in it). With the wall off: as it was sent.
 */
async function companyForDepartment(client, wanted, parentScopeId) {
  const { rows } = await client.query(
    `SELECT live.company_wall_on() AS walled, live.company_wall_open() AS both, live.company_wall_company() AS mine,
            (SELECT p.entity_id FROM scope p WHERE p.scope_id = $1) AS above`, [parentScopeId || null]);
  const now = rows && rows[0];
  if (!now || !now.walled) return wanted;
  if (wanted && !now.both && wanted !== now.mine) {
    throw new AppError("CEO_ONLY", "Only somebody with the CEO role can choose another company's department while your companies are kept apart.", 403);
  }
  return wanted || now.above || (now.both ? null : now.mine);
}

/**
 * The company a department takes when it is moved under `parentScopeId`: the one
 * above's, with everything beneath it. Null: leave it as it is.
 */
async function companyAbove(client, parentScopeId) {
  const { rows } = await client.query(
    "SELECT p.entity_id FROM scope p WHERE p.scope_id = $1 AND (SELECT live.company_wall_on())", [parentScopeId]);
  return (rows && rows[0] && rows[0].entity_id) || null;
}

/** What only one record may hold, and the words for it. */
const ONLY_ONE = {
  "app_user.email": { id: "user_id", say: "This email address cannot be used here. Choose another one, or ask somebody with the CEO role." },
  "app_user.username": { id: "user_id", say: "This username cannot be used here. Choose another one, or ask somebody with the CEO role." },
  "employee.staff_no": { id: "employee_id", say: "This staff number cannot be used here. Choose another one, or ask somebody with the CEO role." },
};

/**
 * Refuse a value that somebody the reader may not see already holds, without
 * saying so: "already used" would tell them the person exists. Held by somebody
 * they may see, or by nobody, it answers nothing and today's check goes on.
 */
async function assertNotHeldBehind(client, what, value) {
  if (value === undefined || value === null || value === "") return;
  const { id, say } = ONLY_ONE[what];
  const [table, column] = what.split(".");
  const { rows } = await client.query("SELECT NOT live.company_wall_open() AS behind");
  if (!rows || !rows[0] || rows[0].behind !== true) return;
  const held = await asSystem(client, () => client.query(`SELECT ${id} AS id FROM ${table} WHERE lower(${column}::text) = lower($1::text)`, [value]));
  if (!held.rows.length) return;
  const seen = await client.query(`SELECT 1 FROM ${table} WHERE ${id} = ANY($1::uuid[])`, [held.rows.map((r) => r.id)]);
  if (seen.rows.length === held.rows.length) return;
  throw new AppError("NOT_AVAILABLE", say, 409, { [column]: ["Cannot be used here"] });
}

/**
 * A conversation is of one company, plus any CEO. Only a CEO could mix them
 * (nobody else can choose the others), so it is a CEO who reads this. A group
 * that already holds both, from before the wall, can still grow.
 */
async function assertOneSide(client, adding, already = []) {
  const { rows } = await client.query(
    `SELECT count(DISTINCT e.entity_id) FILTER (WHERE u.user_id = ANY($2::uuid[]))::int AS before, count(DISTINCT e.entity_id)::int AS after
       FROM app_user u JOIN employee e ON e.employee_id = u.employee_id
      WHERE (SELECT live.company_wall_on()) AND u.user_id = ANY($1::uuid[] || $2::uuid[])
        AND u.user_id <> ALL ((SELECT live.company_wall_ceos())::uuid[])`, [adding, already]);
  const n = rows && rows[0];
  if (n && n.after > 1 && n.after > n.before) {
    throw new AppError("COMPANIES_APART", "Your companies are kept apart, so one group cannot hold people of both. Make a group for each company: anybody with the CEO role can be in both.", 422, { member_ids: ["People of both companies"] });
  }
}

/** Behind a wall a login belongs to a staff record, which says its company. */
async function assertHasCompany(client, employeeId) {
  if (employeeId) return;
  const { rows } = await client.query("SELECT live.company_wall_on() AS walled");
  if (rows && rows[0] && rows[0].walled) {
    throw new AppError("COMPANY_NEEDED", "Link this login to an employee record first: it says which company the person works for, and your companies are kept apart.", 422, { employee_id: ["Choose an employee"] });
  }
}

/** Events after which somebody can have changed side. */
const MOVES = /^(app_user\.|employee\.(created|updated|deactivated|reactivated|left|archived)$)/;

/** After one of them, and only behind a wall: forget, once the change is saved. */
async function afterEvent(client, eventTypeKey, slug) {
  if (!slug || !MOVES.test(eventTypeKey)) return;
  const { rows } = await client.query("SELECT 1 AS walled FROM live.feature_state WHERE feature_key = $1 AND state = 'on'", [FEATURE_KEY]);
  if (rows && rows[0] && rows[0].walled) await afterCommit(client, () => forget(slug));
}

/**
 * In an emergency: open the wall now. The first statement does it, for every
 * reader at once; the rules are then put to sleep, so nothing of them is left in
 * any query. `cli` is a superuser connection to the tenant database. The console
 * still says on until it is turned off there (scripts/db/company-wall-off.js).
 */
async function openNow(cli) {
  if (!(await installed(cli))) return { on: false, changed: 0, installed: false };
  for (const schema of SCHEMAS) await cli.query(`UPDATE ${schema}.feature_state SET state = 'off' WHERE feature_key = $1`, [FEATURE_KEY]);
  return apply(cli);
}

module.exports = {
  FEATURE_KEY, POLICY, installed, tables, apply, openNow, forget, afterEvent,
  companyFor, companyForDepartment, companyAbove, assertHasCompany, assertNotHeldBehind, assertOneSide,
};
