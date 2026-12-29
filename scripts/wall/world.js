/** Builds the invented organisation on one database, for the sides asked. */
"use strict";

const { withAdmin } = require("./databases");
const { SWITCH } = require("./settings");
const fill = require("./fill");
const { COMPANIES, PEOPLE } = require("./people");

/** One password for every invented login: these accounts exist only here. */
const PASSWORD = "Wall-Check-0nly-Here!";

/**
 * steps, in order: "people:a", "about:a" (rows about or by A's people),
 * "work:a" (business records), "mixed". With ":ceo" or ":rest", only for the
 * CEO of that company, or for everybody but the CEO.
 */
async function build(db, steps, ledger = fill.newLedger()) {
  const argon2 = require("argon2");
  const hash = await argon2.hash(PASSWORD, { timeCost: 2, memoryCost: 1024 });
  await withAdmin(db.dbName, async (c) => {
    await c.query("BEGIN");
    await c.query("SET LOCAL search_path = live, public");
    const tables = await fill.readSchema(c);
    const f = new fill.Filler(c, tables, ledger);
    if (ledger.parents) f.parents = ledger.parents;
    await fill.addCompanies(c);
    for (const [side, co] of Object.entries(COMPANIES)) {
      const mine = (ledger.sample[side] ||= {});
      mine.corporate_entity ||= [{ entity_id: co.entity_id, code: co.code }];
      mine.scope ||= [{ scope_id: co.scope_id, entity_id: co.entity_id }];
    }
    // The actions Praxis AI may use, as a deploy writes them.
    const actions = require("../../src/services/ai/action-registrar");
    if (!ledger.actions) { await actions.syncCatalogue(c, { manifests: actions.loadManifests() }); ledger.actions = true; }
    await c.query("UPDATE feature_state SET state = 'on' WHERE feature_key <> $1", [SWITCH]);
    for (const step of steps) {
      const [what, side, who] = step.split(":");
      // `ceo`: that company's CEO alone; `rest`: everybody else of it.
      f.among = who === "ceo" ? (p) => p.is_ceo : who === "rest" ? (p) => !p.is_ceo : () => true;
      if (what === "people") await fill.addPeople(c, side, hash, ledger, f.among);
      else if (what === "about") await f.fillAll(side, (t) => fill.isAboutPeople(t.name));
      else if (what === "work") await f.fillAll(side, (t) => !fill.isAboutPeople(t.name));
      else if (what === "mixed") await f.fillAll("m", (t) => fill.personColumns(t).length > 0 || f.parents.a.has(t.name));
      else throw new Error(`wall check: unknown step "${step}"`);
    }
    ledger.parents = f.parents;
    ledger.tables = tables;
    ledger.problems = f.problems;
    if (steps.includes("mixed")) await copyToTest(c, tables);
    await c.query("COMMIT");
  });
  return ledger;
}

/** TEST holds the same people and records, so it is walked with something in it. */
async function copyToTest(c, tables) {
  await c.query("SET LOCAL session_replication_role = replica");
  const again = [];
  for (const t of (function* all() { yield* tables.values(); yield* again; })()) {
    const { rows } = await c.query("SELECT relkind FROM pg_class WHERE oid = to_regclass($1)", [`sandbox."${t.name}"`]);
    if (!rows[0] || rows[0].relkind !== "r") continue;
    const cols = [...t.cols.values()].filter((d) => !d.generated).map((d) => `"${d.col}"`).join(", ");
    await c.query("SAVEPOINT copy_one");
    try {
      const copy = `INSERT INTO sandbox."${t.name}" (${cols}) OVERRIDING SYSTEM VALUE SELECT ${cols} FROM live."${t.name}"`;
      await c.query(copy + (t.lateRule ? "" : " ON CONFLICT DO NOTHING"));
    } catch (err) {
      await c.query("ROLLBACK TO SAVEPOINT copy_one");
      // A rule checked only at the end of the transaction cannot be asked about.
      if (err.code === "55000" && !t.lateRule) { t.lateRule = true; again.push(t); continue; }
      throw new Error(`wall check: ${t.name} could not be copied to TEST: ${err.message}`);
    }
  }
  await c.query("SET LOCAL session_replication_role = origin");
  // The numbering of TEST goes on after the rows just put there.
  const { rows: counted } = await c.query(
    `SELECT t.relname AS tab, a.attname AS col, pg_get_serial_sequence(format('%I.%I', 'sandbox', t.relname), a.attname) AS seq
       FROM pg_attribute a JOIN pg_class t ON t.oid = a.attrelid
      WHERE t.relnamespace = 'sandbox'::regnamespace AND t.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped`);
  for (const r of counted.filter((x) => x.seq)) await c.query(`SELECT setval($1, GREATEST((SELECT max("${r.col}") FROM sandbox."${r.tab}"), 1))`, [r.seq]);
}

/** Everything the check knows of a filled database, to use it again without filling it (WALL_REUSE=1). */
const remember = (ledger) => ({
  ledger: { ...ledger, parents: null, problems: null },
  people: PEOPLE.map((p) => ({ key: p.key, employee_id: p.employee_id, user_id: p.user_id })),
  companies: COMPANIES,
});
function recall(saved) {
  for (const s of saved.people) Object.assign(PEOPLE.find((p) => p.key === s.key), s);
  for (const side of Object.keys(COMPANIES)) Object.assign(COMPANIES[side], saved.companies[side]);
  return saved.ledger;
}

module.exports = { build, remember, recall, PASSWORD };
