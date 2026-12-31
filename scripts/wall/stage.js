/**
 * The invented organisation, ready to be tried: built once, then copied for
 * each part of the check, so no part sees what another one changed.
 *
 *   both    companies A and B, everything filled, and records the two share
 *   only-a  company A alone; `plus-a` is the same with B's people added
 *   only-b  company B alone; `plus-b` is the same with A's people added
 */
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const v8 = require("v8");
const { PEOPLE } = require("./people");
const { SWITCH, BASE_SLUG } = require("./settings");

const KEPT = path.join(process.env.WALL_TMP || path.join(os.tmpdir(), "praxis-wall-check"), "worlds");
const fileOf = (world) => path.join(KEPT, `${world}.v8`);
const FULL = ["people:a", "people:b", "work:a", "work:b", "about:a", "about:b", "mixed"];
const across = (s) => (s === "a" ? "b" : "a");
/** The other company's CEO is known to this one, so both worlds have them. */
const alone = (s) => [`people:${s}`, `people:${across(s)}:ceo`, `work:${s}`, `about:${s}`, `about:${across(s)}:ceo`];
const others = (s) => [`people:${s}:rest`, `about:${s}:rest`];

/** Build one world: "both", "a" (only-a and plus-a) or "b". Runs in a process of its own. */
async function buildWorld(name) {
  const { ensureBase, copyOf } = require("./databases");
  const { build } = require("./world");
  fs.mkdirSync(KEPT, { recursive: true });
  const base = await ensureBase();
  if (name === "both") {
    const both = await copyOf(base, "both");
    const ledger = await build(both, FULL);
    save("both", ledger, await addressesOf(both, ledger));
    return ledger;
  }
  const only = await copyOf(base, `only-${name}`);
  const ledger = await build(only, alone(name));
  const plus = await copyOf(only, `plus-${name}`);
  await build(plus, others(across(name)), ledger);
  save(`plus-${name}`, ledger, await addressesOf(only, ledger, name));
  return ledger;
}

function save(name, ledger, found) {
  const { remember } = require("./world");
  fs.writeFileSync(fileOf(name), v8.serialize({ ...remember(ledger), found }));
}

/** Every address with a real record in it. Asked on a throw-away copy: some answers write as they read. */
async function addressesOf(db, ledger, side) {
  const { copyOf, dropCopies } = require("./databases");
  const { signInAll } = require("./walk");
  const app = await require("./app").start();
  const tried = await copyOf(db, `x-${side || "both"}`);
  const tokens = await signInAll(app, tried.host, PEOPLE.filter((p) => p.user_id && (!side || p.side === side)).map((p) => p.key));
  const found = await require("./reading").addresses({ app, db: tried, ledger, tokens, sides: side ? [side] : ["a", "b", "m"] });
  await app.stop();
  await dropCopies([tried]);
  const lean = (f) => f && { url: f.url, status: f.status, who: f.who, query: f.query, why: f.status >= 200 && f.status < 400 ? null : f.why || f.res.body.toString().slice(0, 200),
    chosen: f.chosen.map((c) => ({ value: c.value, table: c.table, row: c.row })) };
  const each = (list) => list.map((f) => ({ route: f.route, a: lean(f.a), b: lean(f.b), m: lean(f.m) }));
  return { plain: each(found.plain), withIds: each(found.withIds) };
}

/** What the building process knew: { ledger, found }. */
function recallWorld(world) {
  const kept = v8.deserialize(fs.readFileSync(fileOf(world)));
  return { ledger: require("./world").recall(kept), found: kept.found };
}

/** A copy of a world for one part, with the wall on or off. */
async function take(world, part, { wall = false, pool } = {}) {
  const { copyOf, dbNameOf } = require("./databases");
  const slug = `${BASE_SLUG}-${world}`;
  // A name of a database and of a site: no capitals.
  const db = await copyOf({ slug, dbName: dbNameOf(slug) }, `t-${part.toLowerCase()}`, { pool });
  await setWall(db, wall);
  if (wall && !(await rules(db)).length) throw new Error("wall check: the switch is on and no table has a rule. There is no company wall in this code, or it does not wake up.");
  return db;
}

async function setWall(db, on) {
  const { withAdmin } = require("./databases");
  await withAdmin(db.dbName, async (c) => {
    for (const schema of ["live", "sandbox"]) {
      const kind = await c.query("SELECT relkind FROM pg_class WHERE oid = to_regclass($1)", [`${schema}.feature_state`]);
      if (!kind.rows[0] || kind.rows[0].relkind === "v") continue;
      const done = await c.query(`UPDATE ${schema}.feature_state SET state = $2 WHERE feature_key = $1`, [SWITCH, on ? "on" : "off"]);
      if (!done.rowCount) await c.query(`INSERT INTO ${schema}.feature_state (feature_key, state) VALUES ($1, $2)`, [SWITCH, on ? "on" : "off"]);
    }
    // The rules follow the switch the way the console makes them.
    const wall = wallService();
    if (wall) await wall.apply(c);
  });
}

function wallService() {
  try {
    return require("../../src/services/tenant/company-wall.service");
  } catch (err) {
    if (err.code !== "MODULE_NOT_FOUND") throw err;
    return null; // this code has no wall yet
  }
}

/** How many tables carry the wall's rule: none means there is no wall to try. */
async function rules(db, name = "company_wall") {
  const { withAdmin } = require("./databases");
  return withAdmin(db.dbName, async (c) => (await c.query(
    `SELECT p.schemaname AS schema, p.tablename AS table, p.cmd FROM pg_policies p
       JOIN pg_class k ON k.oid = format('%I.%I', p.schemaname, p.tablename)::regclass
      WHERE p.policyname LIKE $1 || '%' AND k.relrowsecurity ORDER BY 1, 2`, [name])).rows);
}

module.exports = { buildWorld, recallWorld, take, setWall, rules, fileOf };
