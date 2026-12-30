/**
 * The company wall's switch, as the console shows it (ACC-09).
 *
 * Before it is turned on, whoever turns it on is shown who would be on each
 * side, and it is refused while the answer would be wrong for somebody: a person
 * with no company would see nobody and be seen by nobody, and a workspace with
 * no CEO would have nobody able to look across, or to name a CEO afterwards.
 *
 * It is also refused where the rule could not hold: a login no row rule applies
 * to, or shared connections that do not keep who is reading
 * (doc/COMPANY_WALL.md). A wall that only looks on is worse than none.
 */
"use strict";

const { AppError } = require("../../utils/errors");
const m = require("./migrator");
const registry = require("../tenant/registry.service");
const companyWall = require("../tenant/company-wall.service");
const { SYSTEM } = require("../../shared/db/viewer");

const NAMED = 5;

/** Three names and how many more, for a sentence. */
function some(people) {
  const names = people.slice(0, NAMED).map((p) => p.name);
  return people.length > NAMED ? `${names.join(", ")} and ${people.length - NAMED} more` : names.join(", ");
}

/** Everybody who signs in or is employed today, with the company they belong to. */
async function sides(cli) {
  const { rows: companies } = await cli.query(
    `SELECT entity_id, COALESCE(NULLIF(btrim(trading_name), ''), NULLIF(btrim(legal_name), ''), code::text) AS name
       FROM live.corporate_entity c
      WHERE is_active OR EXISTS (SELECT 1 FROM live.employee e WHERE e.entity_id = c.entity_id AND e.is_active)
      ORDER BY 2`);
  const { rows: people } = await cli.query(
    `SELECT COALESCE(NULLIF(btrim(e.full_name), ''), NULLIF(btrim(u.full_name), ''), u.email::text) AS name,
            e.entity_id, e.employee_id IS NOT NULL AS has_record, COALESCE(u.status = 'ACTIVE', false) AS signs_in,
            u.user_id IS NOT NULL AND EXISTS (
              SELECT 1 FROM live.user_role ur JOIN live.role r ON r.role_id = ur.role_id
               WHERE ur.user_id = u.user_id AND r.code::text = 'CEO') AS ceo
       FROM live.app_user u
       FULL JOIN live.employee e ON e.employee_id = u.employee_id
      WHERE u.status = 'ACTIVE' OR e.is_active
      ORDER BY 1`);
  return { companies, people };
}

/**
 * Departments with no company on them, each with the companies of the people in
 * it and under it, a CEO aside: that is how the rule counts one (migration
 * 16502). Two companies, or none, and both sides read its name on the chart.
 */
async function openDepartments(cli) {
  const { rows } = await cli.query(
    `WITH RECURSIVE down(top, scope_id, depth) AS (
       SELECT scope_id, scope_id, 0 FROM live.scope WHERE entity_id IS NULL
       UNION
       SELECT d.top, s.scope_id, d.depth + 1 FROM down d JOIN live.scope s ON s.parent_scope_id = d.scope_id WHERE d.depth < 32
     ), named AS (
       SELECT scope_id, entity_id FROM live.scope WHERE entity_id IS NOT NULL
       UNION
       SELECT e.scope_id, e.entity_id FROM live.employee e
        WHERE e.entity_id IS NOT NULL AND e.scope_id IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM live.app_user u JOIN live.user_role ur ON ur.user_id = u.user_id JOIN live.role r ON r.role_id = ur.role_id
           WHERE u.employee_id = e.employee_id AND r.code::text = 'CEO')
     )
     SELECT s.name, ARRAY(
              SELECT DISTINCT COALESCE(NULLIF(btrim(c.trading_name), ''), NULLIF(btrim(c.legal_name), ''), c.code::text)
                FROM down d JOIN named n ON n.scope_id = d.scope_id JOIN live.corporate_entity c ON c.entity_id = n.entity_id
               WHERE d.top = s.scope_id ORDER BY 1) AS companies
       FROM live.scope s WHERE s.entity_id IS NULL ORDER BY s.name`);
  return rows;
}

/** Does a row rule bind the login the app uses? Never for a superuser or the tables' owner. */
async function loginIsBound(meta) {
  const ask = (env) => registry.withTenantConnection(meta, env, async (c) => (await c.query(
    `SELECT NOT (r.rolsuper OR r.rolbypassrls OR pg_has_role(current_user, t.relowner, 'USAGE')) AS bound
       FROM pg_roles r, pg_class t WHERE r.rolname = current_user AND t.oid = to_regclass('employee')`)).rows, { viewer: SYSTEM });
  const answers = [...(await ask("live")), ...(await ask("sandbox"))];
  return answers.length === 2 && answers.every((a) => a.bound === true);
}

/** What the console shows: is it on, is it whole, who is on each side, and what stands in its way. */
async function preview(slug) {
  const meta = await registry.resolveBySlug(slug);
  if (!meta) throw new AppError("NOT_FOUND", "We could not find this organisation.", 404);
  const cli = m.client(m.tenantDbName(slug), { superuser: true });
  await cli.connect();
  let on = false; let whole = true; let found; let departments;
  try {
    if (!(await companyWall.installed(cli))) {
      throw new AppError("NOT_MIGRATED", "This organisation's database is not up to date. Choose Actions, Run Migrations, then try again.", 409);
    }
    on = (await cli.query("SELECT live.company_wall_on() AS on")).rows[0].on === true;
    whole = (await companyWall.tables(cli)).every((t) => t.awake === on);
    found = await sides(cli);
    departments = await openDepartments(cli);
  } finally {
    await cli.end();
  }

  const shown = ({ name, ceo, signs_in }) => ({ name, ceo, signs_in });
  const companies = found.companies
    .map((c) => ({ name: c.name, people: found.people.filter((p) => p.entity_id === c.entity_id).map(shown) }));
  // A CEO with no staff record sees both sides and is seen by both: nothing is missing.
  const adrift = found.people.filter((p) => !p.entity_id && !(p.ceo && !p.has_record));
  const ceos = found.people.filter((p) => p.ceo && p.signs_in);

  const problems = [];
  if (adrift.length) {
    problems.push({
      code: "NO_COMPANY",
      message: `${adrift.length === 1 ? "One active person belongs" : `${adrift.length} active people belong`} to no company: ${some(adrift)}. ` +
        "Give each an employee record with a company, or turn off a login nobody uses.",
    });
  }
  if (!ceos.length) problems.push({ code: "NO_CEO", message: "Nobody who can sign in holds the CEO role, so nobody could look after both companies." });
  if (companies.length < 2) problems.push({ code: "ONE_COMPANY", message: "This organisation has one company, so there is nothing to keep apart." });
  if (registry.POOLED) {
    problems.push({ code: "POOLER", message: "The database is reached through a transaction pooler, where the rule cannot be kept. Ask the technical team." });
  } else if (!(await loginIsBound(meta))) {
    problems.push({ code: "LOGIN", message: "The app signs in to this database with a login that no rule applies to. Ask the technical team." });
  }
  return { on, whole, companies, no_company: adrift.map(shown), departments, ceos: ceos.map((p) => p.name), problems };
}

/** Refuse to turn it on while something stands in its way, in the same words the console shows. */
async function assertMayTurnOn(slug) {
  const { on, problems } = await preview(slug);
  if (on || !problems.length) return;
  throw new AppError("COMPANY_WALL_NOT_READY", problems.map((p) => p.message).join(" "), 409, { problems: problems.map((p) => p.message) });
}

module.exports = { preview, assertMayTurnOn };
