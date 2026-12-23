"use strict";
/**
 * The sample records as they were before a take, and back again (doc/TRAINING_VIDEOS.md §6).
 *
 * A video that really presses Approve, Accept or Schedule changes the records it stands on, and a shot filmed
 * again must find them as the first take did. The People & HR videos write in many tables, so instead of undoing
 * each press by hand, `keepRecords` copies the tables once, into a schema of their own (`video_keep`) in the filming
 * database, and `putRecordsBack` copies back the ones a take changed. `forgetRecords` removes the copy.
 *
 * TEST is kept whole, except what may only ever be added to (the audit ledger and the event log). LIVE is kept for
 * the attendance tables and its settings alone: attendance is one clock and reads LIVE on both sides (time-ground.js).
 *
 * Like the rest of the ground it refuses anything but a development database on this machine, and it needs that
 * database's own superuser: the copy goes back with the triggers and the foreign keys held.
 */
const ground = require("./ground");

const KEEP = "video_keep";
/** Append-only by design: a take's lines stay in them. */
const NEVER = Object.freeze(["immutable_ledger", "event_log"]);
const LIVE = Object.freeze(["attendance_log", "attendance_day", "hr_device", "work_site", "setting"]);

const quote = (name) => `"${String(name).replace(/"/g, '""')}"`;
const kept = (schema, table) => `${KEEP}.${quote(`${schema}.${table}`)}`;
const real = (schema, table) => `${schema}.${quote(table)}`;

/** Every table to keep, with the columns that can be written: [{ schema, table, columns }]. */
async function tables(client) {
  const { rows } = await client.query(
    `SELECT c.table_schema AS schema, c.table_name AS table, array_agg(quote_ident(c.column_name) ORDER BY c.ordinal_position)::text[] AS columns
       FROM information_schema.columns c
       JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
      WHERE c.is_generated = 'NEVER' AND ((c.table_schema = 'sandbox' AND NOT c.table_name = ANY($1)) OR (c.table_schema = 'live' AND c.table_name = ANY($2)))
      GROUP BY 1, 2 ORDER BY 1, 2`,
    [NEVER, LIVE],
  );
  return rows;
}

const isKept = async (client) => !!(await client.query("SELECT 1 FROM information_schema.schemata WHERE schema_name = $1", [KEEP])).rows[0];

async function withClient(fn) {
  const client = await ground.tenantClient(ground.SLUG, "sandbox");
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

/** Copy the tables as they stand now. A copy already there is replaced. */
const keepRecords = (log = () => {}) => withClient(async (client) => {
  const all = await tables(client);
  await client.query("BEGIN");
  await client.query(`DROP SCHEMA IF EXISTS ${KEEP} CASCADE`);
  await client.query(`CREATE SCHEMA ${KEEP}`);
  for (const { schema, table, columns } of all) {
    await client.query(`CREATE TABLE ${kept(schema, table)} AS SELECT ${columns.join(", ")} FROM ${real(schema, table)}`);
  }
  await client.query("COMMIT");
  log(`records kept: ${all.length} tables`);
});

/** Put back the tables a take changed; the names of those it changed. Nothing is kept yet: nothing is done. */
const putRecordsBack = (log = () => {}) => withClient(async (client) => {
  if (!(await isKept(client))) return [];
  const changed = [];
  const print = (from, columns) => `(SELECT md5(coalesce(string_agg(r::text, E'\\n' ORDER BY r::text), '')) FROM (SELECT ${columns.join(", ")} FROM ${from}) r)`;
  // Only what the copy holds: a table added since it was made is left as it is.
  const held = new Set((await client.query("SELECT table_name FROM information_schema.tables WHERE table_schema = $1", [KEEP])).rows.map((r) => r.table_name));
  const all = (await tables(client)).filter((t) => held.has(`${t.schema}.${t.table}`));
  await client.query("BEGIN");
  await client.query("SET LOCAL session_replication_role = replica");
  for (const { schema, table, columns } of all) {
    const same = await client.query(`SELECT ${print(real(schema, table), columns)} = ${print(kept(schema, table), columns)} AS same`);
    if (same.rows[0].same) continue;
    changed.push(`${schema}.${table}`);
    await client.query(`DELETE FROM ${real(schema, table)}`);
    await client.query(`INSERT INTO ${real(schema, table)} (${columns.join(", ")}) OVERRIDING SYSTEM VALUE SELECT ${columns.join(", ")} FROM ${kept(schema, table)}`);
  }
  await client.query("COMMIT");
  if (changed.length) log(`records put back: ${changed.join(", ")}`);
  return changed;
});

/** Remove the copy: after a last `putRecordsBack`, once a video is done. */
const forgetRecords = () => withClient((client) => client.query(`DROP SCHEMA IF EXISTS ${KEEP} CASCADE`));

module.exports = { keepRecords, putRecordsBack, forgetRecords, KEEP, NEVER, LIVE };
