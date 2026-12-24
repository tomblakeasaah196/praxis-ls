#!/usr/bin/env node
/**
 * Gate: TEST asks an operations file for exactly what LIVE asks it (OPS-01).
 *
 *   node scripts/db/check-service-types.js --slug=citenant            compare TEST with LIVE
 *   node scripts/db/check-service-types.js --slug=citenant --fresh    and check the seeds too
 *
 * ── WHY THIS EXISTS ────────────────────────────────────────────────────────
 *
 * On 22/12/2026 the file form had 22 fields that existed only in TEST, 34 only
 * in LIVE and 20 set differently, and nothing had ever compared the two. A wipe
 * rebuilds TEST from the migrations and THEN the seeds, so every migration that
 * had corrected a form ran before the rows it corrects existed, and TEST came
 * back with the first draft of each. Migration 15753 now copies every service
 * type from LIVE; this says so when it did not work.
 *
 * ── WHAT IT ASSERTS ────────────────────────────────────────────────────────
 *
 *   1. `live.service_types_out_of_step()` returns nothing: same services, names,
 *      reference letters, container setting, form (field by field, every
 *      version), milestone chain and assumptions. Read-only, so it can be run
 *      against any workspace.
 *
 *   2. With `--fresh`, on a workspace just provisioned: the seeds already say
 *      what the migrations say. LIVE has the same trap as TEST on the day a
 *      workspace is created, and there is no older copy to compare it with. So
 *      every statement by which a migration writes a service type, a form, a
 *      chain or a container type is run again over the seeded rows, in a
 *      transaction that is rolled back. If a row is different afterwards, that
 *      migration corrected something the seed still gets wrong: change the seed
 *      in the same commit. Not for a workspace in use, whose forms are its own.
 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { Client } = require("pg");
const { config } = require("../../src/config/env");
const migrator = require("../../src/services/platform/migrator");

const args = process.argv.slice(2);
const SLUG = (args.find((a) => a.startsWith("--slug=")) || "").split("=")[1] || "citenant";
const FRESH = args.includes("--fresh");

/** A migration that writes one of these is one the seeds must agree with. */
const WRITES =
  /\b(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+(?:service_type|service_type_field_set|service_type_field|service_type_assumption|milestone_template|milestone_template_stage|dictionary_ref)\b/i;

/**
 * The statements of a migration that write rows, in order. Its DDL is left out:
 * an old CHECK put back over today's rows is refused, and says nothing about
 * them. A DO block counts as DDL when it alters a table.
 */
function dataStatements(sql) {
  const out = [];
  let text = "";
  let i = 0;
  const take = (n) => {
    text += sql.slice(i, i + n);
    i += n;
  };
  /** Up to and including `close`, or the rest of the file. */
  const through = (close, from) => {
    const at = sql.indexOf(close, from);
    return (at < 0 ? sql.length : at + close.length) - i;
  };
  while (i < sql.length) {
    const dollar = sql[i] === "$" && /^\$[A-Za-z_]*\$/.exec(sql.slice(i, i + 64));
    if (sql.startsWith("--", i)) i += through("\n", i);
    else if (sql.startsWith("/*", i)) i += through("*/", i);
    else if (sql[i] === "'") take(through("'", i + 1));
    else if (dollar) take(through(dollar[0], i + dollar[0].length));
    else if (sql[i] === ";") {
      out.push(text.trim());
      text = "";
      i += 1;
    } else take(1);
  }
  out.push(text.trim());
  return out.filter(
    (q) =>
      /^(INSERT|UPDATE|DELETE|WITH|CREATE\s+TEMP)\b/i.test(q) ||
      (/^DO\b/i.test(q) && !/\b(ALTER\s+TABLE|CREATE\s+TRIGGER)\b/i.test(q)),
  );
}

const doc = (alias) =>
  `(SELECT jsonb_object_agg(e.key, e.value ORDER BY e.key) FROM jsonb_each(to_jsonb(${alias})) e
     WHERE e.key NOT LIKE '%\\_id' AND e.key NOT IN ('created_at', 'updated_at', 'published_at'))`;

/** Every row a service type is made of, by the name a person knows it by. */
const ROWS = `
  SELECT 'service ' || s.key AS item, ${doc("s")} AS doc FROM service_type s
  UNION ALL
  SELECT 'form ' || s.key || ' v' || v.version, ${doc("v")}
    FROM service_type_field_set v JOIN service_type s USING (service_type_id)
  UNION ALL
  SELECT 'field ' || s.key || ' v' || v.version || ' ' || f.key, ${doc("f")}
    FROM service_type_field f JOIN service_type_field_set v USING (service_type_field_set_id)
    JOIN service_type s USING (service_type_id)
  UNION ALL
  SELECT 'chain ' || s.key || ' v' || m.version, ${doc("m")}
    FROM milestone_template m JOIN service_type s USING (service_type_id)
  UNION ALL
  SELECT 'stage ' || s.key || ' v' || m.version || ' ' || g.code, ${doc("g")}
    FROM milestone_template_stage g JOIN milestone_template m USING (milestone_template_id)
    JOIN service_type s USING (service_type_id)
  UNION ALL
  SELECT 'assumption ' || s.key || ' ' || a.code, ${doc("a")}
    FROM service_type_assumption a JOIN service_type s USING (service_type_id)
  UNION ALL
  SELECT 'container type ' || r.code, ${doc("r")} FROM dictionary_ref r WHERE r.kind = 'CONTAINER_TYPE'`;

function connect() {
  const t = config.tenantDb || {};
  return new Client({
    host: t.hostDefault || process.env.TENANT_DB_HOST_DEFAULT || "localhost",
    port: Number(t.portDefault || process.env.TENANT_DB_PORT_DEFAULT || 5432),
    user: t.superuser || process.env.TENANT_DB_SUPERUSER,
    password: t.superuserPassword || process.env.TENANT_DB_SUPERUSER_PASSWORD,
    database: `tenant_${SLUG}`,
  });
}

const snapshot = async (cli) =>
  new Map((await cli.query(ROWS)).rows.map((r) => [r.item, r.doc]));

/** What differs between two snapshots of a row, one line. */
function difference(before, after) {
  if (!before) return "added";
  if (!after) return "removed";
  return [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]))
    .map((k) => `${k}: ${JSON.stringify(before[k])} should be ${JSON.stringify(after[k])}`)
    .join("; ");
}

