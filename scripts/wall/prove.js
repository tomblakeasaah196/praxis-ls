/**
 * Proof that the check can fail. A check that is green because it looks at
 * nothing is worse than none, so with the wall on it is made wrong on purpose,
 * and every wrong must be noticed:
 *   tables       the rule is taken off one table at a time
 *   connection   now and then the reader of a shared connection is not written
 */
"use strict";

const { byKey } = require("./people");
const { withAdmin } = require("./databases");
const { each } = require("./walk");
const { Lookout, textOf } = require("./answers");
const stage = require("./stage");

/**
 * Without the rule on any one of these, somebody must be seen. (Tasks, private
 * calendars and chat groups are not here: with the wall off too, the app shows
 * them to nobody but those who are in them.)
 */
const TABLES = ["employee", "app_user", "hr_contract", "payroll_run_item", "leave_request", "attendance_log", "salary_advance", "comms_message",
  "appraisal", "hr_query", "hr_sanction", "onboarding_checklist", "succession_plan"];

async function tables({ open, all = false }) {
  const readers = [byKey.superA, byKey.superB];
  const x = await open("both", "prove", { wall: false, keys: readers.map((p) => p.key) });
  const look = Object.fromEntries(readers.map((p) => [p.key, new Lookout(p, x.ledger)]));
  const pages = readers.flatMap((reader) => [
    ...x.found.plain.map((f) => ({ reader, path: f.route.path, url: (f.a || f.b).url })),
    ...[...new Map(x.found.withIds.flatMap((f) => ["a", "b", "m"].map((s) => [(f[s] || {}).url, f.route.path]))).entries()].map(([url, path]) => ({ reader, path, url })),
  ].filter((p) => p.url));
  const seen = async (p) => {
    const res = await x.app.ask({ host: x.db.host, path: p.url, token: x.tokens[p.reader.key] });
    return look[p.reader.key].findings((await textOf(res)).text, decodeURIComponent(p.url)).filter((f) => f.kind !== "id only").map((f) => `${p.reader.key} ${p.path} ${f.who} ${f.kind}`);
  };
  const off = await each(pages, async (p) => { const list = await seen(p); return { p, n: list.length, list }; });
  // Which tables' own words or amounts the pages show at all.
  const shown = new Set(off.flatMap((o) => o.list.flatMap((s) => (/(?:words|amount) of ([a-z_]+)/.exec(s) || []).slice(1))));
  const telling = off.filter((o) => o.n).map((o) => o.p);
  await stage.setWall(x.db, true);
  const still = new Set((await each(telling, seen)).flat());
  const walled = new Set((await stage.rules(x.db)).filter((r) => r.schema === "live").map((r) => r.table));
  const list = all ? [...walled] : TABLES;
  const findings = [];
  const notes = [];
  for (const table of list) {
    if (!walled.has(table)) { findings.push({ route: `table ${table}`, reader: "the check", kind: "has no rule of the wall at all", near: "" }); continue; }
    await withAdmin(x.db.dbName, (c) => c.query(`ALTER TABLE live."${table}" DISABLE ROW LEVEL SECURITY`));
    let new_ = null;
    // Stop at the first page that shows it.
    await each(telling, async (p) => { if (!new_) new_ = (await seen(p)).find((s) => !still.has(s)) || new_; });
    await withAdmin(x.db.dbName, (c) => c.query(`ALTER TABLE live."${table}" ENABLE ROW LEVEL SECURITY`));
    if (new_) notes.push(`without the rule on ${table}: ${new_}`);
    // The check does read this table's content; what kept it hidden is a second rule, on the group, the run or the person.
    else if (shown.has(table)) notes.push(`without the rule on ${table} alone: still hidden, another rule holds it too`);
    else findings.push({ route: `table ${table}`, reader: "the check", kind: "its rule was taken off and nothing was noticed", near: "" });
  }
  const alone = notes.filter((n) => !/alone: /.test(n)).length;
  if (alone < 8) findings.push({ route: "all tables", reader: "the check", kind: `only ${alone} missing rules were noticed`, near: "" });
  if (!telling.length) findings.push({ route: "all pages", reader: "the check", kind: "with the wall off nothing was found, so it looks at nothing", near: "" });
  return { counted: { "pages that name somebody with the wall off": telling.length, "of these still with it on": new Set([...still].map((s) => s.split(" ").slice(0, 2).join(" "))).size, "rules taken off": list.length, "noticed at once": alone }, findings, notes };
}

async function connection({ open }) {
  const viewer = require("../../src/shared/db/viewer");
  const write = viewer.setViewer;
  let n = 0;
  let missed = 0;
  // The fault this imitates: a connection handed on with the last reader still on it.
  // (It is believed to be written: a wall that asks twice is not fooled by a skipped line alone.)
  viewer.setViewer = async (client, who, how) => {
    n += 1;
    if (!armed || n % 6) return write(client, who, how);
    missed += 1;
    client[viewer.VIEWER] = viewer.normalise(who);
    return who;
  };
  let armed = false;
  const x = await open("both", "prove-crowd", { wall: true, keys: ["superA", "hrA", "ceoA", "superB", "mailB", "hrB"], pool: 2 });
  armed = true;
  const r = await require("./breakin").crowd({ ...x, requests: 800 });
  viewer.setViewer = write;
  return {
    counted: { requests: r.asked, "readers not written on purpose": missed, "leaks noticed": r.leaks.length, "other differences": r.differs.length },
    findings: missed && r.leaks.length ? [] : [{ route: "a shared connection", reader: "the check", kind: missed ? "kept the last reader and no leak was noticed" : "the wall no longer writes the reader where this proof expects it", near: "" }], notes: [],
  };
}

module.exports = { tables, connection, TABLES };
