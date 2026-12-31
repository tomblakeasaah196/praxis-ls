/**
 * The databases this check works on: its own, never anybody else's.
 *
 * One organisation is provisioned the way a customer is. Each part of the check
 * then takes a copy of it (CREATE DATABASE ... TEMPLATE, about a second), so no
 * part sees what another one did.
 *
 * THE RULE THAT DECIDES IF THIS CHECK IS WORTH ANYTHING: the app under test
 * connects as the organisation's own limited role, `praxis_<slug>`, as on the
 * server. Row rules never stop a superuser, a role with BYPASSRLS or the owner
 * of a table, so a check run as one of those passes while the wall leaks.
 * `assertLimitedRole` refuses to start then.
 */
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { Client } = require("pg");
const { config } = require("../../src/config/env");
const { BASE_SLUG } = require("./settings");

const KEPT = process.env.WALL_TMP || path.join(os.tmpdir(), "praxis-wall-check");
const ident = (s) => `"${String(s).replace(/"/g, '""')}"`;

/** Refuse to touch a database this check did not make. */
function assertOurs(dbName) {
  if (!/^tenant_wallcheck[a-z0-9_-]*$/.test(dbName)) {
    throw new Error(`wall check: "${dbName}" is not one of this check's own databases`);
  }
}

/** A superuser connection, for preparing data only. The app never uses it. */
async function admin(dbName) {
  if (dbName !== config.DB_NAME && dbName !== "postgres") assertOurs(dbName);
  const c = new Client({
    host: config.TENANT_DB_HOST_DEFAULT,
    port: config.TENANT_DB_PORT_DEFAULT,
    database: dbName,
    user: config.TENANT_DB_SUPERUSER,
    password: config.TENANT_DB_SUPERUSER_PASSWORD,
  });
  await c.connect();
  return c;
}

async function withAdmin(dbName, fn) {
  const c = await admin(dbName);
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

/** The name the app itself gives an organisation's database, so its own console finds the copies. */
const dbNameOf = (slug) => require("../../src/services/platform/migrator").tenantDbName(slug);

/** An organisation goes. Its line in the platform stays under another name: the platform's own history points at it and is never erased. */
async function putAway(c, slug) {
  for (const t of ["tenant_database", "subdomain"]) await c.query(`DELETE FROM platform.${t} WHERE tenant_id = (SELECT tenant_id FROM platform.tenant WHERE slug = $1)`, [slug]);
  await c.query("UPDATE platform.tenant SET slug = $2, status = 'ARCHIVED' WHERE slug = $1", [slug, `${slug}-${Date.now()}`]);
}

async function setAside() {
  assertOurs(dbNameOf(BASE_SLUG));
  await withAdmin("postgres", (c) => c.query(`DROP DATABASE IF EXISTS ${ident(dbNameOf(BASE_SLUG))} WITH (FORCE)`));
  await withAdmin(config.DB_NAME, (c) => putAway(c, BASE_SLUG));
}

/** Every migration of an organisation with a fingerprint of its text. */
function migrationsNow() {
  const dir = path.join(__dirname, "../../migrations/tenant");
  return Object.fromEntries(fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).map((f) => [f, crypto.createHash("sha1").update(fs.readFileSync(path.join(dir, f))).digest("hex")]));
}

/**
 * The organisation the copies are made from. Provisioned once, reused after,
 * and made anew when a migration it already ran was changed since: running
 * the migrations again would skip that one and try the old rules.
 */
async function ensureBase() {
  const { provisionTenant, ensureTenantRole, migrateTenant } = require("../../src/services/platform/provisioning.service");
  const dbCredentials = require("../../src/services/tenant/db-credential.service");
  const exists = await withAdmin(config.DB_NAME, async (c) => {
    const { rows } = await c.query(
      "SELECT td.db_name FROM platform.tenant t JOIN platform.tenant_database td USING (tenant_id) WHERE t.slug = $1",
      [BASE_SLUG],
    );
    return rows.length > 0;
  });
  const kept = path.join(KEPT, `migrations-${BASE_SLUG}.json`);
  const now = migrationsNow();
  const ran = fs.existsSync(kept) ? JSON.parse(fs.readFileSync(kept, "utf8")) : {};
  const same = Object.keys(ran).length > 0 && Object.entries(ran).every(([f, print]) => now[f] === print);
  if (exists && same) await migrateTenant(BASE_SLUG);
  else {
    if (exists) await setAside();
    await provisionTenant({ slug: BASE_SLUG, name: "Wall Check" });
  }
  fs.mkdirSync(KEPT, { recursive: true });
  fs.writeFileSync(kept, JSON.stringify(now));
  // A base made anew finds the role of the old one, which has no right on it yet.
  const anew = exists && !same;
  if (anew || !(await dbCredentials.hasOwnCredential(BASE_SLUG))) {
    await ensureTenantRole(BASE_SLUG, dbNameOf(BASE_SLUG), { rotate: anew });
  }
  return { slug: BASE_SLUG, dbName: dbNameOf(BASE_SLUG) };
}

/** The copies this process made. */
const made = [];
const isMine = (slug) => made.some((d) => d.slug === slug);

/**
 * A copy of `from`, as an organisation of its own: its own address, the same
 * limited role. Replaces an earlier copy of the same name. `pool`: how many
 * connections all its readers share.
 */
