#!/usr/bin/env node
"use strict";

/**
 * Regenerates client/src/app/layout/seed-access.fixture.json: the shell's
 * access answer (GET /permissions/mine, `navAccess`) for the CEO, OPERATIONS
 * and FINANCE roles, which home-access.test.tsx pins the client half against.
 *
 * Read-only: one READ ONLY transaction on the tenant's live schema, rolled
 * back. The catalogue comes from the platform database (DB_* in .env), so run
 * it after the platform and tenant migrations and seeds are applied.
 *
 *   TENANT_DATABASE_URL=postgres://user:pass@host:5432/tenant_x \
 *     node scripts/gen/gen-seed-access-fixture.js [--out <file>]
 *
 * Every feature counts as on, as on a freshly provisioned tenant: a tenant
 * that switched a package off would otherwise write its own choices into a
 * fixture about the seed.
 */

const fs = require("fs");
const path = require("path");
const { Pool } = require("pg");

const ROOT = path.resolve(__dirname, "../..");
const DEFAULT_OUT = path.join(ROOT, "client/src/app/layout/seed-access.fixture.json");
const ROLES = ["CEO", "OPERATIONS", "FINANCE"];

function argValue(flag) {
  const i = process.argv.indexOf(flag);
  return i === -1 ? null : process.argv[i + 1];
}

/** The tenant client, with `feature_state` read as "nothing switched off". */
function allFeaturesOn(client) {
  return {
    query(text, params) {
      if (/\bFROM feature_state\b/.test(String(text))) return Promise.resolve({ rows: [] });
      return client.query(text, params);
    },
  };
}

async function main() {
  const url = process.env.TENANT_DATABASE_URL;
  if (!url) {
    console.error("Set TENANT_DATABASE_URL to the tenant database.");
    process.exit(2);
  }
  const out = argValue("--out") || DEFAULT_OUT;
  const schema = process.env.TENANT_SCHEMA || "live";
  if (!/^[a-z_][a-z0-9_]*$/.test(schema)) throw new Error(`Unsafe schema name: ${schema}`);

  const permission = require(path.join(ROOT, "src/modules/security/permission/permission.service"));
  const pool = new Pool({ connectionString: url, max: 1 });
  const client = await pool.connect();
  try {
    await client.query("BEGIN READ ONLY");
    await client.query(`SET LOCAL search_path = ${schema}, public`);
    const { rows } = await client.query("SELECT role_id, code FROM role WHERE code = ANY($1)", [ROLES]);
    const byCode = Object.fromEntries(rows.map((r) => [r.code, r.role_id]));
    const missing = ROLES.filter((c) => !byCode[c]);
    if (missing.length) throw new Error(`Roles not seeded: ${missing.join(", ")}`);

    const date = new Date().toLocaleDateString("en-GB", { timeZone: "UTC" });
    const fixture = {
      _source: `GET /permissions/mine (navAccess) for the CEO, OPERATIONS and FINANCE roles of a freshly provisioned tenant with every seed applied, ${date}. Regenerate rather than edit: node scripts/gen/gen-seed-access-fixture.js.`,
    };
    for (const code of ROLES) {
      const answer = await permission.navAccess(allFeaturesOn(client), {
        user_id: "seed-access-fixture",
        role_ids: [byCode[code]],
        is_ceo: code === "CEO",
      });
      fixture[code] = {
        modules: answer.modules,
        groups: answer.groups,
        byGroup: answer.byGroup,
        isCeo: code === "CEO",
      };
    }
    fs.writeFileSync(out, `${JSON.stringify(fixture, null, 2)}\n`);
    console.warn(`seed-access fixture written: ${path.relative(ROOT, out)}`);
    for (const code of ROLES) console.warn(`  ${code}: ${fixture[code].modules.length} modules`);
  } finally {
    await client.query("ROLLBACK").catch(() => {
      /* @silent:teardown — the transaction is already gone; the original error is the useful one. */
    });
    client.release();
    await pool.end();
    await require(path.join(ROOT, "src/services/platform/db")).end?.();
  }
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(err && err.message ? err.message : err);
    process.exit(1);
  },
);