const changed = (before, after) =>
  [...new Set([...before.keys(), ...after.keys()])].filter((i) => difference(before.get(i), after.get(i)));

async function seedsBehindMigrations(cli) {
  const files = migrator.files.tenantSchema().filter((f) => WRITES.test(fs.readFileSync(f, "utf8")));
  await cli.query("BEGIN");
  try {
    await cli.query("SET LOCAL search_path = live, public");
    await cli.query("SET LOCAL client_min_messages = error");
    const seeded = await snapshot(cli);
    const by = new Map();
    let now = seeded;
    for (const file of files) {
      for (const statement of dataStatements(fs.readFileSync(file, "utf8"))) {
        try {
          await cli.query(statement);
        } catch (err) {
          throw new Error(`${path.basename(file)} cannot be run again: ${err.message}\n  ${statement.slice(0, 160)}`);
        }
      }
      const next = await snapshot(cli);
      for (const item of changed(now, next)) by.set(item, path.basename(file));
      now = next;
    }
    return {
      files: files.length,
      rows: seeded.size,
      behind: changed(seeded, now).map((item) => ({ item, file: by.get(item), difference: difference(seeded.get(item), now.get(item)) })),
    };
  } finally {
    await cli.query("ROLLBACK");
  }
}

const list = (rows, line) => {
  for (const r of rows.slice(0, 40)) console.error(`    ${line(r)}`);
  if (rows.length > 40) console.error(`    … and ${rows.length - 40} more`);
};

async function main() {
  const cli = connect();
  await cli.connect();
  let failed = false;
  try {
    const { rows: apart } = await cli.query("SELECT item, difference FROM live.service_types_out_of_step()");
    if (apart.length) {
      failed = true;
      console.error(
        `\n✗ ${apart.length} difference(s) between the service types of TEST and LIVE.` +
          "\n  An operations file asks for other things in TEST than in LIVE. TEST takes" +
          "\n  them from LIVE (migration 15753): `SELECT live.copy_live_service_types()`" +
          "\n  repairs one, and a WARNING in the database log says why it did not happen.\n",
      );
      list(apart, (r) => `${r.item}: ${r.difference}`);
    } else {
      const { rows: n } = await cli.query(
        "SELECT (SELECT count(*) FROM live.service_type) AS s, (SELECT count(*) FROM live.service_type_field) AS f, (SELECT count(*) FROM live.milestone_template_stage) AS g",
      );
      console.warn(`Service types OK: TEST and LIVE agree on ${n[0].s} services, ${n[0].f} form fields and ${n[0].g} milestone stages.`);
    }

    if (FRESH) {
      const { files, rows, behind } = await seedsBehindMigrations(cli);
      if (behind.length) {
        failed = true;
        console.error(
          `\n✗ ${behind.length} row(s) of a new workspace are not what the migrations make of them.` +
            "\n  Seeds run after the migrations, so a correction made in a migration never" +
            "\n  reaches a workspace created later. Make the same change in the seed" +
            "\n  (9092 for the forms, 9091 for the chains, 9080 for services and containers).\n",
        );
        list(behind, (r) => `${r.item} (${r.file}): ${r.difference}`);
      } else {
        console.warn(`Seeds OK: ${files} migrations run again over a new workspace change none of its ${rows} rows.`);
      }
    }
  } finally {
    await cli.end();
  }
  if (failed) process.exit(1);
}

main().catch((e) => {
  console.error("check-service-types FAILED:", e.message || e);
  process.exit(1);
});