async function copyOf(from, name, { pool = 6 } = {}) {
  const slug = `${BASE_SLUG}-${name}`;
  const dbName = dbNameOf(slug);
  assertOurs(dbName);
  const { tenantRoleName } = require("../../src/services/platform/provisioning.service");
  const role = tenantRoleName(BASE_SLUG);
  await withAdmin("postgres", async (c) => {
    // One copy at a time: a database cannot be copied while anybody is on it. Let go when this connection closes.
    await c.query("SELECT pg_advisory_lock(hashtext('wall check copies'))");
    await c.query(`DROP DATABASE IF EXISTS ${ident(dbName)} WITH (FORCE)`);
    await c.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()", [from.dbName]);
    await c.query(`CREATE DATABASE ${ident(dbName)} TEMPLATE ${ident(from.dbName)}`);
    await c.query(`REVOKE CONNECT ON DATABASE ${ident(dbName)} FROM PUBLIC`);
    await c.query(`GRANT CONNECT ON DATABASE ${ident(dbName)} TO ${ident(role)}`);
    await c.query(`ALTER ROLE ${ident(role)} IN DATABASE ${ident(dbName)} SET search_path = live, public`);
  });
  const host = `${slug}.${config.APP_BASE_DOMAIN}`;
  const tenantId = await withAdmin(config.DB_NAME, async (c) => {
    const { rows } = await c.query(
      `INSERT INTO platform.tenant (slug, legal_name, display_name, plan_id, status)
       SELECT $1, legal_name, display_name, plan_id, 'LIVE' FROM platform.tenant WHERE slug = $2
       ON CONFLICT (slug) DO UPDATE SET status = 'LIVE' RETURNING tenant_id`,
      [slug, BASE_SLUG],
    );
    const id = rows[0].tenant_id;
    await c.query("DELETE FROM platform.tenant_database WHERE tenant_id = $1", [id]);
    await c.query(
      `INSERT INTO platform.tenant_database (tenant_id, db_host, db_port, db_name, app_role, secret_ref, pool_max)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [id, config.TENANT_DB_HOST_DEFAULT, config.TENANT_DB_PORT_DEFAULT, dbName, role, `vault:tenant/${BASE_SLUG}/db-password`, pool],
    );
    await c.query(
      `INSERT INTO platform.subdomain (tenant_id, host) VALUES ($1, $2) ON CONFLICT (host) DO UPDATE SET tenant_id = EXCLUDED.tenant_id`,
      [id, host],
    );
    return id;
  });
  const copy = { slug, dbName, host, tenantId };
  made.push(copy);
  return copy;
}

/** Drop these copies, or every one this process made. The base stays, for the next run. */
async function dropCopies(list = made) {
  await withAdmin("postgres", async (c) => {
    for (const d of list) {
      assertOurs(d.dbName);
      await c.query(`DROP DATABASE IF EXISTS ${ident(d.dbName)} WITH (FORCE)`);
    }
  });
  await withAdmin(config.DB_NAME, async (c) => {
    for (const d of list) {
      // The faults a copy reported would stay without an owner, and two copies report the same ones.
      await c.query("DELETE FROM platform.error_event WHERE tenant_id = (SELECT tenant_id FROM platform.tenant WHERE slug = $1)", [d.slug]);
      const { rows } = await c.query("SELECT 1 FROM platform.platform_audit WHERE tenant_id = (SELECT tenant_id FROM platform.tenant WHERE slug = $1) LIMIT 1", [d.slug]);
      if (rows.length) await putAway(c, d.slug); // the console was used on it
      else await c.query("DELETE FROM platform.tenant WHERE slug = $1", [d.slug]);
    }
  });
}

/**
 * Refuse a role the row rules do not bind, asked through the app's own pool, so
 * it is the role the routes really use.
 */
async function assertLimitedRole(meta) {
  const registry = require("../../src/services/tenant/registry.service");
  for (const env of ["live", "sandbox"]) {
    const facts = await registry.withTenantConnection(meta, env, async (c) => {
      const { rows } = await c.query(`
        SELECT current_user AS role, r.rolsuper, r.rolbypassrls, current_schema() AS schema,
               (SELECT count(*)::int FROM pg_class t
                 WHERE t.relkind IN ('r','p') AND t.relnamespace = current_schema()::regnamespace
                   AND pg_has_role(current_user, t.relowner, 'USAGE')) AS owned,
               (SELECT count(*)::int FROM pg_auth_members m JOIN pg_roles g ON g.oid = m.roleid
                 WHERE m.member = r.oid AND (g.rolsuper OR g.rolbypassrls)) AS strong_groups
          FROM pg_roles r WHERE r.rolname = current_user`);
      return rows[0];
    });
    refuseStrongRole(facts, env);
  }
}

/** The decision alone, so a test can put every kind of strong role to it. */
function refuseStrongRole(f, env) {
  const why = [];
  if (f.rolsuper) why.push("is a superuser");
  if (f.rolbypassrls) why.push("has BYPASSRLS");
  if (f.owned > 0) why.push(`owns ${f.owned} table(s)`);
  if (f.strong_groups > 0) why.push("belongs to a role that skips row rules");
  if (f.schema !== env) why.push(`works in "${f.schema}" where "${env}" was asked for`);
  if (why.length) {
    throw new Error(
      `wall check refuses to run: the app connects as "${f.role}", which ${why.join(" and ")}. ` +
        "Row rules do not stop such a role, so everything would pass while the wall leaks.",
    );
  }
}

module.exports = { isMine, admin, withAdmin, ensureBase, copyOf, dropCopies, assertLimitedRole, refuseStrongRole, assertOurs, dbNameOf, ident };
