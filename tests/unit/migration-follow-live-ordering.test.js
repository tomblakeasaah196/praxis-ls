"use strict";

/**
 * The nightly reset of TEST replays every migration in ONE transaction. 15753
 * puts a trigger on six tables that waits for the end of the transaction, and
 * writes some of their rows itself: from then on Postgres refuses to alter them,
 *
 *     cannot ALTER TABLE "milestone_template_stage" because it has pending
 *     trigger events
 *
 * and the reset leaves TEST as it was. Only the two jobs that have a database see
 * it (`migrations`, `standby-replication`), after the push. So a later migration
 * that alters one of the six settles its trigger first:
 *
 *     SET CONSTRAINTS trg_milestone_template_stage_follow_live IMMEDIATE;
 */

const fs = require("node:fs");
const path = require("node:path");

const DIR = path.join(__dirname, "..", "..", "migrations", "tenant");
const FOLLOWS_LIVE = 15753;
const numberOf = (file) => Number.parseInt(file, 10);
const TABLES = [...fs.readFileSync(path.join(DIR, "15753_sandbox_follows_live_service_types.sql"), "utf8")
  .matchAll(/CREATE CONSTRAINT TRIGGER trg_(\w+)_follow_live/g)].map((m) => m[1]);

/** The tables of these that a migration alters before their trigger is settled. */
function unsettled(sql) {
  const settled = new Set();
  const found = [];
  const code = sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
  for (const statement of code.split(";")) {
    const settles = statement.match(/SET\s+CONSTRAINTS\s+([\s\S]+?)\s+IMMEDIATE/i);
    if (settles) for (const name of settles[1].split(",")) settled.add(name.trim().toLowerCase());
    const table = (statement.match(/ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?(\w+)/i) || [])[1]?.toLowerCase();
    if (TABLES.includes(table) && !settled.has("all") && !settled.has(`trg_${table}_follow_live`)) found.push(table);
  }
  return found;
}

describe("a migration that alters a table TEST copies from LIVE", () => {
  test("knows the six tables", () => {
    expect(TABLES).toHaveLength(6);
  });

  const files = fs.readdirSync(DIR).filter((f) => f.endsWith(".sql") && numberOf(f) > FOLLOWS_LIVE);
  test("settles what waits on it first", () => {
    const wrong = files.map((f) => [f, unsettled(fs.readFileSync(path.join(DIR, f), "utf8"))]).filter(([, t]) => t.length);
    expect(wrong).toEqual([]);
  });

  test("sees one that does not, and leaves the others alone", () => {
    const alter = "ALTER TABLE service_type ADD COLUMN k text;";
    expect(unsettled(alter)).toEqual(["service_type"]);
    expect(unsettled(`${alter}\nSET CONSTRAINTS ALL IMMEDIATE;`)).toEqual(["service_type"]);
    expect(unsettled(`SET CONSTRAINTS trg_service_type_field_follow_live IMMEDIATE;\n${alter}`)).toEqual(["service_type"]);
    expect(unsettled(`SET CONSTRAINTS trg_service_type_follow_live IMMEDIATE;\n${alter}`)).toEqual([]);
    expect(unsettled("ALTER TABLE dossier ADD COLUMN k text;")).toEqual([]);
  });
});
