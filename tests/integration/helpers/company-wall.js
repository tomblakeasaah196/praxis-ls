"use strict";
/**
 * Two companies in one workspace, and a way to read as one of their people.
 *
 * A TEST OF THE COMPANY WALL MUST NOT READ AS THE USUAL TEST USER. That one is a
 * superuser, and Postgres never applies a row rule to a superuser: every
 * assertion would pass against a wall that is not there. So `as(person)` takes
 * the identity of `praxis_wall_test`, a login with exactly the rights
 * provisioning gives a tenant's own (grantSchemaToRole), and names the reader
 * the way the app does.
 */
const { grantSchemaToRole } = require("../../../src/services/platform/provisioning.service");
const companyWall = require("../../../src/services/tenant/company-wall.service");

const ROLE = "praxis_wall_test";
const PASSWORD = "ci-only-not-a-secret";

/** The limited login. Committed, once per database cluster and harmless. */
async function ensureRole(su) {
  await su.query(`DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${ROLE}') THEN
      CREATE ROLE ${ROLE} LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD '${PASSWORD}';
    END IF; END $$`);
  const { rows } = await su.query("SELECT current_database() AS db, current_user AS me");
  await su.query(`GRANT CONNECT ON DATABASE "${rows[0].db}" TO ${ROLE}`);
  for (const schema of ["live", "sandbox"]) {
    await grantSchemaToRole(su, { schema, role: ROLE, superuser: rows[0].me });
  }
}

/**
 * NORTH and SOUTH, two people each, and a CEO who belongs to SOUTH.
 * `tag` keeps codes and addresses apart from another run's.
 */
async function world(su, tag) {
  const one = async (sql, p) => (await su.query(sql, p)).rows[0];
  const company = (code, name) => one(
    `INSERT INTO live.corporate_entity (code, legal_name, trading_name, country_code) VALUES ($1, $2, $2, 'CM')
     RETURNING entity_id AS id, trading_name AS name`, [`${code}${tag}`, name]);
  const north = await company("N", `North Freight ${tag}`);
  const south = await company("S", `South Freight ${tag}`);
  const person = async (name, co, roles = []) => {
    const mail = `${name.toLowerCase()}.${tag}@example.test`;
    const e = await one(
      `INSERT INTO live.employee (full_name, entity_id, email, base_salary, job_title, status, is_active, staff_no)
       VALUES ($1, $2, $3, 250000, 'Officer', 'ACTIVE', true, $4) RETURNING employee_id`,
      [`${name} ${tag}`, co.id, mail, `${name}-${tag}`]);
    const u = await one(
      `INSERT INTO live.app_user (email, full_name, password_hash, employee_id, status)
       VALUES ($1, $2, 'x', $3, 'ACTIVE') RETURNING user_id`, [mail, `${name} ${tag}`, e.employee_id]);
    for (const code of roles) {
      await su.query("INSERT INTO live.user_role (user_id, role_id) SELECT $1, role_id FROM live.role WHERE code = $2", [u.user_id, code]);
    }
    return { name: `${name} ${tag}`, email: mail, user: u.user_id, staff: e.employee_id, company: co };
  };
  return {
    north, south,
    ann: await person("Ann", north, ["SUPER_ADMIN"]),
    abe: await person("Abe", north, ["HR"]),
    sue: await person("Sue", south, ["HR"]),
    sam: await person("Sam", south),
    ceo: await person("Cleo", south, ["CEO"]),
  };
}

/** Turn the switch the way the console's projection does. `cli` is a superuser. */
async function turn(cli, on, { inTransaction = false } = {}) {
  for (const schema of ["live", "sandbox"]) {
    await cli.query(
      `INSERT INTO ${schema}.feature_state (feature_key, state, source) VALUES ('company_wall', $1, 'override')
       ON CONFLICT (feature_key) DO UPDATE SET state = EXCLUDED.state`, [on ? "on" : "off"]);
  }
  return companyWall.apply(cli, { inTransaction });
}

/**
 * Inside the superuser's open transaction: become the limited login, reading as
 * `viewer` (a person of `world`, "system", or null for nobody), run `fn`, and
 * come back. An error `fn` raises is returned by `code`.
 */
function reader(su, { schema = "live" } = {}) {
  const who = (v) => (v && v.user) || v || "";
  async function as(viewer, fn) {
    await su.query("SAVEPOINT as_person");
    await su.query(`SET LOCAL search_path = ${schema}, public`);
    await su.query("SELECT set_config('praxis.viewer', $1, true)", [who(viewer)]);
    await su.query(`SET LOCAL SESSION AUTHORIZATION ${ROLE}`);
    try {
      const out = await fn();
      await su.query("RESET SESSION AUTHORIZATION");
      await su.query("RELEASE SAVEPOINT as_person");
      return out;
    } catch (err) {
      await su.query("ROLLBACK TO SAVEPOINT as_person");
      await su.query("RELEASE SAVEPOINT as_person");
      throw err;
    } finally {
      await su.query("SELECT set_config('praxis.viewer', '', true)");
    }
  }
  return {
    as,
    rows: (viewer, sql, p) => as(viewer, async () => (await su.query(sql, p)).rows),
    /** The first column of every row, as a list. */
    list: (viewer, sql, p) => as(viewer, async () => (await su.query({ text: sql, values: p, rowMode: "array" })).rows.map((r) => r[0])),
    /** The error code a write is refused with, or null when it is accepted. */
    code: (viewer, sql, p) => as(viewer, () => su.query(sql, p)).then(() => null, (e) => e.code),
  };
}

module.exports = { ROLE, PASSWORD, ensureRole, world, turn, reader };
