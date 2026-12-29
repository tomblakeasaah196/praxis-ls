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
 * "work:a" (business records), "mixed".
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
    await c.query("UPDATE feature_state SET state = 'on' WHERE feature_key <> $1", [SWITCH]);
    for (const step of steps) {
      const [what, side] = step.split(":");
      if (what === "people") await fill.addPeople(c, side, hash, ledger);
      else if (what === "about") await f.fillAll(side, (t) => fill.isAboutPeople(t.name));
      else if (what === "work") await f.fillAll(side, (t) => !fill.isAboutPeople(t.name));
      else if (what === "mixed") await f.fillAll("m", (t) => fill.personColumns(t).length > 0 || f.parents.a.has(t.name));
      else throw new Error(`wall check: unknown step "${step}"`);
    }
    ledger.parents = f.parents;
    ledger.tables = tables;
    ledger.problems = f.problems;
    await c.query("COMMIT");
  });
  return ledger;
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
